import type { SopNode, SopPack, SopSessionState } from "./sop-pack";
import { findSopFlow, getSopNode, validateSopPack } from "./sop-pack";
import type { AgentTurnInput, Reply } from "./types";

export type SopPackId = "a2" | "g1" | "h2" | "r1";

export function sopPackIdForProduct(product?: string): SopPackId | undefined {
  switch (product?.toLowerCase()) {
    case "a2":
    case "a2w":
      return "a2";
    case "g1":
      return "g1";
    case "h2":
      return "h2";
    case "r1":
      return "r1";
    default:
      return undefined;
  }
}

/** 旧 guided Guide 仅本地递增索引，不触发后端 turn。 */
export function advanceGuideStep(reply: Reply): Reply | undefined {
  const guide = reply.guide;
  const step = reply.context.step ?? 0;
  if (guide?.mode !== "guided" || step < 0 || step + 1 >= guide.steps.length)
    return undefined;
  return { ...reply, context: { ...reply.context, step: step + 1 } };
}

export type SopNodeKind =
  "question" | "action" | "measurement" | "jump" | "outcome" | "unknown";

export interface NormalizedMedia {
  url: string;
  label?: string;
  type?: string;
  /** 来源字段，用于验证 media / image / images 均被合并覆盖 */
  field: "media" | "image" | "images";
  /** true 表示 CSP img-src 'self' 允许直接渲染 <img>；false 走外链 */
  local: boolean;
}

export interface MeasurementHint {
  label: string;
  op: string;
  value: number;
}

// Both private source paths (internal previews) and the protected public endpoint.
const LOCAL_MEDIA =
  /^\/(?:api\/flows|sop-packs)\/(?:a2|g1|h2|r1)\/[a-zA-Z0-9_./%-]+$/;

export function nodeKind(node: SopNode | undefined): SopNodeKind {
  switch (node?.type) {
    case "question":
    case "action":
    case "measurement":
    case "jump":
    case "outcome":
      return node.type;
    default:
      return "unknown";
  }
}

/** R1 兼容：标题优先 title ?? nodeId（正文由 nodeBody 单独渲染）。 */
export function nodeTitle(
  node: SopNode | undefined,
  fallbackId: string,
): string {
  return node?.title ?? fallbackId;
}

/** R1 兼容：正文 body ?? text。 */
export function nodeBody(node: SopNode | undefined): string {
  return node?.body ?? node?.text ?? "";
}

export function outcomeSummary(node: SopNode | undefined): string {
  if (node?.type !== "outcome") return "";
  return node.summary ?? node.text ?? node.body ?? "";
}

/**
 * 合并归一化 media / image / images[]，按出现顺序去重，
 * 保证 R1 节点既不空白也不漏图。外部 URL 返回 local=false 走外链。
 */
export function normalizeMedia(node: SopNode | undefined): NormalizedMedia[] {
  if (!node) return [];
  const raw: Array<Omit<NormalizedMedia, "local">> = [];

  for (const item of node.media ?? []) {
    if (!item?.url) continue;
    raw.push({
      url: item.url,
      label: item.label,
      type: item.type,
      field: "media",
    });
  }
  if (node.image) raw.push({ url: node.image, type: "image", field: "image" });
  for (const url of node.images ?? [])
    raw.push({ url, type: "image", field: "images" });

  const seen = new Set<string>();
  const out: NormalizedMedia[] = [];
  for (const item of raw) {
    const url = item.url.trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({
      ...item,
      url,
      local: LOCAL_MEDIA.test(url) && !/\.\.|%2e/i.test(url),
    });
  }
  return out;
}

/** 仅同源图片才走 <img>，其余一律外链，避免触发 CSP img-src 'self'。 */
export function imageMedia(node: SopNode | undefined): NormalizedMedia[] {
  return normalizeMedia(node).filter(
    (item) =>
      item.local &&
      (!item.type || item.type === "image" || item.type.startsWith("image/")),
  );
}

export function externalMedia(node: SopNode | undefined): NormalizedMedia[] {
  const local = new Set(imageMedia(node).map((item) => item.url));
  return normalizeMedia(node).filter(
    (item) => !local.has(item.url) && /^https:\/\//i.test(item.url),
  );
}

export function measurementHints(node: SopNode | undefined): MeasurementHint[] {
  if (node?.type !== "measurement") return [];
  return node.branches.map((branch) => ({
    label: branch.label ?? "",
    op: branch.op,
    value: branch.value,
  }));
}

