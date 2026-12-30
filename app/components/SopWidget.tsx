"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Copy,
  CornerUpLeft,
  GitBranch,
  Headphones,
  Info,
  ListChecks,
  RotateCcw,
  Search,
  Table,
  TriangleAlert,
  Wrench,
  X,
  ZoomIn,
} from "lucide-react";
import type { SopNode, SopPack, SopSessionState } from "@/lib/sop-pack";
import {
  advanceSopNode,
  findSopFlow,
  formatDiagnosticSummary,
  getSopNode,
  goBackSopStep,
  returnFromSubflow,
  startSopFlow,
} from "@/lib/sop-pack";
import {
  buildLookupTables,
  externalMedia,
  filterSopFlows,
  hasDiagnosticTrail,
  imageMedia,
  isPublishedPackCurrent,
  samePublishedPack,
  listEntryFlows,
  measurementHints,
  measurementInputValue,
  missingContextFields,
  nodeBody,
  nodeKind,
  nodeTitle,
  outcomeSummary,
  stepCount,
} from "@/lib/sop-widget";

export interface SopFocusMedia {
  packId: string;
  flowId: string;
  nodeId: string;
  title: string;
  url: string;
  label?: string;
  flowTitle?: string;
  step?: number;
  gallery?: { url: string; label?: string }[];
}

export interface SopWidgetProps {
  pack: SopPack;
  packId: string;
  flowId: string;
  initialNodeId?: string;
  /** 打开本地图片时复用 page.tsx 现有 PictureViewer 弹窗 */
  onOpenPicture?: (image: SopFocusMedia) => void;
  /** 桌面端（>=1024px）右侧栏联动当前步骤 HD 图与上下文 */
  onFocusMedia?: (image: SopFocusMedia | undefined) => void;
  verify?: () => Promise<boolean>;
  onStateChange?: (state: SopSessionState) => void;
  onOpenSupport?: (pack: SopPack, state: SopSessionState) => void;
  onConfirmSolved?: () => void;
  onOpenGuide?: (
    id: string,
    version: number,
    source: HTMLButtonElement,
  ) => void;
  /** Triage 卡场景：返回候选列表 */
  onBackToTriage?: () => void;
  initialState?: SopSessionState;
  className?: string;
}

export interface TriageCandidate {
  packId: string;
  flowId: string;
  title: string;
  category?: string;
  reason?: string;
}

export interface SopTriageCardProps {
  prompt?: string;
  candidates: TriageCandidate[];
  mode?: "triage" | "catalog";
  onClearStep?: () => void;
  loadPack: (packId: string) => Promise<SopPack>;
  onOpenPicture?: (image: SopFocusMedia) => void;
  onFocusMedia?: (image: SopFocusMedia | undefined) => void;
  onStateChange?: (
    packId: string,
    flowId: string,
    state: SopSessionState,
    pack: SopPack,
  ) => void;
  onOpenSupport?: (pack: SopPack, state: SopSessionState) => void;
  onConfirmSolved?: () => void;
  onOpenGuide?: (
    id: string,
    version: number,
    source: HTMLButtonElement,
  ) => void;
  className?: string;
}

const OUTCOME_LABEL: Record<string, string> = {
  resolved: "Did this solve the problem?",
  replace_part: "Service review required",
  escalate: "Escalate to support",
};

function OutcomeIcon({ status }: { status: string | undefined }) {
  if (status === "resolved") return <CircleCheck size={18} aria-hidden />;
  if (status === "replace_part") return <Wrench size={18} aria-hidden />;
  return <Headphones size={18} aria-hidden />;
}

