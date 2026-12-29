// Deterministic SOP matcher. The server supplies released public snapshots.
// A model may extract more search text, but only a matching guide supplies instructions.
import { localRank } from "./retrieval";
import { hazard, triage } from "./triage";
import { isHelpUrl } from "./collection";
import type { Context, Entry, Guide, Product, Reply, Turn } from "./types";

const normalize = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\bwi fi\b/g, "wifi")
    .replace(/\b(ros|sdk) 2\b/g, (_, prefix) => prefix + "2")
    .replace(/\bserial no\b/g, "serial number");
const phrase = (text: string, term: string) =>
  !!term && (" " + text + " ").includes(" " + term + " ");
const applies = (guide: Guide, product?: string) =>
  !guide.products.length || (!!product && guide.products.includes(product));

function released(guide: Guide) {
  // Also reject draft/internal records if an unprojected entry reaches the matcher.
  const entry = guide as Partial<Entry>;
  return (
    (entry.visibility === undefined || entry.visibility === "public") &&
    (entry.status === undefined || entry.status === "published")
  );
}

function project(g: Guide): Guide {
  const {
    id,
    version,
    title,
    products,
    summary,
    keywords,
    codes,
    steps,
    warning,
    mode,
    updatedAt,
  } = g;
  return {
    ...(g.id.startsWith("hc-") && isHelpUrl(g.citation)
      ? { citation: g.citation }
      : {}),
    id,
    version,
    title,
    products,
    summary,
    keywords,
    codes,
    steps,
    warning,
    mode,
    updatedAt,
  };
}

function parseModels(text: string, products: Product[]) {
  // Match longer aliases first, e.g. "A2 W" before "A2".
  const aliases = products
    .flatMap((p) =>
      [p.name, p.id, ...p.aliases].map((alias) => ({
        word: normalize(alias),
        id: p.id,
      })),
    )
    .filter((a) => a.word)
    .sort((a, b) => b.word.length - a.word.length);
  const ids = new Set<string>();
  let remaining = " " + text + " ";
  for (const { word, id } of aliases) {
    const match = " " + word + " ";
    if (!remaining.includes(match)) continue;
    if ((id === "l1" || id === "l2") && /\bgo2\b/.test(text)) continue;
    if (id === "r1" && /\br1 handheld remote\b/.test(text)) continue;
    if (
      /^[rl][12]$/.test(word) &&
      /\b(button|press|hold|key combination|key mapping|joystick)\b/.test(
        text,
      ) &&
      (word.startsWith("l") || ids.size || /\b(?:g1|go2|h2|a2|b2)\b/.test(text))
    )
      continue;
    ids.add(id);
    remaining = remaining.split(match).join(" ");
  }
  return { ids: [...ids], remaining: remaining.trim() };
}

// Named components are not error codes. An unrelated unknown code in
// the same sentence still blocks semantic fallback.
function unknownCode(text: string) {
  const stripped = text.replace(
    /\b(?:ros2|sdk2|pc[1-4]|dex[13]|d435i?|d455|led[1-4]|mid360|imu2lidar|4g|5g|urdf|sp[1-9]|usb[23]|orin nx)\b/g,
    " ",
  );
  return /\b(?:[a-z]+ *\d+\w*|(?:code|error) ?\d+|\d{3,})\b/.test(
    stripped.replace(/\bstep [1-9]\b/g, ""),
  );
}
// Only strip actual product aliases. An unknown explicit fault code must never
// be mapped to a similar-looking published procedure by a semantic search.
export function searchPhrase(text: string, products: Product[]) {
  const { remaining } = parseModels(normalize(text), products);

  return unknownCode(remaining) || /\berror code\b/.test(remaining)
    ? ""
    : remaining;
}

