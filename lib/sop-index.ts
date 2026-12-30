import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateSopPack } from "./sop-pack";
import type { SopFlow, SopPack } from "./sop-pack";
import type { SopPackId } from "./sop-widget";

export interface SopIndexEntry {
  packId: SopPackId;
  flowId: string;
  type: SopFlow["type"];
  category?: string;
  title: string;
  triggers: string[];
}

export interface RankedSopFlow extends SopIndexEntry {
  score: number;
  reason: string;
}

const PACK_IDS: readonly SopPackId[] = ["a2", "g1", "h2", "r1"];
const STANDING_FLOWS = [
  "2-10-emergency-stop-triggered",
  "3-1-2-loss-of-communication-with-the-entire-leg-motor-assembly",
  "3-1-3-loss-of-communication-with-all-motors",
];

// Normalize the words actually reported by the customer. Expanding "battery" to
// "red light", "charger" and "transport mode" invents symptoms and promotes
// unrelated flows. The same vocabulary is used for published titles/triggers.
const aliases: [RegExp, string][] = [
  [/站不起来|站不起來|趴窝|无法站立|不能站立/g, "cannot stand"],
  [/急停/g, "emergency stop"],
  [/零力矩/g, "zero torque"],
  [/过热|過熱|发烫|發燙|温度(?:过)?高|高温报警/g, "overheating"],
  [/绕组|繞組/g, "winding"],
  [/芯片/g, "chip"],
  [/失联|失聯|断连|断开|通信失败|通讯失败/g, "disconnected"],
  [/超时/g, "timeout"],
  [/电池|電池/g, "battery"],
  [/充电器/g, "charger"],
  [/充电/g, "charging"],
  [/运输模式/g, "transport mode"],
  [/红灯/g, "red light"],
  [/闪烁/g, "flashing"],
  [/雷达/g, "radar"],
  [/点云/g, "point cloud"],
  [/拖影/g, "ghosting"],
  [/遥控器/g, "remote control"],
  [/摇杆/g, "joystick"],
  [/上传/g, "upload"],
  [/日志/g, "logs"],
  [/绑定/g, "bound"],
  [/电机|電機|马达|馬達/g, "motor"],
  [/手指|指关节|灵巧手/g, "finger"],
  [/关节|關節/g, "joint"],
  [/整条腿|整腿/g, "entire leg"],
  [/单个/g, "single"],
  [/手臂/g, "arm"],
  [/摄像头|相机/g, "camera"],
  [/校准|标定/g, "calibration"],
  [/失败/g, "failed"],
  [/故障|报错|错误码/g, "error"],
  [
    /\b(?:hot|thermal alert|thermal protection|heating up|too hot|very hot|over ?heat\w*|over ?temp\w*|high temperature|temperature (?:is )?(?:too )?high)\b/g,
    "overheating",
  ],
  [/\b(?:actuators?|motors?|servos?)\b/g, "motor"],
  [/\b(?:thumb|fingers?|dex ?3)\b/g, "finger"],
  [
    /\b(?:offline|disconnect\w*|timed? out|time ?outs?|(?:connection|communication) (?:loss|lost)|lost (?:connection|communication))\b/g,
    "disconnected",
  ],
  [/\b(?:faults?|errors?|warnings?)\b/g, "error"],
  [/\b(?:failure|failed|fails?|failing)\b/g, "failed"],
  [/\b(?:broken|damaged)\b/g, "damage"],
  [/\b(?:noise|noisy|clicking)\b/g, "noise"],
  [/\b(?:bound|bind|linked)\b/g, "bound"],
  [
    /\b(?:cannot|cant|couldnt|wont|not|isnt|arent|doesnt|dont|does not|can not|will not)\b/g,
    "cannot",
  ],
  [/\b(?:tilted|crooked|tilting|slanted)\b/g, "tilt"],
  [/\b(?:lidar|radar)\b/g, "radar"],
  [/\b(?:controller|remote control)\b/g, "remote"],
  [/\b(?:wifi|wi fi)\b/g, "wifi"],
  [/\b(?:charging|charged|charge)\b/g, "charge"],
  [/\b(?:temperatures?|temps?)\b/g, "temperature"],
  [/\b(?:blinking|flashes|flashing|blinks)\b/g, "flash"],
  [/\b(?:calibrat\w*)\b/g, "calibration"],
];
const stop = new Set(
  "a an and are as at be by can could did do does for from had has have help how i in is it its me my of on or please show so support that the this to unitree was were what where why will with would you your robot robots device machine a2w a2 g1 edu h2 r1".split(
    " ",
  ),
);
const generic = new Set(
  "abnormal abnormality error fault issue problem malfunction failed failure cannot motor joint after power startup mode status connection communication no shows working work need like part".split(
    " ",
  ),
);

function normalize(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, " ")
    .trim();
}

function terms(value: string) {
  let text = normalize(value);
  for (const [pattern, replacement] of aliases)
    text = text.replace(pattern, " " + replacement + " ");
  const words = text.match(/[a-z0-9]+/g) ?? [];
  return new Set(words.filter((word) => word.length > 1 && !stop.has(word)));
}

export function detectSopProduct(
  query = "",
  productId?: string,
): SopPackId | undefined {
  const text = normalize(query);
  const product =
    text.match(/\b(a ?2(?: ?w)?|g ?1|h ?2|r ?1)\b/)?.[0].replace(/ /g, "") ??
    productId;
  if (product === "a2w") return "a2";
  return PACK_IDS.find((id) => id === product);
}

export function hasStandingIntent(query: string) {
  const text = normalize(query);
  return (
    /站不起来|站不起來|趴窝|无法站立|不能站立/.test(text) ||
    /\b(?:wont|will not|cant|cannot|unable to|fails? to|failing to|doesnt|does not)\s+(?:\w+\s+){0,2}(?:stand|rise|get up)\b/.test(
      text,
    )
  );
}