/* ------------------------------------------------------------------ */
/* 轻量安全 Markdown：加粗 / 行内代码 / 有序无序列表 / 外链；不渲染 HTML   */
/* ------------------------------------------------------------------ */

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern =
    /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:https?:\/\/)[^\s)]+\))/g;
  let cursor = 0;
  let key = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) out.push(text.slice(cursor, index));
    const token = match[0];
    if (token.startsWith("**")) {
      out.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`")) {
      out.push(<code key={key++}>{token.slice(1, -1)}</code>);
    } else {
      const inner = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (inner) {
        out.push(
          <a
            key={key++}
            href={inner[2]}
            target="_blank"
            rel="noreferrer"
            className="sop-md-link"
          >
            {inner[1]}
            <ArrowUpRight size={12} aria-hidden />
          </a>,
        );
      }
    }
    cursor = index + token.length;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

/** 真实包正文存在裸 URL（非 Markdown 链接），自动转外链。 */
function renderLine(text: string): ReactNode {
  return renderInline(text).map((node, index) => {
    if (typeof node !== "string")
      return <Fragment key={index}>{node}</Fragment>;
    const parts = node.split(/(https?:\/\/[^\s]+)/g);
    return (
      <Fragment key={index}>
        {parts.map((part, partIndex) =>
          /^https?:\/\//.test(part) ? (
            <a
              key={partIndex}
              href={part}
              target="_blank"
              rel="noreferrer"
              className="sop-md-link"
            >
              {part}
              <ArrowUpRight size={12} aria-hidden />
            </a>
          ) : (
            <Fragment key={partIndex}>{part}</Fragment>
          ),
        )}
      </Fragment>
    );
  });
}

export function SafeMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => {
    type Block =
      | { kind: "paragraph"; lines: string[] }
      | { kind: "ordered"; items: string[] }
      | { kind: "unordered"; items: string[] };
    const result: Block[] = [];
    let current: Block | undefined;
    const push = (block: Block) => {
      result.push(block);
      current = block;
    };
    for (const raw of text.split("\n")) {
      const line = raw.trimEnd();
      if (!line.trim()) {
        current = undefined;
        continue;
      }
      const ordered = /^\s*\d+[.)]\s+/.exec(line);
      const unordered = /^\s*[-*•]\s+/.exec(line);
      if (ordered) {
        const item = line.slice(ordered[0].length);
        if (current?.kind === "ordered") current.items.push(item);
        else push({ kind: "ordered", items: [item] });
      } else if (unordered) {
        const item = line.slice(unordered[0].length);
        if (current?.kind === "unordered") current.items.push(item);
        else push({ kind: "unordered", items: [item] });
      } else if (current?.kind === "paragraph") {
        current.lines.push(line);
      } else {
        push({ kind: "paragraph", lines: [line] });
      }
    }
    return result;
  }, [text]);

  return (
    <div className="sop-md">
      {blocks.map((block, index) => {
        if (block.kind === "ordered") {
          return (
            <ol key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderLine(item)}</li>
              ))}
            </ol>
          );
        }
        if (block.kind === "unordered") {
          return (
            <ul key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderLine(item)}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index}>
            {block.lines.map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 ? <br /> : null}
                {renderLine(line)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

function Callouts({ node }: { node: SopNode }) {
  if (!node.callouts?.length) return null;
  return (
    <div className="sop-callouts">
      {node.callouts.map((callout, index) => {
        const level = callout.level ?? "info";
        return (
          <div
            className={`sop-callout sop-callout-${level}`}
            key={index}
            role={level === "danger" ? "alert" : undefined}
          >
            {level === "danger" ? (
              <CircleAlert size={16} aria-hidden />
            ) : level === "warning" ? (
              <TriangleAlert size={16} aria-hidden />
            ) : (
              <Info size={16} aria-hidden />
            )}
            <SafeMarkdown text={callout.text} />
          </div>
        );
      })}
    </div>
  );
}

function MediaGallery({
  node,
  title,
  packId,
  flowId,
  nodeId,
  onOpenPicture,
}: {
  node: SopNode;
  title: string;
  packId: string;
  flowId: string;
  nodeId: string;
  onOpenPicture?: (image: SopFocusMedia) => void;
}) {
  const local = imageMedia(node);
  const external = externalMedia(node);
  if (local.length === 0 && external.length === 0) return null;

  return (
    <div className="sop-media">
      {local.length > 0 ? (
        <div className="sop-thumbs">
          {local.map((item, index) => (
            <button
              key={item.url}
              type="button"
              className="sop-thumb"
              onClick={() =>
                onOpenPicture?.({
                  packId,
                  flowId,
                  nodeId,
                  title,
                  url: item.url,
                  label: item.label,
                })
              }
              aria-label={
                item.label
                  ? `Enlarge: ${item.label}`
                  : `Enlarge photo ${index + 1}`
              }
            >
              <img
                src={item.url}
                alt={item.label ?? `${title} — photo ${index + 1}`}
                loading="lazy"
              />
              <span className="sop-thumb-label">
                <ZoomIn size={12} aria-hidden />
                {item.label ?? `Photo ${index + 1}`}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {external.length > 0 ? (
        <div className="sop-media-links">
          {external.map((item) => (
            <a
              key={item.url}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="sop-media-link"
            >
              <ArrowUpRight size={13} aria-hidden />
              {item.label ?? item.url}
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SopWidget renders one node of the current published procedure. */
/* ------------------------------------------------------------------ */

export function SopWidget({
  pack,
  packId,
  flowId,
  initialNodeId,
  onOpenPicture,
  onFocusMedia,
  onStateChange,
  onOpenSupport,
  onBackToTriage,
  onConfirmSolved,
  onOpenGuide,
  verify,
  initialState,
  className,
}: SopWidgetProps) {
  const [state, setState] = useState<SopSessionState>(() => {
    if (initialState) return initialState;
    const started = startSopFlow(pack, flowId);
    return initialNodeId
      ? { ...started, currentNodeId: initialNodeId }
      : started;
  });
  const [measurementDraft, setMeasurementDraft] = useState("");
  const [trailOpen, setTrailOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const flow = findSopFlow(pack, state.activeFlowId);
  const node = flow ? getSopNode(flow, state.currentNodeId) : undefined;
  const kind = nodeKind(node);
  const title = nodeTitle(node, state.currentNodeId.replaceAll("_", " "));
  const body = nodeBody(node);
  const images = useMemo(() => imageMedia(node), [node]);
  const subflowFrame = state.subflowStack.at(-1);
  const missing = missingContextFields(pack, { ...state, contextValues: {} });
  const [problem, setProblem] = useState("");
  const [checking, setChecking] = useState(false);
  const pending = useRef(false);
  const hints = node?.callouts?.some((c) => c.level === "danger")
    ? []
    : measurementHints(node);
  const safety = pack.meta?.global_safety_notice;
  // Related material must be a current, server-approved binding, never
  // a title search or a user-supplied link. Pause it at a safety handoff.
  const refs =
    node &&
    node.type !== "measurement" &&
    (node.type !== "outcome" || node.status === "resolved") &&
    !node.callouts?.some((c) => c.level === "danger")
      ? (flow?.guideRefs ?? []).filter((r) => flow?.guideIds?.includes(r.id))
      : [];
  const guideLinks = refs.map((ref) => (
    <button
      type="button"
      key={ref.id}
      className="guide-link"
      onClick={(e) => {
        const source = e.currentTarget;
        void navigate(() => onOpenGuide?.(ref.id, ref.version, source));
      }}
    >
      <BookOpen size={16} aria-hidden />
      <span>
        {ref.title}
        <small>View full guide · v{ref.version}</small>
      </span>
      <ArrowRight size={16} aria-hidden />
    </button>
  ));

  // Context changes remain on-device. Only navigation checks the publication version.
  useEffect(() => {
    onStateChange?.(state);
  }, [state, onStateChange]);

  // 桌面端右侧栏联动：当前节点有图片时推送 HD 图与上下文。
  const focusMedia = useMemo<SopFocusMedia | undefined>(() => {
    const first = images[0];
    if (!first) return undefined;
    return {
      packId,
      flowId: state.activeFlowId,
      nodeId: state.currentNodeId,
      title,
      url: first.url,
      label: first.label,
      flowTitle: flow?.title,
      step: stepCount(state),
      gallery: images,
    };
  }, [
    images,
    packId,
    state.activeFlowId,
    state.currentNodeId,
    state.history,
    title,
    flow?.title,
  ]);

  useEffect(() => {
    onFocusMedia?.(focusMedia);
  }, [focusMedia, onFocusMedia]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  // 回到 measurement 节点时回填已采集数值。
  useEffect(() => {
    if (kind === "measurement")
      setMeasurementDraft(measurementInputValue(node, state));
  }, [kind, node, state]);

  const commit = useCallback((next: SopSessionState) => {
    setCopied(false);
    setProblem("");
    setState(next);
  }, []);

  // Never advance a withdrawn guide or a branch that the engine could not
  // evaluate. Reuse the current step after transient errors or invalid input.
  const navigate = async (action: () => void) => {
    if (pending.current) return;
    pending.current = true;
    setChecking(true);
    setProblem("");
    try {
      if (verify && !(await verify())) return;
      action();
    } catch {
      setProblem(
        "We could not verify this step. Check your input and connection, then try again. Pause here if you are unsure.",
      );
    } finally {
      pending.current = false;
      setChecking(false);
    }
  };
  const chooseOption = (index: number) =>
    navigate(() =>
      commit(advanceSopNode(pack, state, { kind: "option", index })),
    );
  const submitMeasurement = () => {
    const value = Number(measurementDraft);
    if (!measurementDraft.trim() || !Number.isFinite(value)) {
      setProblem("Enter a valid reading.");
      return;
    }
    void navigate(() =>
      commit(advanceSopNode(pack, state, { kind: "measurement", value })),
    );
  };
  const back = () => navigate(() => commit(goBackSopStep(state)));
  const restart = () =>
    navigate(() => {
      setMeasurementDraft("");
      setTrailOpen(false);
      commit(startSopFlow(pack, flowId, state.contextValues));
    });
  const returnToParent = () =>
    navigate(() => commit(returnFromSubflow(pack, state)));

  const updateContext = (id: string, value: string) =>
    commit({
      ...state,
      contextValues: { ...state.contextValues, [id]: value },
    });

  const copySummary = async () => {
    const text = formatDiagnosticSummary(pack, {
      ...state,
      contextValues: {},
    }).replace(
      "Status: RESOLVED",
      "Guide complete. Customer confirmation pending.",
    );
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      try {
        if (!document.execCommand("copy")) throw new Error();
      } catch {
        setProblem(
          "Could not copy. Use the report preview to review or download the summary.",
        );
        return;
      } finally {
        area.remove();
      }
    }
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section
      className={`sop-widget${className ? ` ${className}` : ""}`}
      aria-label={`SOP: ${flow?.title ?? flowId}`}
      data-sop-flow={state.activeFlowId}
      data-sop-node={state.currentNodeId}
      data-sop-kind={kind}
      aria-busy={checking}
    >
      <div inert={checking}>
        <header className="sop-statusbar">
          <div className="sop-statusbar-main">
            <span className="sop-statusbar-icon" aria-hidden>
              <ListChecks size={15} />
            </span>
            <div className="sop-statusbar-text">
              <h2>{flow?.title ?? flowId}</h2>
              <span>
                Step {stepCount(state)} · {pack.meta?.product ?? packId}
              </span>
            </div>
          </div>
          <div className="sop-statusbar-actions">
            {onBackToTriage ? (
              <button
                type="button"
                className="sop-icon-button"
                onClick={onBackToTriage}
                aria-label="All SOPs"
                title="Back to SOP list"
              >
                <CornerUpLeft size={15} aria-hidden />
                <span>All SOPs</span>
              </button>
            ) : null}
            <button
              type="button"
              className="sop-icon-button"
              onClick={back}
              disabled={state.history.length === 0}
              aria-label="Back"
              title="Back to previous step"
            >
              <ArrowLeft size={15} aria-hidden />
              <span>Back</span>
            </button>
            <button
              type="button"
              className="sop-icon-button"
              onClick={restart}
              aria-label="Restart"
              title="Restart this flow"
            >
              <RotateCcw size={15} aria-hidden />
              <span>Restart</span>
            </button>
          </div>
        </header>

        {subflowFrame &&
        node?.type === "outcome" &&
        node.status === "resolved" ? (
          <div className="sop-subflow-banner">
            <GitBranch size={15} aria-hidden />
            <span>
              Sub-procedure of <strong>{subflowFrame.flowTitle}</strong>
            </span>
            <button type="button" onClick={returnToParent}>
              <CornerUpLeft size={13} aria-hidden />
              Return to main flow
            </button>
          </div>
        ) : null}

        <div className="sop-body">
          {kind === "unknown" ? (
            <p className="sop-error" role="alert">
              This step could not be loaded. Use Back or Restart to continue.
            </p>
          ) : null}

          {node && node.type !== "outcome" ? (
            <>
              <div className="sop-heading">
                <span className={`sop-kind sop-kind-${kind}`}>
                  {kind === "measurement"
                    ? "Measurement"
                    : kind === "action"
                      ? "Action"
                      : kind === "jump"
                        ? "Sub-procedure"
                        : "Check"}
                </span>
                <h3>{title}</h3>
              </div>
              {node?.app_path ? (
                <nav className="sop-app-path" aria-label="App navigation path">
                  {node.app_path.split(">").map((crumb, index, crumbs) => (
                    <Fragment key={index}>
                      {index > 0 ? (
                        <ChevronRight size={12} aria-hidden />
                      ) : null}
                      <span
                        aria-current={
                          index === crumbs.length - 1 ? "location" : undefined
                        }
                      >
                        {crumb.trim()}
                      </span>
                    </Fragment>
                  ))}
                </nav>
              ) : null}
              {body ? <SafeMarkdown text={body} /> : null}
              <Callouts node={node} />
              <MediaGallery
                node={node}
                title={title}
                packId={packId}
                flowId={state.activeFlowId}
                nodeId={state.currentNodeId}
                onOpenPicture={onOpenPicture}
              />
            </>
          ) : null}

          {node?.type === "jump" ? (
            <div className="sop-jump-note">
              <GitBranch size={16} aria-hidden />
              <p>
                Sub-procedure <strong>{node.target_flow}</strong> opens
                automatically.
              </p>
            </div>
          ) : null}

          {node?.type === "measurement" ? (
            <div className="sop-measurement">
              {hints.length > 0 ? (
                <div className="sop-thresholds">
                  <span>Branch thresholds</span>
                  <ul>
                    {hints.map((hint, index) => (
                      <li key={index}>
                        <code>
                          {hint.op} {hint.value}
                          {node.unit ? ` ${node.unit}` : ""}
                        </code>
                        {hint.label}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <form
                className="sop-measure-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitMeasurement();
                }}
              >
                <label>
                  <span>
                    {node.record_as
                      ? node.record_as.replaceAll("_", " ")
                      : "Measured value"}
                  </span>
                  <span className="sop-measure-input">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={measurementDraft}
                      onChange={(event) =>
                        setMeasurementDraft(event.target.value)
                      }
                      placeholder="Enter reading"
                      aria-label="Measured value"
                    />
                    {node.unit ? (
                      <span className="sop-measure-unit">{node.unit}</span>
                    ) : null}
                  </span>
                </label>
                <button
                  type="submit"
                  className="sop-primary-button"
                  disabled={!measurementDraft.trim()}
                >
                  Evaluate and continue
                  <ArrowRight size={15} aria-hidden />
                </button>
              </form>
            </div>
          ) : null}

          {node?.type === "question" || node?.type === "action" ? (
            <div className="sop-options">
              {(node.options ?? []).map((option, index) => (
                <button
                  key={index}
                  type="button"
                  className="sop-option"
                  onClick={() => chooseOption(index)}
                >
                  <span>{option.label}</span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ))}
            </div>
          ) : null}

          {node?.type === "outcome" ? (
            <div className={`sop-outcome sop-outcome-${node.status}`}>
              <div className="sop-outcome-head">
                <span className="sop-outcome-badge">
                  <OutcomeIcon status={node.status} />
                  {OUTCOME_LABEL[node.status] ?? "Outcome"}
                </span>
              </div>
              <SafeMarkdown text={outcomeSummary(node)} />
              <Callouts node={node} />
              <MediaGallery
                node={node}
                title={title}
                packId={packId}
                flowId={state.activeFlowId}
                nodeId={state.currentNodeId}
                onOpenPicture={onOpenPicture}
              />

              {missing.length > 0 ? (
                <div className="sop-context-fields">
                  <span>Optional details for your local report</span>
                  {missing.map((field) => (
                    <label key={field.id}>
                      <span>{field.label}</span>
                      <input
                        autoComplete="off"
                        maxLength={120}
                        value={state.contextValues[field.id] ?? ""}
                        onChange={(event) =>
                          updateContext(field.id, event.target.value)
                        }
                        placeholder={field.label}
                      />
                    </label>
                  ))}
                </div>
              ) : null}

              {node.parts?.length ? (
                <div className="sop-outcome-block">
                  <h4>
                    <Wrench size={14} aria-hidden /> Recommended parts
                  </h4>
                  <ul>
                    {node.parts.map((part, index) => (
                      <li key={index}>{part}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {node.post_actions?.length ? (
                <div className="sop-outcome-block sop-post-actions">
                  <h4>
                    <CircleAlert size={14} aria-hidden /> Required follow-up
                  </h4>
                  <ol>
                    {node.post_actions.map((action, index) => (
                      <li key={index}>{action}</li>
                    ))}
                  </ol>
                </div>
              ) : null}

              {safety && node.status === "replace_part" ? (
                <div className="sop-callout sop-callout-danger">
                  <CircleAlert size={16} aria-hidden />
                  <SafeMarkdown text={safety} />
                </div>
              ) : null}

              <div className="sop-outcome-actions">
                {node.status === "resolved" &&
                  !subflowFrame &&
                  onConfirmSolved && (
                    <button
                      type="button"
                      className="sop-primary-button"
                      onClick={() => void navigate(onConfirmSolved)}
                    >
                      <Check size={15} aria-hidden /> Solved
                    </button>
                  )}
                <button
                  type="button"
                  className="sop-secondary-button"
                  onClick={copySummary}
                >
                  {copied ? (
                    <Check size={15} aria-hidden />
                  ) : (
                    <Copy size={15} aria-hidden />
                  )}
                  {copied ? "Copied" : "Copy diagnostic summary"}
                </button>
                <button
                  type="button"
                  className={
                    node.status === "resolved"
                      ? "sop-secondary-button"
                      : "sop-primary-button"
                  }
                  onClick={() => onOpenSupport?.(pack, state)}
                >
                  <Headphones size={15} aria-hidden />
                  {node.status === "resolved"
                    ? "Still unresolved"
                    : "Contact support"}
                </button>
              </div>
            </div>
          ) : null}
          {onOpenGuide &&
            (refs.length > 1 ? (
              <details
                key={state.activeFlowId + state.currentNodeId}
                className="more-guides"
              >
                <summary>Related guides ({refs.length})</summary>
                {guideLinks}
              </details>
            ) : (
              guideLinks
            ))}
        </div>

        <footer className="sop-trail">
          <button
            type="button"
            className="sop-trail-toggle"
            onClick={() => setTrailOpen((open) => !open)}
            aria-expanded={trailOpen}
          >
            <ChevronDown
              size={14}
              aria-hidden
              className={trailOpen ? "sop-trail-open" : undefined}
            />
            Diagnostic trail
            <span>{state.history.length} recorded</span>
          </button>
          {trailOpen ? (
            <div className="sop-trail-body">
              {state.history.length === 0 ? (
                <p>No steps recorded yet.</p>
              ) : null}
              <ol>
                {state.history.map((entry, index) => (
                  <li key={index}>
                    <strong>{entry.nodeTitle}</strong>
                    <span>{entry.choiceLabel}</span>
                  </li>
                ))}
              </ol>
              {Object.keys(state.measurements).length > 0 ? (
                <dl className="sop-measurements">
                  {Object.entries(state.measurements).map(([key, value]) => (
                    <Fragment key={key}>
                      <dt>{key.replaceAll("_", " ")}</dt>
                      <dd>{value}</dd>
                    </Fragment>
                  ))}
                </dl>
              ) : null}
            </div>
          ) : null}
        </footer>
      </div>
      {problem && (
        <p className="sop-error" role="alert">
          {problem}
        </p>
      )}
      <span className="sop-visually-hidden" role="status">
        {hasDiagnosticTrail(state)
          ? `Step ${stepCount(state)}: ${title}`
          : `SOP started: ${title}`}
      </span>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* SopTriageCard：动态分诊卡，可在多个 SOP 间原地切换                      */
/* ------------------------------------------------------------------ */

type CatalogTab = "flows" | "lookups";

export function SopTriageCard({
  prompt,
  candidates,
  mode = "catalog",
  loadPack,
  onOpenPicture,
  onFocusMedia,
  onStateChange,
  onOpenSupport,
  onClearStep,
  onConfirmSolved,
  onOpenGuide,
  className,
}: SopTriageCardProps) {
  const [selected, setSelected] = useState<TriageCandidate | undefined>(
    undefined,
  );
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<CatalogTab>("flows");
  // 保留每个候选的运行状态，切换 SOP 后回来不丢进度（多 SOP 交叉）。
  const savedStates = useRef(
    new Map<string, { pack: SopPack; state: SopSessionState }>(),
  );
  const stateKey = selected ? `${selected.packId}/${selected.flowId}` : "";

  const backToList = useCallback(() => {
    onClearStep?.();
    setSelected(undefined);
    onFocusMedia?.(undefined);
  }, [onFocusMedia, onClearStep]);

  const handleStateChange = useCallback(
    (packId: string, flowId: string, state: SopSessionState, pack: SopPack) => {
      savedStates.current.set(`${packId}/${flowId}`, { pack, state });
      onStateChange?.(packId, flowId, state, pack);
    },
    [onStateChange],
  );

  if (selected) {
    return (
      <div className={className}>
        <SopWidgetLoader
          key={stateKey}
          candidate={selected}
          loadPack={loadPack}
          saved={savedStates.current.get(stateKey)}
          onConfirmSolved={onConfirmSolved}
          onOpenGuide={onOpenGuide}
          onClearStep={onClearStep}
          onOpenPicture={onOpenPicture}
          onFocusMedia={onFocusMedia}
          onStateChange={handleStateChange}
          onOpenSupport={onOpenSupport}
          onBackToTriage={backToList}
        />
      </div>
    );
  }

  return (
    <section
      className={`sop-triage${className ? ` ${className}` : ""}`}
      aria-label={mode === "triage" ? "SOP triage" : "SOP catalogue"}
    >
      <header className="sop-triage-head">
        <span className="sop-triage-eyebrow">
          <ListChecks size={14} aria-hidden /> Interactive troubleshooting
        </span>
        <h2>{prompt ?? "Choose a guided procedure for your model."}</h2>
      </header>

      {mode === "triage" ? (
        <div className="sop-triage-candidates">
          {candidates.map((candidate) => (
            <button
              key={`${candidate.packId}:${candidate.flowId}`}
              type="button"
              className="sop-catalog-flow sop-triage-candidate"
              onClick={() => setSelected(candidate)}
            >
              <span className="sop-catalog-flow-icon" aria-hidden>
                <ListChecks size={16} />
              </span>
              <span className="sop-catalog-flow-text">
                <strong>{candidate.title}</strong>
                <span>
                  {candidate.category ?? candidate.packId.toUpperCase()}
                </span>
                {candidate.reason ? (
                  <span className="sop-triage-reason">{candidate.reason}</span>
                ) : null}
              </span>
              <ChevronRight size={16} aria-hidden />
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="sop-catalog-toolbar">
            <label className="sop-search">
              <Search size={15} aria-hidden />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search flows by symptom or keyword"
                aria-label="Search SOP flows"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                >
                  <X size={13} aria-hidden />
                </button>
              ) : null}
            </label>
            <div
              className="sop-catalog-tabs"
              role="tablist"
              aria-label="Catalogue views"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "flows"}
                className={tab === "flows" ? "sop-tab-active" : undefined}
                onClick={() => setTab("flows")}
              >
                <BookOpen size={13} aria-hidden /> Flows
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "lookups"}
                className={tab === "lookups" ? "sop-tab-active" : undefined}
                onClick={() => setTab("lookups")}
              >
                <Table size={13} aria-hidden /> Quick lookups
              </button>
            </div>
          </div>

          {tab === "flows" ? (
            <div className="sop-catalog-groups">
              {candidates.map((candidate) => (
                <CatalogPackGroup
                  key={candidate.packId}
                  candidate={candidate}
                  query={query}
                  loadPack={loadPack}
                  onOpen={setSelected}
                />
              ))}
            </div>
          ) : (
            <LookupsView candidates={candidates} loadPack={loadPack} />
          )}
        </>
      )}
    </section>
  );
}

export function SopWidgetLoader({
  candidate,
  loadPack,
  saved,
  initialNodeId,
  onOpenPicture,
  onFocusMedia,
  onStateChange,
  onOpenSupport,
  onBackToTriage,
  onClearStep,
  onConfirmSolved,
  onOpenGuide,
}: {
  candidate: TriageCandidate;
  loadPack: (packId: string) => Promise<SopPack>;
  saved?: { pack: SopPack; state: SopSessionState };
  initialNodeId?: string;
  onClearStep?: () => void;
  onOpenPicture?: (image: SopFocusMedia) => void;
  onFocusMedia?: (image: SopFocusMedia | undefined) => void;
  onStateChange: (
    packId: string,
    flowId: string,
    state: SopSessionState,
    pack: SopPack,
  ) => void;
  onOpenSupport?: (pack: SopPack, state: SopSessionState) => void;
  onConfirmSolved?: () => void;
  onOpenGuide?: (
    id: string,
    version: number,
    source: HTMLButtonElement,
  ) => void;
  onBackToTriage?: () => void;
}) {
  const [pack, setPack] = useState<SopPack | undefined>(undefined);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { packId, flowId } = candidate;
  const syncState = useCallback(
    (state: SopSessionState) => {
      if (pack) onStateChange(packId, flowId, state, pack);
    },
    [flowId, packId, onStateChange, pack],
  );
  // A delayed HEAD response from an old card must never dismiss a newer
  // card or confirm a different customer's issue.
  const revisionCheck = useRef(0);
  const verify = useCallback(async () => {
    const token = ++revisionCheck.current;
    let current = false;
    let problem =
      "This guide changed or was withdrawn. Reload to check what is available.";
    try {
      current = !!pack && (await isPublishedPackCurrent(packId, pack));
    } catch {
      problem = "Reconnect to verify the current guide.";
    }
    if (token !== revisionCheck.current) return false;
    if (current) return true;
    setError(problem);
    onFocusMedia?.(undefined);
    onClearStep?.();
    return false;
  }, [pack, packId, onFocusMedia, onClearStep]);

  useEffect(() => {
    if (!pack || error) return;
    const refresh = () => void verify();
    window.addEventListener("focus", refresh);
    return () => {
      revisionCheck.current++;
      window.removeEventListener("focus", refresh);
    };
  }, [pack, error, verify]);

  useEffect(() => {
    let cancelled = false;
    loadPack(packId)
      .then((loaded) => {
        const flow = findSopFlow(loaded, flowId);
        if (
          !flow ||
          flow.type === "subflow" ||
          (initialNodeId && !getSopNode(flow, initialNodeId))
        )
          throw new Error("Guide unavailable");
        startSopFlow(loaded, flowId); // Guard invalid initial jumps before rendering.
        if (!cancelled) setPack(loaded);
      })
      .catch(() => {
        if (!cancelled)
          setError(
            "We could not open this guide. Retry or ask your question again.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [packId, flowId, loadPack, attempt, initialNodeId]);

  if (error) {
    return (
      <div className="sop-catalog-loading" role="alert">
        {error}
        <button
          type="button"
          className="sop-secondary-button"
          onClick={() => {
            setPack(undefined);
            setError("");
            setAttempt((n) => n + 1);
          }}
        >
          Reload guide
        </button>
        {onBackToTriage ? (
          <button
            type="button"
            className="sop-secondary-button"
            onClick={onBackToTriage}
          >
            Back to SOP list
          </button>
        ) : null}
      </div>
    );
  }
  if (!pack) {
    return (
      <div className="sop-catalog-loading" role="status">
        <ListChecks size={16} aria-hidden />
        Loading SOP pack…
      </div>
    );
  }
  return (
    <SopWidget
      pack={pack}
      packId={candidate.packId}
      flowId={candidate.flowId}
      initialState={
        saved && samePublishedPack(pack, saved.pack) ? saved.state : undefined
      }
      onConfirmSolved={onConfirmSolved}
      onOpenGuide={onOpenGuide}
      verify={verify}
      initialNodeId={initialNodeId}
      onOpenPicture={onOpenPicture}
      onFocusMedia={onFocusMedia}
      onStateChange={syncState}
      onOpenSupport={onOpenSupport}
      onBackToTriage={onBackToTriage}
    />
  );
}

/** 每个机型一组：展开时按需拉取该机型完整 flow 列表。 */
function CatalogPackGroup({
  candidate,
  query,
  loadPack,
  onOpen,
}: {
  candidate: TriageCandidate;
  query: string;
  loadPack: (packId: string) => Promise<SopPack>;
  onOpen: (candidate: TriageCandidate) => void;
}) {
  const [flows, setFlows] = useState<
    ReturnType<typeof listEntryFlows> | undefined
  >(undefined);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // 搜索或首次展开时才拉取整包；其余场景直接展示 manifest 里的候选。
  const needsPack = expanded || !!query.trim();

  useEffect(() => {
    if (!needsPack || flows) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    loadPack(candidate.packId)
      .then((pack) => {
        if (!cancelled) setFlows(listEntryFlows(pack));
      })
      .catch(() => {
        if (!cancelled) setError("Unable to load this model's SOP list.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsPack, flows, candidate.packId, loadPack]);

  const visible = filterSopFlows(needsPack ? (flows ?? []) : [], query);
  const searching = !!query.trim();

  return (
    <div className="sop-catalog-group">
      <button
        type="button"
        className="sop-catalog-group-head"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
      >
        <ChevronDown
          size={13}
          aria-hidden
          className={expanded ? undefined : "sop-collapsed"}
        />
        {candidate.category ?? candidate.packId.toUpperCase()}
        {needsPack && flows && <span>({visible.length})</span>}
      </button>
      {loading ? <p className="sop-muted">Loading flows…</p> : null}
      {error ? (
        <p className="sop-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="sop-catalog-flows">
        {visible.map((flow) => (
          <button
            key={flow.flowId}
            type="button"
            className="sop-catalog-flow"
            onClick={() =>
              onOpen({
                packId: candidate.packId,
                flowId: flow.flowId,
                title: flow.title,
                category: flow.category,
                reason: candidate.reason,
              })
            }
          >
            <span className="sop-catalog-flow-icon" aria-hidden>
              <ListChecks size={16} />
            </span>
            <span className="sop-catalog-flow-text">
              <strong>{flow.title}</strong>
              <span>
                {flow.category ?? candidate.packId.toUpperCase()}
                {candidate.reason && !searching ? ` · ${candidate.reason}` : ""}
              </span>
            </span>
            <ChevronRight size={16} aria-hidden />
          </button>
        ))}
        {needsPack && flows && visible.length === 0 && !loading ? (
          <p className="sop-muted">No flows match your search.</p>
        ) : null}
      </div>
    </div>
  );
}

function LookupsView({
  candidates,
  loadPack,
}: {
  candidates: TriageCandidate[];
  loadPack: (packId: string) => Promise<SopPack>;
}) {
  const models = useMemo(
    () => Array.from(new Set(candidates.map((candidate) => candidate.packId))),
    [candidates],
  );
  const [packId, setPackId] = useState(models[0] ?? "");
  const [tables, setTables] = useState<ReturnType<typeof buildLookupTables>>(
    [],
  );
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!packId) return;
    let cancelled = false;
    setLoading(true);
    setMessage("");
    setTables([]);
    loadPack(packId)
      .then((pack) => {
        if (cancelled) return;
        const built = buildLookupTables(pack);
        setTables(built);
        if (built.length === 0)
          setMessage("This SOP pack has no quick lookup tables.");
      })
      .catch(() => {
        if (!cancelled)
          setMessage("Unable to load lookup tables for this model.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [packId, loadPack]);

  return (
    <div className="sop-lookups">
      <label className="sop-lookup-model">
        <span>Model</span>
        <select
          value={packId}
          onChange={(event) => setPackId(event.target.value)}
        >
          {models.map((model) => (
            <option key={model} value={model}>
              {model.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      {loading ? <p role="status">Loading lookup tables…</p> : null}
      {message ? <p className="sop-muted">{message}</p> : null}
      {tables.map((table) => (
        <div className="sop-lookup-table" key={table.key}>
          <h3>{table.title}</h3>
          <div className="sop-table-scroll">
            <table>
              <thead>
                <tr>
                  {table.columns.map((column) => (
                    <th key={column} scope="col">
                      {column.replaceAll("_", " ")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, index) => (
                  <tr key={index}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
