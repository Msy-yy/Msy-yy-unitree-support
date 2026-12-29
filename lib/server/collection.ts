import { z } from "zod";
import {
  externalUrl,
  type CollectionArticle,
  type CollectionItem,
} from "../collection";
import { SupportError } from "./security";
import { parse } from "./validation";
import type { Workspace } from "./workspace";
import { activate, getArticle, getIndex, stage } from "./collection-store";
export { readActiveCollection } from "./collection-store";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/);
const unique = (values: string[]) => new Set(values).size === values.length;
const ids = z
  .array(id)
  .max(2000)
  .refine(unique, "Remove duplicate identifiers.");
// A nested category can contain the entire path from its section to the article.
const label = z.string().trim().min(1).max(4000);
const source = "https://serviceconsole.unitree.com/index.html#/help/";
const link = z
  .string()
  .max(8192)
  .refine(
    (value) => !!externalUrl(value),
    "Use an HTTP or HTTPS link without embedded credentials.",
  );
const sourceURL = link.refine(
  (value) => value.startsWith(source) && !!value.slice(source.length).trim(),
  "Use a Unitree Help Center article address.",
);
const block = z
  .strictObject({
    type: z.enum([
      "heading",
      "text",
      "code",
      "image",
      "video",
      "link",
      "table",
    ]),
    text: z.string().max(1_000_000),
    url: link.optional(),
  })
  .refine(
    (b) => !["image", "video", "link"].includes(b.type) || !!b.url,
    "Missing resource link.",
  );
const article: z.ZodType<CollectionArticle> = z
  .strictObject({
    id,
    section: label,
    category: label,
    title: label,
    url: sourceURL,
    updated: z.string().max(120),
    keywords: z.array(z.string().max(500)).max(200),
    productIds: ids,
    guideIds: ids,
    summary: z.string().max(6000),
    searchBody: z.string().max(1_000_000).optional(),
    sourceEmpty: z.boolean().optional(),
    mediaCount: z.int().nonnegative(),
    linkCount: z.int().nonnegative(),
    order: z.int().nonnegative(),
    text: z.string().max(1_000_000),
    blocks: z.array(block).max(20000),
    notes: z.array(z.string().max(4000)).max(100),
  })
  .refine(
    (a) =>
      a.sourceEmpty === true ||
      !!a.text.trim() ||
      a.blocks.some((b) => b.url || b.text.trim()) ||
      a.notes.some((n) => n.trim()),
    "Add article content or document the missing source.",
  );

const request = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("index"),
    data: z.strictObject({ guideId: id.optional() }),
  }),
  z.strictObject({
    op: z.literal("article"),
    data: z.strictObject({ id, version: id.optional() }),
  }),
  z.strictObject({
    op: z.literal("stage"),
    data: z.strictObject({
      version: id,
      articles: z.array(article).min(1).max(50),
    }),
  }),
  z.strictObject({
    op: z.literal("activate"),
    data: z.strictObject({
      version: id,
      title: label,
      sourceUrl: sourceURL,
      ids: ids.refine(
        (values) => values.length > 0,
        "Supply the complete article list.",
      ),
    }),
  }),
]);

export async function collectionOperation(input: unknown, state: Workspace) {
  const { op, data } = parse(request, input);
  if (op === "article") return getArticle(data.id, data.version);
  if (op === "index") {
    const index = await getIndex();
    if (state.helpReview?.version === index.version) {
      const entries = new Map(state.entries.map((e) => [e.id, e]));
      for (const item of index.items) {
        const published = entries.get(item.id);
        if (published && state.helpReview.rows[item.id]) {
          item.guideIds = [...new Set([item.id, ...item.guideIds])];
          item.productIds = published.products;
        }
      }
    }
    const guide = data.guideId;
    if (guide) {
      index.items = index.items
        .filter((item) => item.guideIds.includes(guide))
        .map(({ searchBody: _searchBody, ...item }) => item);
    }
    return index;
  }
  const models = new Set(state.products.map((product) => product.id));
  const guides = new Map(
    state.entries.map((entry) => [entry.id, entry.products]),
  );
  const validate = (items: CollectionItem[]) => {
    for (const item of items) {
      if (item.productIds.some((key) => !models.has(key)))
        throw new SupportError("An article references an unknown product.");
      for (const key of item.guideIds) {
        const scope = guides.get(key);
        if (!scope)
          throw new SupportError("An article references an unknown guide.");
        if (
          scope.length &&
          item.productIds.length &&
          !scope.some((p) => item.productIds.includes(p))
        )
          throw new SupportError(
            "The linked guide has a different product scope.",
          );
      }
    }
  };
  if (op === "stage") {
    if (!unique(data.articles.map((item) => item.id)))
      throw new SupportError("Duplicate article ID in the import batch.");
    validate(data.articles);
    for (const article of data.articles) {
      if (
        !article.text.trim() &&
        !article.blocks.some((b) => b.text.trim() || b.url)
      )
        article.sourceEmpty = true;
    }
    await stage(data.version, data.articles);
  } else {
    await activate(data, validate);
  }
  return { ok: true };
}
