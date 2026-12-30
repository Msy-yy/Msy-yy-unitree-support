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
  nodeTitles: string[];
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
] as const;

const SYNONYM_GROUPS: Array<{ patterns: RegExp[]; terms: string[] }> = [
  {
    patterns: [
      /站不起来|趴窝|无法站立|不能站立|倒地|跌倒/,
      /(?:won't|will not|can't|cannot|unable to|fails? to|failing to|doesn't|does not)\s+(?:\w+\s+){0,2}stand(?:\s+up|\s+upright)?/i,
      /\bstand(?:ing)?\s+(?:up|upright)\b/i,
    ],
    terms: [
      "stand",
      "stand upright",
      "stand up",
      "motor connection loss",
      "emergency stop",
      "abnormal fall",
    ],
  },
  {
    patterns: [/急停|没力气|零力矩|软了/, /\bemergency stop\b|\bzero torque\b/i],
    terms: ["emergency stop", "zero torque", "unresponsive robot"],
  },
  {
    patterns: [/过热|发烫|温度高/, /\boverheat\w*\b|\btoo hot\b/i],
    terms: ["overheating", "temperature", "chip overheating", "motor temperature"],
  },
  {
    patterns: [/失联|断连|超时|通信失败|通讯失败/, /\bofflin\w*\b|\btimeout\w*\b|\bcommunication (?:loss|failure)\b/i],
    terms: ["connection loss", "communication loss", "timeout", "offline"],
  },
  {
    patterns: [/电池|充电|红灯|运输模式/, /\bbatter\w*\b|\bcharg\w*\b|\btransport mode\b/i],
    terms: ["battery", "charging", "red light", "transport mode"],
  },
  {
    patterns: [/雷达|激光|点云|拖影/, /\blidar\b|\bpoint cloud\b|\bghosting\b/i],
    terms: ["radar", "lidar", "point cloud", "ghosting"],
  },
  {
    patterns: [/遥控器|摇杆|配对|漂移/, /\bremote\b|\bcontroller\b|\bjoystick\b|\bpairing\b|\bdrift\b/i],
    terms: ["remote", "controller", "joystick", "pairing", "drift"],
  },
  {
    patterns: [/日志|上传日志|联网|绑定/i, /\blogs?\b|\bota\b|\bwi-?fi\b|\bbind(?:ing)?\b|\bupload\b/i],
    terms: ["upload", "logs", "ota", "wifi", "bind", "account"],
  },
  {
    patterns: [/电机|马达/, /\bmotors?\b|\bactuators?\b/i],
    terms: ["motor", "joint", "actuator"],
  },
  {
    patterns: [/校准|标定/, /\bcalibrat\w*\b/i],
    terms: ["calibration", "calibrate", "calibration failure"],
  },
  {
    patterns: [/失败|故障|报错|错误码/, /\bfail\w*\b|\berrors?\b|\bfaults?\b/i],
    terms: ["failure", "failed", "error", "fault"],
  },
];

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "after",
  "can",
  "could",
  "does",
  "for",
  "help",
  "is",
  "it",
  "me",
  "my",
  "not",
  "of",
  "on",
  "please",
  "t",
  "that",
  "the",
  "this",
  "to",
  "up",
  "will",
  "with",
  "won",
  "would",
]);
const GENERIC_WORDS = new Set([
  "actuator",
  "connect",
  "connection",
  "error",
  "fail",
  "failure",
  "fault",
  "issue",
  "joint",
  "motor",
  "problem",
  "robot",
]);

