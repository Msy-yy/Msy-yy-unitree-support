import { decision, explainRow, rowFor } from "./alternatives";
import { routeTopic } from "./topic-router";
// Deterministic SOP matcher. The server supplies released public snapshots.
// A model may extract more search text, but only a matching guide supplies instructions.
import { componentAdvice } from "./advice";
import { localizeRisk } from "./risk-terms";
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
    .replace(/\bwheres\b/g, "where is")
    .replace(/\bwi fi\b/g, "wifi")
    .replace(/\b(ros|sdk) 2\b/g, (_, prefix) => prefix + "2")
    .replace(/\bmid 360(s?)\b/g, "mid360$1")
    .replace(
      /\b(?:first|second|third) (?:connection )?(step|battery)\b/g,
      (match, noun) =>
        noun +
        " " +
        (match.startsWith("first")
          ? "1"
          : match.startsWith("second")
            ? "2"
            : "3"),
    )
    .replace(
      /\bstep (one|two|three)\b/g,
      (_, n) => "step " + (n === "one" ? "1" : n === "two" ? "2" : "3"),
    )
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
    ...(g.figures?.length ? { figures: g.figures } : {}),
    ...(g.quality ? { quality: g.quality } : {}),
    ...(g.reference ? { reference: g.reference } : {}),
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

