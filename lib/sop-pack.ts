/**
 * `sop-pack v1.0` 引擎：类型定义、DAG 校验器与纯函数状态机。
 *
 * 纯 TypeScript、零 React 依赖，可同时用于前端交互、服务端与单测。
 * 所有排障步骤、测量阈值与安全提示均来自已校验的 `.sop.json`，本模块不生成任何维修参数。
 */

export type SopNodeType =
  "question" | "action" | "measurement" | "jump" | "outcome";

export type SopFlowType = "troubleshoot" | "subflow";

export type SopOutcomeStatus = "resolved" | "escalate" | "replace_part";

export type SopComparisonOp = "<" | "<=" | ">" | ">=" | "==";

export type SopCalloutLevel = "danger" | "warning" | "info";

export interface SopMedia {
  type: string;
  label?: string;
  url: string;
}

export interface SopCallout {
  level: SopCalloutLevel;
  text: string;
}

export interface SopOption {
  label: string;
  next: string;
}

export interface SopMeasurementBranch {
  op: SopComparisonOp;
  value: number;
  label?: string;
  next: string;
}

export interface SopNodeBase {
  /** Server-only marker, never copied to the customer graph. */
  editorOverride?: boolean;
  title?: string;
  /** 部分机型（如 R1）用 `text` 代替 `title` / `body`。 */
  text?: string;
  body?: string;
  app_path?: string;
  media?: SopMedia[];
  /** 部分机型（如 R1）用单张 `image` 或 `images[]` 代替 `media[]`。 */
  image?: string;
  images?: string[];
  callouts?: SopCallout[];
}

export interface QuestionNode extends SopNodeBase {
  type: "question";
  options: SopOption[];
}

export interface ActionNode extends SopNodeBase {
  type: "action";
  options?: SopOption[];
}

export interface MeasurementNode extends SopNodeBase {
  type: "measurement";
  unit?: string;
  record_as?: string;
  branches: SopMeasurementBranch[];
  /** No documented interpretation. Must point directly to an escalation. */
  otherwise?: string;
}

export interface JumpNode extends SopNodeBase {
  type: "jump";
  target_flow: string;
  return_to?: string;
}

export interface OutcomeNode extends SopNodeBase {
  type: "outcome";
  status: SopOutcomeStatus;
  summary?: string;
  parts?: string[];
  post_actions?: string[];
  require_fields?: string[];
}

export type SopNode =
  QuestionNode | ActionNode | MeasurementNode | JumpNode | OutcomeNode;

export interface SopFlow {
  guideId?: string;
  guideIds?: string[];
  guideRefs?: { id: string; title: string; version: number }[];
  version?: number;
  id: string;
  type: SopFlowType;
  category?: string;
  title: string;
  triggers?: string[];
  entry: string;
  nodes: Record<string, SopNode>;
}

export interface SopContextField {
  id: string;
  label: string;
  type: string;
  options?: string[];
}

export interface SopMeta {
  product: string;
  version?: string;
  lang?: string;
  global_safety_notice?: string;
}

export interface SopLookupEntry {
  component?: string;
  module?: string;
  [key: string]: string | undefined;
}

export interface SopPack {
  schema_version: string;
  meta: SopMeta;
  context_fields?: SopContextField[];
  lookups?: Record<string, SopLookupEntry[]>;
  flows: SopFlow[];
}

export interface SopTrailMeasurement {
  key: string;
  value: number;
  unit?: string;
}

export interface SopTrailItem {
  flowId: string;
  flowTitle: string;
  nodeId: string;
  nodeTitle: string;
  choiceLabel: string;
  measurement?: SopTrailMeasurement;
  /** A subflow may have returned by the time Back is pressed. */
  beforeJumpStack?: SopSubflowFrame[];
  timestamp: string;
}

export interface SopSubflowFrame {
  flowId: string;
  flowTitle: string;
  returnNodeId: string;
}

