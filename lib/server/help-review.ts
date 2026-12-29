// Imports an explicit, reviewed public projection. No source body, original
// search index, administrative note or unrelated URL can become a public guide.
import { z } from "zod";
import { getIndex } from "./collection-store";
import { parse, schema } from "./validation";
import { digest, SupportError } from "./security";
import { adminView, updateWorkspace } from "./workspace";
import { isHelpUrl } from "../collection";

const id = z.string().regex(/^hc-[a-f0-9]{16}$/);
const product = z.string().regex(/^[a-z][a-z0-9-]{0,40}$/);
const common = { id, reason: z.string().trim().min(1).max(400) };
const publicText = z
  .string()
  .trim()
  .min(1)
  .max(1800)
  .refine(
    (s) =>
      !/(?:https?:|www\.|[\u0000-\u0008\u000b-\u001f]|(?:\d{1,3}\.){3}\d{1,3}:\d+|[\u4e00-\u9fff])/.test(
        s,
      ),
    "Use only the reviewed English excerpt, without embedded links.",
  );
const review = z.strictObject({
  version: z.string().min(1).max(160),
  additions: z.array(schema.product.shape.product).max(60),
  rows: z
    .array(
      z.discriminatedUnion("decision", [
        z.strictObject({ ...common, decision: z.literal("hold") }),
        z.strictObject({
          ...common,
          decision: z.enum(["reference", "answer"]),
          title: publicText.refine((s) => s.length <= 180),
          summary: publicText,
          terms: z
            .array(publicText.refine((s) => s.length <= 120))
            .min(1)
            .max(40),
          models: z.array(product).max(40),
        }),
      ]),
    )
    .min(1)
    .max(2000),
});
export async function releaseReviewed(raw: unknown, token: string) {
  const { version, additions, rows } = parse(review, raw);
  const index = await getIndex();
  const items = new Map(index.items.map((a) => [a.id, a]));
  if (
    !token ||
    version !== index.version ||
    rows.length !== items.size ||
    new Set(rows.map((r) => r.id)).size !== items.size ||
    rows.some((r) => !items.has(r.id))
  )
    throw new SupportError(
      "Review the complete, current collection before release.",
      409,
    );
  return updateWorkspace((state) => {
    if (state.revoked[digest(token)])
      throw new SupportError("Please sign in again.", 401);
    if (state.helpReview || state.entries.some((e) => items.has(e.id)))
      throw new SupportError(
        "Already imported. Update the existing guides through editorial review.",
        409,
      );
    const used = new Set(
      rows.flatMap((r) => (r.decision === "hold" ? [] : r.models)),
    );
    const aliases = new Set(
      state.products.flatMap((p) => [p.id, p.name, ...p.aliases]).map(key),
    );
    function key(t: string) {
      return t.toLowerCase().replace(/[^a-z0-9]+/g, "");
    }
    for (const p of additions) {
      const names = [p.id, p.name, ...p.aliases].map(key);
      if (
        !used.has(p.id) ||
        !p.active ||
        names.some((n) => !n || aliases.has(n))
      )
        throw new SupportError("Conflicting or unused model " + p.id);
      names.forEach((n) => aliases.add(n));
      state.products.push(p);
    }
    const active = new Set(
      state.products.filter((p) => p.active).map((p) => p.id),
    );
    const at = new Date().toISOString();
    state.helpReview = { version, at, rows: {} };
    let count = 0;
    for (const row of rows) {
      const item = items.get(row.id)!;
      state.helpReview.rows[row.id] = {
        decision: row.decision,
        reason: row.reason,
      };
      if (row.decision === "hold") {
        // A review queue entry can be opened from Guides. Leave its answer
        // empty so neither testing nor a bulk publish can use it as advice.
        if (!item.sourceEmpty) {
          state.entries.push(
            parse(schema.save, {
              entry: {
                id: item.id,
                version: 1,
                title: (item.summary || item.title).slice(0, 180),
                products: item.productIds.filter((id) => active.has(id)),
                summary: "",
                keywords: [],
                codes: [],
                steps: [],
                mode: "answer",
                updatedAt: at,
                source: [item.title, item.updated, row.reason].join("\n"),
                sourceName: "Unitree Help Center · " + version,
                section: (
                  item.section +
                  " / " +
                  item.category +
                  " / " +
                  item.order
                ).slice(0, 250),
                reviewNotes: [row.reason.slice(0, 120)],
                visibility: "internal",
                status: "draft",
              },
            }).entry,
          );
        }
        continue;
      }
      if (
        item.sourceEmpty ||
        !isHelpUrl(item.url) ||
        row.models.some((m) => !active.has(m))
      )
        throw new SupportError(
          "Check the source, body and product scope for " + item.id,
        );
      const entry = parse(schema.save, {
        entry: {
          id: item.id,
          version: 1,
          title: row.title,
          products: [...new Set(row.models)],
          summary: row.summary,
          keywords: [...new Set(row.terms)],
          codes: [],
          steps: [],
          mode: "answer",
          updatedAt: at,
          source: item.title + "\n" + item.updated + "\n" + item.url,
          sourceName: "Unitree Help Center · " + version,
          sourceUrl: item.url,
          section: item.section + " / " + item.category + " / " + item.order,
          visibility: "public",
          status: "published",
        },
      }).entry;
      state.entries.push(entry);
      state.live[entry.id] = entry.version;
      count++;
    }
    state.audit.unshift({
      action: "Help Center review",
      detail:
        version +
        " · " +
        count +
        " published · " +
        (rows.length - count) +
        " held",
      at,
    });
    state.audit.length = Math.min(state.audit.length, 500);
    if (
      Buffer.byteLength(
        JSON.stringify({ ...adminView(state), audit: [], issues: [] }),
      ) > 3400000
    )
      throw new SupportError(
        "Workspace capacity exceeded, no articles released.",
        413,
      );
    return { version, published: count, held: rows.length - count };
  });
}