function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[_/\\>-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stem(token: string) {
  if (/^\d+$/.test(token) || token.length < 5) return token;
  if (token.endsWith("ies")) return token.slice(0, -3) + "y";
  if (token.endsWith("ing")) return token.slice(0, -3);
  if (token.endsWith("ied")) return token.slice(0, -3) + "y";
  if (token.endsWith("ed")) return token.slice(0, -2);
  if (token.endsWith("es") && token.length > 6) return token.slice(0, -2);
  if (token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

function tokens(value: string) {
  const words = normalize(value).match(/[a-z0-9]+|[\u3400-\u9fff]/g) ?? [];
  return new Set(words.filter((word) => !STOP_WORDS.has(word)).map(stem));
}

function productFromText(value?: string): SopPackId | undefined {
  if (!value) return undefined;
  const text = normalize(value);
  if (/(?<![a-z0-9])a2w?(?![a-z0-9])/i.test(text)) return "a2";
  if (/(?<![a-z0-9])g1(?:\s*edu)?(?![a-z0-9])/i.test(text)) return "g1";
  if (/(?<![a-z0-9])h2(?![a-z0-9])/i.test(text)) return "h2";
  if (/(?<![a-z0-9])r1(?![a-z0-9])/i.test(text)) return "r1";
  return undefined;
}

export function detectSopProduct(query = "", productId?: string) {
  return productFromText(query) ?? productFromText(productId);
}

export function hasStandingIntent(query: string) {
  return SYNONYM_GROUPS[0].patterns.some((pattern) => pattern.test(query));
}

let cache: readonly SopIndexEntry[] | undefined;
const nodeIds = new Map<string, Set<string>>();

function indexFlow(packId: SopPackId, flow: SopFlow): SopIndexEntry {
  nodeIds.set(`${packId}/${flow.id}`, new Set(Object.keys(flow.nodes)));
  return {
    packId,
    flowId: flow.id,
    type: flow.type,
    category: flow.category,
    title: flow.title,
    triggers: [...(flow.triggers ?? [])],
    nodeTitles: Object.values(flow.nodes)
      .map((node) => node.title ?? node.text?.split("\n")[0] ?? "")
      .filter(Boolean)
      .map((title) => title.slice(0, 160)),
  };
}

export function getSopIndex(): readonly SopIndexEntry[] {
  if (cache) return cache;
  const entries: SopIndexEntry[] = [];
  for (const packId of PACK_IDS) {
    const file = join(
      process.cwd(),
      "public",
      "sop-packs",
      packId,
      `${packId}.sop.json`,
    );
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!validateSopPack(raw).valid)
      throw new Error(`Invalid SOP pack: ${packId}`);
    const pack = raw as SopPack;
    for (const flow of pack.flows) entries.push(indexFlow(packId, flow));
  }
  cache = entries;
  return entries;
}

export function findIndexedSopFlow(packId: string, flowId: string) {
  return getSopIndex().find(
    (entry) => entry.packId === packId && entry.flowId === flowId,
  );
}

export function isIndexedSopNode(
  packId: string,
  flowId: string,
  nodeId: string,
) {
  getSopIndex();
  return nodeIds.get(`${packId}/${flowId}`)?.has(nodeId) ?? false;
}

function standingReason(flowId: string, chinese: boolean) {
  const reasons: Record<(typeof STANDING_FLOWS)[number], [string, string]> = {
    "2-10-emergency-stop-triggered": [
      "Emergency stop or zero torque can leave the robot unable to stand.",
      "急停或零力矩可能导致机器人无法站立。",
    ],
    "3-1-2-loss-of-communication-with-the-entire-leg-motor-assembly": [
      "Check this when the robot cannot stand after power-on and the leg motor assembly may be disconnected.",
      "适用于开机后无法站立，且可能伴随腿部电机组件通信中断的情况。",
    ],
    "3-1-3-loss-of-communication-with-all-motors": [
      "Check this when the whole robot cannot stand and multiple or all motors may be disconnected.",
      "适用于整机无法站立，且可能伴随多个或全部电机失联的情况。",
    ],
  };
  const reason = reasons[flowId as (typeof STANDING_FLOWS)[number]];
  return reason?.[chinese ? 1 : 0];
}

export function rankSopFlows(
  query: string,
  productId?: string,
  limit = 8,
): RankedSopFlow[] {
  const product = detectSopProduct(query, productId);
  const normalizedQuery = normalize(query);
  const matchedTerms = SYNONYM_GROUPS.filter((group) =>
    group.patterns.some((pattern) => pattern.test(query)),
  ).flatMap((group) => group.terms);
  const queryTokens = tokens([normalizedQuery, ...matchedTerms].join(" "));
  for (const alias of ["a2", "a2w", "g1", "edu", "h2", "r1"])
    queryTokens.delete(alias);
  const codes = normalizedQuery.match(/(?<![a-z0-9])\d{3}(?![a-z0-9])/g) ?? [];
  const standing = hasStandingIntent(query);
  const chinese = /[\u3400-\u9fff]/.test(query);
  const ranked: RankedSopFlow[] = [];

  for (const entry of getSopIndex()) {
    if (product && entry.packId !== product) continue;
    const title = normalize(entry.title);
    const flowId = normalize(entry.flowId);
    const triggers = entry.triggers.map(normalize);
    const titles = entry.nodeTitles.map(normalize);
    const titleTokens = tokens(entry.title);
    const idTokens = tokens(entry.flowId);
    const triggerTokens = tokens(entry.triggers.join(" "));
    const nodeTokens = tokens(entry.nodeTitles.join(" "));
    const categoryTokens = tokens(entry.category ?? "");
    const hits = new Set<string>();
    let score = 0;

    for (const code of codes) {
      if (
        flowId.includes(code) ||
        title.includes(code) ||
        triggers.some((trigger) => trigger.includes(code))
      ) {
        score += 40;
        hits.add(code);
      }
    }

    if (
      normalizedQuery.length >= 4 &&
      (title.includes(normalizedQuery) ||
        triggers.some((trigger) => trigger.includes(normalizedQuery)))
    )
      score += 20;

    for (const phrase of matchedTerms) {
      const term = normalize(phrase);
      if (term.length < 3) continue;
      if (title.includes(term)) {
        score += 12;
        hits.add(phrase);
      }
      if (triggers.some((trigger) => trigger.includes(term))) {
        score += 14;
        hits.add(phrase);
      }
      if (titles.some((nodeTitle) => nodeTitle.includes(term))) score += 3;
    }

    for (const token of queryTokens) {
      if (token.length < 2 && !/^\d$/.test(token)) continue;
      const weight = GENERIC_WORDS.has(token) ? 0.4 : 1;
      let best = 0;
      if (idTokens.has(token)) best = /^\d+$/.test(token) ? 12 : 3 * weight;
      if (triggerTokens.has(token)) best = Math.max(best, 5 * weight);
      if (titleTokens.has(token)) best = Math.max(best, 4 * weight);
      if (nodeTokens.has(token)) best = Math.max(best, 1.5 * weight);
      if (categoryTokens.has(token)) best = Math.max(best, weight);
      if (best > 0) {
        score += best;
        hits.add(token);
      }
    }

    if (entry.packId === "a2" && standing) {
      if ((STANDING_FLOWS as readonly string[]).includes(entry.flowId))
        score += 36 - STANDING_FLOWS.indexOf(entry.flowId as (typeof STANDING_FLOWS)[number]);
      else if (entry.flowId === "4-5-1-abnormal-fall") score += 10;
    }

    if (score <= 0) continue;
    const specialReason = standingReason(entry.flowId, chinese);
    const labels = [...hits].slice(0, 4);
    const reason =
      specialReason ??
      (chinese
        ? `命中 ${labels.join("、") || "相关症状"} 的 SOP 流程。`
        : `Matches ${labels.join(", ") || "the reported symptom"} in this SOP flow.`);
    ranked.push({ ...entry, score, reason });
  }

  return ranked
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.type === b.type ? 0 : a.type === "troubleshoot" ? -1 : 1) ||
        a.flowId.localeCompare(b.flowId),
    )
    .slice(0, Math.max(1, Math.min(20, limit)));
}