export interface SopSessionState {
  packId: string;
  activeFlowId: string;
  currentNodeId: string;
  history: SopTrailItem[];
  subflowStack: SopSubflowFrame[];
  measurements: Record<string, string>;
  contextValues: Record<string, string>;
}

export type SopAdvanceInput =
  { kind: "option"; index: number } | { kind: "measurement"; value: number };

export interface SopPackValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
  stats: { flows: number; nodes: number; lookups: number };
}

const NODE_TYPES: readonly SopNodeType[] = [
  "question",
  "action",
  "measurement",
  "jump",
  "outcome",
];

const COMPARISON_OPS: readonly SopComparisonOp[] = ["<", "<=", ">", ">=", "=="];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeType(value: string): value is SopNodeType {
  return (NODE_TYPES as readonly string[]).includes(value);
}

function isComparisonOp(value: string): value is SopComparisonOp {
  return (COMPARISON_OPS as readonly string[]).includes(value);
}

export function findSopFlow(
  pack: SopPack,
  flowId: string,
): SopFlow | undefined {
  return pack.flows.find((flow) => flow.id === flowId);
}

export function getSopNode(flow: SopFlow, nodeId: string): SopNode | undefined {
  return Object.hasOwn(flow.nodes, nodeId) ? flow.nodes[nodeId] : undefined;
}

function requireFlow(pack: SopPack, flowId: string): SopFlow {
  const flow = findSopFlow(pack, flowId);
  if (!flow) throw new Error(`未找到 flow: ${flowId}`);
  return flow;
}

function requireNode(flow: SopFlow, nodeId: string): SopNode {
  const node = getSopNode(flow, nodeId);
  if (!node) throw new Error(`未找到节点: ${flow.id}/${nodeId}`);
  return node;
}

/**
 * DAG 校验器：检查 schema_version、meta.product、flows 非空、entry 存在，
 * 并用 BFS 检查孤立节点、断链（option.next / branch.next / jump.target_flow / jump.return_to）
 * 与非法节点类型。断链与非法类型记为 error，孤立节点与不可达 outcome 记为 warning。
 */