const stop = new Set(
  (
    "a an the of for to in on it how do does did can cannot cant i my me is are you " +
    "your we please with a and or what where why need want this that support help issue problem there " +
    "unitree show use using fix check get see find not isnt wont still has have was tell about its any"
  ).split(" "),
);
const synonyms: Record<string, string> = {
  log: "logs",
  upload: "upload",
  uploading: "upload",
  send: "upload",
  submit: "upload",
  robot: "device",
  sn: "serial",
  levels: "level",
  readings: "reading",
  motors: "motor",
  joints: "joint",
  cameras: "camera",
  apps: "app",
  application: "app",
  phone: "app",
  mobile: "app",
  pairing: "connect",
  connection: "connect",
  paired: "connect",
  connecting: "connect",
  disconnected: "connect",
  connections: "connect",
  connectivity: "connect",
  pair: "connect",
  offline: "connect",
  wireless: "wifi",
  network: "wifi",
  internet: "wifi",
  controller: "remote",
  batteries: "battery",
  percentage: "level",
  charge: "battery",
};
function tokens(text: string) {
  return new Set(
    normalize(text)
      .split(" ")
      .filter((w) => w && !stop.has(w))
      .map((w) => (Object.hasOwn(synonyms, w) ? synonyms[w] : w)),
  );
}

const weak = new Set([
  "device",
  "app",
  "status",
  "level",
  "upload",
  "number",
  "system",
  "error",
  "code",
]);
const fields = (guide: Guide) => [guide.title, ...guide.keywords];
const specific = new Set([
  "update",
  "upgrade",
  "downgrade",
  "flash",
  "install",
  "replace",
  "charging",
  "drain",
  "draining",
  "reset",
  "delete",
  "remove",
  "unlock",
  "price",
  "warranty",
  "shipping",
  "buy",
  "password",
  "download",
  "export",
  "broken",
]);

function score(text: string, words: Set<string>, guide: Guide) {
  // Shared nouns are not enough evidence for a different task. A guide about
  // reading a field, for example, is not a procedure for changing the field.
  const unfiltered = normalize(fields(guide).join(" "));
  // Connectivity alone is never a request for a remote firmware session.
  if (
    /\bota\b/.test(normalize(guide.title)) &&
    !/\b(ota|firmware|upgrade|update)\b/.test(text)
  )
    return 0;
  if ([...words].some((w) => specific.has(w) && !phrase(unfiltered, w)))
    return 0;
  if (
    /\b(?:cant|cannot|wont|doesnt|not|how to|how do i) charge\b/.test(text) &&
    !/\bcharge (?:the|a|my) battery\b/.test(unfiltered)
  )
    return 0;
  let best = 0;
  for (const field of fields(guide)) {
    const key = normalize(field);
    const terms = tokens(key);
    const overlap = [...terms].filter((w) => words.has(w));
    if (!overlap.length || overlap.every((w) => weak.has(w))) continue;
    const exact = key === text;
    const full = phrase(text, key);
    const matches = overlap.length;
    if (
      !exact &&
      !full &&
      matches === 1 &&
      ![
        "connect",
        "logs",
        "battery",
        "firmware",
        "wifi",
        "remote",
        "model",
      ].includes(overlap[0])
    )
      continue;
    const strength =
      (exact ? 20 : full ? 8 : 0) + 3 * matches + matches / terms.size;
    best = Math.max(best, strength);
  }
  return best;
}

