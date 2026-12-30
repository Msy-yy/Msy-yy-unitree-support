import type {
  AgentTurnInput,
  AgentTurnReply,
  AgentUiAction,
} from "../types";
import {
  detectSopProduct,
  hasStandingIntent,
  rankSopFlows,
} from "../sop-index";
import type { RankedSopFlow } from "../sop-index";
import { active } from "./model-config";
import { structured } from "./model-client";
import { loadWorkspace, modelAccess } from "./workspace";

const DANGER_PATTERN =
  /冒烟|起火|着火|燃烧|触电|电击|鼓包|电池膨胀|爆炸|焦糊|烧焦|\bsmok(?:e|es|ing|y)?\b|\bon fire\b|\bflames?\b|\bburning\b|\b(?:electric(?:al)? shock|electrocution|electrocuted)\b|\b(?:swollen|swelling|bulging|bulged|puffy)\b|\bexplod(?:e|ed|ing|ion)\b/i;
const CONTEXT_QUESTION_PATTERN =
  /这一步|当前步骤|当前这个|这个步骤|上述|上面|这里|\b(?:this|that|current|above)\s+(?:step|one|part|cable|wire|connector|port|interface|button)\b/i;
const STEP_DETAIL_PATTERN =
  /在哪|哪里|怎么找|怎么接|如何接|什么意思|是什么|怎么操作|如何操作|\bwhere\s+(?:is|are|can)\b|\bwhat\s+(?:is|are|does|do)\b|\bwhich\s+(?:one|port|cable|wire|connector|button)\b|\bhow\s+(?:do|can)\s+i\s+(?:find|connect|locate|identify)\b/i;
const NEW_SYMPTOM_PATTERN =
  /站不起来|无法站立|不能站立|过热|发烫|冒烟|起火|触电|鼓包|失联|断连|报错|故障|错误码|\b(?:won't|can't|cannot|unable)\b|\boverheat\w*\b|\bsmok\w*\b|\bon fire\b|\berror\s*\d+\b|\bdisconnect\w*\b/i;

const AGENT_INSTRUCTION = `You are the Unitree SOP orchestration agent. Reply in the same language as the latest user message, naturally and concisely.
Select UI actions only from the supplied SOP candidate pool. Use launch_flow for one highly specific match. Use triage_card with 2-4 candidates for broad symptoms with several plausible causes, and give each candidate a distinct reason based on its supplied metadata.
When activeSop is present and the user asks about the current step's terminology, location, or operation, answer using only currentNodeTitle/currentNodeBody and non-invasive general terminology; return uiAction type none so the current flow remains untouched. If the requested detail is absent, say so rather than guessing. A genuinely new symptom may select a new flow.
Never invent repair parameters, voltage thresholds, pinouts, disassembly instructions, or safety bypasses. For smoke, fire, electric shock, battery swelling, or similar immediate danger, tell the user to stop use, move away, and disconnect power only if safe, then return escalate_contact.
Return {"message":string,"uiAction":{"type":"none"}} or {"type":"launch_flow","packId":string,"flowId":string} or {"type":"triage_card","prompt":string,"candidates":[{"packId":string,"flowId":string,"reason":string}]} or {"type":"escalate_contact","reason":string}.`;

function chinese(input: AgentTurnInput) {
  return /[\u3400-\u9fff]/.test(input.text);
}

function productFor(input: AgentTurnInput, fallback?: string) {
  return (
    detectSopProduct(input.text, input.product) ??
    detectSopProduct(input.activeSop?.packId) ??
    fallback
  );
}

function dangerReply(input: AgentTurnInput): AgentTurnReply | undefined {
  if (!DANGER_PATTERN.test(input.text)) return undefined;
  const isChinese = chinese(input);
  const reason = isChinese
    ? "检测到可能的冒烟、起火、触电或电池异常风险，需要立即停止自助排查并联系支持。"
    : "A possible smoke, fire, electric shock, or battery hazard requires stopping self-guided troubleshooting and contacting support.";
  return {
    message: isChinese
      ? "这可能存在人身安全隐患。请立即停止使用并远离设备；只有在确保自身安全的情况下才切断电源，不要触摸、充电或继续操作。请尽快联系 Unitree 支持；如有紧迫危险，请联系当地紧急服务。"
      : "This may be an immediate safety hazard. Stop using the robot and move away. Disconnect power only if it is safe to do so; do not touch, charge, or continue operating it. Contact Unitree support promptly, or local emergency services if there is immediate danger.",
    product: productFor(input),
    uiAction: { type: "escalate_contact", reason },
    mode: "local",
  };
}