export function validateSopPack(pack: unknown): SopPackValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const stats = { flows: 0, nodes: 0, lookups: 0 };

  if (!isRecord(pack)) {
    return { valid: false, errors: ["pack 必须是对象"], warnings, stats };
  }

  const schemaVersion = pack.schema_version;
  if (typeof schemaVersion !== "string" || schemaVersion.trim() === "") {
    errors.push("缺少 schema_version");
  } else if (schemaVersion !== "1.0") {
    warnings.push(
      `未知的 schema_version: ${schemaVersion}（本引擎按 1.0 解析）`,
    );
  }

  const meta = pack.meta;
  if (
    !isRecord(meta) ||
    typeof meta.product !== "string" ||
    meta.product.trim() === ""
  ) {
    errors.push("缺少 meta.product");
  }

  if (isRecord(pack.lookups)) stats.lookups = Object.keys(pack.lookups).length;

  const flows = pack.flows;
  if (!Array.isArray(flows) || flows.length === 0) {
    errors.push("flows 不能为空");
    return { valid: false, errors, warnings, stats };
  }
  stats.flows = flows.length;

  const flowIds = new Set<string>();
  const jumps = new Map<string, string[]>();
  for (const flow of flows) {
    if (
      !isRecord(flow) ||
      typeof flow.id !== "string" ||
      flow.id.trim() === ""
    ) {
      errors.push("存在缺少 id 的 flow");
      continue;
    }
    if (flowIds.has(flow.id)) errors.push(`重复的 flow id: ${flow.id}`);
    flowIds.add(flow.id);
  }

  for (const flow of flows) {
    if (!isRecord(flow) || typeof flow.id !== "string") continue;
    const flowId = flow.id;
    if (
      !["subflow", "troubleshoot"].includes(String(flow.type)) ||
      typeof flow.title !== "string" ||
      !flow.title.trim()
    ) {
      errors.push(`${flowId}: title and flow type are required`);
    }
    const nodes = flow.nodes;
    if (!isRecord(nodes) || Object.keys(nodes).length === 0) {
      errors.push(`flow ${flowId} 缺少节点`);
      continue;
    }

    const nodeIds = new Set(Object.keys(nodes));
    stats.nodes += nodeIds.size;

    const entry = flow.entry;
    const entryValid = typeof entry === "string" && nodeIds.has(entry);
    if (!entryValid)
      errors.push(`flow ${flowId} 的 entry 不存在: ${String(entry)}`);

    const edges = new Map<string, string[]>();

    for (const [nodeId, rawNode] of Object.entries(nodes)) {
      const label = `${flowId}/${nodeId}`;
      if (!isRecord(rawNode)) {
        errors.push(`${label} 不是合法的节点对象`);
        continue;
      }

      const type = rawNode.type;
      if (typeof type !== "string" || !isNodeType(type)) {
        errors.push(`${label} 非法节点类型: ${String(type)}`);
        continue;
      }

      const targets: string[] = [];
      if (
        type === "outcome" &&
        !["resolved", "escalate", "replace_part"].includes(
          String(rawNode.status),
        )
      ) {
        errors.push(`${label}: invalid outcome status`);
      }

      if (type === "question" || type === "action") {
        const options = rawNode.options;
        if (options === undefined) {
          if (type === "question")
            errors.push(`${label} question 节点缺少 options`);
          else errors.push(`${label} action 节点没有 options，无法继续推进`);
        } else if (!Array.isArray(options) || !options.length) {
          errors.push(`${label} options 必须是数组`);
        } else {
          options.forEach((option, index) => {
            if (!isRecord(option) || typeof option.next !== "string") {
              errors.push(`${label} options[${index}] 缺少 next`);
              return;
            }
            if (typeof option.label !== "string" || !option.label.trim()) {
              errors.push(`${label}: option needs a visible label`);
            }
            targets.push(option.next);
          });
        }
      } else if (type === "measurement") {
        const fallback = rawNode.otherwise;
        const stop = typeof fallback === "string" ? nodes[fallback] : undefined;
        if (
          typeof fallback !== "string" ||
          !isRecord(stop) ||
          stop.type !== "outcome" ||
          stop.status !== "escalate"
        ) {
          errors.push(
            `${label}: measurement needs an escalation target for unmatched readings`,
          );
        } else targets.push(fallback);
        const branches = rawNode.branches;
        if (!Array.isArray(branches) || branches.length === 0) {
          errors.push(`${label} measurement 节点缺少 branches`);
        } else {
          branches.forEach((branch, index) => {
            if (!isRecord(branch) || typeof branch.next !== "string") {
              errors.push(`${label} branches[${index}] 缺少 next`);
              return;
            }
            if (typeof branch.op !== "string" || !isComparisonOp(branch.op)) {
              errors.push(
                `${label} branches[${index}] 非法比较符: ${String(branch.op)}`,
              );
            }
            if (
              typeof branch.value !== "number" ||
              !Number.isFinite(branch.value)
            ) {
              errors.push(`${label} branches[${index}] 的 value 必须是数字`);
            }
            targets.push(branch.next);
          });
        }
      } else if (type === "jump") {
        const targetFlow = rawNode.target_flow;
        if (typeof targetFlow !== "string" || !flowIds.has(targetFlow)) {
          errors.push(`${label} jump.target_flow 断链: ${String(targetFlow)}`);
        } else {
          const references = jumps.get(flowId) ?? [];
          references.push(targetFlow);
          jumps.set(flowId, references);
        }
        const returnTo = rawNode.return_to;
        if (typeof returnTo === "string") targets.push(returnTo);
        if (
          returnTo !== undefined &&
          (typeof returnTo !== "string" || !nodeIds.has(returnTo))
        ) {
          errors.push(`${label} jump.return_to 断链: ${String(returnTo)}`);
        }
      }

      for (const target of targets) {
        if (!nodeIds.has(target)) errors.push(`${label} 出边断链: ${target}`);
      }
      if (targets.length > 0) edges.set(nodeId, targets);
    }

    if (!entryValid) continue;

    if (cyclic(edges))
      errors.push(`${flowId}: a decision must not create a loop`);
    const reachable = new Set<string>([entry as string]);
    const queue: string[] = [entry as string];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const target of edges.get(current) ?? []) {
        if (!reachable.has(target)) {
          reachable.add(target);
          queue.push(target);
        }
      }
    }

    for (const nodeId of nodeIds) {
      if (!reachable.has(nodeId))
        warnings.push(`${flowId}/${nodeId} 为孤立节点（从 entry 不可达）`);
    }

    const hasOutcome = [...reachable].some((nodeId) => {
      const node = nodes[nodeId];
      return isRecord(node) && node.type === "outcome";
    });
    if (
      !hasOutcome &&
      ![...reachable].some(
        (id) => (nodes[id] as SopNode | undefined)?.type === "jump",
      )
    )
      warnings.push(`flow ${flowId} 从 entry 出发没有可达的 outcome 节点`);
  }

  if (cyclic(jumps)) errors.push("A procedure cannot jump back to itself");
  return { valid: errors.length === 0, errors, warnings, stats };
}