function candidates(text: string, guides: Guide[]) {
  // An explicit code outranks wording. Never silently reinterpret an unknown code
  // as a request for a generic procedure for the same product.
  const codeText = text.replace(/\b([a-z]+) (\d{2,})\b/g, "$1$2");
  const coded = guides.filter((g) =>
    g.codes.some(
      (c) =>
        phrase(text, normalize(c)) ||
        phrase(codeText, normalize(c).replace(/ /g, "")),
    ),
  );
  if (coded.length) return coded;
  const sdkError = text.match(/\b(3102|3104|3203)\b/);
  if (
    sdkError &&
    /\bsdk2?\b/.test(text) &&
    !unknownCode(text.replace(sdkError[1], "").replace(/\berror code\b/g, ""))
  ) {
    return guides.filter(
      (g) =>
        g.id.startsWith("hc-") &&
        phrase(normalize(g.title), "sdk2 runtime error " + sdkError[1]),
    );
  }
  if (unknownCode(text)) return [];
  // Prefer the user's task over incidental mentions in service instructions.
  const byTitle = (pattern: RegExp) =>
    guides.filter((g) => pattern.test(normalize(g.title)));
  if (
    /\b(?:serial number|sn|s n|serial code|serial (?:label|sticker)|(?:id|identification) (?:sticker|label|plate))\b/.test(
      text,
    ) &&
    !/\b(?:replace|change|modify|update|invalid|mismatch|battery|charger|remote|joint|motor|camera)\b/.test(
      text,
    )
  ) {
    const serial = byTitle(/\bserial number\b/);
    const scoped = serial.filter((g) => g.products.length);
    if (serial.length) return scoped.length ? scoped : serial;
  }
  if (
    /\b(?:battery|bms)\b/.test(text) &&
    /\b(level|percentage|remaining|percent|soc)\b/.test(text) &&
    !/\b(?:fault|error|drain|fail|wrong|charge|low|drops)\b/.test(text)
  ) {
    const specific = byTitle(/battery (level|percentage)|remaining battery/);
    if (specific.length || !byTitle(/check battery status/).length)
      return specific;
  }
  if (
    /\b(device|robot|system) logs?\b/.test(text) &&
    !/\b(app|phone|application) logs?\b/.test(text) &&
    !/\b(download|delete|export|missing)\b/.test(text)
  ) {
    const exact = byTitle(/upload (?:device|robot) logs?/);
    if (exact.length) return exact;
  }

  const words = tokens(text);
  // Do not let an incidental "logs" keyword on an unrelated procedure
  // outrank the two log types when the customer has not specified which.
  if (
    words.has("logs") &&
    [...words].every((word) => ["logs", "upload", "collect"].includes(word))
  ) {
    const uploads = guides.filter((guide) => {
      const title = tokens(guide.title);
      return (
        title.has("logs") &&
        title.has("upload") &&
        (title.has("app") || title.has("device"))
      );
    });
    if (uploads.length) return uploads;
  }
  const ranked = guides
    .map((guide) => ({ guide, weight: score(text, words, guide) }))
    .filter((r) => r.weight > 0)
    .sort((a, b) => b.weight - a.weight);
  if (!ranked.length) return [];
  if (words.size >= 2 && !words.has("logs") && !words.has("connect")) {
    // A generic keyword such as "battery" is not a diagnosis.
    const onlyWeak = ranked.every(({ guide }) =>
      fields(guide).every((f) => {
        const common = [...tokens(f)].filter((t) => words.has(t));
        return (
          common.length < 2 &&
          !(
            common.length === 1 &&
            tokens(f).size > 1 &&
            phrase(text, normalize(f))
          )
        );
      }),
    );
    if (
      onlyWeak &&
      !ranked.some(({ guide }) => normalize(guide.title) === text)
    )
      return [];
  }

  // A single broad topic should remain ambiguous even when the titles differ
  // in length. A specific subtype must not fall back to its sibling.
  const logs = words.has("logs");
  const deviceLogs = /\b(device|robot|system) logs?\b/.test(text);
  const appLogs = /\b(app|phone|application) logs?\b/.test(text);
  const logTarget =
    words.has("device") && words.has("app")
      ? deviceLogs === appLogs
        ? ""
        : deviceLogs
          ? "device"
          : "app"
      : words.has("device")
        ? "device"
        : words.has("app")
          ? "app"
          : "";
  const channel = ["wifi", "remote", "app"].find((w) => words.has(w));
  return ranked
    .filter(({ guide, weight }) => {
      const terms = tokens(fields(guide).join(" "));
      if (logs && (!terms.has("logs") || (logTarget && !terms.has(logTarget))))
        return false;
      if (logs && logTarget) {
        // An app-log guide may mention a device (and vice versa) in the body.
        // Prefer the explicit log type in the title over incidental keywords.
        const title = tokens(guide.title);
        if (
          title.has("logs") &&
          title.has("device") !== title.has("app") &&
          !title.has(logTarget)
        )
          return false;
      }
      if (
        !logs &&
        words.has("connect") &&
        !words.has("battery") &&
        (!terms.has("connect") || (channel && !terms.has(channel)))
      )
        return false;
      if (deviceLogs && appLogs && terms.has("logs")) return true;
      return weight > ranked[0].weight - 1;
    })
    .map((r) => r.guide);
}

