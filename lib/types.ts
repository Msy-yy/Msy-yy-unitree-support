export type Product = {
  id: string;
  name: string;
  series: string;
  aliases: string[];
  active: boolean;
};
export type Step = {
  title: string;
  body: string;
  image?: string;
  imageReviewed?: boolean;
  check?: string;
};
export type Figure = {
  step?: number;
  image: string;
  caption: string;
  page?: number;
};
export type Guide = {
  figures?: Figure[];
  quality?: "conflict" | "missing" | "safety" | "pending";
  reference?: "unverified" | "empty";
  id: string;
  citation?: string;
  version: number;
  title: string;
  products: string[]; // Product ids, empty = universal
  summary: string;
  keywords: string[];
  codes: string[];
  steps: Step[];
  warning?: string;
  mode: "answer" | "steps" | "guided";
  updatedAt: string;
};
export type Entry = Guide & {
  interactive?: import("./flow-editor").FlowEdit;
  procedure?: import("./flow-editor").Procedure; // derived, admin-only

  source: string;
  sourceName: string;
  withheldFigures?: number;
  sourceUrl?: string;
  reviewNotes?: string[];
  section: string;
  visibility: "internal" | "public";
  status: "draft" | "reviewed" | "published" | "withdrawn";
};
export type Issue = {
  id: string;
  summary: string;
  product?: string;
  reason: string;
  guideId?: string;
  count: number;
  updatedAt: string;
  status: "open" | "investigating" | "resolved";
};
export type Contacts = {
  email: string;
  whatsapp: string;
  wechat: string;
  ticket: string;
}; // email, phone, WeChat ID, https URL
export type ModelRole = "chat" | "vision" | "embedding" | "rerank";
export type ProviderId = "openai" | "qwen" | "deepseek" | "custom";
export type ModelSetting = {
  provider?: ProviderId;
  url: string;
  model: string;
  configured?: boolean;
  key?: string;
  enabled: boolean;
};
export type Settings = Record<ModelRole, ModelSetting>;
// A separate projection keeps the public fallback out of every editor and
// prevents the UI from treating missing settings or drafts as empty records.
export type RecoveryAdminState = {
  readOnly: true;
  guides: Guide[];
  products: Product[];
  procedures: {
    guideId: string;
    guideIds: string[];
    id: string;
    title: string;
  }[];
  capturedAt: string;
  expiresAt: string;
};
export type AdminState = {
  helpReview?: {
    version: string;
    at: string;
    rows: Record<
      string,
      { decision: "hold" | "reference" | "answer"; reason: string }
    >;
  };
  allowedHosts?: string[];
  live?: Record<string, number>;
  products: Product[];
  entries: Entry[];
  history: Pick<Entry, "id" | "version" | "updatedAt" | "visibility">[];
  issues: Issue[];
  contacts: Contacts;
  settings: Settings;
  audit: { action: string; at: string; detail: string }[];
  storage: string;
};
export type Catalog = {
  retentionDays?: number;
  team?: boolean;
  readOnly?: boolean;
  degraded?: boolean;
  flowPacks?: string[];
  products: Product[];
  contacts: Contacts;
  vision: boolean;
  aiText?: boolean;
  live: boolean;
  topics: string[];
};
export type Context = {
  triage?: {
    phase:
      | "motor"
      | "when"
      | "voltage"
      | "meter"
      | "alert"
      | "reading"
      | "urgent"
      | "shock"
      | "cell"
      | "details";
    hot?: boolean;
    part?:
      | "Dex3 finger"
      | "Motor or joint"
      | "Battery"
      | "Charger"
      | "Other component";
    timing?: "At startup" | "After activity";
  };
  product?: string;
  question?: string;
  guideId?: string;
  version?: number;
  step?: number;
  clarification?: number;
};
export type Turn = {
  suggestedGuide?: string;
  text: string;
  product?: string;
  context?: Context;
  image?: string;
  action?: "next" | "solved" | "failed" | "help" | "contact" | "choose";
  choice?: string;
};
export type Reply = {
  escalated?: boolean;
  focusStep?: number;
  caseSummary?: string;
  kind: "answer" | "steps" | "guided" | "clarify" | "contact" | "solved";
  message: string;
  context: Context;
  options?: { label: string; value: string }[];
  guide?: Guide;
  related?: Guide[];
  reason?: string;
};
export type AgentTurnInput = {
  text: string;
  product?: string;
  activeSop?: {
    packId: string;
    flowId: string;
    currentNodeId: string;
    currentNodeTitle: string;
    currentNodeBody?: string;
    trailSummary?: string;
  };
  history?: Array<{ role: "user" | "assistant"; text: string }>;
};
export type AgentUiAction =
  | { type: "none" }
  | {
      type: "launch_flow";
      packId: string;
      flowId: string;
      nodeId?: string;
      reason?: string;
    }
  | {
      type: "triage_card";
      packId: string;
      prompt: string;
      candidates: Array<{
        packId: string;
        flowId: string;
        title: string;
        category?: string;
        reason: string;
      }>;
    }
  | { type: "escalate_contact"; reason: string };
export type AgentTurnReply = {
  fallback?: boolean;
  message: string;
  product?: string;
  uiAction: AgentUiAction;
  mode: "llm" | "local";
};
export type Requests = {
  catalog: {};
  turn: Turn;
  agentTurn: AgentTurnInput;
  guide: { id: string; product?: string };
  login: { password: string };
  teamLogin: { password: string };
  teamLogout: {};
  logout: {};
  admin: {};
  import: { entries: Entry[] };
  save: { entry: Entry };
  review: { ids: string[]; versions?: Record<string, number> };
  publish: { ids: string[]; versions?: Record<string, number> };
  withdraw: { ids: string[]; versions?: Record<string, number> };
  revision: { id: string; version: number };
  rollback: { id: string; version: number };
  product: { product: Product };
  contacts: { contacts: Contacts };
  models: { settings: Settings };
  testModel: { role: ModelRole; setting: ModelSetting };
  testTurn: { mode: "private" | "published"; turn: Turn };
  issue: { id: string; status: Issue["status"] };
};
export type Result<K extends keyof Requests> = K extends "revision"
  ? Entry
  : K extends "testModel"
    ? { ok: true; latencyMs: number }
    : K extends "testTurn"
      ? { reply: Reply; diagnostics: string[] }
      : K extends "catalog" | "teamLogin"
        ? Catalog
        : K extends "turn"
          ? Reply
          : K extends "agentTurn"
            ? AgentTurnReply
            : K extends "guide"
              ? { guide: Guide; related: Guide[] }
              : K extends "logout" | "teamLogout"
                ? { ok: true }
                : K extends "admin" | "login"
                  ? AdminState | RecoveryAdminState
                  : AdminState;
