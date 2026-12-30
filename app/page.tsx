"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import {
  ArrowUp,
  ArrowUpRight,
  ArrowRight,
  BatteryMedium,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  FileUp,
  Headphones,
  ImagePlus,
  LoaderCircle,
  LogOut,
  ListChecks,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Wifi,
  X,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
} from "lucide-react";
import { ContactPanel } from "./support-report";
import { reportEvent } from "../lib/cases";
import { api, TEAM_SIGN_IN_REQUIRED } from "../lib/api";
import type { DiagnosticReportFields } from "../lib/report";
import { ChatControllerPool } from "../lib/controller";
import type {
  Catalog,
  Context,
  Guide,
  Product,
  Reply,
  Turn,
} from "../lib/types";
import { compressImage, readScreenshot } from "../lib/image";
import type { SopPack, SopSessionState } from "../lib/sop-pack";
import {
  activeSopContext,
  diagnosticTicketFields,
  fetchPublishedPack,
  flowReply,
  type FlowProgress,
  sopPackIdForProduct,
} from "../lib/sop-widget";
import {
  SopTriageCard,
  SopWidgetLoader,
  type SopFocusMedia,
  type TriageCandidate,
} from "./components/SopWidget";
import "./components/sop-widget.css";
import "./support.css";

const prompts = [
  { icon: FileUp, text: "Upload device logs" },
  { icon: Wifi, text: "Fix a connection issue" },
  { icon: BatteryMedium, text: "Check battery status" },
];
type MessageWidget =
  | {
      kind: "sop";
      packId: string;
      flowId: string;
      initialNodeId?: string;
    }
  | {
      kind: "triage";
      candidates: TriageCandidate[];
      mode?: "triage" | "catalog";
      prompt?: string;
    };
type Message = {
  text: string;
  picture?: string;
  reply?: Reply;
  widget?: MessageWidget;
  fromSupport?: boolean;
  diagnostic?: DiagnosticReportFields;
  prior?: DiagnosticReportFields[];
};
// Retain the customer's recorded observations in the local report while
// unmounting old controls. Only the current procedure can advance.
function retireWidgets(items: Message[], diagnostic?: DiagnosticReportFields) {
  return items.map((m) =>
    m.widget
      ? {
          text: m.text || diagnostic?.problem || "Interactive guides",
          fromSupport: true,
          prior: m.prior,
          diagnostic,
        }
      : m,
  );
}

function detectAgentProduct(value: string) {
  // Do not silently route another variant (e.g. G1-D or R1-A) to a base pack.
  return value
    .match(/(?<![a-z0-9])(?:a2w?|g1|h2|r1)(?![a-z0-9]|[- ](?:d|a|7a)\b)/i)?.[0]
    .toLowerCase();
}

type Article = {
  guide: Guide;
  related: Guide[];
  step?: number;
  figure?: number;
  auto?: boolean;
  restricted?: boolean;
  interactive?: boolean;
};
function hasPictures(guide: Guide) {
  return (
    !!guide.figures?.length ||
    guide.steps.some((s) => s.image && !s.image.startsWith("/guides/"))
  );
}
function linkedArticle(r: Reply): Article | undefined {
  const guide = r.guide;
  if (!guide) return;
  const step =
    r.focusStep ?? (guide.mode === "guided" ? r.context.step : undefined);
  const index = guide.figures?.findIndex(
    (f) => f.step === step && step !== undefined,
  );
  const alarm = r.context.triage;
  const figure =
    index !== undefined && index >= 0
      ? index
      : alarm &&
          alarm.phase === "when" &&
          guide.figures &&
          guide.figures.length > 1
        ? 1
        : 0;
  return {
    guide,
    step,
    figure,
    restricted: r.escalated,
    related: r.escalated ? [] : r.related || [],
  };
}
const errorText = (err: unknown) =>
  err instanceof Error ? err.message : "Unable to connect. Please try again.";