// Kahn's algorithm avoids recursive calls on malformed or deeply nested data.
function cyclic(edges: Map<string, string[]>) {
  const incoming = new Map<string, number>();
  for (const [id, targets] of edges) {
    if (!incoming.has(id)) incoming.set(id, 0);
    for (const t of targets) incoming.set(t, (incoming.get(t) ?? 0) + 1);
  }
  const ready = [...incoming.keys()].filter((id) => incoming.get(id) === 0);
  for (const id of ready) {
    for (const t of edges.get(id) ?? []) {
      const left = incoming.get(t)! - 1;
      incoming.set(t, left);
      if (!left) ready.push(t);
    }
  }
  return ready.length !== incoming.size;
}

function formatMeasurement(measurement: SopTrailMeasurement): string {
  return measurement.unit
    ? `${measurement.value} ${measurement.unit}`
    : String(measurement.value);
}

/**
 * 若当前节点是 `jump`，压栈并进入目标子流程的入口；若入口仍是 `jump` 则继续展开。
 * `fallbackReturnNodeId` 用于 `jump.return_to` 缺省时回退到发起跳转的节点。
 */
function resolveJumps(
  pack: SopPack,
  state: SopSessionState,
  fallbackReturnNodeId: string,
): SopSessionState {
  let next = state;
  let fallback = fallbackReturnNodeId;
  const visited = new Set<string>();

  for (;;) {
    const flow = requireFlow(pack, next.activeFlowId);
    const node = requireNode(flow, next.currentNodeId);
    if (node.type !== "jump") return next;

    const target = requireFlow(pack, node.target_flow);
    const key = `${flow.id} -> ${target.id}`;
    if (visited.has(key)) throw new Error(`jump 出现循环: ${key}`);
    visited.add(key);

    next = {
      ...next,
      activeFlowId: target.id,
      currentNodeId: target.entry,
      subflowStack: [
        ...next.subflowStack,
        {
          flowId: flow.id,
          flowTitle: flow.title,
          returnNodeId: node.return_to ?? fallback,
        },
      ],
    };
    fallback = target.entry;
  }
}

/** 初始化会话状态；若入口节点即为 `jump`，自动展开进入子流程。 */
export function startSopFlow(
  pack: SopPack,
  flowId: string,
  initialContext?: Record<string, string>,
): SopSessionState {
  const flow = requireFlow(pack, flowId);
  const state: SopSessionState = {
    packId: pack.meta.product,
    activeFlowId: flow.id,
    currentNodeId: flow.entry,
    history: [],
    subflowStack: [],
    measurements: {},
    contextValues: { ...initialContext },
  };
  return resolveJumps(pack, state, flow.entry);
}