function topicChoices(query: string, guides: Guide[]) {
  const themes = [
    [/\b(camera|fpv|video)\b/, /\b(?:camera|fpv|video)\b/],
    [
      /\b(?:boot|startup|wont start|power on|turn on)\b/,
      /\b(?:startup|power on|starts|boot)\b/,
    ],
    [
      /\b(?:wifi|connect|connection|pairing)\b/,
      /\b(?:wifi|connect|connection|pairing)\b/,
    ],
    [/\b(?:motor|joint)\b/, /\b(?:motor|joint)\b/],
    [/\b(?:battery|bms)\b/, /\b(?:battery|bms)\b/],
  ];
  const theme = themes.find(([q]) => q.test(query));
  if (!theme) return [];
  return guides
    .filter(
      (g) => theme[1].test(normalize(g.title)) && !unsafe(normalize(g.title)),
    )
    .slice(0, 4)
    .map((g) => ({ label: g.title, value: g.title }));
}

export function relatedGuides(
  guide: Guide,
  product: string | undefined,
  guides: Guide[],
): Guide[] {
  const subject = tokens(fields(guide).join(" "));
  return guides
    .filter((g) => g.id !== guide.id && released(g) && applies(g, product))
    .map((g) => ({
      g,
      common: [...tokens(fields(g).join(" "))].filter(
        (w) => !weak.has(w) && subject.has(w),
      ).length,
    }))
    .filter((row) => row.common > 0)
    .sort((a, b) => b.common - a.common)
    .slice(0, 2)
    .map((row) => project(row.g));
}

const safety =
  /\b(smok\w*|overheat\w*|very hot|too hot|on fire|burn\w*|sparks?|swoll\w*|swelling|leaking|damage\w*|danger\w*|emergency|injur\w*|disassembl\w*|dismantl\w*|repair\w*|rewir\w*|calibrat\w*|take apart|bypass|disable safety|factory reset|uncontrolled|unexpected (?:movement|motion)|abnormal (?:movement|motion)|wont stop|cannot stop|cant stop|out of control|electric(?:al)? shock|electric(?:al)? leakage|short circuit\w*|running away|(?:mov(?:es|ing)|walk(?:s|ing)|run(?:s|ning)) (?:on its own|by itself)|fell over|has fallen)\b/;
function unsafe(text: string) {
  const service =
    /\b(?:warranty|cost|costs|price|request|time|take|long|period|duration|invoice|progress|carrier|shipping|tracking|coverage|charges|service|repair order)\b/.test(
      text,
    );
  return (
    hazard(text) ||
    safety.test(service ? text.replace(/\brepairs?\b/g, "") : text)
  );
}
const human =
  /\b(human|agent|real person|talk to a person|technician|representative|customer service|contact|technical support|talk to support|live support|phone number|whatsapp|wechat|tickets?|work orders?|support email|email support)\b/;
export function requiresHandoff(turn: Turn) {
  const text = normalize(turn.text);
  return turn.action === "contact" || human.test(text) || unsafe(text);
}

