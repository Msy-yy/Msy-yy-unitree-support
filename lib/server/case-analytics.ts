import { z } from "zod";
import { caseReasons, classifyTopic, redactSummary, topics } from "../cases";
import type { CaseDashboard, GroupRow } from "../cases";
import {
  guideStats,
  problemKey,
  removeReport,
  reportPage,
  setRetention,
  stats,
  submit,
  track,
} from "./case-store";
import type { Fact, Stat } from "./case-store";
import { released } from "./workspace";
import type { Workspace } from "./workspace";
import { SupportError } from "./security";

const dimension = z.string().trim().min(1).max(160);
const problem = {
  id: z.uuid(),
  product: dimension.optional(),
  guideId: dimension.optional(),
};
const page = { offset: z.number().int().min(0).max(10_000_000).optional() };
export const caseInput = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("summary"), data: z.strictObject(page) }),
  z.strictObject({
    op: z.literal("event"),
    data: z.strictObject({
      ...problem,
      seq: z.number().int().positive().max(100000),
      event: z.enum(["turn", "solved", "handoff", "leave"]),
      reason: z.enum(caseReasons).default("Other"),
      topic: z.enum(topics).default("Other"),
      safety: z.boolean().optional(),
      channel: z.enum(["whatsapp", "email", "ticket", "wechat"]).optional(),
    }),
  }),
  z.strictObject({
    op: z.literal("submitReport"),
    data: z.strictObject({
      ...problem,
      reason: z.enum(caseReasons),
      consent: z.literal(true),
      summary: z.string().trim().min(1).max(3600),
    }),
  }),
  z.strictObject({ op: z.literal("dashboard"), data: z.strictObject(page) }),
  z.strictObject({
    op: z.literal("retention"),
    data: z.strictObject({ ...page, days: z.number().int().min(1).max(365) }),
  }),
  z.strictObject({
    op: z.literal("deleteReport"),
    data: z.strictObject({
      ...page,
      key: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
    }),
  }),
]);
export type CaseInput = z.infer<typeof caseInput>;

function blank(name: string): GroupRow {
  return {
    name,
    count: 0,
    solved: 0,
    handoff: 0,
    active: 0,
    unknown: 0,
    safety: 0,
  };
}

export function aggregate(rows: Stat[]) {
  const totals = blank("All cases");
  const by: CaseDashboard["by"] = {
    model: [],
    fault: [],
    guide: [],
    reason: [],
    repeat: [],
    quality: [],
    channel: [],
  };
  const groups = new Map<string, GroupRow>();
  for (const row of rows) {
    totals.count += row.n;
    totals[row.outcome] += row.n;
    const model = row.model || "Unspecified";
    const dimensions = {
      model,
      fault: row.fault,
      guide: row.guide || "No matched guide",
      reason: row.reason,
      quality: row.quality,
      channel: row.channel,
      repeat:
        row.fault === "Other" && !row.guide
          ? ""
          : [model, row.fault, row.guide].filter(Boolean).join(" · "),
    };
    for (const name of Object.keys(dimensions) as (keyof typeof by)[]) {
      const label = dimensions[name];
      if (!label) continue;
      const key = name + "\n" + label;
      let group = groups.get(key);
      if (!group) {
        group = blank(label);
        groups.set(key, group);
        by[name].push(group);
      }
      group.count += row.n;
      group[row.outcome] += row.n;
    }
  }
  by.repeat = by.repeat.filter((g) => g.count > 1);
  for (const group of Object.values(by))
    group.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { totals, by };
}

export async function caseOperation(
  input: CaseInput,
  state: Workspace,
  visitor?: string,
) {
  if (input.op === "event" || input.op === "submitReport") {
    if (!visitor)
      throw new SupportError(
        "Open a support conversation before sending a report.",
        401,
      );
    const a = input.data;
    const key = problemKey(visitor, a.id);
    const { guides, products } = released(state);
    const product = products.find((p) => p.id === a.product);
    const guide = guides.find(
      (g) =>
        g.id === a.guideId &&
        (!product || !g.products.length || g.products.includes(product.id)),
    );
    if ((a.product && !product) || (a.guideId && !guide))
      throw new SupportError(
        "This topic is no longer available. Refresh the guide.",
        409,
      );
    const model = product?.name || "";
    const title = guide?.title || "";
    if (input.op === "submitReport") {
      const summary = redactSummary(input.data.summary);
      if (!summary) throw new SupportError("Check the information to share.");
      await submit(key, {
        product: model,
        guide: title,
        version: guide?.version || 0,
        reason: a.reason,
        summary,
        fault: classifyTopic(title + " " + summary),
      });
    } else {
      const event = input.data;
      if (
        event.event === "handoff"
          ? !event.channel || !state.contacts[event.channel]?.trim()
          : !!event.channel
      ) {
        throw new SupportError("Select a configured contact channel.");
      }
      const flag = guide && "quality" in guide ? guide.quality : undefined;
      const quality =
        flag === "conflict" || event.reason === "Conflicting guidance"
          ? "Conflicting guidance"
          : flag === "missing" ||
              guide?.reference === "empty" ||
              ["No matching guide", "Missing instructions"].includes(
                event.reason,
              )
            ? "Missing guidance"
            : flag === "safety"
              ? "Safety review"
              : guide?.reference === "unverified" || flag === "pending"
                ? "Pending review"
                : "";
      const safety = event.safety ?? event.reason === "Safety concern";
      const outcome: Fact["outcome"] =
        event.event === "handoff"
          ? "handoff"
          : event.event === "solved"
            ? "solved"
            : safety
              ? "safety"
              : event.event === "leave"
                ? "unknown"
                : "active";
      const topic = classifyTopic(title);
      await track(
        key,
        event.seq,
        {
          model,
          guide: title,
          fault: topic === "Other" ? event.topic : topic,
          reason:
            event.reason === "Other"
              ? safety
                ? "Safety concern"
                : outcome === "handoff"
                  ? "Customer handoff"
                  : ""
              : event.reason,
          channel: event.channel || "",
          quality,
          outcome,
        },
        guide?.id,
      );
    }
    return { ok: true };
  }
  if (input.op === "retention") await setRetention(input.data.days);
  if (input.op === "deleteReport") await removeReport(input.data.key);
  const [rows, guideRows, details] = await Promise.all([
    stats(),
    guideStats(),
    reportPage(input.data.offset ?? 0, input.op !== "summary"),
  ]);
  const summary = aggregate(rows);
  summary.by.guide = aggregate(guideRows).by.guide;
  return { ...summary, ...details } satisfies CaseDashboard;
}