/** 按分支顺序匹配第一个满足条件的测量分支；无匹配返回 null。 */
export function evaluateMeasurement(
  value: number,
  branches: SopMeasurementBranch[],
): SopMeasurementBranch | null {
  if (!Number.isFinite(value)) return null;
  for (const branch of branches) {
    switch (branch.op) {
      case "<":
        if (value < branch.value) return branch;
        break;
      case "<=":
        if (value <= branch.value) return branch;
        break;
      case ">":
        if (value > branch.value) return branch;
        break;
      case ">=":
        if (value >= branch.value) return branch;
        break;
      case "==":
        if (value === branch.value) return branch;
        break;
      default:
        break;
    }
  }
  return null;
}

/** 处理选项点击或测量值提交，返回新的不可变状态；命中 `jump` 时自动压栈进入子流程。 */
export function advanceSopNode(
  pack: SopPack,
  state: SopSessionState,
  input: SopAdvanceInput,
): SopSessionState {
  const flow = requireFlow(pack, state.activeFlowId);
  const nodeId = state.currentNodeId;
  const node = requireNode(flow, nodeId);

  let nextNodeId: string;
  let choiceLabel: string;
  let measurement: SopTrailMeasurement | undefined;

  if (input.kind === "option") {
    if (node.type !== "question" && node.type !== "action") {
      throw new Error(`节点 ${flow.id}/${nodeId} 不接受选项输入`);
    }
    const option = (node.options ?? [])[input.index];
    if (!option)
      throw new Error(
        `节点 ${flow.id}/${nodeId} 没有索引为 ${input.index} 的选项`,
      );
    nextNodeId = option.next;
    choiceLabel = option.label;
  } else {
    if (node.type !== "measurement") {
      throw new Error(`节点 ${flow.id}/${nodeId} 不接受测量值`);
    }
    // Voltage rules in these SOPs specify non-negative magnitudes only.
    // Never silently treat a reversed polarity as a low-voltage diagnosis.
    const branch =
      node.unit === "V" && input.value < 0
        ? null
        : evaluateMeasurement(input.value, node.branches);
    const target = branch?.next ?? node.otherwise;
    if (!target)
      throw new Error("Invalid SOP. No escalation path for this reading.");
    if (!Number.isFinite(input.value)) {
      return { ...state, currentNodeId: target };
    }
    measurement = {
      key: node.record_as ?? nodeId,
      value: input.value,
      ...(node.unit ? { unit: node.unit } : {}),
    };
    const reading = formatMeasurement(measurement);
    choiceLabel = !branch
      ? `${reading} → Outside documented rules`
      : branch.label
        ? `${reading} → ${branch.label}`
        : reading;
    nextNodeId = target;
  }

  const item: SopTrailItem = {
    flowId: flow.id,
    flowTitle: flow.title,
    nodeId,
    nodeTitle: node.title ?? node.text ?? nodeId,
    choiceLabel,
    ...(measurement ? { measurement } : {}),
    ...(state.subflowStack.length
      ? { beforeJumpStack: state.subflowStack }
      : {}),
    timestamp: new Date().toISOString(),
  };

  const nextState: SopSessionState = {
    ...state,
    currentNodeId: nextNodeId,
    history: [...state.history, item],
    measurements: measurement
      ? {
          ...state.measurements,
          [measurement.key]: formatMeasurement(measurement),
        }
      : state.measurements,
  };

  return resolveJumps(pack, nextState, nodeId);
}