function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"sup-modal" + (wide ? " wide" : "")}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-label={title}
    >
      <div className="sup-modal-content">
        <div className="sup-heading">
          <h2>{title}</h2>
          <button className="circle" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function ProductPicker({
  products,
  select,
  current,
  close,
}: {
  products: Product[];
  select: (p?: string) => void;
  current?: string;
  close: () => void;
}) {
  const [search, setSearch] = useState("");
  const list = products.filter((p) =>
    [p.series, p.name, ...p.aliases]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <Modal title="Select model" onClose={close}>
      <label className="find-model">
        <Search size={18} />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search models"
          aria-label="Search models"
        />
      </label>
      <div className="model-list">
        {[...new Set(list.map((p) => p.series))].map((series) => (
          <section key={series}>
            <h3>{series}</h3>
            <div className="model-grid">
              {list
                .filter((p) => p.series === series)
                .map((p) => (
                  <button
                    key={p.id}
                    onClick={() => select(p.id)}
                    aria-pressed={p.id === current}
                  >
                    {p.name}
                    {p.id === current ? (
                      <Check size={17} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                ))}
            </div>
          </section>
        ))}
        {!list.length && (
          <p>No matching models. You can still describe your issue.</p>
        )}
      </div>
      <button className="text-link" onClick={() => select()}>
        {current ? "Clear model selection" : "Continue without a model"}
      </button>
    </Modal>
  );
}

function ReferenceImage({
  article,
  zoom,
}: {
  article: Article;
  zoom: (src: string) => void;
}) {
  const g = article.guide;
  const pictures = [
    ...(g.figures || []),
    ...g.steps.flatMap((s, i) =>
      s.image && !s.image.startsWith("/guides/")
        ? [{ image: s.image, caption: s.title, step: i, page: undefined }]
        : [],
    ),
  ];
  const associated = pictures.findIndex(
    (f) => f.step !== undefined && f.step === article.step,
  );
  const noMatch =
    article.step !== undefined &&
    associated < 0 &&
    pictures.every((f) => f.step !== undefined);
  const [at, setAt] = useState(
    noMatch ? -1 : Math.max(0, associated, article.figure || 0),
  );
  const [missing, setMissing] = useState("");
  if (!pictures.length) return null;
  if (at < 0)
    return (
      <p>
        No illustration is linked to this step.{" "}
        <button className="text-link" onClick={() => setAt(0)}>
          Browse guide images
        </button>
      </p>
    );
  const f = pictures[at] || pictures[0];
  return (
    <figure className="sop-art">
      {missing === f.image ? (
        <p role="status">This image is unavailable. See the text below.</p>
      ) : (
        <button
          className="guide-img"
          aria-label={"Enlarge " + f.caption}
          onClick={() => zoom(f.image)}
        >
          <img
            src={f.image}
            alt={f.caption}
            onError={() => setMissing(f.image)}
          />
          <ZoomIn size={17} />
        </button>
      )}
      <figcaption>
        <span>
          {f.step !== undefined && f.step !== article.step && (
            <b>Step {f.step + 1} · </b>
          )}
          {f.caption}
          {f.page && <b> · p. {f.page}</b>}
        </span>
        {pictures.length > 1 && (
          <div className="art-controls">
            <button
              aria-label="Previous illustration"
              onClick={() =>
                setAt((at + pictures.length - 1) % pictures.length)
              }
            >
              <ChevronLeft size={16} />
            </button>
            <span aria-live="polite">
              {at + 1} / {pictures.length}
            </span>
            <button
              aria-label="Next illustration"
              onClick={() => setAt((at + 1) % pictures.length)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </figcaption>
    </figure>
  );
}
function PictureViewer({ src, close }: { src: string; close: () => void }) {
  const [scale, setScale] = useState(1);
  return (
    <Modal title="Image preview" wide onClose={close}>
      <div className="art-controls zoom-tools">
        <button
          aria-label="Zoom out"
          disabled={scale <= 0.5}
          onClick={() => setScale(scale - 0.25)}
        >
          <ZoomOut size={18} />
        </button>
        <button aria-label="Reset zoom" onClick={() => setScale(1)}>
          {scale * 100}%
        </button>
        <button
          aria-label="Zoom in"
          disabled={scale >= 4}
          onClick={() => setScale(scale + 0.25)}
        >
          <ZoomIn size={18} />
        </button>
      </div>
      <div className="zoom-frame">
        <img
          src={src}
          alt="Enlarged reference"
          style={{ width: scale * 100 + "%" }}
        />
      </div>
    </Modal>
  );
}
function SopMediaPanel({
  media,
  close,
  zoom,
}: {
  media: SopFocusMedia;
  close: () => void;
  zoom: (src: string) => void;
}) {
  const [missing, setMissing] = useState("");
  const [at, setAt] = useState(0);
  const gallery = media.gallery ?? [media];
  const photo = gallery[at] ?? media;
  return (
    <aside className="guide sop-media-panel" aria-label="SOP step image">
      <div className="guide-top">
        <span>
          <ListChecks size={18} /> Interactive SOP
        </span>
        <button aria-label="Close SOP image" className="circle" onClick={close}>
          <X size={21} />
        </button>
      </div>
      <h2>{media.title}</h2>
      <div className="scope">
        {media.flowTitle || media.packId.toUpperCase()}
        {media.step && <span>Step {media.step}</span>}
      </div>
      <figure className="sop-art">
        {missing === photo.url ? (
          <p role="status">
            This image is unavailable. See the step in the chat.
          </p>
        ) : (
          <button
            className="guide-img"
            aria-label={"Enlarge " + media.title}
            onClick={() => zoom(photo.url)}
          >
            <img
              src={photo.url}
              alt={photo.label || media.title}
              onError={() => setMissing(photo.url)}
            />
            <ZoomIn size={17} />
          </button>
        )}
        <figcaption>
          <span>{photo.label || media.title}</span>
          {gallery.length > 1 && (
            <div className="art-controls">
              <button
                aria-label="Previous illustration"
                onClick={() =>
                  setAt((at + gallery.length - 1) % gallery.length)
                }
              >
                <ChevronLeft size={16} />
              </button>
              <span aria-live="polite">
                {at + 1} / {gallery.length}
              </span>
              <button
                aria-label="Next illustration"
                onClick={() => setAt((at + 1) % gallery.length)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </figcaption>
      </figure>
    </aside>
  );
}

function ReferenceNote({ g }: { g: Guide }) {
  if (!g.reference) return null;
  const label =
    g.reference === "empty"
      ? "Index only · No instructions in the source"
      : g.quality === "conflict"
        ? "Conflicting sources · Check your exact version"
        : g.quality === "safety"
          ? "Service reference · No self-repair procedure"
          : "Reference only · Verification pending";
  return <span className="source-status">{label}</span>;
}

function Warning({ text }: { text?: string }) {
  return text ? (
    <div className="sup-warning">
      <CircleAlert size={17} />
      <span>{text}</span>
    </div>
  ) : null;
}

function DraftNotice() {
  return (
    <div className="draft-notice">
      <CircleAlert size={16} />
      <span>
        <strong>Internal drafts</strong> · For review only. Do not operate
        hardware.
      </span>
    </div>
  );
}

function GuidePanel({
  article,
  team,
  products,
  onGuide,
  close,
  zoom,
}: {
  article: Article;
  team?: boolean;
  products: Product[];
  onGuide: (id: string) => void;
  close: () => void;
  zoom: (src: string) => void;
}) {
  const { guide: g, related } = article;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!article.auto) title.current?.focus();
    title.current?.closest("aside")?.scrollTo({ top: 0 });
  }, [g.id, article.auto]);
  return (
    <aside className="guide" aria-label="Full guide">
      <div className="guide-top">
        <span>
          <BookOpen size={18} /> Troubleshooting guide
        </span>
        <button aria-label="Close guide" className="circle" onClick={close}>
          <X size={21} />
        </button>
        {team && <DraftNotice />}
      </div>
      <h2 ref={title} tabIndex={-1}>
        {g.title}
      </h2>
      <div className="scope">
        {g.products.length
          ? products
              .filter((p) => g.products.includes(p.id))
              .map((p) => p.name)
              .join(", ")
          : "All models"}{" "}
        <span>Version {g.version}</span>
      </div>
      <ReferenceNote g={g} />
      <ReferenceImage article={article} zoom={zoom} />
      <p>{g.summary}</p>
      {g.citation && (
        <a
          className="text-link"
          href={g.citation}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open Unitree Help Center article ↗
        </a>
      )}
      <Warning text={g.warning} />
      {article.step !== undefined &&
        g.steps[article.step] &&
        article.step > 0 && (
          <div className="active-reference">
            <small>
              Current step · {article.step + 1} of {g.steps.length}
            </small>
            <h3>{g.steps[article.step].title}</h3>
            <p>{g.steps[article.step].body}</p>
            <button
              className="text-link"
              onClick={(e) =>
                e.currentTarget
                  .closest("aside")
                  ?.querySelector("ol")
                  ?.scrollIntoView({ block: "start" })
              }
            >
              View all steps
            </button>
          </div>
        )}
      {g.steps.length > 0 && (
        <ol>
          {g.steps.map((s, i) => (
            <li key={i} aria-current={article.step === i ? "step" : undefined}>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
              {s.image?.startsWith("/guides/") && (
                <button
                  className="guide-img"
                  onClick={() => zoom(s.image!)}
                  aria-label={"Enlarge " + s.title}
                >
                  <img src={s.image} alt={s.title} />
                  <ZoomIn size={16} />
                </button>
              )}
              {s.check && (
                <div className="sup-check">
                  <CircleCheck size={16} />
                  {s.check}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {related.length > 0 && (
        <section className="more-guides">
          <h3>Related guides</h3>
          {related.map((o) => (
            <button key={o.id} onClick={() => onGuide(o.id)}>
              {o.title}
              <ChevronRight size={17} />
            </button>
          ))}
        </section>
      )}
    </aside>
  );
}

function TeamSignIn({ enter }: { enter: (catalog: Catalog) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !field.current?.value) return;
    setBusy(true);
    setError("");
    try {
      enter(
        await api(
          "teamLogin",
          { password: field.current.value },
          AbortSignal.timeout(30000),
        ),
      );
    } catch (err) {
      setBusy(false);
      setError(
        err instanceof TypeError || err instanceof DOMException
          ? "Unable to connect. Check your connection and try again."
          : errorText(err),
      );
      field.current?.select();
    }
  }

  return (
    <form className="team-login" method="post" onSubmit={submit}>
      <div className="brand">
        <img src="/unitree.svg" alt="Unitree" />
        <span>Support</span>
      </div>
      <h1>Team sign-in</h1>
      <p>
        Use your team password to test support chat and review draft guides.
      </p>
      <label htmlFor="team-password">Team password</label>
      <input
        id="team-password"
        type="password"
        autoComplete="current-password"
        ref={field}
        required
        readOnly={busy}
        maxLength={1024}
        aria-describedby={error ? "login-error" : undefined}
      />
      {error && (
        <p id="login-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? (
          <>
            Signing in… <LoaderCircle size={17} />
          </>
        ) : (
          <>
            Sign in <ArrowRight size={17} />
          </>
        )}
      </button>
      <DraftNotice />
    </form>
  );
}

type Screen =
  Catalog | "checking" | "locked" | "offline" | "signingOut" | "retrySignOut";

export default function Support() {
  const [screen, setScreen] = useState<Screen>("checking");
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    const lock = () => setScreen("locked");
    window.addEventListener(TEAM_SIGN_IN_REQUIRED, lock);
    if ("BroadcastChannel" in window) {
      channel.current = new BroadcastChannel("unitree-team-session");
      channel.current.onmessage = lock;
    }
    return () => {
      window.removeEventListener(TEAM_SIGN_IN_REQUIRED, lock);
      channel.current?.close();
      channel.current = null;
    };
  }, []);

  useEffect(() => {
    if (screen !== "checking") return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    let active = true;
    api("catalog", {}, controller.signal)
      .then((data) => {
        if (active)
          setScreen((current) => (current === "checking" ? data : current));
      })
      .catch(() => {
        if (active)
          setScreen((current) =>
            current === "checking" ? "offline" : current,
          );
      });
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [screen]);

  async function signOut() {
    // Unmount the whole conversation, including photos and dialogs, before waiting for the server.
    setScreen("signingOut");
    try {
      await api("teamLogout", {}, AbortSignal.timeout(15000));
      channel.current?.postMessage("signed-out");
      setScreen("locked");
    } catch {
      setScreen((current) =>
        current === "signingOut" ? "retrySignOut" : current,
      );
    }
  }

  if (typeof screen !== "string")
    return <Chat initial={screen} signOut={signOut} />;
  const retryLogout = screen === "retrySignOut";
  return (
    <main className="sup start support-access">
      {screen === "locked" ? (
        <TeamSignIn enter={setScreen} />
      ) : screen === "offline" || retryLogout ? (
        <div className="connection-error">
          <p role="alert">
            {retryLogout
              ? "Chat cleared. Reconnect to finish signing out before leaving this device."
              : "Unable to load support. Check your connection and try again."}
          </p>
          <button
            className="primary"
            onClick={retryLogout ? signOut : () => setScreen("checking")}
          >
            {retryLogout ? "Retry sign-out" : "Try again"}
          </button>
        </div>
      ) : (
        <div className="working" role="status">
          <LoaderCircle size={18} />
          {screen === "checking" ? "Opening support…" : "Signing out…"}
        </div>
      )}
    </main>
  );
}

function Chat({ initial, signOut }: { initial: Catalog; signOut: () => void }) {
  const [catalog, setCatalog] = useState(initial);
  const [modal, setModal] = useState<
    "model" | "contact" | "privacy" | "image" | null
  >(null);
  const [session, setSession] = useState<Message[]>([]);
  const [product, setProduct] = useState<string>();
  const [caseId, setCaseId] = useState(() => crypto.randomUUID());
  const lastReply = useRef<Reply | undefined>(undefined);
  const completed = useRef(false);
  const silent = !!catalog.team || !!catalog.readOnly || !catalog.live;
  const vision = catalog.vision && !catalog.readOnly;
  useEffect(() => {
    if (silent) return;
    function leave() {
      if (lastReply.current && !completed.current)
        void reportEvent(caseId, lastReply.current, "leave");
    }
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [caseId, silent]);
  function newCase() {
    if (!silent && lastReply.current && !completed.current)
      void reportEvent(caseId, lastReply.current, "leave");
    lastReply.current = undefined;
    completed.current = false;
    const id = crypto.randomUUID();
    setCaseId(id);
    return id;
  }
  const dismissed = useRef("");
  const [ctx, setCtx] = useState<Context>({});
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // A screenshot selected for local OCR stays local even if the service recovers.
  const [picture, setPicture] = useState<{ src: string; online: boolean }>();
  const canSendPicture = vision && picture?.online;
  const [reading, setReading] = useState(false);
  const [imageNote, setImageNote] = useState("");
  const [notice, setNotice] = useState("");
  const [zoomed, setZoomed] = useState("");
  const [article, setArticle] = useState<Article>();
  const [desktop, setDesktop] = useState(false);
  const [sopMedia, setSopMedia] = useState<SopFocusMedia>();
  const [diagnostic, setDiagnostic] = useState<FlowProgress>();
  const progress = useRef<FlowProgress | undefined>(undefined);
  const flowPacks = catalog.team ? [] : (catalog.flowPacks ?? []);
  const diagnosticFields =
    diagnostic && diagnosticTicketFields(diagnostic.pack, diagnostic.state);
  const activeCard = useRef<HTMLDivElement>(null);
  const [opening, setOpening] = useState(false);
  const [drag, setDrag] = useState(false);
  const photo = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const latest = useRef<HTMLDivElement>(null);
  const serial = useRef(0),
    readingId = useRef(0),
    guideId = useRef(0);
  const lastGuideButton = useRef<HTMLElement | null>(null);
  const messages = useRef<HTMLDivElement>(null);
  const isChat = !!(session.length || article || busy);
  const products = catalog?.products ?? [];
  const current = products.find((p) => p.id === product);
  const showModal = (v: typeof modal) => setModal(v);
  const close = () => setModal(null);
  const zoom = (src: string) => {
    setZoomed(src);
    setModal("image");
  };
  const clearStep = useCallback(() => {
    progress.current = undefined;
    setArticle((prior) => (prior?.interactive ? undefined : prior));
    setDiagnostic(undefined);
    setSopMedia(undefined);
  }, []);
  const suspendStep = useCallback(() => {
    const active = progress.current;
    if (active) {
      const record = diagnosticTicketFields(active.pack, active.state);
      setSession((items) =>
        items.map((m) =>
          m.widget
            ? {
                ...m,
                prior: [
                  ...(m.prior || []).filter(
                    (d) => d.references !== record.references,
                  ),
                  record,
                ],
              }
            : m,
        ),
      );
    }
    clearStep();
  }, [clearStep]);
  const handleSopStateChange = useCallback(
    (
      packId: string,
      _flowId: string,
      state: SopSessionState,
      pack: SopPack,
    ) => {
      const previous = progress.current;
      if (previous?.state === state) return;
      const next = { packId, pack, state };
      progress.current = next;
      setDiagnostic(next);
      // Typing a serial number is a local edit, never a new turn.
      if (
        previous?.state.history === state.history &&
        previous.state.currentNodeId === state.currentNodeId &&
        previous.state.activeFlowId === state.activeFlowId
      )
        return;
      if (previous) {
        guideId.current++;
        setOpening(false);
        setArticle((prior) => (prior?.interactive ? undefined : prior));
      }
      const model =
        product && sopPackIdForProduct(product) === packId
          ? product
          : (products.find((p) => sopPackIdForProduct(p.id) === packId)?.id ??
            packId);
      setProduct(model);
      setCtx({ product: model });
      const result = flowReply(next, model);
      const nextId =
        !previous &&
        lastReply.current?.context.product &&
        lastReply.current.context.product !== model
          ? newCase()
          : caseId;
      if (!silent && !completed.current) void reportEvent(nextId, result);
      lastReply.current = result;
    },
    [caseId, product, products, silent],
  );
  function confirmSolved(label = "Solved") {
    if (
      completed.current ||
      busy ||
      !progress.current ||
      progress.current !== diagnostic
    )
      return;
    const prior = lastReply.current;
    const message = "Thanks for confirming this resolved the problem.";
    const reply: Reply = {
      kind: "solved",
      context: prior?.context ?? { product },
      message,
    };
    if (!silent) void reportEvent(caseId, prior ?? reply, "solved");
    completed.current = true;
    lastReply.current = reply;
    setSession((items) => [
      ...retireWidgets(items, diagnosticFields),
      { text: label },
      { text: message, reply },
    ]);
    clearStep();
  }
  const openSopSupport = useCallback(() => {
    if (lastReply.current?.kind === "guided")
      lastReply.current = {
        ...lastReply.current,
        kind: "contact",
        reason: "Steps unsuccessful",
      };
    setModal("contact");
  }, []);
  const openSopPicture = useCallback((image: SopFocusMedia) => {
    setZoomed(image.url);
    setModal("image");
  }, []);
  const focusSopMedia = useCallback((image: SopFocusMedia | undefined) => {
    setSopMedia(image);
    if (image) setArticle(undefined);
  }, []);
  const closeSopMedia = useCallback(() => setSopMedia(undefined), []);
  function openSopCatalog() {
    const candidates = flowPacks.map((packId) => ({
      packId,
      flowId: "",
      title: "",
      category:
        products
          .filter((p) => sopPackIdForProduct(p.id) === packId)
          .map((p) => p.name)
          .join(" / ") || packId.toUpperCase(),
    }));
    setArticle(undefined);
    clearStep();
    setSession((items) => [
      ...items,
      { text: "", widget: { kind: "triage", candidates } },
    ]);
  }
  useEffect(() => {
    const query = matchMedia("(min-width:1024px)");
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const closeGuide = useCallback(() => {
    dismissed.current = article?.guide.id || "";
    guideId.current++;
    setArticle(undefined);
    setOpening(false);
    if (location.search.includes("guide="))
      history.replaceState({}, "", location.pathname);
    requestAnimationFrame(() =>
      lastGuideButton.current?.isConnected
        ? lastGuideButton.current.focus()
        : field.current?.focus(),
    );
  }, [article]);
  const openGuide = useCallback(
    async (id: string, p?: string, version?: number) => {
      const run = ++guideId.current;
      setOpening(true);
      try {
        const result = await api("guide", { id, product: p });
        if (guideId.current === run) {
          if (version !== undefined) {
            if (
              !progress.current ||
              result.guide.version !== version ||
              result.guide.id !== id ||
              result.guide.reference ||
              result.guide.quality
            )
              throw new Error(
                "This guide changed. Reopen the procedure to view the latest release.",
              );
            setArticle({ guide: result.guide, related: [], interactive: true });
          } else {
            setSopMedia(undefined);
            setArticle(result);
          }
        }
      } catch (e) {
        if (guideId.current === run) {
          setArticle(undefined);
          setNotice(errorText(e));
        }
      } finally {
        if (guideId.current === run) setOpening(false);
      }
    },
    [],
  );
  function openFlowGuide(
    id: string,
    version: number,
    source: HTMLButtonElement,
  ) {
    lastGuideButton.current = source;
    void openGuide(id, product, version);
  }
  useEffect(() => {
    let dead = false;
    let latestRefresh = 0;
    async function refresh() {
      const request = ++latestRefresh;
      try {
        const data = await api("catalog", {});
        if (!dead && request === latestRefresh) {
          setCatalog(data);
          setNotice("");
        }
      } catch {
        if (!dead && request === latestRefresh)
          setNotice(
            "Unable to load support data. Check your connection and retry.",
          );
      }
    }
    const params = new URLSearchParams(location.search);
    const id = params.get("guide"),
      p = params.get("product") || undefined;
    if (p) setProduct(p);
    if (id) void openGuide(id, p);
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void refresh();
    }
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      dead = true;
      serial.current++;
      readingId.current++;
      guideId.current++;
      ChatControllerPool.stopAll();
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [openGuide]);
  useEffect(() => {
    if (!article) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !modal) closeGuide();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [article, modal, closeGuide]);
  useEffect(() => {
    if (field.current) {
      field.current.style.height = "auto";
      field.current.style.height =
        Math.min(145, field.current.scrollHeight) + "px";
    }
  }, [text, isChat]);
  useEffect(() => {
    if (!messages.current) return;
    const pane = messages.current;
    requestAnimationFrame(() => {
      const pos = latest.current;
      if (!pos) return;
      pane.scrollTo({
        top: Math.min(
          pane.scrollHeight - pane.clientHeight,
          pos.offsetTop - 24,
        ),
      });
    });
  }, [session, busy]);
  function clearPhoto() {
    readingId.current++;
    setReading(false);
    setPicture(undefined);
    setImageNote("");
    if (photo.current) photo.current.value = "";
  }
  function reset() {
    newCase();
    serial.current++;
    ChatControllerPool.stopAll();
    clearPhoto();
    setBusy(false);
    setText("");
    setSession([]);
    setProduct(undefined);
    setCtx({});
    clearStep();
    closeGuide();
    setNotice("");
  }
  async function attach(file?: File) {
    if (!file || busy) return;
    clearPhoto();
    const id = readingId.current;
    setReading(true);
    setNotice("");
    try {
      const url = await compressImage(file);
      if (readingId.current !== id) return;
      setPicture({ src: url, online: vision });
      if (!vision) {
        const result = await readScreenshot(url).catch(() => "");
        if (readingId.current !== id) return;
        if (result)
          setText((s) => [s, result].filter(Boolean).join(" ").slice(0, 3200));
        setImageNote(
          result
            ? "Check the detected text before sending. Only text will be sent."
            : "No clear text found. Describe the photo to continue. The image stays on this device.",
        );
      } else
        setImageNote(
          "Your photo will be sent for visual analysis. Hide sensitive details.",
        );
    } catch (e) {
      if (readingId.current === id) setNotice(errorText(e));
    } finally {
      if (readingId.current === id) setReading(false);
    }
  }
  async function send(
    value: string,
    action?: Turn["action"],
    choice?: string,
    selected = product,
  ) {
    if (busy || reading) return;
    const input = value.trim();
    const image = action ? undefined : picture;
    if (!input && !(image && canSendPicture)) return;
    if (
      !action &&
      !image &&
      diagnostic &&
      !completed.current &&
      /^(solved|resolved|fixed|it worked|that worked)[.!]?$/i.test(input) &&
      lastReply.current?.kind === "guided"
    ) {
      setText("");
      confirmSolved(input);
      return;
    }
    const id = String(++serial.current);
    const controller = new AbortController();
    ChatControllerPool.addController("support", id, controller);
    if (!action) {
      setText("");
      clearPhoto();
    }
    setNotice("");
    setBusy(true);
    guideId.current++;
    setOpening(false);
    const message = { text: input, picture: image?.src };
    setSession((items) => [...items, message]);
    // A model chip is an answer to the previous symptom. Searching for the
    // chip label alone would discard the customer's original question.
    const modelAnswer =
      ctx.question && ctx.clarification
        ? action === "choose" && choice?.startsWith("product:")
          ? choice.slice(8)
          : !action && /^(?:a2w?|g1|h2|r1)$/i.test(input)
            ? input.toLowerCase()
            : undefined
        : undefined;
    const question = modelAnswer && ctx.question ? ctx.question : input;
    const agentProduct =
      modelAnswer ?? selected ?? detectAgentProduct(question);
    const independent =
      /\b(?:another issue|different problem|new question|overheat\w*|error code|fault code|cannot stand|won.t stand|smok\w*|electric shock)\b|过热|站不起来|冒烟|触电/i.test(
        question,
      );
    const packId = sopPackIdForProduct(agentProduct);
    const activeSop =
      diagnostic?.packId === packId ? activeSopContext(diagnostic) : undefined;
    const useAgent =
      (!action || !!modelAnswer) &&
      !image &&
      (independent || !!activeSop || (!article && !ctx.guideId)) &&
      !ctx.triage &&
      (!ctx.clarification || !!modelAnswer) &&
      !!packId &&
      flowPacks.includes(packId);
    try {
      if (useAgent) {
        const result = await api(
          "agentTurn",
          { text: question, product: modelAnswer ?? selected, activeSop },
          controller.signal,
        );
        if (String(serial.current) !== id) return;
        if (!result.fallback) {
          const uiAction = result.uiAction;
          const widget: MessageWidget | undefined =
            uiAction.type === "launch_flow"
              ? {
                  kind: "sop",
                  packId: uiAction.packId,
                  flowId: uiAction.flowId,
                }
              : uiAction.type === "triage_card"
                ? {
                    kind: "triage",
                    mode: "triage",
                    prompt: uiAction.prompt,
                    candidates: uiAction.candidates,
                  }
                : undefined;
          const resolvedProduct = result.product ?? agentProduct;
          const contact = uiAction.type === "escalate_contact";
          const keepStep = !!activeSop && uiAction.type === "none";
          const prior = lastReply.current;
          const next: Reply = {
            kind: contact
              ? "contact"
              : widget?.kind === "triage"
                ? "clarify"
                : "answer",
            context:
              (keepStep || contact) &&
              prior?.context.product === resolvedProduct
                ? (prior?.context ?? { product: resolvedProduct })
                : { product: resolvedProduct },
            reason: contact ? uiAction.reason : undefined,
            escalated: contact && uiAction.reason === "Safety concern",
            message: result.message,
          };
          const eventId =
            completed.current ||
            (widget && !!prior?.context.guideId) ||
            (!!prior?.context.product &&
              prior.context.product !== resolvedProduct)
              ? newCase()
              : caseId;
          const attribution = keepStep && prior ? prior : next;
          if (!silent)
            void reportEvent(eventId, attribution, "turn", undefined, question);
          lastReply.current = attribution;
          if (!keepStep) clearStep();
          setProduct(resolvedProduct);
          setCtx({ product: resolvedProduct });
          setArticle(undefined);
          setSession((items) => [
            ...(keepStep ? items : retireWidgets(items, diagnosticFields)),
            {
              text: result.message,
              widget,
              fromSupport: true,
              reply: contact ? next : undefined,
            },
          ]);
          return;
        }
      }
      // Weak, ambiguous or unavailable flow matches always get a chance in
      // the full published knowledge base with the original customer wording.
      const result = await api(
        "turn",
        {
          // The label is for the transcript. Match the original symptom and revision, never the button title.
          text:
            action === "choose" && choice?.startsWith("topic:")
              ? "That one"
              : input,
          action,
          choice,
          context: ctx,
          product: selected,
          image: canSendPicture ? image?.src : undefined,
        },
        controller.signal,
      );
      if (String(serial.current) !== id) return;
      const prior = lastReply.current;
      const changed =
        !!prior &&
        !action &&
        !ctx.triage &&
        !!result.guide &&
        !!prior.context.guideId &&
        prior.context.guideId !== result.guide.id &&
        !result.caseSummary &&
        !prior.options?.length;
      const eventId =
        !silent && (changed || completed.current) ? newCase() : caseId;
      const solved =
        result.kind === "solved" &&
        (action === "solved" ||
          /^(solved|resolved|fixed|it worked|that worked)$/i.test(input));
      if (!silent)
        void reportEvent(
          eventId,
          solved ? prior || result : result,
          solved ? "solved" : "turn",
          undefined,
          input,
        );
      lastReply.current = result;
      completed.current = solved;
      clearStep();
      const linked = linkedArticle(result);
      if (!linked || dismissed.current !== linked.guide.id)
        dismissed.current = "";
      if (
        linked &&
        matchMedia("(min-width:1024px)").matches &&
        !dismissed.current &&
        (hasPictures(linked.guide) || linked.step !== undefined || article)
      ) {
        lastGuideButton.current = null;
        setArticle({ ...linked, auto: true });
      } else setArticle(undefined);
      setCtx(result.context);
      setProduct(result.context.product);
      setSession((items) => [
        ...retireWidgets(items, diagnosticFields),
        { text: result.message, reply: result },
      ]);
    } catch (e) {
      if (String(serial.current) !== id) return;
      setSession((items) => items.slice(0, -1));
      if (!action) {
        setText(input);
        if (image) setPicture(image);
      }
      if (!controller.signal.aborted) setNotice(errorText(e));
    } finally {
      ChatControllerPool.remove("support", id);
      if (String(serial.current) === id) setBusy(false);
    }
  }
  function select(id?: string) {
    close();
    if (ctx.question && id && ctx.clarification) {
      const label = products.find((p) => p.id === id)?.name || "";
      void send(label, "choose", "product:" + id, id);
    } else if (id !== product) {
      setProduct(id);
      setCtx({ product: id });
      clearStep();
      if (article) closeGuide();
      if (session.length) {
        newCase();
        setSession([]);
      }
    }
    field.current?.focus();
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };
  const composer = (
    <div className="compose-wrap">
      {notice && (
        <div className="sup-notice" role="alert">
          {notice}
          <button onClick={() => setNotice("")} aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}
      <form
        onSubmit={submit}
        className={"composer" + (drag ? " hovering" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void attach(e.dataTransfer.files[0]);
        }}
      >
        {(picture || reading) && (
          <div className="attachment">
            {picture && (
              <button type="button" onClick={() => zoom(picture.src)}>
                <img src={picture.src} alt="Attached image" />
              </button>
            )}
            <span role="status">
              {reading
                ? "Reading image…"
                : picture?.online && !vision
                  ? "Reattach the screenshot to read text on this device."
                  : imageNote}
            </span>
            <button
              type="button"
              aria-label="Remove image"
              onClick={clearPhoto}
            >
              <X size={17} />
            </button>
          </div>
        )}
        <textarea
          aria-label="Ask a question"
          placeholder={
            isChat
              ? "Ask a follow-up question…"
              : "Describe your issue or enter an error code…"
          }
          rows={1}
          ref={field}
          maxLength={3200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const file = e.clipboardData.files?.[0];
            if (file) {
              e.preventDefault();
              void attach(file);
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <div className="tools">
          <input
            hidden
            ref={photo}
            aria-label="Choose an image file"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void attach(e.target.files?.[0])}
          />
          <button
            type="button"
            className="upload"
            title="Upload a photo or screenshot"
            aria-label="Upload image"
            disabled={busy || reading}
            onClick={() => photo.current?.click()}
          >
            <ImagePlus size={19} />
            <span>Upload image</span>
          </button>
          <span className="sep" />
          <button
            type="button"
            disabled={busy}
            className={"model-trigger" + (current ? " chosen" : "")}
            onClick={() => showModal("model")}
          >
            <Box size={18} />
            <span>{current?.name || "Select model"}</span>
            <ChevronDown size={15} />
          </button>
          {busy ? (
            <button
              type="button"
              key="stop"
              aria-label="Stop"
              className="submit"
              onClick={() => ChatControllerPool.stopAll()}
            >
              <Square size={16} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              key="go"
              className="submit"
              aria-label="Send question"
              disabled={reading || (!text.trim() && !canSendPicture)}
            >
              <ArrowUp size={23} strokeWidth={2.15} />
            </button>
          )}
        </div>
      </form>
    </div>
  );
  const suggestions = (
    <div className="suggestions">
      {(catalog.live || catalog.team
        ? catalog.topics.map((text) => ({ icon: BookOpen, text }))
        : prompts
      ).map(({ icon: Icon, text: t }) => (
        <button
          key={t}
          type="button"
          onClick={() => void send(t)}
          disabled={reading || busy}
        >
          <Icon size={16} />
          {t}
        </button>
      ))}
      {flowPacks.length > 0 && (
        <button
          type="button"
          onClick={openSopCatalog}
          disabled={reading || busy}
        >
          <ListChecks size={16} />
          Browse SOP flows
        </button>
      )}
    </div>
  );
  const showSopPanel = desktop && !!sopMedia;
  return (
    <main
      className={
        "sup " +
        (isChat ? "chatting" : "start") +
        (article || showSopPanel ? " with-guide" : "") +
        (catalog.team ? " team" : "")
      }
    >
      <header className="sup-header">
        <button
          className="brand"
          onClick={reset}
          aria-label="Unitree support home"
        >
          <img alt="Unitree" src="/unitree.svg" />
          <span>Support</span>
        </button>
        <nav>
          {isChat && (
            <button className="new-chat" onClick={reset} aria-label="New chat">
              <Plus size={18} />
              <span>New chat</span>
            </button>
          )}
          <button
            className="contact"
            aria-label="Contact support"
            onClick={() => showModal("contact")}
          >
            <Headphones size={17} />
            <span>Contact support</span>
          </button>
          {catalog.team && (
            <button className="sign-out" onClick={signOut}>
              <LogOut size={16} /> Sign out
            </button>
          )}
        </nav>
      </header>
      {catalog.team && <DraftNotice />}
      {catalog.readOnly && (
        <div className="draft-notice" role="status">
          <BookOpen size={16} />
          <span>
            <strong>Read-only mode</strong> · Local search uses a saved copy of
            the guides. Online report saving is paused.
          </span>
        </div>
      )}
      {!isChat ? (
        <div className="home-stage">
          <div className="hero">
            <div className="robot">
              <img src="/go2.png" alt="Unitree Go2" />
            </div>
            <h1>How can we help?</h1>
            <p>
              Ask about your Unitree robot or share a screenshot to get started.
            </p>
            {composer}
            {suggestions}
          </div>
        </div>
      ) : (
        <div className="support-workspace">
          <div className="chat-pane">
            <div
              className="chat-scroll"
              ref={messages}
              role="log"
              aria-label="Conversation"
            >
              <div className="thread">
                {!session.length && (
                  <div className="empty-thread">
                    <h2>How can we help?</h2>
                    {suggestions}
                  </div>
                )}
                {session.map((m, i) => {
                  const r = m.reply,
                    active = i === session.length - 1 && !busy,
                    g = r?.guide,
                    idx = r?.context.step ?? 0;
                  if (m.widget) {
                    const widget = m.widget;
                    return (
                      <div
                        className="from-support sop-message"
                        inert={busy}
                        key={i}
                        ref={active ? latest : undefined}
                      >
                        <div className="assistant-label">
                          <span>
                            <img src="/unitree.svg" alt="Unitree" />
                          </span>
                          Support
                        </div>
                        {m.text ? <p>{m.text}</p> : null}
                        <div ref={activeCard} tabIndex={-1}>
                          {widget.kind === "sop" ? (
                            <SopWidgetLoader
                              candidate={{
                                packId: widget.packId,
                                flowId: widget.flowId,
                                title: widget.flowId,
                              }}
                              initialNodeId={widget.initialNodeId}
                              loadPack={fetchPublishedPack}
                              onClearStep={suspendStep}
                              onOpenGuide={openFlowGuide}
                              onConfirmSolved={confirmSolved}
                              onOpenPicture={openSopPicture}
                              onFocusMedia={focusSopMedia}
                              onStateChange={handleSopStateChange}
                              onOpenSupport={openSopSupport}
                            />
                          ) : (
                            <SopTriageCard
                              mode={widget.mode ?? "catalog"}
                              prompt={
                                widget.prompt ??
                                "Choose a guided procedure for your model."
                              }
                              candidates={widget.candidates}
                              loadPack={fetchPublishedPack}
                              onClearStep={suspendStep}
                              onOpenGuide={openFlowGuide}
                              onConfirmSolved={confirmSolved}
                              onOpenPicture={openSopPicture}
                              onFocusMedia={focusSopMedia}
                              onStateChange={handleSopStateChange}
                              onOpenSupport={openSopSupport}
                            />
                          )}
                        </div>
                      </div>
                    );
                  }
                  if (!r && !m.fromSupport)
                    return (
                      <div className="from-user" key={i}>
                        <div>
                          {m.picture && (
                            <img src={m.picture} alt="Attached screenshot" />
                          )}
                          {m.text}
                        </div>
                      </div>
                    );
                  if (!r)
                    return (
                      <div
                        className="from-support"
                        key={i}
                        ref={active ? latest : undefined}
                      >
                        <div className="assistant-label">
                          <span>
                            <img src="/unitree.svg" alt="Unitree" />
                          </span>
                          Support
                        </div>
                        <p>{m.text}</p>
                        {active && diagnostic && (
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => {
                              activeCard.current?.focus({
                                preventScroll: true,
                              });
                              activeCard.current?.scrollIntoView({
                                block: "start",
                              });
                            }}
                          >
                            Return to current step
                          </button>
                        )}
                      </div>
                    );
                  const step =
                    g && (r.kind === "guided" || r.kind === "steps")
                      ? g.steps[idx]
                      : undefined;
                  const duplicate =
                    !!g?.warning &&
                    session[i - 2]?.reply?.guide?.id === g.id &&
                    session[i - 2]?.reply?.guide?.warning === g.warning;
                  const open = article?.guide.id === g?.id && active;
                  const linked = linkedArticle(r);
                  return (
                    <div
                      className="from-support"
                      key={i}
                      ref={active ? latest : undefined}
                    >
                      <div className="assistant-label">
                        <span>
                          <img src="/unitree.svg" alt="Unitree" />
                        </span>
                        Support
                      </div>
                      <p>{m.text}</p>
                      {g?.reference && <ReferenceNote g={g} />}
                      {r.escalated && !duplicate && (
                        <Warning text={g?.warning} />
                      )}
                      {active && r.options && (
                        <div className="replies">
                          {r.options.map((o) => (
                            <button
                              key={o.value}
                              onClick={() =>
                                void send(o.label, "choose", o.value)
                              }
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {active && r.kind === "contact" && (
                        <button
                          className="primary"
                          onClick={() => showModal("contact")}
                        >
                          <Headphones size={17} />
                          Contact support
                        </button>
                      )}
                      {(r.kind === "solved" ||
                        (r.escalated && r.kind === "contact")) &&
                        active && (
                          <button className="primary" onClick={reset}>
                            <Plus size={17} />
                            New chat
                          </button>
                        )}
                      {g && (
                        <>
                          {!r.escalated && !duplicate && (
                            <Warning text={g.warning} />
                          )}
                          {step && (
                            <section className="step-card">
                              <span>
                                Step {idx + 1} of {g.steps.length}
                              </span>
                              <div className="track">
                                {g.steps.map((_, n) => (
                                  <i
                                    key={n}
                                    className={n <= idx ? "filled" : ""}
                                  />
                                ))}
                              </div>
                              <h3>{step.title}</h3>
                              <p>{step.body}</p>
                              {active &&
                                step.image &&
                                (!step.image.startsWith("/guides/") ||
                                  !hasPictures(g)) && (
                                  <button
                                    className="guide-img"
                                    onClick={() => zoom(step.image!)}
                                  >
                                    <img src={step.image} alt={step.title} />
                                    <ZoomIn size={16} />
                                  </button>
                                )}
                              {step.check && <b>{step.check}</b>}
                            </section>
                          )}
                          {r.kind === "steps" && !step && (
                            <ol className="quick-steps">
                              {g.steps.map((s, n) => (
                                <li key={n}>{s.body}</li>
                              ))}
                            </ol>
                          )}
                          {r.escalated && (!hasPictures(g) || !active) ? (
                            <small>
                              {g.title} · v{g.version}
                            </small>
                          ) : (
                            <button
                              className="guide-link"
                              onClick={(e) => {
                                lastGuideButton.current = e.currentTarget;
                                if (linked && active) {
                                  dismissed.current = "";
                                  setArticle({ ...linked, auto: false });
                                } else if (!r.escalated)
                                  void openGuide(g.id, r.context.product);
                              }}
                            >
                              <BookOpen size={19} />
                              <span>
                                {g.title}
                                <small>
                                  {open
                                    ? "Showing in the guide panel"
                                    : hasPictures(g)
                                      ? "View original images and guide"
                                      : "View full guide"}
                                </small>
                              </span>
                              <ArrowRight size={18} />
                            </button>
                          )}
                          {g.citation && (
                            <a
                              className="text-link"
                              href={g.citation}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Open original article ↗
                            </a>
                          )}
                          {active && !r.escalated && (
                            <div className="replies">
                              {step && idx + 1 < g.steps.length && (
                                <button
                                  className="primary"
                                  onClick={() => void send("Next step", "next")}
                                >
                                  Next step <ArrowRight size={15} />
                                </button>
                              )}
                              <button
                                onClick={() => void send("Solved", "solved")}
                              >
                                <Check size={16} />
                                Solved
                              </button>
                              {step && (
                                <button
                                  onClick={() =>
                                    void send("I need help", "help")
                                  }
                                >
                                  <CircleHelp size={16} />I need help
                                </button>
                              )}
                              <button
                                onClick={() =>
                                  void send("Still unresolved", "failed")
                                }
                              >
                                Still unresolved
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
                {busy && (
                  <div className="working" role="status">
                    <LoaderCircle size={18} />
                    Checking available guides…
                  </div>
                )}
              </div>
            </div>
            {composer}
          </div>
          {article && (
            <GuidePanel
              key={[
                article.guide.id,
                article.guide.version,
                article.step,
                article.figure,
              ].join(":")}
              article={article}
              team={catalog.team}
              close={closeGuide}
              products={products}
              onGuide={(id) => void openGuide(id, product)}
              zoom={zoom}
            />
          )}
          {!article && showSopPanel && sopMedia && (
            <SopMediaPanel
              key={`${sopMedia.packId}/${sopMedia.flowId}/${sopMedia.nodeId}/${sopMedia.url}`}
              media={sopMedia}
              close={closeSopMedia}
              zoom={zoom}
            />
          )}
          {opening && (
            <div className="sup-toast" role="status">
              Opening guide…
            </div>
          )}
        </div>
      )}
      <footer className="sup-footer">
        <span>
          <ShieldCheck size={15} />
          {catalog.team
            ? "Team testing · Read only"
            : catalog.live
              ? "Unitree technical support"
              : "Preview · Sample guides only"}
        </span>
        <div>
          <button onClick={() => setModal("privacy")}>Privacy</button>
          {!catalog.team && (
            <a href="/admin">
              Admin <ArrowUpRight size={13} />
            </a>
          )}
        </div>
      </footer>
      {modal === "model" && (
        <ProductPicker
          products={products}
          current={product}
          select={select}
          close={close}
        />
      )}
      {modal === "contact" && (
        <ContactPanel
          catalog={catalog}
          close={close}
          session={session}
          product={product}
          guide={article?.guide || session.at(-1)?.reply?.guide}
          diagnosticFields={diagnosticFields}
          caseGuideId={lastReply.current?.context.guideId}
          caseId={caseId}
          onHandoff={(channel) => {
            if (!silent)
              void reportEvent(caseId, lastReply.current, "handoff", channel);
            completed.current = true;
          }}
        />
      )}
      {modal === "image" && <PictureViewer src={zoomed} close={close} />}
      {modal === "privacy" && (
        <Modal title="Privacy and support" onClose={close}>
          {catalog.team && <DraftNotice />}
          {!catalog.live && !catalog.team && !catalog.readOnly && (
            <p>
              Use fictional questions and screenshots only. These sample guides
              are for testing the interface, not for operating or repairing
              hardware.
            </p>
          )}
          <p>
            Chat history stays in this tab until you start a new chat or
            refresh.{" "}
            {catalog.team
              ? "Test questions do not create customer issues. Sign out when you finish."
              : catalog.readOnly
                ? "The support server matches your question against a saved copy of the guides. Analytics and online report saving are paused. You can still prepare a PDF on your device and share it by email or in the ticket portal."
                : "We count anonymous outcomes and guide gaps. Support PDFs are prepared on your device. If you select a contact method and agree to save a reviewed summary, we retain that summary for the period shown at confirmation. Images and chat transcripts are excluded from that record."}
          </p>
          {catalog.aiText && !catalog.readOnly && (
            <p>
              Approved AI providers may process your question and public guide
              excerpts to find and focus an answer.
            </p>
          )}
          <p>
            {vision
              ? "Image analysis is enabled. Images may be processed by the configured vision provider."
              : "We read screenshot text on your device. Check the extracted text before sending."}{" "}
            Do not include serial numbers, private contact details or real
            service records.
          </p>
        </Modal>
      )}
    </main>
  );
}
