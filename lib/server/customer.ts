import { retentionDays } from "./case-store";
import { randomUUID } from "node:crypto";
import { reply, relatedGuides } from "../engine";
import { infer } from "../inference";
import { serving } from "./serving";
import { changeIssues, type IssueState } from "./persistence";
import type { Catalog, Guide, Reply, Turn, Product } from "../types";
import { SupportError, digest } from "./security";
import {
  expireIssues,
  isLive,
  modelAccess,
  released,
  updateWorkspace,
} from "./workspace";

export async function catalog(): Promise<Catalog> {
  const { value } = await serving("catalog");
  return {
    ...value,
    retentionDays: isLive
      ? await retentionDays().catch(() => undefined)
      : undefined,
  };
}

export async function getGuide(id: string, product?: string) {
  return guideFrom((await serving("search")).value, id, product);
}

export function guideFrom(
  { products, guides }: { products: Product[]; guides: Guide[] },
  id: string,
  product?: string,
) {
  const guide = guides.find((g) => g.id === id);
  if (
    !guide ||
    (product &&
      (!products.some((p) => p.id === product) ||
        (guide.products.length && !guide.products.includes(product))))
  ) {
    throw new SupportError("Guide unavailable.", 404);
  }
  return { guide, related: relatedGuides(guide, product, guides) };
}

// Derive a useful topic from controlled labels only. No transcript, filenames,
// image bytes, full serials, customer IDs or contact information in the queue.
const topics: [RegExp, string][] = [
  [/\b(voltages?|multimeter|voltmeter|volts?)\b/i, "Voltage"],
  [/\b(shock|shocked|leakage|sparks?)\b/i, "Electrical safety"],
  [/\b(logs?|reports?|upload\w*)\b/i, "Diagnostic logs"],
  [/\b(wi[- ]?fi|internet|router|network)\b/i, "Wi-Fi"],
  [/\b(connect\w*|pair\w*|offline|bluetooth)\b/i, "Connectivity"],
  [/\b(app|phone|mobile)\b/i, "Mobile app"],
  [/\b(controllers?|gamepad|remote)\b/i, "Controller"],
  [/\b(charg\w*|batter\w*|power)\b/i, "Battery or power"],
  [/\b(boot\w*|start\w*|shutdown)\b/i, "Startup"],
  [/\b(firmware|update\w*|upgrad\w*|version)\b/i, "Software version"],
  [/\b(motors?|joints?|arms?|legs?|actuators?)\b/i, "Joint or motor"],
  [/\b(cameras?|sensors?|lidar|vision)\b/i, "Sensors"],
  [/\b(heat\w*|overheat\w*|hot|smoke|fire)\b/i, "Temperature"],
  [/\b(disassembl\w*|repair\w*|replace\w*|broken)\b/i, "Repair"],
  [/\b(accounts?|bound|binding|sign in|login)\b/i, "Account"],
  [/\b(warranty|sales|ship\w*|deliver\w*|order)\b/i, "Service or purchase"],
  [/\b(fail\w*|error|fault|warn\w*|code)\b/i, "Error message"],
];

function recordIssue(
  state: IssueState,
  products: Product[],
  input: Turn,
  answer: Reply,
  guides: Guide[],
  session: string,
) {
  const reason = answer.reason || "No matching guide";
  const guide = guides.find((g) => g.id === answer.context.guideId);
  const product = products.find(
    (p) => p.active && p.id === answer.context.product,
  )?.id;
  const question = [input.text, input.context?.question].join(" ");
  const topic = topics
    .filter(([regex]) => regex.test(question))
    .slice(0, 3)
    .map(([, label]) => label)
    .join(" · ");
  const summary =
    answer.caseSummary ||
    guide?.title ||
    topic ||
    (input.image ? "Image query" : "Unclassified request");
  const key = digest(
    JSON.stringify([session, product, guide?.id, summary, reason]),
  );
  if (state.seen[key]) return;
  state.seen[key] = Date.now() + 30 * 60_000;
  const updatedAt = new Date().toISOString();
  const row = state.issues.find(
    (i) =>
      i.product === product &&
      i.guideId === guide?.id &&
      i.reason === reason &&
      i.summary === summary,
  );
  if (row) {
    row.count += 1;
    row.updatedAt = updatedAt;
    if (row.status === "resolved") row.status = "open";
    state.issues.splice(state.issues.indexOf(row), 1);
    state.issues.unshift(row);
  } else {
    state.issues.unshift({
      id: randomUUID(),
      summary,
      product,
      reason,
      guideId: guide?.id,
      count: 1,
      updatedAt,
      status: "open",
    });
  }
  state.issues.length = Math.min(300, state.issues.length);
}

export async function customerTurn(input: Turn, session: string) {
  const before = await serving("search");
  const { products, guides } = before.value;
  const settings = modelAccess(before.settings!);
  if (input.image && !settings.vision.enabled) {
    throw new SupportError(
      "Vision is unavailable. Please describe the image or type the error text.",
    );
  }
  const request = await infer(input, products, guides, settings);
  // Check the published revision again after any potential provider I/O.
  let after = Object.values(settings).some((item) => item.enabled)
    ? await serving("search")
    : before;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { products, guides } = after.value;
    const result = reply(request, products, guides);
    if (result.kind !== "contact") return result;
    if (!after.revision) break;
    const recorded = await changeIssues(after.revision, (queue) => {
      expireIssues(queue);
      recordIssue(queue, products, input, result, guides, session);
    });
    if (recorded) return result;
    after = await serving("search");
  }
  // First initialization, SQLite or a racing series of admin edits.
  return updateWorkspace((state) => {
    const current = released(state);
    const rechecked = reply(request, current.products, current.guides);
    if (rechecked.kind === "contact")
      recordIssue(
        state,
        current.products,
        input,
        rechecked,
        current.guides,
        session,
      );
    return rechecked;
  });
}