/** 回退一步并恢复历史状态（含测量读数与子流程栈）；无历史时原样返回。 */
export function goBackSopStep(state: SopSessionState): SopSessionState {
  const last = state.history[state.history.length - 1];
  if (!last) return state;

  const history = state.history.slice(0, -1);

  let subflowStack = last.beforeJumpStack ?? state.subflowStack;
  if (!last.beforeJumpStack && last.flowId !== state.activeFlowId) {
    for (let index = subflowStack.length - 1; index >= 0; index -= 1) {
      if (subflowStack[index].flowId === last.flowId) {
        subflowStack = subflowStack.slice(0, index);
        break;
      }
    }
  }

  const measurements: Record<string, string> = {};
  for (const item of history) {
    if (item.measurement)
      measurements[item.measurement.key] = formatMeasurement(item.measurement);
  }
  // 返回测量节点时保留本次读数供输入框回填；继续 Back 则按剩余历史清除。
  if (last.measurement)
    measurements[last.measurement.key] = formatMeasurement(last.measurement);

  return {
    ...state,
    activeFlowId: last.flowId,
    currentNodeId: last.nodeId,
    history,
    subflowStack,
    measurements,
  };
}

/** 从子流程返回父流程的 `returnNodeId`；不在子流程中时原样返回。 */
export function returnFromSubflow(
  pack: SopPack,
  state: SopSessionState,
): SopSessionState {
  const frame = state.subflowStack[state.subflowStack.length - 1];
  if (!frame) return state;

  const flow = requireFlow(pack, frame.flowId);
  requireNode(flow, frame.returnNodeId);

  return resolveJumps(
    pack,
    {
      ...state,
      activeFlowId: frame.flowId,
      currentNodeId: frame.returnNodeId,
      subflowStack: state.subflowStack.slice(0, -1),
    },
    frame.returnNodeId,
  );
}

/** 生成结构化纯文本诊断轨迹（机型、SN、步骤链、测量读数、结论与建议换件）。 */
export function formatDiagnosticSummary(
  pack: SopPack,
  state: SopSessionState,
): string {
  const flow = requireFlow(pack, state.activeFlowId);
  const node = requireNode(flow, state.currentNodeId);
  const lines: string[] = [];

  lines.push("=== STANDARD DIAGNOSTIC REPORT ===");
  lines.push(
    `Product: ${pack.meta.product}${pack.meta.version ? ` (${pack.meta.version})` : ""}`,
  );
  lines.push(`Robot SN: ${state.contextValues.sn ?? "N/A"}`);
  const extras = Object.entries(state.contextValues).filter(
    ([key]) => key !== "sn",
  );
  if (extras.length > 0) {
    lines.push(
      `Configuration: ${extras.map(([key, value]) => `${key}=${value}`).join(", ")}`,
    );
  }
  lines.push(`Troubleshooting Flow: ${flow.title} (${flow.id})`);
  lines.push(
    `Timestamp: ${state.history[state.history.length - 1]?.timestamp ?? new Date().toISOString()}`,
  );

  lines.push("");
  lines.push("--- Steps & Measurements Taken ---");
  if (state.history.length === 0) lines.push("(no steps recorded)");
  state.history.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.nodeTitle}`);
    lines.push(`   -> ${item.choiceLabel}`);
  });

  lines.push("");
  lines.push("--- Measurements ---");
  const measurements = Object.entries(state.measurements);
  if (measurements.length === 0) lines.push("(none)");
  for (const [key, value] of measurements) lines.push(`${key}: ${value}`);

  lines.push("");
  lines.push("--- Diagnosis Outcome ---");
  if (node.type === "outcome") {
    lines.push(`Status: ${node.status.toUpperCase()}`);
    lines.push(`Summary: ${node.summary ?? node.text ?? ""}`);
    if (node.parts?.length)
      lines.push(`Recommended Parts: ${node.parts.join(", ")}`);
    for (const action of node.post_actions ?? [])
      lines.push(`Post Action: ${action}`);
    const missing = (node.require_fields ?? []).filter(
      (key) => !state.contextValues[key] && !state.measurements[key],
    );
    if (missing.length > 0)
      lines.push(`Additional information for support: ${missing.join(", ")}`);
  } else {
    lines.push("Status: IN PROGRESS");
    lines.push(
      `Current Step: ${node.title ?? node.text ?? state.currentNodeId}`,
    );
  }

  return lines.join("\n");
}