const choices: Record<string, string> = {
  "app-logs": "App logs",
  "device-logs": "Device logs",
  "app-connection": "Mobile app",
  "network-connection": "Wi-Fi",
  "controller-connection": "Controller",
};

function handoff(
  reason: string,
  message: string,
  product?: string,
  guideId?: string,
): Reply {
  return { kind: "contact", reason, message, context: { product, guideId } };
}

function answer(
  guide: Guide,
  product: string | undefined,
  guides: Guide[],
  step = 0,
): Reply {
  return {
    kind: guide.mode,
    message: guide.summary,
    guide: project(guide),
    context: { product, guideId: guide.id, version: guide.version, step },
    related: relatedGuides(guide, product, guides),
  };
}

function followUp(
  action: Turn["action"],
  context: Context,
  product: string | undefined,
  guides: Guide[],
): Reply {
  const guide = guides.find(
    (g) => g.id === context.guideId && applies(g, product),
  );
  const step = context.step ?? 0;
  if (
    !guide ||
    guide.version !== context.version ||
    context.product !== product ||
    !Number.isInteger(step) ||
    step < 0 ||
    step >= Math.max(guide.steps.length, 1)
  ) {
    return handoff(
      "Guide changed",
      "This guide or its applicable model has changed. Please ask again to check the latest guidance.",
      product,
    );
  }
  if (action === "solved") {
    return {
      kind: "solved",
      message:
        "Glad that helped. You can start another question whenever you need.",
      context: { product },
    };
  }
  if (action === "next" && step + 1 < guide.steps.length) {
    return answer(guide, product, guides, step + 1);
  }
  if (action === "help" && !context.clarification && guide.steps[step]) {
    const current = guide.steps[step];
    const result = answer(guide, product, guides, step);
    result.message = [current.body, current.check].filter(Boolean).join(" ");
    result.context.clarification = 1;
    return result;
  }
  return handoff(
    "Steps unsuccessful",
    "There are no further verified steps for this result. Please contact support for help.",
    product,
    guide.id,
  );
}

