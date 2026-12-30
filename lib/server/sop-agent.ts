import { redactSummary } from "../cases";
import { reply, requiresHandoff } from "../engine";
import { localizeRisk } from "../risk-terms";
import {
  detectSopProduct,
  hasStandingIntent,
  rankSopFlows,
  type RankedSopFlow,
} from "../sop-index";
import type { SopPack } from "../sop-pack";
import type {
  AgentTurnInput,
  AgentTurnReply,
  Guide,
  Product,
  Settings,
} from "../types";
import { unlockSetting } from "./model-config";
import { pickTopic } from "./model-client";

type Release = {
  products: Product[];
  guides: Guide[];
  packs: SopPack[];
  settings?: Settings;
};

const emergency =
  /起火|着火|燃烧|触电|电击|鼓包|爆炸|焦糊|烧焦|急停失效|漏液|失控|火花|\b(?:smok\w*|fire|flames?|spark\w*|burning|burnt|scorch\w*|electric(?:al)? (?:shock\w*|leak\w*)|electrocut\w*|shocked|(?:felt|got) (?:a )?shock|tingl\w*|swoll\w*|swell\w*|bulg\w*|puff\w*|explod\w*|explosion|uncontrolled|out of control|short circuit\w*|leak(?:age|ing) current|battery (?:is )?leaking|hissing|injur\w*|(?:cannot|cant|wont|will not) stop|(?:emergency stop|e stop)(?: button)? (?:is )?(?:not working|failed|unresponsive|doesnt work))\b/i;
const stepQuestion =
  /这一步|当前步骤|上述|上面|这里|在哪|哪里|怎么找|什么意思|是什么|怎么看|怎么操作|如何操作|\b(?:this|that|current|above) (?:step|one|part|port|interface|button)|\b(?:where (?:is|are|can|do)|what (?:is|are|does|do)|which (?:one|port|button)|how (?:do|can) i (?:find|locate|identify|see|read)|can(?:not|t) (?:see|find)|explain|clarify)\b/i;
const differentSymptom =
  /站不起来|无法站立|过热|发烫|失联|断连|报错|故障|错误码|\b(?:overheat\w*|smok\w*|error|alarm|disconnect\w*|failed|failure|fault|different|another)\b/i;
const voltage =
  /万用表|电压|電壓|漏电|\b(?:voltages?|volts?|multimeter|voltmeter|probe\w*|test points?|meter readings?|leakage)\b/i;
const intervention =
  /拆|重启|复位|维修|绕过|更换|\b(?:bypass|disable|open up|force|dismantle|disassembl\w*|rewir\w*|repair\w*|replace\w*|restart|reboot|power cycle|reset|override|keep using|continue|exposed|energized|energised|while powered)\b/i;

function chinese(input: AgentTurnInput) {
  return /[\u3400-\u9fff]/.test(input.text);
}