/** 返回上一步后回填已采集的测量值（measurements 形如 "0 V"）。 */
export function measurementInputValue(
  node: SopNode | undefined,
  state: SopSessionState,
): string {
  if (node?.type !== "measurement") return "";
  const key = node.record_as ?? state.currentNodeId;
  const recorded = state.measurements[key];
  if (!recorded) return "";
  const numeric = Number.parseFloat(recorded);
  return Number.isFinite(numeric) ? String(numeric) : recorded;
}

export interface MissingContextField {
  id: string;
  label: string;
}

/** outcome 声明了 require_fields，但尚未采集到的字段（SN 等）。 */
export function missingContextFields(
  pack: SopPack,
  state: SopSessionState,
): MissingContextField[] {
  const flow = findSopFlow(pack, state.activeFlowId);
  const node = flow ? getSopNode(flow, state.currentNodeId) : undefined;
  if (node?.type !== "outcome") return [];
  const missing = new Set(
    (node.require_fields ?? []).filter((id) => {
      const value = state.measurements[id] ?? state.contextValues[id];
      return value === undefined || String(value).trim() === "";
    }),
  );
  const out: MissingContextField[] = [];
  for (const field of pack.context_fields ?? []) {
    if (missing.has(field.id)) out.push({ id: field.id, label: field.label });
    missing.delete(field.id);
  }
  for (const id of missing) out.push({ id, label: id.replaceAll("_", " ") });
  return out;
}

export interface SopFlowListItem {
  flowId: string;
  title: string;
  category?: string;
  type?: string;
  triggers: string[];
}

export function listSopFlows(pack: SopPack): SopFlowListItem[] {
  return pack.flows.map((flow) => ({
    flowId: flow.id,
    title: flow.title ?? flow.id,
    category: flow.category,
    type: flow.type,
    triggers: flow.triggers ?? [],
  }));
}

/** 目录默认只列主流程；通用子流程由 jump 自动进入。 */
export function listEntryFlows(pack: SopPack): SopFlowListItem[] {
  return listSopFlows(pack).filter((flow) => flow.type !== "subflow");
}

/** 按标题 / 触发词 / 分类过滤目录。 */
export function filterSopFlows(
  flows: SopFlowListItem[],
  query: string,
): SopFlowListItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return flows;
  return flows.filter((flow) =>
    [flow.title, flow.category ?? "", flow.flowId, ...flow.triggers]
      .join(" ")
      .toLowerCase()
      .includes(q),
  );
}

export interface LookupTable {
  key: string;
  title: string;
  columns: string[];
  rows: string[][];
}

/**
 * 通用速查表：真实包里的 lookups 是对象数组，而非原型中硬编码的
 * app_network_errors / motor_to_unit，因此按行键集动态取列。
 */
export function buildLookupTables(pack: SopPack): LookupTable[] {
  const tables: LookupTable[] = [];
  for (const [key, value] of Object.entries(pack.lookups ?? {})) {
    if (!Array.isArray(value) || value.length === 0) continue;
    if (
      !value.every(
        (row) => row && typeof row === "object" && !Array.isArray(row),
      )
    )
      continue;
    const columns: string[] = [];
    for (const row of value) {
      for (const column of Object.keys(row as Record<string, unknown>)) {
        if (!columns.includes(column)) columns.push(column);
      }
    }
    tables.push({
      key,
      title: key.replaceAll("_", " "),
      columns,
      rows: value.map((row) =>
        columns.map((column) => {
          const cell = (row as Record<string, unknown>)[column];
          return cell === undefined || cell === null ? "" : String(cell);
        }),
      ),
    });
  }
  return tables;
}

export interface DiagnosticTicketFields {
  problem: string;
  next: string;
  evidence: string;
  findings: string;
  references: string;
  serial: string;
}