function isStepFollowUp(input: AgentTurnInput) {
  if (!input.activeSop) return false;
  if (CONTEXT_QUESTION_PATTERN.test(input.text)) return true;
  return (
    STEP_DETAIL_PATTERN.test(input.text) &&
    !NEW_SYMPTOM_PATTERN.test(input.text)
  );
}

function stepFollowUpReply(input: AgentTurnInput): AgentTurnReply {
  const activeSop = input.activeSop!;
  const isChinese = chinese(input);
  const body = activeSop.currentNodeBody?.trim().slice(0, 1800);
  const message = isChinese
    ? `我会保留当前排查进度。你正在查看「${activeSop.currentNodeTitle}」。${
        body
          ? `当前步骤的原文说明如下：\n\n${body}\n\n如果说明中没有标注你询问的具体位置或细节，我无法进一步确认，请不要猜测或拆机。`
          : "当前上下文没有更多细节，请按卡片中的说明操作；不要猜测接口位置或拆机。"
      }`
    : `I’ll keep your current troubleshooting progress. You are on “${activeSop.currentNodeTitle}”. ${
        body
          ? `The current step says:\n\n${body}\n\nIf it does not identify the requested location or detail, I can’t confirm it; please do not guess or disassemble the robot.`
          : "No additional detail is available in this context. Follow the on-screen instructions and do not guess connector locations or disassemble the robot."
      }`;
  return {
    message,
    product: productFor(input),
    uiAction: { type: "none" },
    mode: "local",
  };
}

function triageAction(
  candidates: RankedSopFlow[],
  prompt: string,
): AgentUiAction {
  return {
    type: "triage_card",
    packId: candidates[0].packId,
    prompt,
    candidates: candidates.map((candidate) => ({
      packId: candidate.packId,
      flowId: candidate.flowId,
      title: candidate.title,
      category: candidate.category,
      reason: candidate.reason,
    })),
  };
}

function launchReply(
  input: AgentTurnInput,
  candidate: RankedSopFlow,
): AgentTurnReply {
  const isChinese = chinese(input);
  return {
    message: isChinese
      ? `已为你匹配「${candidate.title}」。${candidate.reason} 可以在下方直接开始引导排查。`
      : `I found “${candidate.title}”. ${candidate.reason} You can start the guided procedure below.`,
    product: productFor(input, candidate.packId),
    uiAction: {
      type: "launch_flow",
      packId: candidate.packId,
      flowId: candidate.flowId,
      reason: candidate.reason,
    },
    mode: "local",
  };
}

export function localSopAgentTurn(input: AgentTurnInput): AgentTurnReply {
  const danger = dangerReply(input);
  if (danger) return danger;
  if (isStepFollowUp(input)) return stepFollowUpReply(input);

  const isChinese = chinese(input);
  const product = productFor(input);
  const ranked = rankSopFlows(input.text, input.product, 8);
  const top = ranked[0];
  if (!top || top.score < 4) {
    if (!product) {
      return {
        message: isChinese
          ? "请先选择或告诉我机型（A2、G1、H2 或 R1），再描述具体故障或错误码，我会匹配对应的引导流程。"
          : "Please select or name your model (A2, G1, H2, or R1), then describe the symptom or error code so I can find the right guided procedure.",
        uiAction: { type: "none" },
        mode: "local",
      };
    }
    const reason = isChinese
      ? "当前 SOP 索引中没有足够可靠的匹配，需要支持人员进一步确认。"
      : "The current SOP index has no sufficiently reliable match, so support should confirm the next step.";
    return {
      message: isChinese
        ? "暂时没有找到足够可靠的对应流程。请补充机型、具体现象和错误码，或联系 Unitree 支持进一步确认。"
        : "I couldn’t find a reliable matching procedure. Add the model, exact symptoms, and any error code, or contact Unitree support for confirmation.",
      product,
      uiAction: { type: "escalate_contact", reason },
      mode: "local",
    };
  }

  if (hasStandingIntent(input.text) && top.packId === "a2") {
    const candidates = ranked.slice(0, 3);
    return {
      message: isChinese
        ? "无法站立可能由急停、腿部电机组件失联或整机电机失联等不同原因引起。请先选择最符合现场现象的检查流程，不要反复尝试强制站立。"
        : "Being unable to stand can have different causes, including emergency stop, leg motor assembly communication loss, or whole-body motor communication loss. Choose the check that best matches what you observe instead of repeatedly forcing the robot to stand.",
      product: "a2",
      uiAction: triageAction(
        candidates,
        isChinese
          ? "根据伴随现象选择一个检查流程："
          : "Choose a check based on the accompanying symptoms:",
      ),
      mode: "local",
    };
  }

  const codes = input.text.match(/(?<![a-z0-9])\d{3}(?![a-z0-9])/gi) ?? [];
  const exactCode = codes.some((code) =>
    [top.flowId, top.title, ...top.triggers].some((value) =>
      value.toLowerCase().includes(code.toLowerCase()),
    ),
  );
  const clearSingle =
    exactCode ||
    (top.score >= 45 && top.score - (ranked[1]?.score ?? 0) >= 18);
  const relevant = ranked
    .filter(
      (candidate, index) =>
        candidate.score >= 4 &&
        (index === 0 || candidate.score >= top.score * 0.2),
    )
    .slice(0, 4);
  if (clearSingle || (relevant.length === 1 && top.score >= 20))
    return launchReply(input, top);

  if (relevant.length >= 2) {
    return {
      message: isChinese
        ? "这个描述可能对应多个检查方向。我列出了最相关的流程及区分依据，请选择最符合实际现象的一项。"
        : "This description can point to several checks. Here are the most relevant procedures and how they differ; choose the one that best matches what you observe.",
      product: productFor(input, top.packId),
      uiAction: triageAction(
        relevant,
        isChinese ? "选择一个相关检查流程：" : "Choose a relevant check:",
      ),
      mode: "local",
    };
  }
  return launchReply(input, top);
}

