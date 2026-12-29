import { maskPublic } from "./disclosure";
import type { Reply } from "./types";

export const caseStates = [
  "active",
  "solved",
  "handoff",
  "safety",
  "unknown",
] as const;
export type CaseState = (typeof caseStates)[number];
export const topics = [
  "Temperature",
  "Electrical",
  "Battery & charging",
  "Joint or motor",
  "Controller",
  "Network",
  "Startup",
  "Vision & sensors",
  "Logs",
  "Software",
  "App & account",
  "Parts",
  "Other",
] as const;
export function classifyTopic(value: string) {
  const tests = [
    /overheat|\bhot\b|temperatur|winding|thermal/i,
    /voltage|shock|electric|leakage|multimeter/i,
    /battery|charging|charger|power/i,
    /motor|joint|walk|waist|elbow|finger|actuator|leg\b|arm\b/i,
    /controller|joystick|remote|gamepad/i,
    /network|wi.?fi|connection|connect|ethernet|pairing|bluetooth/i,
    /startup|boot|start up|turn on/i,
    /camera|sensor|lidar|image|depth|slam|video|imu\b/i,
    /\blogs?\b|upload/i,
    /software|driver|development|sdk|ros2?|firmware|update|upgrade|version/i,
    /app\b|account|login|register|bind/i,
    /part|replace|repair|accessor/i,
  ];
  return topics[tests.findIndex((test) => test.test(value))] || "Other";
}
export const caseReasons = [
  "Safety concern",
  "Steps unsuccessful",
  "No matching guide",
  "Guide changed",
  "Requested support",
  "Model unavailable",
  "Insufficient details",
  "Measurement needs service",
  "Reading needs review",
  "Unverified voltage alert",
  "Voltage clarification",
  "Conflicting guidance",
  "Missing instructions",
  "Customer handoff",
  "Other",
] as const;
export function safeReason(value?: string) {
  return caseReasons.find((reason) => reason === value) || "Other";
}

export type CaseReportInput = {
  id: string;
  product?: string;
  guideId?: string;
  reason: string;
  summary: string;
  consent: true;
};
export type CaseReport = {
  key: string;
  created: number;
  channel: string;
  product: string;
  guide: string;
  version: number;
  reason: string;
  summary: string;
  fault: string;
};
export type GroupRow = {
  name: string;
  count: number;
  solved: number;
  handoff: number;
  safety: number;
  unknown: number;
  active: number;
};
export type CaseDashboard = {
  totals: GroupRow;
  by: Record<
    "model" | "fault" | "guide" | "reason" | "repeat" | "quality" | "channel",
    GroupRow[]
  >;
  retention: number;
  reports: CaseReport[];
  reportCount: number;
  offset: number;
};

// Only explicitly approved reports can carry prose. Apply the same scrubbing
// before the customer previews, at submission and at the persistence boundary.
export function redactSummary(value: string) {
  return maskPublic(value.slice(0, 12000).normalize("NFKC"))
    .replace(
      /\b(?:s\/?n|ysn)[-_]?[a-z0-9-]*\d[a-z0-9-]*\b/gi,
      "[identifier removed]",
    )
    .replace(/\bmy name is[ \t]+[^\r\n,;.]+/gi, "[name removed]")
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g,
      "",
    )
    .replace(/\b(?:data:image|https?:\/\/|www\.)\S+/gi, "[link removed]")
    .replace(/\b\S{1,100}@[^\s@]+/g, "[email removed]")
    .replace(
      /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b|\b(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}\b/gi,
      "[address removed]",
    )
    .replace(
      /\b(?:serial(?:\s*(?:number|no\.?|code))?|s\s*[/.-]?\s*n|imei|device id|account id|api[ _-]?key|token|password|passwd|authorization|bearer|ssid|wechat|whatsapp)\b[ \t:=#-]+(?!\[redacted\])[^\s,;]+/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:my name is|customer(?: name)?|full name|address|contact name|name|surname|phone|e-?mail)\s*[:=]\s*[^\r\n]+/gi,
      "[personal details removed]",
    )
    .replace(/(?:\+?\d[(). -]*){7,}/g, "[number removed]")
    .replace(
      /\b(?=[a-z0-9_-]{8,}\b)(?=[a-z0-9_-]*\d)[a-z0-9_-]{8,}\b/gi,
      "[identifier removed]",
    )
    .replace(/\b[A-Za-z0-9+/=_-]{36,}\b/g, "[identifier removed]")
    .trim()
    .slice(0, 3600);
}

export async function caseRequest<T>(
  op: string,
  data: object = {},
  keepalive = false,
): Promise<T> {
  const response = await fetch("/api/support/cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op, data }),
    cache: "no-store",
    keepalive,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload)
    throw new Error(payload?.error || "This request could not be completed.");
  return payload;
}
const pendingHandoffs = new Map<string, Promise<void>>();
export async function submitReport(data: CaseReportInput): Promise<void> {
  if (data.consent !== true)
    throw new Error("Confirm sharing before sending a report.");
  await pendingHandoffs.get(data.id);
  await caseRequest("submitReport", {
    id: data.id,
    product: data.product,
    guideId: data.guideId,
    reason: safeReason(data.reason),
    summary: redactSummary(data.summary),
    consent: true,
  });
}

const recent = new Map<
  string,
  {
    seq: number;
    product?: string;
    guideId?: string;
    topic: (typeof topics)[number];
    reason: (typeof caseReasons)[number];
    safety: boolean;
  }
>();
// A random UUID belongs to one problem, never a customer. No browser storage.
// Only controlled labels leave the device, even on unload or failed matching.
export async function reportEvent(
  id: string,
  reply: Reply | undefined,
  event: "turn" | "handoff" | "solved" | "leave" = "turn",
  channel?: string,
  userText = "",
) {
  if (!id || (!reply && !recent.has(id))) return;
  const prev = recent.get(id);
  const topic = classifyTopic(
    [reply?.guide?.title, reply?.context.triage?.phase, userText].join(" "),
  );
  const label = safeReason(reply?.reason);
  const item = {
    seq: (prev?.seq || 0) + 1,
    product: reply?.context.product || prev?.product,
    guideId: reply?.guide?.id || reply?.context.guideId || prev?.guideId,
    topic: topic !== "Other" ? topic : prev?.topic || ("Other" as const),
    reason: label === "Other" ? prev?.reason || ("Other" as const) : label,
    // A question offering a choice is still an active troubleshooting case,
    // even if its source carries a safety warning.
    safety: reply
      ? reply.kind === "contact" &&
        !reply.options?.length &&
        !!(
          reply.escalated ||
          label === "Safety concern" ||
          ["urgent", "shock", "cell"].includes(
            reply.context.triage?.phase || "",
          )
        )
      : !!prev?.safety,
  };
  recent.set(id, item);
  if (recent.size > 32) recent.delete(recent.keys().next().value!);
  // Opt-in can be submitted immediately after selecting a channel. Wait for
  // the write in that path only, without delaying the actual contact link.
  const request = caseRequest<void>(
    "event",
    { ...item, id, event, channel },
    true,
  ).catch(() => undefined);
  if (event === "handoff") pendingHandoffs.set(id, request);
  await request;
  if (pendingHandoffs.get(id) === request) pendingHandoffs.delete(id);
}