/** 供 page.tsx 在打开 ContactPanel 时注入既有 CaseReport.fields。 */
export function diagnosticTicketFields(
  pack: SopPack,
  state: SopSessionState,
): DiagnosticTicketFields {
  const flow = findSopFlow(pack, state.activeFlowId);
  const node = flow && getSopNode(flow, state.currentNodeId);
  const title = flow?.title ?? state.activeFlowId;
  const evidence = Object.entries(state.measurements).map(
    ([key, value]) => key + ": " + value,
  );
  const steps = state.history.map(
    (step, i) => `${i + 1}. ${step.nodeTitle} -> ${step.choiceLabel}`,
  );
  const ids = new Set([
    ...state.history.map((s) => s.flowId),
    state.activeFlowId,
  ]);
  const references = [...ids].map((id) => {
    const source = findSopFlow(pack, id);
    return `${source?.title ?? id} · ${id} · v${source?.version ?? pack.meta.version ?? "1.0"}`;
  });
  // Keep identifiers in one editable PDF field. Never mix customer-entered
  // context values into the diagnostic evidence shared with analytics.
  return {
    problem: `Interactive SOP troubleshooting: ${title}`,
    evidence: [pack.meta.product + " · " + title, ...evidence].join("\n"),
    findings: [
      ...steps,
      node?.type === "outcome"
        ? "Guide conclusion · " + outcomeSummary(node)
        : "Current step · " + nodeTitle(node, state.currentNodeId),
      ...(node?.callouts ?? []).map((c) => c.text),
    ].join("\n"),
    next: node?.type === "outcome" ? outcomeSummary(node) : nodeBody(node),
    references: references.join("\n"),
    serial: state.contextValues.sn ?? "",
  };
}

export type FlowProgress = {
  packId: string;
  pack: SopPack;
  state: SopSessionState;
};

// IDs are resolved again from the server's current publication. No customer
// history, serial numbers, measurements or diagnostic report go to the model.
export function activeSopContext(
  progress?: FlowProgress,
): AgentTurnInput["activeSop"] {
  if (!progress) return;
  const { pack, state, packId } = progress;
  const flow = findSopFlow(pack, state.activeFlowId);
  const node = flow && getSopNode(flow, state.currentNodeId);
  if (!node) return;
  return {
    packId,
    flowId: state.activeFlowId,
    currentNodeId: state.currentNodeId,
    currentNodeTitle: (node.title?.trim() || state.currentNodeId).slice(0, 300),
  };
}

// An end node describes the guide's conclusion. Its existence is never a
// customer confirmation, and a suggested handoff is not a submitted ticket.
export function flowReply(progress: FlowProgress, product: string): Reply {
  const { pack, state } = progress;
  const flow = findSopFlow(pack, state.activeFlowId);
  const node = flow && getSopNode(flow, state.currentNodeId);
  const escalate = node?.type === "outcome" && node.status !== "resolved";
  const safety =
    escalate &&
    (node.status === "replace_part" ||
      node.callouts?.some((c) => c.level === "danger"));
  return {
    kind: escalate ? "contact" : "guided",
    message:
      node?.type === "outcome"
        ? outcomeSummary(node)
        : nodeTitle(node, state.currentNodeId),
    reason: safety
      ? "Safety concern"
      : escalate
        ? "Steps unsuccessful"
        : undefined,
    context: { product, guideId: flow?.guideId, version: flow?.version },
  };
}

const revisions = new WeakMap<SopPack, string>();
export function samePublishedPack(a: SopPack, b: SopPack) {
  return a === b || (revisions.has(a) && revisions.get(a) === revisions.get(b));
}
function packUrl(packId: string) {
  const id = sopPackIdForProduct(packId);
  if (!id) throw new Error("This model has no interactive guides.");
  return "/api/flows/" + id;
}

export async function fetchPublishedPack(packId: string): Promise<SopPack> {
  const response = await fetch(packUrl(packId), {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("This guide is unavailable.");
  const pack = (await response.json()) as SopPack;
  const etag = response.headers.get("etag")?.replace(/^W\//, "");
  if (!etag || !validateSopPack(pack).valid)
    throw new Error("This guide could not be verified.");
  revisions.set(pack, etag);
  return pack;
}

export async function isPublishedPackCurrent(packId: string, pack: SopPack) {
  const etag = revisions.get(pack);
  if (!etag) return false;
  const response = await fetch(packUrl(packId), {
    method: "HEAD",
    headers: { "If-None-Match": etag },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  return (
    response.status === 304 ||
    (response.ok && response.headers.get("etag")?.replace(/^W\//, "") === etag)
  );
}

export function hasDiagnosticTrail(state: SopSessionState): boolean {
  return state.history.length > 0 || Object.keys(state.measurements).length > 0;
}

export function stepCount(state: SopSessionState): number {
  return state.history.length + 1;
}