// The same immutable guide objects are reused during one lookup. Only cache
// their normalized published title, never a customer's free-form question.
const titles = new WeakMap<Guide, { source: string; value: string }>();
function titleKey(g: Guide) {
  const saved = titles.get(g);
  if (saved?.source === g.title) return saved.value;
  const value = normalize(g.title);
  titles.set(g, { source: g.title, value });
  return value;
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
  if (/\b0x[0-9a-f]+\b/.test(text)) return true;
  if (/\b(?:code|error|fault|alarm|warning) (?:is )?\d+\b/.test(text))
    return true;
  const stripped = text
    .replace(
      /\b(?:ros2|sdk2|pc[1-4]|dex[13](?: 1)?|d435i?|d455|led[1-4]|mid360s?|imu2lidar|4g|5g|urdf|sp[1-9]|usb[23]|orin nx)\b/g,
      " ",
    )
    .replace(/\bstep [1-9](?: of [1-9])?\b/g, " ")
    .replace(/\b(?:motor|joint)(?: no| number| id)? \d{1,2}\b/g, " ")
    .replace(
      /\b(?:but|while) \d{1,2} (?=(?:still )?(?:works|online|responds)\b)/g,
      " ",
    )
    .replace(/\bbattery [12]\b/g, " ")
    .replace(/\b\d{1,2} dof\b|\b\d+ ?(?:mbps|gbps)\b/g, " ");
  return /\b(?:[a-z]+ *\d+\w*|\d{3,})\b/.test(stripped);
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
    /\bota\b/.test(titleKey(guide)) &&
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

// Explicit issue details outrank incidental words in another guide's keywords.
// Match the published titles within the current model scope. Keep all compatible
// subtypes when the customer has not yet identified a particular one.
function issueMatches(text: string, guides: Guide[]) {
  if (
    /\b(?:logs?|replace\w*|unlock|download|password|remove|delete|buy|price|warranty|export|install\w*|reset)\b/.test(
      text,
    )
  )
    return;
  const titles = guides.map((guide) => ({
    guide,
    title: titleKey(guide),
  }));
  const find = (...terms: RegExp[]) =>
    titles
      .filter(({ title }) => terms.every((term) => term.test(title)))
      .map(({ guide }) => guide);
  // A customer may describe a successful stage before naming the failure.
  const step =
    text.match(
      /\b(?:fail(?:s|ed|ing)?|stuck|stop(?:ped|s)?|hangs?|times? out) (?:on |at |during )?step ([123])\b/,
    ) ??
    text.match(/\bstep ([123]) (?:is |has )?(?:fail\w*|stuck|timed out)\b/) ??
    text.match(/\bstep ([123])\b/);
  if (
    step &&
    /\b(?:wifi|ap|access point|hotspot|public network|connection|connect|setup)\b/.test(
      text,
    )
  ) {
    const stage = new RegExp("\\bstep " + step[1] + "\\b");
    const phase = titles.filter(
      ({ guide, title }) =>
        stage.test(title) ||
        guide.keywords.some((word) => stage.test(normalize(word))),
    );
    const channel = /\bpublic network\b/.test(text)
      ? /\b(?:public network|network access|connection mode)\b/
      : /\b(?:ap|access point|hotspot)\b/.test(text)
        ? /\bap\b/
        : /\bwifi\b/.test(text)
          ? /\bwifi\b/
          : /\b(?:wifi|ap|public network|network access|connection mode)\b/;
    const compatible = phase.filter(({ title }) => channel.test(title));
    const explicit = compatible.filter(({ title }) => stage.test(title));
    return (explicit.length ? explicit : compatible).map(({ guide }) => guide);
  }
  if (
    /\burdf\b/.test(text) &&
    /\b(?:pick|select|choose|version|which|machine type)\b/.test(text) &&
    !/\b(?:backpack|camera|depth|hand)\b/.test(text)
  )
    return find(/\burdf\b/, /\b(?:machine type|version|select|choosing)\b/);
  if (
    /\b(?:software|firmware)\b/.test(text) &&
    /\b(?:update|upgrade)\b/.test(text) &&
    !/\b(?:motor|battery|controller|remote|camera|lidar|dock|hand|pc\d)\b/.test(
      text,
    )
  ) {
    const updates = find(/^updating \w+ (?:software|firmware)$/);
    if (updates.length) return updates;
  }
  if (/\b(?:update|upgrade|firmware|flash|downgrade)\b/.test(text)) return;
  if (
    /\b(?:powered on|power (?:light|indicator)|has power|getting power)\b/.test(
      text,
    ) &&
    /\b(?:tell|know|indicator|light|whether|check)\b/.test(text)
  ) {
    const indicators = guides.filter((g) =>
      fields(g).some((field) =>
        /\bpower (?:light|indicator)\b/.test(normalize(field)),
      ),
    );
    if (indicators.length) return indicators;
  }
  if (
    /\bbattery\b/.test(text) &&
    /\b(?:not|wont|cannot|cant|doesnt|stopped) charg\w*\b/.test(text) &&
    !/\b(?:remote|controller|pad|dock)\b/.test(text)
  ) {
    if (/\b(?:says|reads|indicates|shows|already) full\b/.test(text))
      return find(/\bcharger\b/, /\bfull\b/);
    if (
      /\b(?:flashes|blinks|flashing|blinking)\b/.test(text) &&
      /\bred\b/.test(text)
    )
      return find(/\bbattery\b/, /\bred\b/);
    return [];
  }
  if (
    /\b(?:bound|registered|linked|paired)\b/.test(text) &&
    /\b(?:previous owner|another|somebody else|someone else|other account|different account)\b/.test(
      text,
    )
  )
    return find(/\bbound\b/, /\baccount\b/);
  if (
    /\b(?:camera|cameras|fpv)\b/.test(text) &&
    /\b(?:black|blank|no (?:picture|feed|image|video)|no (?:camera|video) (?:feed|stream))\b/.test(
      text,
    ) &&
    !/\b(?:usb|ros2?|depth image|teleoperate|sdk|fisheye)\b/.test(text)
  ) {
    const streams = find(
      /\b(?:camera|fpv|video)\b/,
      /\b(?:no|missing|unavailable)\b/,
      /\b(?:stream|feed|image)\b/,
    );
    const cameras = streams.filter((g) => /\bcamera\b/.test(titleKey(g)));
    if (cameras.length && /\b(?:binocular|head|depth)\b/.test(text))
      return cameras;
    if (streams.length) return streams;
  }
  if (
    /\bhead\b/.test(text) &&
    /\b(?:faces?|facing|point\w*|turn\w*|tilt\w*)\b/.test(text) &&
    /\b(?:boot|startup|start up|power on)\b/.test(text)
  )
    return find(
      /\bhead\b/,
      /\b(?:face|forward|angle)\b/,
      /\b(?:boot|startup)\b/,
    );
  if (/\b(?:dex3|finger\w*|hand)\b/.test(text)) {
    if (
      /\b(?:pressure|tactile)\b/.test(text) &&
      /\b(?:stuck|missing|frozen|zero|cant|cannot|no|unchanged|change)\b/.test(
        text,
      )
    )
      return find(/\b(?:pressure|tactile)\b/, /\b(?:missing|change|stuck)\b/);
    if (
      /\bfingers?\b/.test(text) &&
      /\b(?:collid\w*|collision|(?:hit|knock|bump)\w* (?:into )?(?:one another|each other))\b/.test(
        text,
      )
    )
      return find(/\bfingers?\b/, /\bcollid\w*\b/);
  }
  if (/\b(?:ethernet|rj45)\b/.test(text) && /\b\d+ ?mbps\b/.test(text)) {
    const speed = text.match(/\b(\d+) ?mbps\b/)![1];
    return find(/\bethernet\b/, new RegExp("\\b" + speed + " ?mbps\\b"));
  }
  if (
    /\b(?:usb c|type c)\b/.test(text) &&
    /\b(?:hdmi|monitor|display(?:port)?)\b/.test(text)
  )
    return find(/\b(?:type c|usb c)\b/, /\b(?:overview|display|monitor)\b/);
  if (/\b(?:battery 2|second pack)\b/.test(text) && /\bred\b/.test(text))
    return find(/\bbattery 2\b/, /\bred\b/);
  if (
    /\b(?:lidar|radar|point cloud)\b/.test(text) &&
    /\b(?:ghost\w*|trailing)\b/.test(text)
  )
    return find(/\b(?:radar|lidar)\b/, /\b(?:ghost\w*|trailing)\b/);
  if (/\bmid360\b/.test(text) && /\bmid360s\b/.test(text))
    return find(/\bmid360\b/, /\bmid360s\b/);
  if (
    /\b4g\b/.test(text) &&
    !/\b(?:charge\w*|data|balance|payment)\b/.test(text)
  )
    return find(/\b4g\b/, /\b(?:use|using|connection|connect)\b/);
  if (
    /\b(?:veer\w*|drift\w*)\b/.test(text) &&
    /\b(?:walk\w*|straight|gait)\b/.test(text)
  )
    return find(/\b(?:walk\w*|gait)\b/, /\b(?:drift\w*|veer\w*)\b/);
  if (
    /\b(?:remote|controller)\b/.test(text) &&
    /\b(?:not|wont|cannot|cant|doesnt|stopped) charg\w*\b/.test(text)
  )
    return find(
      /\b(?:remote|controller)\b/,
      /\bcharg\w*\b/,
      /\b(?:fault\w*|not|fails)\b/,
    );
  if (
    /\b(?:timeout|time[ds]? out|offline|disconnect\w*|lost|loss|los\w* communication)\b/.test(
      text,
    ) &&
    /\b(?:motors?|joints?|communication|connection)\b/.test(text) &&
    !/\b(?:debug|command|battery|wifi|ethernet|usb|app logs)\b/.test(text)
  ) {
    const loss =
      /\b(?:communication|connection|disconnect\w*|offline|timeout|time[ds]? out)\b/;
    const part = text.match(/\b(arm|leg|hip|waist|lumbar|head)\b/)?.[1];
    const numbers = [
      ...text.matchAll(
        /\b(?:motor|joint|but|while)(?: id| no| number)? (\d{1,2})\b/g,
      ),
    ].map((m) => m[1]);
    if (numbers.length > 1) {
      const precise = find(
        loss,
        ...numbers.map((n) => new RegExp("\\bmotor " + n + "\\b")),
      );
      if (precise.length) return precise;
    }
    if (part) {
      const region =
        part === "waist" || part === "lumbar"
          ? /\b(?:waist|lumbar)\b/
          : new RegExp("\\b" + part + "\\b");
      const limb = find(loss, region);
      if (limb.length && !["arm", "leg"].includes(part)) return limb;
      if (limb.length) {
        const all = /\b(?:whole|entire|every|all)\b/;
        const whole = all.test(text);
        const single = /\b(?:one|single) (?:\w+ )?motor\b/.test(text);
        const scale = limb.filter((g) => all.test(titleKey(g)) === whole);
        if ((whole || single) && scale.length) return scale;
        return limb;
      }
    }
    if (
      /\b(?:motors?|joints?)\b/.test(text) &&
      /\b(?:pc|timeout|time[ds]? out)\b/.test(text)
    ) {
      const general = find(
        /\bmotor\b/,
        /\b(?:times? out|timed out|timeout)\b/,
      ).filter(
        (g) =>
          !/\b(?:arm|leg|thigh|debug|command|single|hip|head|waist)\b/.test(
            titleKey(g),
          ),
      );
      if (general.length) return general;
    }
  }
}

// Normalization turns XQ-103 into "xq 103". Only accept a plain number
// on its own or after a recognized error label. A second code or a physical
// unit makes that interpretation unsafe, even for a registered number.
function explicitNumber(text: string, number: string) {
  const tokens = text.split(" ");
  const index = tokens.indexOf(number);
  if (index < 0) return false;
  if (
    index > 0 &&
    !/^(?:code|codes|err|error|errors|alarm|fault|warning|failed|number|no|is|got|shows?|says?|reads?|reports?|displays?|see|sdk2?)$/.test(
      tokens[index - 1],
    )
  )
    return false;
  if (
    /^(?:v|mv|volts?|watts?|w|a|ma|amps?|c|f|degrees?|hz|rpm|mbps|kbps|percent|ms|seconds?|minutes?|mm|cm|kg|nm|times|motors?|joints?|[0-9]+)$/.test(
      tokens[index + 1] || "",
    )
  )
    return false;
  const other = tokens.filter((_, i) => i !== index).join(" ");
  return !unknownCode(other);
}

function candidates(text: string, guides: Guide[]) {
  // An explicit code outranks wording. Never silently reinterpret an unknown code
  // as a request for a generic procedure for the same product.
  const codeText = text.replace(/\b([a-z]+) (\d{2,})\b/g, "$1$2");
  const coded = guides.filter((g) =>
    g.codes.some((c) => {
      const code = normalize(c);
      if (!code) return false;
      if (/^\d+$/.test(code)) return explicitNumber(text, code);
      for (const form of new Set([code, code.replace(/ /g, "")])) {
        if (phrase(text, form))
          return !unknownCode(
            (" " + text + " ").replace(" " + form + " ", " ").trim(),
          );
      }
      return (
        phrase(codeText, code.replace(/ /g, "")) &&
        !unknownCode(codeText.replace(code.replace(/ /g, ""), ""))
      );
    }),
  );
  if (coded.length) return coded;
  const sdkError = text.match(/\b(3102|3104|3203)\b/);
  if (sdkError && /\bsdk2?\b/.test(text) && explicitNumber(text, sdkError[1])) {
    return guides.filter(
      (g) =>
        g.id.startsWith("hc-") &&
        phrase(titleKey(g), "sdk2 runtime error " + sdkError[1]),
    );
  }
  if (unknownCode(text)) return [];
  const specificIssue = issueMatches(text, guides);
  if (specificIssue) return specificIssue;
  // Prefer the user's task over incidental mentions in service instructions.
  const byTitle = (pattern: RegExp) =>
    guides.filter((g) => pattern.test(titleKey(g)));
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
    if (onlyWeak && !ranked.some(({ guide }) => titleKey(guide) === text))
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
    .filter((g) => theme[1].test(titleKey(g)) && !unsafe(titleKey(g)))
    .slice(0, 4)
    .map((g) => ({ label: g.title, value: g.title }));
}

// These symptoms do not identify a fault. Offer only observations in
// same-model published guides. Selecting a title rechecks the live release.
function clarifySymptom(query: string, guides: Guide[]) {
  if (
    unknownCode(query) ||
    /\b(?:logs?|update|unlock|replace|remove|reset|install|password|download|export)\b/.test(
      query,
    )
  )
    return;
  let prompt: string;
  let topics: RegExp[];
  if (
    /\bbattery\b/.test(query) &&
    /\bcharg\w*\b/.test(query) &&
    !/\b(?:pad|dock|remote|controller)\b/.test(query)
  ) {
    prompt =
      "What do the charger and battery lights show? Choose a matching symptom or describe the lights you saw.";
    topics = [
      /\bcharger\b.*\bfull\b/,
      /\bbattery\b.*\b(?:indicator|flashes|light|alarm)\b/,
    ];
  } else {
    const limb = query.match(/\b(arm|leg)\b/)?.[1];
    if (
      !limb ||
      !/\b(?:not|doesnt|wont|cant|cannot|stopped) (?:move|moving|respond|responding|work|working)\b/.test(
        query,
      )
    )
      return;
    prompt =
      "Which motor or connection alert did you see for the " +
      limb +
      "? If there was no alert, tell me what you observed without repeating the movement.";
    topics = [
      new RegExp(
        "^(?=.*\\b" +
          limb +
          "\\b)(?=.*\\b(?:disconnect\\w*|communication|timeout|offline)\\b)",
      ),
      /\bmotor connection (?:timeout|timed out)\b/,
    ];
  }
  const choices = guides.filter(
    (g) => !unsafe(titleKey(g)) && topics.some((t) => t.test(titleKey(g))),
  );
  if (choices.length) return { prompt, choices };
}

export function relatedGuides(
  guide: Guide,
  product: string | undefined,
  guides: Guide[],
): Guide[] {
  const subject = tokens(fields(guide).join(" "));
  return guides
    .filter(
      (g) =>
        g.id !== guide.id &&
        g.reference !== "empty" &&
        released(g) &&
        applies(g, product),
    )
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
const immediateRisk =
  /\b(?:bulg\w*|hiss\w*|puff\w*|venting|energized|energised|with (?:the )?power (?:still )?on|without turning .{0,28} off|without powering (?:it )?off|while .{0,38}(?:is powered|is moving)|exposed contacts?|while powered|bypass (?:the |an )?(?:emergency|safety))\b/;
function unsafe(text: string) {
  const service =
    /\b(?:warranty|cost|costs|price|request|time|take|long|period|duration|invoice|progress|carrier|shipping|tracking|coverage|charges|service|repair order)\b/.test(
      text,
    );
  return (
    immediateRisk.test(text) ||
    hazard(text) ||
    safety.test(service ? text.replace(/\brepairs?\b/g, "") : text)
  );
}
// A report of failed calibration or a failed stop button is not a request
// to perform one. Keep the escalation, attaching a warning-only article
// only when a single applicable released notice describes the observation.
function observedFault(text: string, product: string, guides: Guide[]) {
  const stop =
    /\bemergency stop (?:button|switch)\b/.test(text) &&
    /\b(?:doesnt|does not|isnt|not|wont) (?:work\w*|respond\w*|stop)\b/.test(
      text,
    );
  if (!stop && !/\bcalibrat\w*\b/.test(text)) return;
  if (
    unsafe(text.replace(/\b(?:calibrat\w*|emergency stop)\b/g, "")) ||
    /\b(?:how to|how do|bypass|remove|disconnect|restart|force|disable|reset|override)\b/.test(
      text,
    )
  )
    return;
  const notices = guides.filter(
    (g) =>
      g.id.startsWith("sop-") &&
      g.products.includes(product) &&
      g.warning &&
      g.mode === "answer" &&
      !g.steps.length &&
      !g.reference,
  );
  const compatible = notices.filter((g) => {
    const title = titleKey(g);
    if (stop)
      return (
        !unknownCode(text) &&
        /\bemergency stop button\b.*\b(?:not respond|fails)\b/.test(title)
      );
    const number = text.match(/\b(?:error|code|failed) (\d{3,})\b/)?.[1];
    if (number && !unknownCode(text.replace(number, "")))
      return /\bcalibrat\w*\b/.test(title) && phrase(title, number);
    if (/\blimp\w*\b/.test(text) && /\b(?:after|despite|still)\b/.test(text))
      return (
        !unknownCode(text.replace(/\b\d+ times\b/, "")) &&
        /\blimp\w*\b/.test(title) &&
        /\bcalibrat\w*\b/.test(title)
      );
    return (
      !unknownCode(text) &&
      /\bdex3\b/.test(text) &&
      /\b(?:wont|doesnt|does not|failed to) calibrate\b/.test(text) &&
      /\bdex3\b.*\bdoes not calibrate\b/.test(title)
    );
  });
  if (compatible.length === 1) return compatible[0];
}
const human =
  /\b(human (?:support|agent|help)|real person|talk to a person|customer service|contact (?:unitree|support|a human|a technician|an agent|service)|technical support|talk to support|live support|whatsapp|wechat|(?:submit|open|create|file|raise) (?:a )?ticket|work orders?|support email|email support)\b|^(?:human|agent|helpdesk|tickets?|contact|technician|phone number|representative)$|\b(?:talk|speak|transfer|chat|escalate|want|need|reach|connect me) (?:to |with )?(?:an? )?(?:human|technician|agent|representative)\b/;
// A service link in an approved answer is not a customer's request for a person.
export function containsRisk(text: string) {
  return unsafe(normalize(localizeRisk(text)));
}
export function requiresHandoff(turn: Turn) {
  const text = normalize(localizeRisk(turn.text));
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
    ...(guide.mode !== "answer" && guide.steps.length
      ? { focusStep: step }
      : {}),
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
  if ((action === "help" || action === "next") && decision(guide)) {
    return explainRow(answer(guide, product, guides), context.step);
  }
  if ((action === "help" || action === "next") && codeDirectory(guide)) {
    return codeAnswer(guide, product, guides, step);
  }
  if (action === "next" && step + 1 < guide.steps.length) {
    const result = answer(guide, product, guides, step + 1);
    result.message = "Continue with “" + guide.steps[step + 1].title + "”.";
    return result;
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
  const text = normalize(localizeRisk(turn.text || ""));
  const active = products.filter((p) => p.active);
  const published = guides.filter(released);
  const { ids, remaining } = parseModels(
    text.replace(/\ba1 actuators?\b/g, "a1 motor"),
    products,
  );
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
  const motorComparison =
    !!model &&
    ["gom80106", "a1motor"].includes(model.id) &&
    ids.length === 1 &&
    ids[0] === "a1motor" &&
    /\bgom\b/.test(text);
  const accessoryRelease =
    model?.id === "g1" &&
    ids.length === 1 &&
    ids[0] === "r3remote" &&
    /\b(?:compatibility|firmware|update|release notes)\b/.test(text);
  const conflict =
    !motorComparison &&
    !accessoryRelease &&
    !choosingModel &&
    (ids.length > 1 ||
      (model && ids.length && !ids.includes(model.id) && !modelResponse));
  if (immediateRisk.test(combined))
    return contact(
      "Safety concern",
      "Keep clear. Do not handle, charge or operate the equipment. Contact technical support for a safety assessment.",
    );
  if (
    !risk &&
    !context.triage &&
    /\b(?:smartwatch|phone screen|bicycle|motorcycle|dishwasher|car key|selfies?|air conditioner|hotel wifi|accounting (?:application|software)|apartment|household|microwave|washing machine|lawnmower)\b/.test(
      text,
    )
  )
    return {
      kind: "clarify",
      message:
        "I can help with Unitree products. Which Unitree device and symptom are you asking about?",
      context: { product: target },
    };
  if (
    !risk &&
    !context.triage &&
    /\b(?:0x[0-9a-f]+|(?:code|error|fault|alarm|alert) (?:is )?[a-z]+ ?\d{2,}\w*)\b/.test(
      remaining,
    ) &&
    !published.some(
      (g) =>
        applies(g, target) &&
        g.codes.some(
          (c) =>
            phrase(remaining, normalize(c)) ||
            phrase(remaining, normalize(c).replace(/ /g, "")),
        ),
    )
  )
    return contact(
      "No matching guide",
      "I can’t verify the full code for this model. Check the exact alert and its source. If the code is correct, share the original message with technical support.",
    );
  const selecting =
    turn.action === "choose" && turn.choice?.startsWith("topic:");
  const selectionQuestion = selecting ? normalize(context.question || "") : "";
  const scoped = target
    ? published.filter((g) => applies(g, target))
    : published.filter((g) => !g.products.length);
  const ranked = (query: string) =>
    routeTopic(
      turn,
      query,
      target,
      scoped,
      unsafe(query),
      (g) => respondToQuestion(g, query, target, published, turn),
      (message, options) => ({
        kind: "clarify",
        message,
        options,
        context: {
          product: target,
          question: query.slice(0, 8000),
          clarification: Math.min(100, (context.clarification || 0) + 1),
        },
      }),
    );
  if (
    turn.action === "choose" &&
    turn.choice?.startsWith("row:") &&
    !context.triage &&
    !risk
  ) {
    const g = scoped.find(
      (g) => g.id === context.guideId && g.version === context.version,
    );
    const index = Number(turn.choice.slice(4));
    if (
      !g ||
      conflict ||
      !decision(g) ||
      target !== context.product ||
      !model ||
      !Number.isInteger(index) ||
      !g.steps[index] ||
      turn.choice !== "row:" + index
    ) {
      return contact(
        "Guide changed",
        "Please reopen the current guide and select a matching symptom.",
      );
    }
    return explainRow(answer(g, target, published), index);
  }
  if (selecting && !risk && !context.triage) {
    if (
      selectionQuestion &&
      context.product === target &&
      !conflict &&
      (!target || active.some((p) => p.id === target))
    ) {
      const selectedTopic = ranked(selectionQuestion);
      if (selectedTopic) return selectedTopic;
    }
    return contact(
      "Guide changed",
      "This selection is no longer current. Please ask again to check the latest guidance.",
    );
  }
  if (
    !turn.action &&
    context.guideId &&
    context.triage?.phase === "urgent" &&
    model?.id === context.product &&
    !risk &&
    /^(?:what should i avoid|what should i check|what should i watch out for|what are the risks|what next|what does that mean)$/.test(
      text,
    )
  ) {
    const notice = scoped.find(
      (g) =>
        g.id === context.guideId &&
        g.version === context.version &&
        !g.steps.length &&
        g.reference !== "empty",
    );
    if (notice) {
      const result = contact(
        "Safety concern",
        "Keep clear. Do not reproduce the fault. " +
          (notice.warning || notice.summary),
      );
      result.guide = project(notice);
      result.context.guideId = notice.id;
      result.context.version = notice.version;
      return result;
    }
  }
  if (
    !turn.action &&
    context.guideId &&
    !context.triage &&
    model?.id === context.product &&
    /^(?:could you explain that in more detail|can you explain (?:this|that)(?: in more detail)?|what should i watch out for|what should i avoid|what do i (?:check|need) first|what should i check|what (?:are the )?precautions|is there anything (?:else )?i should know|what are the risks|can you be more specific|why is that|can you walk me through (?:this|it)|show me (?:the )?(?:steps|details)|what does (?:this|that) mean)$/.test(
      text,
    )
  ) {
    const g = scoped.find(
      (g) => g.id === context.guideId && g.version === context.version,
    );
    if (!g)
      return contact(
        "Guide changed",
        "This guide changed. Please ask again to check the latest version.",
      );
    const step = context.step ?? 0;
    if (
      step < 0 ||
      !Number.isInteger(step) ||
      step >= Math.max(1, g.steps.length)
    )
      return contact("Guide changed", "Please reopen the current guide.");
    if (decision(g)) {
      const focused = explainRow(answer(g, target, published), context.step);
      if (context.step !== undefined)
        focused.message =
          g.warning && /risk|avoid|watch|precaution/.test(text)
            ? g.warning
            : g.steps[context.step].body;
      else focused.message = decision(g)!.prompt;
      return focused;
    }
    if (codeDirectory(g)) return codeAnswer(g, target, published, step);
    const out = answer(g, target, published, step);
    if (g.steps.length && g.steps.every((s) => s.body === "[link removed]")) {
      out.kind = "answer";
      out.focusStep = undefined;
      out.guide = { ...out.guide!, steps: [], mode: "answer" };
      out.message = g.summary;
      return out;
    }
    if (g.reference === "empty") {
      out.kind = "clarify";
      out.reason = "Missing instructions";
      out.message =
        "This page has no technical instructions. What symptom or exact alert do you see? I can check another guide.";
      out.related = [];
    } else if (g.steps.length) {
      const current = g.steps[step];
      out.message =
        /risk|watch|precaution/.test(text) && g.warning
          ? g.warning
          : current.check || current.body;
    } else {
      out.message = explain(g, text);
    }
    return out;
  }
  if (
    !turn.action &&
    !risk &&
    !context.triage &&
    !conflict &&
    model &&
    model.id === context.product &&
    context.guideId &&
    !human.test(text) &&
    !unknownCode(remaining) &&
    text.split(" ").length <= 10 &&
    !/^(?:how|why|what|where|who|which|can|could|is|does)\b/.test(text)
  ) {
    const current = scoped.find(
      (g) => g.id === context.guideId && g.version === context.version,
    );
    if (current && decision(current)) {
      const index = rowFor(current, remaining);
      if (
        index !== undefined &&
        decision(current)?.patterns[index].test(remaining)
      )
        return explainRow(answer(current, target, published), index);
    }
  }
  const named = published.filter(
    (g) => titleKey(g) === text && (!target || applies(g, target)),
  );
  if (
    (!turn.action || turn.action === "choose") &&
    named.length === 1 &&
    (target || !named[0].products.length) &&
    !context.triage &&
    named[0].id.startsWith("hc-") &&
    (!target || active.some((p) => p.id === target)) &&
    (!selected || model) &&
    (model?.id === target ||
      ids.every(
        (id) => named[0].products.includes(id) || !named[0].products.length,
      ))
  ) {
    const guide = named[0];
    const excerpt =
      guide.mode === "answer" &&
      !guide.steps.length &&
      guide.reference === "unverified";
    if (!risk || (excerpt && !hazard(text))) {
      return answer(guide, target, published);
    }
    // An exact public safety article can explain the alert while retaining
    // escalation. Do not put a procedure or related steps into an urgent case.
    if (
      hazard(text) &&
      !conflict &&
      guide.mode === "answer" &&
      !guide.steps.length &&
      (excerpt || isHelpUrl(guide.citation))
    ) {
      const result = contact(
        "Safety concern",
        "Keep clear and do not reproduce the fault. " + guide.summary,
      );
      result.guide = project(guide);
      result.context.guideId = guide.id;
      result.context.version = guide.version;
      return result;
    }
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
    const componentText = modelResponse
      ? [previous, remaining].join(" ")
      : remaining;
    if (
      !risk &&
      !context.triage &&
      !unknownCode(componentText) &&
      !/\b(?:lost|loss|loses|communication|offline|disconnected|connection|times out)\b/.test(
        componentText,
      )
    ) {
      const lookup = componentAdvice(
        turn,
        combined,
        target,
        active,
        published,
        project,
      );
      if (lookup) return lookup;
      // A number outside the released legend cannot be inferred from similar
      // equipment. Ask the customer to check it rather than suggest a repair.
      if (
        target &&
        !turn.action &&
        /\b(?:where|which|locate|location|map|position)\b/.test(
          componentText,
        ) &&
        /\b(?:motor|joint)(?: no| number| id)? \d{1,2}\b/.test(componentText)
      ) {
        const map = published.find(
          (g) =>
            g.products.includes(target) &&
            g.mode === "steps" &&
            !g.reference &&
            /\bmotor locations\b/.test(titleKey(g)),
        );
        if (map)
          return {
            kind: "clarify",
            message:
              "I couldn't identify that number in the motor diagram. Which motor number is shown in the app?",
            context: { product: target, guideId: map.id, version: map.version },
          };
      }
    }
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
      const notice =
        published.find(
          (g) =>
            g.id.startsWith("sop-") &&
            g.products.includes(target) &&
            g.warning &&
            titleKey(g) === combined,
        ) ?? observedFault(componentText, target, published);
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
  if (
    !conflict &&
    !context.triage &&
    (!target || active.some((p) => p.id === target)) &&
    (!selected || model || modelResponse) &&
    (!turn.action || modelResponse) &&
    (!context.guideId ||
      !/^(next|repeat|continue|yes|no|help|solved|resolved|fixed|still|can you explain|done|go on|it worked|that worked|more details|which motor|which part|i dont|i need help|not working|stuck|failed)\b/.test(
        text,
      )) &&
    !named.length &&
    !human.test(text)
  ) {
    const question = modelResponse
      ? previous
      : [previous, motorComparison || accessoryRelease ? text : remaining]
          .filter(Boolean)
          .join(" ");
    if (
      !risk &&
      /\b(?:microphone|mic)\b/.test(question) &&
      !scoped.some((g) =>
        /\b(?:microphone|mic)\b/i.test(g.title + " " + g.summary),
      )
    ) {
      return {
        kind: "clarify",
        message:
          "Is the problem with voice input, audio playback or an app permission? What exact message do you see?",
        context: { product: target },
      };
    }
    const specific =
      (/\bstep [123]\b/.test(question) &&
        /\b(?:wifi|network|setup|ap|connection)\b/.test(question)) ||
      /\b(?:where is motor|motor id|sn label)\b/.test(question) ||
      (/\bserial (?:no|number)\b/.test(question) &&
        !/\b(?:replac\w*|board|warranty|bluetooth|change\w*|type|list\w*|models|index|series)\b/.test(
          question,
        )) ||
      /^(?:how (?:can|do) i |can i )?(?:upload|send|collect|retrieve)? ?(?:app |device |robot )?logs?(?: to support)?$/.test(
        question,
      );
    const broadSymptom =
      question.split(" ").length <= 6 &&
      /\b(?:not|wont|doesnt|cant|cannot|stopped)\b/.test(question) &&
      clarifySymptom(question, scoped);
    if (!specific && question && !broadSymptom && (target || !ids.length)) {
      const match = ranked(question);
      if (match) return match;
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
    /^(?:what does that mean|can you explain|explain (?:it|that)|what should i check|what if that fails|i dont understand|more details|how can i tell|how do i know it worked|which (?:motor|part|joint) is (?:that|it|this))$/.test(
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
  // For a standalone controller, parsing its product alias also consumes
  // the noun "remote". Restore the device type for issue matching.
  const scope = active.find((item) => item.id === product);
  const device =
    remaining &&
    scope &&
    /\bremote controller\b/i.test(scope.name) &&
    !/\b(?:remote|controller)\b/.test(remaining)
      ? "remote"
      : "";
  const question = [pending, device, remaining]
    .filter(Boolean)
    .join(" ")
    .trim();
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
    // Some official titles describe two compatible devices together. Ask for
    // confirmation before treating their names as a single setup.
    if (
      ids.length > 1 &&
      (!model || ids.includes(model.id)) &&
      !unknownCode(question)
    ) {
      const terms = tokens(question);
      const pair = published.filter(
        (g) =>
          g.reference !== "empty" &&
          g.id.startsWith("hc-") &&
          ids.every((id) => g.products.includes(id)) &&
          !unsafe(titleKey(g)) &&
          [...tokens(g.title)].filter((t) => !weak.has(t) && terms.has(t))
            .length >= 2 &&
          ids.every((id) => parseModels(titleKey(g), active).ids.includes(id)),
      );
      if (pair.length)
        return ask(
          "Are you using these products together?",
          pair.slice(0, 3).map((g) => ({ label: g.title, value: g.title })),
          product,
        );
    }
    return ask(
      "I see different models. Which robot are you asking about?",
      modelChoices(
        active.filter((p) => p.id === model?.id || ids.includes(p.id)),
      ),
    );
  }
  if (
    !action &&
    !context.guideId &&
    /^(?:(?:my |the )?(?:robot|device|it|this) )?(?:doesnt work|is broken|does not work|isnt working|not working|wont work)$/.test(
      question,
    )
  ) {
    return ask(
      "What do you see in the app, or which part is affected?",
      [],
      product,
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

  // Title-only records are visible when explicitly requested, never as a
  // guessed solution or an unrelated "Next step".
  const eligible = published.filter(
    (g) =>
      (!product || applies(g, product)) &&
      (g.reference !== "empty" ||
        titleKey(g) === text ||
        titleKey(g) === question),
  );
  const picked =
    action === "choose" && turn.choice?.startsWith("guide:")
      ? turn.choice.slice(6)
      : "";
  // A complete published title can itself contain numbers or component
  // names. Only prefer an exact match after safety and product checks.
  const exact = eligible.filter((guide) => {
    const title = titleKey(guide);
    return title === question || (!pending && title === text);
  });
  const matches = picked
    ? candidates(pending, eligible).filter((g) => g.id === picked)
    : exact.length
      ? exact
      : candidates(question, eligible);
  if (!matches.length) {
    if (!picked && !turn.suggestedGuide) {
      const symptom = clarifySymptom(
        question,
        eligible.filter((g) => g.products.length),
      );
      if (symptom) {
        if (!product)
          return ask(
            "Which model are you using?",
            modelChoices(
              active.filter((p) =>
                symptom.choices.some((g) => applies(g, p.id)),
              ),
            ),
          );
        return ask(
          symptom.prompt,
          symptom.choices
            .slice(0, 4)
            .map((g) => ({ label: g.title, value: g.title })),
          product,
        );
      }
    }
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
  return respondToQuestion(matches[0], question, product, published, turn);
}

// Only extract intact, independent sentences. Keep conditions, units, order
// and restrictions together. A single sentence cannot support a new detail.
function explain(g: Guide, question: string) {
  const caution = /watch|avoid|risk|precaution|first/.test(question);
  if (caution && g.warning) return g.warning;
  const sentences = g.summary.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const ask =
    "What did you observe, or which part of the guide would you like to check?";
  if (sentences.length === 1)
    return g.warning || "The guide has no further detail on this point. " + ask;
  const key = sentences.filter((t) =>
    caution
      ? /\b(?:must|caution|risk|only|never|avoid|do not|don’t|before|unsafe|cannot|not supported)\b/i.test(
          t,
        )
      : /^(?:Check|Look|Confirm|Record|Verify|Compare|Identify|Note|Make sure|Find)\b/i.test(
          t,
        ),
  );
  if (
    key.length &&
    key.length < sentences.length &&
    !sentences.some(
      (t) =>
        !key.includes(t) &&
        /\b(?:if|when|unless|first|after|before|instead|only|never|then|must|avoid|warning|caution|not|require\w*)\b/i.test(
          t,
        ),
    ) &&
    !key.some((t) => /\b(?:it|that|these|this|those|they)\b/i.test(t))
  )
    return key.join(" ");
  if (g.warning) return g.warning;
  if (caution) {
    const cautions = sentences.filter((s) =>
      /\b(?:never|do not|cannot|must not|avoid|not supported|unsafe|not compatible|prohibited)\b/i.test(
        s,
      ),
    );
    if (
      cautions.length &&
      cautions.every(
        (s) => !/\b(?:then|it|this|they|those|that|instead)\b/i.test(s),
      )
    )
      return cautions.join("\n");
  }
  // The prior answer already included the full text. Ask for a discriminating
  // detail rather than repeating it or inferring a cause from a short summary.
  if (/\b(?:alarm|fault|warning|error)\b/i.test(g.summary))
    return "What exact alert did you see, and when did it appear? Please use an existing message or screenshot without repeating the fault.";
  if (
    /\b(?:firmware|release|software version|version number)\b/i.test(g.summary)
  )
    return "Which software or firmware version is shown on your device? That will help check which guidance applies.";
  if (
    /\b(?:pairing|connect|connection|wi-fi|network|bluetooth)\b/i.test(
      g.summary,
    )
  )
    return "Which connection are you using, and at what point did it fail? Include any message you already saw.";
  if (/\b(?:light|leds?|indicator)\b/i.test(g.summary))
    return "What color and pattern did you see on the indicator? Please describe what you already observed.";
  if (/\b(?:compatible|compatibility|revision|variant)\b/i.test(g.summary))
    return "Which hardware version or accessory are you comparing? Please use the model information you already have.";
  if (/\b(?:sdk2?|api|ros2?|code example|example program)\b/i.test(g.summary))
    return "Which development environment and version are you using, and what result did you get?";
  return ask;
}

// Some releases store a lookup table in step rows. A new alert is a
// separate diagnosis, not the next operation in a procedure.
function codeDirectory(g: Guide) {
  return (
    g.codes.length > 1 &&
    g.steps.length > 1 &&
    g.steps.every((s) =>
      g.codes.some((code) => phrase(normalize(s.title), normalize(code))),
    )
  );
}
function codeAnswer(
  g: Guide,
  product: string | undefined,
  guides: Guide[],
  step: number,
) {
  const out = answer(g, product, guides, step);
  out.kind = "answer";
  out.message = g.steps[step].title + "\n" + g.steps[step].body;
  return out;
}

function respondToQuestion(
  guide: Guide,
  question: string,
  product: string | undefined,
  published: Guide[],
  turn: Turn & { focus?: { id: string; version: number; indices: number[] } },
): Reply {
  if (
    guide.steps.length &&
    guide.steps.every((s) => s.body === "[link removed]")
  )
    return answer({ ...guide, steps: [], mode: "answer" }, product, published);
  if (decision(guide))
    return explainRow(
      answer(guide, product, published),
      rowFor(guide, question),
    );
  if (codeDirectory(guide)) {
    const code = guide.codes.find((c) => phrase(question, normalize(c)));
    const row = code
      ? guide.steps.findIndex((s) =>
          phrase(normalize(s.title), normalize(code)),
        )
      : -1;
    if (row >= 0) return codeAnswer(guide, product, published, row);
  }
  const result = answer(guide, product, published);
  if (
    guide.mode === "steps" &&
    !turn.action &&
    !guide.reference &&
    guide.steps.length > 1
  ) {
    const parts = guide.steps.map((s, i) => ({ i, t: tokens(s.title) }));
    const words = tokens(question);
    const scores = parts
      .map(({ i, t }) => ({
        i,
        n: [...t].filter((w) => !weak.has(w) && words.has(w)).length,
      }))
      .sort((a, b) => b.n - a.n);
    if (
      scores[0].n >= 2 &&
      scores[0].n > scores[1].n &&
      /\b(?:where|which|meaning|what does|how do i know)\b/.test(question)
    ) {
      result.kind = "answer";
      result.focusStep = scores[0].i;
      result.context.step = scores[0].i;
      result.message = guide.steps[scores[0].i].body;
    }
  }
  const plan = turn.focus;
  if (
    plan &&
    plan.id === guide.id &&
    plan.version === guide.version &&
    result.kind === "answer" &&
    !guide.warning &&
    !guide.reference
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