function indexFlow(packId: SopPackId, flow: SopFlow): SopIndexEntry {
  return {
    packId,
    flowId: flow.id,
    type: flow.type,
    category: flow.category,
    title: flow.title,
    triggers: [...(flow.triggers ?? [])],
  };
}

// Only for local corpus tests. Production lookup always receives an explicit
// server-side release, including [] when no procedures are published.
let fixtures: SopPack[] | undefined;
function testPacks() {
  return (fixtures ??= PACK_IDS.map((packId) => {
    const file = join(process.cwd(), "sop-packs", packId, `${packId}.sop.json`);
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!validateSopPack(raw).valid)
      throw new Error(`Invalid SOP pack: ${packId}`);
    return raw as SopPack;
  }));
}

export function getSopIndex(
  packs: SopPack[] = testPacks(),
): readonly SopIndexEntry[] {
  return packs.flatMap((pack) => {
    const id = detectSopProduct(pack.meta.product);
    return id ? pack.flows.map((flow) => indexFlow(id, flow)) : [];
  });
}

// This cache contains only normalized published labels, never customer text,
// authorization decisions or whole entries. Withdrawn labels cannot be ranked.
const indexedTerms = new Map<string, Set<string>>();
function fieldTerms(label: string) {
  let value = indexedTerms.get(label);
  if (!value) {
    if (indexedTerms.size >= 1500) indexedTerms.clear();
    value = terms(label);
    indexedTerms.set(label, value);
  }
  return value;
}

function scoreField(input: Set<string>, field: string) {
  const target = fieldTerms(field);
  const matched = [...target].filter((word) => input.has(word));
  const anchors = matched.filter((word) => !generic.has(word));
  // Section numbers, generic errors and isolated overlapping nouns are not
  // evidence of a specific procedure.
  if (!anchors.length || matched.length < 2) return 0;
  const recall = matched.length / target.size;
  const precision = matched.length / input.size;
  if (recall < 0.4 || precision < 0.32) return 0;
  return Math.round(
    anchors.length * 8 + matched.length * 3 + 24 * recall + 20 * precision,
  );
}

function heatScore(input: Set<string>, entry: SopIndexEntry) {
  if (!input.has("overheating")) return;
  if (input.has("battery") || input.has("charger") || input.has("remote"))
    return 0;
  const label = fieldTerms([entry.title, ...entry.triggers].join(" "));
  if (!label.has("overheating")) return 0;
  if (input.has("finger") || input.has("hand"))
    return label.has("finger") ? 100 : 0;
  if (input.has("head")) return label.has("head") ? 100 : 0;
  if (label.has("finger") || label.has("head")) return 0;
  return [
    "motor",
    "joint",
    "winding",
    "mos",
    "mosfet",
    "chip",
    "knee",
    "elbow",
    "hip",
    "ankle",
    "shoulder",
    "waist",
    "wrist",
    "leg",
    "arm",
  ].some((word) => input.has(word))
    ? 100
    : 0;
}

export function rankSopFlows(
  query: string,
  productId?: string,
  limit = 8,
  packs?: SopPack[],
): RankedSopFlow[] {
  const product = detectSopProduct(query, productId);
  if (!product || (productId && product !== detectSopProduct("", productId)))
    return [];
  const input = terms(query);
  const normalized = normalize(query);
  const codes = normalized.match(/\b\d{3,}\b/g) ?? [];
  const standing = product === "a2" && hasStandingIntent(query);
  const chinese = /[\u3400-\u9fff]/.test(query);
  const failure =
    /(?:^| )(?:no|cannot|cant|not|wont|doesnt|missing|blank|failed|unavailable|lost|gone|empty)(?: |$)|没有|丢失|失败|不显示|看不到/.test(
      normalized,
    );
  const ranked: RankedSopFlow[] = [];
  for (const entry of getSopIndex(packs)) {
    if (entry.packId !== product) continue;
    const title = entry.title.replace(/^\d+(?:\.\d+)*\.?\s+/, "");
    const fields = [title, ...entry.triggers];
    // Viewing a point cloud is not evidence of a missing point cloud.
    if (fields.some((field) => /no point cloud/i.test(field)) && !failure)
      continue;
    // Never interpret an address, partial code or a chapter number as an
    // alarm. Only explicitly catalogued codes can take this fast path.
    const exactCode =
      codes.length === 1 && entry.triggers.some((t) => t.trim() === codes[0]);
    if (codes.length && !exactCode) continue;
    const at = STANDING_FLOWS.indexOf(entry.flowId);
    let score = 0;
    let label = title;
    const overheating = heatScore(input, entry);
    if (overheating !== undefined) score = overheating;
    else if (exactCode) score = 150;
    else if (standing) score = at === -1 ? 0 : 100 - at;
    else
      for (const field of fields) {
        const match = scoreField(input, field);
        if (match > score) {
          score = match;
          label = field;
        }
      }
    if (!score) continue;
    const reason =
      standing && at !== -1
        ? [
            chinese
              ? "观察到急停或零力矩提示。"
              : "Emergency stop or zero torque is indicated.",
            chinese
              ? "整条腿的电机都失联。"
              : "Communication is lost across one leg.",
            chinese
              ? "所有电机都失联。"
              : "Communication is lost with all motors.",
          ][at]
        : chinese
          ? `对应症状「${label}」。`
          : `Check for “${label}”.`;
    ranked.push({ ...entry, score, reason });
  }
  return ranked
    .sort((a, b) => b.score - a.score || a.flowId.localeCompare(b.flowId))
    .slice(0, Math.max(1, Math.min(20, limit)));
}