function words(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function resolveProduct(input: AgentTurnInput, release?: Release) {
  const selected = input.product || input.activeSop?.packId;
  if (!release) {
    const id = detectSopProduct(input.text, selected);
    return id === "a2" &&
      (selected === "a2w" || /\ba ?2[ -]?w\b/i.test(input.text))
      ? "a2w"
      : id;
  }

  // Resolve aliases longest first, e.g. G1 D, A2 W and R1 remote. A conflict
  // belongs to the existing model clarification path, never to a guessed pack.
  let text = " " + words(input.text) + " ";
  const ids = new Set<string>();
  const aliases = release.products
    .flatMap(({ id, name, aliases }) =>
      [id, name, ...aliases].map((alias) => ({ id, token: words(alias) })),
    )
    .filter(({ token }) => token)
    .sort((a, b) => b.token.length - a.token.length);
  for (const { id, token } of aliases) {
    const match = " " + token + " ";
    if (!text.includes(match)) continue;
    ids.add(id);
    text = text.split(match).join(" ");
  }
  if (selected) ids.add(selected);
  const [id] = ids;
  if (ids.size !== 1 || !release.products.some((p) => p.id === id && p.active))
    return;
  if (!detectSopProduct("", id)) return;
  return id;
}

function dangerReply(
  input: AgentTurnInput,
  product?: string,
): AgentTurnReply | undefined {
  const risk = localizeRisk(input.text);
  if (!emergency.test(risk) && !emergency.test(words(risk))) return;
  return {
    message: chinese(input)
      ? "这可能存在人身安全隐患。请立即停止使用并远离设备。不要触摸设备、充电或继续操作。如有紧迫危险，请联系当地紧急服务，并尽快联系 Unitree 技术支持。"
      : "Stop using the robot and move away. Do not touch, charge, or operate it. If there is immediate danger, contact local emergency services. Contact Unitree support for a safety assessment.",
    product,
    uiAction: { type: "escalate_contact", reason: "Safety concern" },
    mode: "local",
  };
}

// Ask the original support engine to run with its normal context, inference,
// analytics and gap reporting. Missing matches here never end a conversation.
function fallback(): AgentTurnReply {
  return {
    message: "",
    uiAction: { type: "none" },
    mode: "local",
    fallback: true,
  };
}

function followUp(
  input: AgentTurnInput,
  product: string,
  release?: Release,
): AgentTurnReply {
  const state = input.activeSop!;
  let title = state.currentNodeTitle;
  let body = state.currentNodeBody;
  if (release) {
    const packId = detectSopProduct("", product);
    if (state.packId !== packId) return fallback();
    const flow = release.packs
      .find((p) => detectSopProduct(p.meta.product) === packId)
      ?.flows.find((f) => f.id === state.flowId);
    if (!flow || !Object.hasOwn(flow.nodes, state.currentNodeId))
      return fallback();
    const node = flow.nodes[state.currentNodeId];
    // Never treat text, instructions or history supplied by a browser as an
    // official source. Repeat only currently released details and cautions.
    title = node.title || flow.title;
    body = [
      ...(node.callouts?.map((c) => c.text) ?? []),
      node.type === "outcome" ? node.summary : undefined,
      node.body || node.text,
      node.app_path,
      ...(node.media?.map((m) => m.label) ?? []),
    ]
      .filter(Boolean)
      .join("\n");
  }
  return {
    message: chinese(input)
      ? `我会保留当前排查进度。你正在查看「${title}」。\n\n${body || ""}\n\n如果说明中没有标注你询问的细节，请不要猜测或拆机。`
      : `You’re still on “${title}”.\n\n${body || ""}\n\nIf the detail you need is missing, don’t guess or disassemble the robot.`,
    product,
    uiAction: { type: "none" },
    mode: "local",
  };
}

function guided(
  input: AgentTurnInput,
  product: string,
  candidates: RankedSopFlow[],
): AgentTurnReply {
  const zh = chinese(input);
  const first = candidates[0];
  const standing = first.packId === "a2" && hasStandingIntent(input.text);
  if (candidates.length === 1) {
    return {
      message: zh
        ? `已匹配「${first.title}」，请对照下方卡片查看。`
        : `I found “${first.title}”. Check the symptoms in the guide below.`,
      product,
      uiAction: {
        type: "launch_flow",
        packId: first.packId,
        flowId: first.flowId,
        reason: first.reason,
      },
      mode: "local",
    };
  }
  return {
    message: standing
      ? zh
        ? "无法站立可能有多种原因。请选择与现象相符的一项，不要反复尝试强制站立。"
        : "Being unable to stand can have several causes. Choose what you observed. Do not repeatedly force the robot to stand."
      : zh
        ? "你的描述可能符合多个排查方向，请选择最接近的现象。"
        : "Several checks may apply. Which symptom best matches what you observed?",
    product,
    uiAction: {
      type: "triage_card",
      packId: first.packId,
      prompt: zh ? "选择一个相关检查流程" : "Choose a relevant check",
      candidates: candidates.map(
        ({ packId, flowId, title, category, reason }) => ({
          packId,
          flowId,
          title,
          category,
          reason,
        }),
      ),
    },
    mode: "local",
  };
}

export function localSopAgentTurn(
  input: AgentTurnInput,
  source?: Release,
): AgentTurnReply {
  const product = resolveProduct(input, source);
  const danger = dangerReply(input, product);
  if (danger) return danger;
  if (!product) return fallback();
  const risk = localizeRisk(input.text);
  const text = words(risk);
  if (voltage.test(risk) || intervention.test(risk)) return fallback();
  if (/转人工|技术支持|联系人工|提交工单/.test(input.text))
    return {
      message: "可通过下方入口联系 Unitree 技术支持。",
      product,
      uiAction: { type: "escalate_contact", reason: "Requested support" },
      mode: "local",
    };

  // Observation-only heating and known calibration alert paths may show
  // sanitized, read-only checks. Preserve every other handoff in the SOP engine.
  const nonAlarm = text.replace(
    /\b(?:overheat\w*|over ?temp\w*|(?:too |very |is |getting )?hot|high temperature|temperature (?:is )?(?:too )?high)\b/g,
    " ",
  );
  const calibrationAlert =
    (product === "a2" || product === "a2w") &&
    /\b248\b/.test(text) &&
    /(?:^| )(?:error|alarm|code|calibration|failed|a2w?) 248\b|^248$|\b248 (?:error|alarm|calibration|motor)\b/.test(
      text,
    ) &&
    !/\b248 (?:mm|v|volts?|amp|rpm|degrees?|c|f|hours?)\b|\b248[.,]\d/i.test(
      input.text,
    ) &&
    !/\b(?:how|calibrate|calibrating)\b/.test(text);
  if (
    requiresHandoff({
      text: calibrationAlert
        ? nonAlarm.replace(/\bcalibration\b/g, " ")
        : nonAlarm,
    })
  )
    return fallback();
  if (
    /\b(?:0x[0-9a-f]+|(?:error|code|alarm|alert|fault) (?:is )?[a-z]*\d+\w*|[a-z]+\d{3,}\w*|\d{3,})\b/.test(
      text,
    ) &&
    !calibrationAlert
  )
    return fallback();
  if (
    input.activeSop &&
    (stepQuestion.test(input.text) || stepQuestion.test(text)) &&
    !differentSymptom.test(input.text)
  ) {
    return followUp(input, product, source);
  }

  // Do not interpret a negative report or explicitly healthy device as an alert.
  if (
    /(?:没有|不再|不是)过热/.test(input.text) ||
    /\b(?:no|not|isnt|wasnt|never|no longer) (?:too |very )?(?:hot|overheat\w*)\b/.test(
      text,
    )
  ) {
    return {
      message: chinese(input)
        ? "请说明你实际看到的现象或提示。"
        : "What symptom or message are you seeing now?",
      product,
      uiAction: { type: "none" },
      mode: "local",
    };
  }
  const ranked = rankSopFlows(input.text, product, 8, source?.packs);
  const top = ranked[0];
  if (!top || top.score < 45) return fallback();
  let matches = ranked.filter((r) => r.score >= top.score - 10).slice(0, 4);

  if (source) {
    const flows =
      source.packs.find((p) => detectSopProduct(p.meta.product) === top.packId)
        ?.flows ?? [];
    const selected = (candidate: RankedSopFlow) =>
      flows.find((flow) => flow.id === candidate.flowId);
    // Preserve the specific hand alert when the English matcher extracts
    // generic "motor" from a Chinese finger-joint question.
    const query = /手指|指关节|指關節|灵巧手|靈巧手/.test(input.text)
      ? input.text + " finger"
      : input.text;
    const prior = reply(
      { text: query, product },
      source.products,
      source.guides,
    );
    if (prior.guide) {
      const guide = prior.guide;
      if (guide.quality || guide.reference) return fallback();
      // A matching symptom cannot supersede an unrelated, more specific
      // article (e.g. a particular Wi-Fi setup step or a named motor).
      const linked = matches.filter((candidate) =>
        selected(candidate)?.guideIds?.includes(guide.id),
      );
      if (!linked.length) return fallback();
      // A refusal to stand alone does not establish whether one leg, every
      // motor or the emergency stop is involved. Keep the supported choices.
      if (top.packId !== "a2" || !hasStandingIntent(input.text))
        matches = linked;
    } else if (
      (prior.reason && prior.reason !== "No matching guide") ||
      prior.escalated
    )
      return fallback();
    else if (prior.options?.length && top.score < 60) {
      // Keep the full list when the original library can disambiguate a
      // partial match. A shared noun is not enough to skip that decision.
      return fallback();
    }
    if (prior.kind !== "contact" || matches.length > 1) {
      // Keep all viable interpretations. Dropping a technician-only result
      // must never turn a runner-up for a different fault into a diagnosis.
      if (
        matches.some((candidate) => {
          const flow = selected(candidate);
          const first = flow?.nodes[flow.entry];
          return (
            !first || (first.type === "outcome" && first.status === "escalate")
          );
        })
      )
        return fallback();
    }
  }
  return guided(input, product, matches);
}

export async function sopAgentTurn(
  input: AgentTurnInput,
  signal?: AbortSignal,
  source?: Release,
): Promise<AgentTurnReply> {
  // Omitted context is never permission to open raw seed files in a server call.
  const local = localSopAgentTurn(
    input,
    source ?? { products: [], guides: [], packs: [] },
  );
  const card = local.uiAction;
  if (
    card.type !== "triage_card" ||
    !source?.settings ||
    requiresHandoff(input)
  )
    return local;
  try {
    const chat = unlockSetting("chat", source.settings.chat);
    if (!chat.enabled) return local;
    // MiniMax can rank equivalent choices only. No model-generated text, link,
    // parameter, or new ID can enter a procedure. Send no transcript or readings.
    const timeout = AbortSignal.timeout(4500);
    const { index } = await pickTopic(
      chat,
      redactSummary(input.text).slice(0, 600),
      card.candidates.map((c) => [c.title, c.reason].join(" ")),
      signal ? AbortSignal.any([signal, timeout]) : timeout,
    );
    const first = card.candidates[index];
    if (!first) return local;
    return {
      ...local,
      mode: "llm",
      uiAction: {
        ...card,
        candidates: [first, ...card.candidates.filter((c) => c !== first)],
      },
    };
  } catch {
    return local;
  }
}