export function reply(
  turn: Turn & {
    askProduct?: boolean;
    focus?: { id: string; version: number; indices: number[] };
  },
  products: Product[],
  guides: Guide[],
): Reply {
  const context = turn.context ?? {};
  const text = normalize(turn.text || "");
  const active = products.filter((p) => p.active);
  const published = guides.filter(released);
  const { ids, remaining } = parseModels(text, products);
  const selected = turn.product || context.product;
  const model = active.find((p) => p.id === selected);
  const contact = (reason: string, message: string) => {
    const result = handoff(
      reason,
      message,
      model?.id ||
        (ids.length === 1
          ? active.find((p) => p.id === ids[0])?.id
          : undefined),
    );

    const prior =
      context.product === result.context.product ? context.triage : undefined;
    if (
      reason === "Safety concern" ||
      prior?.hot ||
      (prior && ["urgent", "cell", "shock"].includes(prior.phase))
    ) {
      result.context.triage =
        prior?.phase === "shock" ||
        prior?.phase === "urgent" ||
        prior?.phase === "cell" ||
        (prior?.hot && reason !== "Safety concern")
          ? prior
          : { phase: "urgent" };
      result.escalated = true;
    }
    return result;
  };
  const choosingModel =
    turn.action === "choose" && turn.choice?.startsWith("product:")
      ? turn.choice.slice(8)
      : "";
  const previous =
    !context.guideId && context.question && context.clarification
      ? normalize(context.question)
      : "";
  const modelResponse =
    !!choosingModel || (previous && ids.length === 1 && !remaining);
  const combined =
    modelResponse ||
    (previous &&
      /\b(?:voltage|overheat\w*|shock|very hot|too hot|leakage)\b/.test(
        previous,
      ))
      ? [previous, remaining].filter(Boolean).join(" ")
      : text;
  const risk = unsafe(combined);
  const target =
    choosingModel ||
    (modelResponse ? ids[0] : undefined) ||
    model?.id ||
    ids[0];
  const conflict =
    !choosingModel &&
    (ids.length > 1 ||
      (model && ids.length && !ids.includes(model.id) && !modelResponse));
  const named = published.filter(
    (g) => normalize(g.title) === text && (!target || applies(g, target)),
  );
  if (
    (!turn.action || turn.action === "choose") &&
    named.length === 1 &&
    (target || !named[0].products.length) &&
    !risk &&
    !context.triage &&
    named[0].id.startsWith("hc-") &&
    (!target || active.some((p) => p.id === target)) &&
    (!selected || model) &&
    (model?.id === target ||
      ids.every(
        (id) => named[0].products.includes(id) || !named[0].products.length,
      ))
  ) {
    return answer(named[0], target, published);
  }
  if (
    !turn.action &&
    target &&
    risk &&
    named.length === 1 &&
    named[0].id.startsWith("sop-") &&
    named[0].warning &&
    !named[0].steps.length &&
    named[0].mode === "answer" &&
    named[0].products.includes(target) &&
    /\b(?:leakage|electrical shock)\b/.test(text) &&
    !conflict &&
    active.some((p) => p.id === target)
  ) {
    const notice = named[0];
    return {
      kind: "contact",
      message: notice.summary,
      guide: project(notice),
      reason: "Safety concern",
      escalated: true,
      caseSummary: "Possible electrical shock",
      context: {
        product: target,
        triage: { phase: "shock" },
        guideId: notice.id,
        version: notice.version,
      },
    };
  }
  if (
    (turn.action === "contact" || human.test(text)) &&
    !/\b(?:shock|leakage|shocked)\b/.test(text)
  )
    return contact(
      risk ? "Safety concern" : "Requested support",
      risk
        ? "Keep clear of the robot. Contact technical support for a safety assessment."
        : "Use the available channels to reach technical support.",
    );
  if (
    !conflict &&
    (!target || active.some((p) => p.id === target)) &&
    (!selected || model || modelResponse)
  ) {
    const specialized = triage(
      turn,
      combined,
      target,
      active,
      published,
      risk,
      project,
    );
    if (specialized) return specialized;
    if (turn.context?.triage?.hot && !risk && turn.action === "solved")
      return {
        kind: "solved",
        message:
          "Please wait for service clearance before using the robot again.",
        context: { product: target, triage: context.triage },
      };
    // Exact titles may expose an already released, read-only safety notice.
    // Never use this rule for a procedure, a fuzzy match or an arbitrary warning.
    if (risk && target && !context.triage) {
      const notice = published.find(
        (g) =>
          g.id.startsWith("sop-") &&
          g.products.includes(target) &&
          g.warning &&
          normalize(g.title) === combined,
      );
      if (notice)
        return {
          kind: "contact",
          message: notice.summary,
          guide: { ...project(notice), steps: [], mode: "answer" },
          reason: "Safety concern",
          escalated: true,
          context: {
            product: target,
            triage: { phase: "urgent" },
            guideId: notice.id,
            version: notice.version,
          },
        };
    }
  }
  if (risk || turn.action === "contact" || human.test(text))
    return contact(
      "Safety concern",
      "This may need a safety assessment. Please keep clear and contact technical support. Do not try to reproduce the fault.",
    );
  let action = turn.action;
  if (!action && context.guideId) {
    if (
      /^(next|next step|what next|what do i do next|continue|done|yes|go on)$/.test(
        text,
      )
    )
      action = "next";
    if (/^(solved|resolved|fixed|it worked|that worked)$/.test(text))
      action = "solved";
    if (
      /^(no|not working|still not working|still not resolved|still unresolved|didnt work|it didnt work|failed)$/.test(
        text,
      )
    )
      action = "failed";
    if (/^(help|im stuck|stuck|need help)$/.test(text)) action = "help";
  }
  if (
    context.guideId &&
    !context.triage &&
    !turn.action &&
    !ids.length &&
    model?.id === context.product &&
    /^(?:what does that mean|can you explain|explain (?:it|that)|what should i check|what if that fails|i dont understand|more details|how can i tell|how do i know it worked)$/.test(
      text,
    )
  ) {
    const prior = published.find(
      (g) =>
        g.id === context.guideId &&
        g.version === context.version &&
        applies(g, model?.id),
    );
    if (prior && prior.steps.length)
      return followUp("help", context, model?.id, published);
    if (prior)
      return {
        ...answer(prior, model?.id, published),
        message: prior.warning || prior.summary,
      };
  }
  if (context.triage && action && action !== "choose")
    return contact(
      "Safety concern",
      "Please contact support for a service assessment before continuing.",
    );
  if (action && action !== "choose")
    return followUp(action, context, model?.id, published);

  const explicit =
    action === "choose" && turn.choice?.startsWith("product:")
      ? turn.choice.slice(8)
      : "";
  const titleSelection =
    action === "choose" &&
    turn.choice === turn.text &&
    published.some((g) => g.title === turn.text && applies(g, model?.id));
  const pending =
    context.guideId || titleSelection ? "" : normalize(context.question || "");
  const retry = context.guideId ? 0 : context.clarification || 0;
  const answeredModel =
    explicit || (retry && ids.length === 1 && !remaining ? ids[0] : "");
  const product = answeredModel || model?.id || ids[0];
  const question = [pending, remaining].filter(Boolean).join(" ").trim();
  if (
    (selected && !model && !answeredModel) ||
    (product && !active.some((p) => p.id === product))
  ) {
    return contact(
      "Model unavailable",
      "This product is unavailable. Select another model or contact technical support.",
    );
  }

  function ask(
    message: string,
    options: Reply["options"],
    currentProduct?: string,
  ): Reply {
    const noProgress =
      retry > 0 && !answeredModel && !ids.length && !turn.choice;
    if (noProgress && retry >= 2)
      return handoff(
        "Insufficient details",
        "I’m still missing details to match a guide. Please contact technical support.",
        currentProduct,
      );
    return {
      kind: "clarify",
      message,
      options,
      context: {
        product: currentProduct,
        question: question.slice(0, 500),
        clarification: noProgress ? retry + 1 : 1,
      },
    };
  }
  const modelChoices = (items: Product[]) =>
    items.map((p) => ({ label: p.name, value: "product:" + p.id }));
  if (
    !answeredModel &&
    (ids.length > 1 || (model && ids.length && !ids.includes(model.id)))
  ) {
    return ask(
      "I see different models. Which robot are you asking about?",
      modelChoices(
        active.filter((p) => p.id === model?.id || ids.includes(p.id)),
      ),
    );
  }
  if (
    !question ||
    /^(hi|hello|help|hey|support|my robot|i need help)$/.test(question)
  ) {
    return ask(
      "What would you like help with?",
      [
        "Upload device logs",
        "Fix a connection issue",
        "Check battery status",
      ].map((label) => ({
        label,
        value: label,
      })),
      product,
    );
  }

  const eligible = product
    ? published.filter((g) => applies(g, product))
    : published;
  const picked =
    action === "choose" && turn.choice?.startsWith("guide:")
      ? turn.choice.slice(6)
      : "";
  // A complete published title can itself contain numbers or component
  // names. Only prefer an exact match after safety and product checks.
  const exact = eligible.filter((guide) => {
    const title = normalize(guide.title);
    return title === question || (!pending && title === text);
  });
  const matches = picked
    ? candidates(pending, eligible).filter((g) => g.id === picked)
    : exact.length
      ? exact
      : candidates(question, eligible);
  if (!matches.length) {
    if (
      turn.askProduct &&
      !product &&
      eligible.some((g) => g.products.length)
    ) {
      return ask(
        "Which model are you using?",
        modelChoices(
          active.filter((p) => eligible.some((g) => applies(g, p.id))),
        ),
      );
    }
    // A server-side semantic suggestion is not evidence. Show only the title,
    // then re-run matching on the user's confirmed title, not the failed query.
    const suggested = eligible.find(
      (g) => (product || !g.products.length) && g.id === turn.suggestedGuide,
    );
    if (suggested && !turn.action) {
      const title = suggested.title;
      return {
        kind: "clarify",
        message: `Did you mean “${title}”?`,
        options: [{ label: title, value: title }],
        context: { product },
      };
    }
    if (
      product &&
      !picked &&
      searchPhrase(question, products) &&
      eligible.length &&
      !/\b(?:preview|private|internal|staff|warranty|replace|replacement|repair|upgrade|download|charge|charging|delete|password|remove|unlock|reset|export)\b/.test(
        question,
      )
    ) {
      const near = localRank(question, eligible);
      const top = near[0];
      const relevant = near
        .filter(
          (r) =>
            r.score > 0.42 && r.overlap >= 2 && r.score >= top.score - 0.12,
        )
        .slice(0, 3);
      if (relevant.length && !turn.action) {
        return {
          kind: "clarify",
          message:
            relevant.length === 1
              ? "Does this guide describe your question?"
              : "Which of these best describes what you see?",
          options: relevant.map(({ guide }) => ({
            label: guide.title,
            value: guide.title,
          })),
          context: { product },
        };
      }
      const options = topicChoices(question, eligible);
      if (options.length >= 2 && !turn.action)
        return ask(
          "Which of these best describes the issue?",
          options,
          product,
        );
    }
    return handoff(
      "No matching guide",
      "I couldn’t verify an applicable guide for this question. Please contact technical support.",
      product,
    );
  }
  if (!product && matches.some((g) => g.products.length)) {
    const models = active.filter((p) => matches.some((g) => applies(g, p.id)));
    if (!models.length)
      return handoff(
        "Model unavailable",
        "Please contact technical support to confirm the model.",
        product,
      );
    return ask("Which model are you using?", modelChoices(models));
  }
  if (
    matches.length > 1 &&
    matches.every((g) => /logs?$/i.test(g.title)) &&
    matches.some((g) => /upload app logs/i.test(g.title)) &&
    matches.some((g) => /upload device logs/i.test(g.title))
  ) {
    return ask(
      "Which logs do you want to upload?",
      ["App", "Device"].map((label) => ({
        label: label + " logs",
        value:
          "guide:" +
          matches.find((g) =>
            g.title
              .toLowerCase()
              .includes("upload " + label.toLowerCase() + " logs"),
          )!.id,
      })),
      product,
    );
  }
  if (matches.length > 1) {
    const prompt = matches.every((g) => g.id.endsWith("-logs"))
      ? "Which logs do you want to upload?"
      : matches.every((g) => g.id.endsWith("-connection"))
        ? "Which connection is affected?"
        : "Which guide fits your issue?";
    return ask(
      prompt,
      matches.slice(0, 6).map((g) => ({
        label: Object.hasOwn(choices, g.id) ? choices[g.id] : g.title,
        value: "guide:" + g.id,
      })),
      product,
    );
  }
  const result = answer(matches[0], product, published);
  const plan = turn.focus;
  if (
    plan &&
    plan.id === matches[0].id &&
    plan.version === matches[0].version &&
    result.kind === "answer" &&
    !matches[0].warning
  ) {
    const selected = result.message
      .split(/(?<=[.?!])\s+(?=[A-Z])/)
      .filter((_, i) => plan.indices.includes(i));
    if (selected.length) result.message = selected.join(" ");
  }
  if (
    result.kind === "steps" &&
    /\b(success\w*|succeed\w*|how do i know|did it work|what does|how can i tell)\b/.test(
      question,
    )
  )
    result.kind = "answer";
  return result;
}