function modelCandidates(ranked: RankedSopFlow[]) {
  return ranked.map(
    ({
      packId,
      flowId,
      type,
      category,
      title,
      triggers,
      nodeTitles,
      reason,
    }) => ({
      packId,
      flowId,
      type,
      category,
      title,
      triggers,
      nodeTitles,
      reason,
    }),
  );
}

export async function sopAgentTurn(
  input: AgentTurnInput,
  signal?: AbortSignal,
): Promise<AgentTurnReply> {
  const danger = dangerReply(input);
  if (danger) return danger;

  const workspace = await loadWorkspace();
  const settings = modelAccess(workspace.settings);
  if (active(settings.chat)) {
    try {
      const ranked = rankSopFlows(input.text, input.product, 8);
      const decision = await structured(
        settings.chat,
        "agent",
        AGENT_INSTRUCTION,
        JSON.stringify({
          latestUserMessage: input.text,
          product: productFor(input),
          activeSop: input.activeSop,
          history: input.history?.slice(-12) ?? [],
          candidates: modelCandidates(ranked),
        }),
        undefined,
        signal,
      );
      const action = decision.uiAction;
      if (isStepFollowUp(input) && action.type !== "none")
        throw new Error("The model attempted to reset an active SOP.");

      let uiAction: AgentUiAction;
      if (action.type === "launch_flow") {
        const candidate = ranked.find(
          (entry) =>
            entry.packId === action.packId && entry.flowId === action.flowId,
        );
        if (!candidate) throw new Error("Unknown SOP flow returned by model.");
        uiAction = {
          type: "launch_flow",
          packId: candidate.packId,
          flowId: candidate.flowId,
          reason: candidate.reason,
        };
      } else if (action.type === "triage_card") {
        const seen = new Set<string>();
        const candidates = action.candidates.map((selected) => {
          const key = `${selected.packId}/${selected.flowId}`;
          const candidate = ranked.find(
            (entry) =>
              entry.packId === selected.packId &&
              entry.flowId === selected.flowId,
          );
          if (!candidate || seen.has(key))
            throw new Error("Invalid SOP candidate returned by model.");
          seen.add(key);
          return {
            packId: candidate.packId,
            flowId: candidate.flowId,
            title: candidate.title,
            category: candidate.category,
            reason: selected.reason,
          };
        });
        uiAction = {
          type: "triage_card",
          packId: candidates[0].packId,
          prompt: action.prompt,
          candidates,
        };
      } else {
        uiAction = action;
      }
      return {
        message: decision.message,
        product: productFor(
          input,
          uiAction.type === "launch_flow" || uiAction.type === "triage_card"
            ? uiAction.packId
            : undefined,
        ),
        uiAction,
        mode: "llm",
      };
    } catch {
      // Timeouts, upstream errors, invalid JSON, and invalid IDs share the tested local path.
    }
  }
  return localSopAgentTurn(input);
}
