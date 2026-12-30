import { packKey, publishedPacks } from "./flow-library";
import type { SopPack } from "../sop-pack";
// Customer reads never need editor history, raw sources, sessions or issues.
// Materialize one compact set of projections per revision, shared across cold
// instances. Each request revalidates the exact source tuple in PostgreSQL.
import { gzipSync, gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import type { Catalog, Contacts, Guide, Product, Settings } from "../types";
import { collectionConnection, revisionSQL } from "./persistence";
import {
  active,
  isLive,
  loadWorkspace,
  released,
  type Workspace,
} from "./workspace";

type Corpus = { products: Product[]; guides: Guide[] };
export type CaseIndex = {
  contacts: Contacts;
  products: Product[];
  guides: Pick<
    Guide,
    "id" | "title" | "products" | "version" | "reference" | "quality"
  >[];
};
type Views = {
  catalog: Catalog;
  search: Corpus & { packs: SopPack[] };
  media: string[];
  cases: CaseIndex;
};
type Scope = keyof Views;

export function catalogView(
  { products, guides }: Corpus,
  contacts: Contacts,
  settings?: Settings,
): Catalog {
  const titles = isLive
    ? guides.map((g) => g.title).filter((t) => t.length <= 58)
    : [];
  const prompts = [
    /upload app logs/i,
    /upload (?:device|robot) logs/i,
    /wi-fi setup fails at step 1/i,
  ]
    .map((pattern) => titles.find((title) => pattern.test(title)))
    .filter((title): title is string => !!title);
  return {
    products,
    contacts,
    live: isLive,
    vision: settings ? active(settings.vision) : false,
    aiText: settings
      ? [settings.chat, settings.embedding, settings.rerank].some(active)
      : false,
    topics: [...new Set([...prompts, ...titles])].slice(0, 3),
  };
}
function project(state: Workspace): Views {
  const corpus = released(state);
  const search = { ...corpus, packs: publishedPacks(state, corpus) };
  const { products, guides } = search;
  const paths = guides
    .flatMap((g) => [
      ...g.steps.map((s) => s.image),
      ...(g.figures || []).map((f) => f.image),
    ])
    .filter((v): v is string => !!v && v.startsWith("/api/support/media/"));
  return {
    search,
    catalog: {
      ...catalogView(search, state.contacts, state.settings),
      flowPacks: search.packs.map(packKey),
    },
    media: [...new Set(paths)],
    cases: {
      products,
      contacts: state.contacts,
      guides: guides.map(
        ({ id, title, products, version, reference, quality }) => ({
          id,
          title,
          products,
          version,
          reference,
          quality,
        }),
      ),
    },
  };
}

// Bump the format for disclosure changes outside Vercel. Include the deployed
// build and policy, so rolling releases never reuse another build's filtering.
const format = createHash("sha256")
  .update(
    JSON.stringify([
      2,
      isLive,
      process.env.VERCEL_GIT_COMMIT_SHA,
      process.env.MODEL_ALLOWED_HOSTS,
    ]),
  )
  .digest("hex");
type Cached = { revision: string; text: string; settings?: string };
const warm = new Map<Scope, Cached>();
const pack = (value: unknown) =>
  gzipSync(JSON.stringify(value)).toString("base64");
async function lookup(sql: Sql | TransactionSql, scope: Scope) {
  const prior = warm.get(scope);
  const [row] = await sql`SELECT c.revision,
      CASE WHEN c.revision=${prior?.revision || ""} THEN NULL ELSE ${sql("c." + scope)} END AS payload,
      CASE WHEN ${scope === "search"} AND c.revision<>${prior?.revision || ""}
        THEN (p.body::jsonb->'settings')::text END AS settings
    FROM unitree_preview p JOIN unitree_serving c ON c.id=p.id
    WHERE p.id=1 AND c.revision=${sql.unsafe(revisionSQL)} AND c.format=${format}
      AND c.built > CURRENT_TIMESTAMP - INTERVAL '24 hours'`;
  if (!row) return;
  if (row.payload == null) return prior;
  return {
    revision: String(row.revision),
    text: gunzipSync(Buffer.from(row.payload, "base64")).toString("utf8"),
    settings: row.settings as string | undefined,
  };
}

async function fill(sql: Sql, scope: Scope) {
  return sql.begin(async (tx) => {
    // Only one replica rebuilds a missing projection. Never wait for a model
    // or hold the lock across requests.
    await tx`SELECT pg_advisory_xact_lock(884318523)`;
    const hit = await lookup(tx, scope);
    if (hit) return hit;
    const [row] = await tx`SELECT ${tx.unsafe(revisionSQL)} AS revision, body
        FROM unitree_preview p WHERE id=1 FOR SHARE`;
    if (!row) return;
    const state: Workspace = JSON.parse(row.body);
    const v = project(state);
    await tx`INSERT INTO unitree_serving (id,revision,format,catalog,search,media,cases)
      VALUES (1,${row.revision},${format},${pack(v.catalog)},${pack(v.search)},${pack(v.media)},${pack(v.cases)})
      ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, format=excluded.format,
      built=excluded.built, catalog=excluded.catalog, search=excluded.search, media=excluded.media, cases=excluded.cases`;
    return {
      revision: String(row.revision),
      text: JSON.stringify(v[scope]),
      settings: scope === "search" ? JSON.stringify(state.settings) : undefined,
    };
  });
}

export async function serving<K extends Scope>(
  scope: K,
): Promise<{
  value: Views[K];
  revision?: string;
  settings?: Settings;
}> {
  const { sql } = await collectionConnection();
  if (sql) {
    const entry = (await lookup(sql, scope)) ?? (await fill(sql, scope));
    if (entry) {
      warm.set(scope, entry);
      return {
        value: JSON.parse(entry.text),
        revision: entry.revision,
        settings: entry.settings ? JSON.parse(entry.settings) : undefined,
      };
    }
  }
  // Existing local SQLite fixtures and a genuinely new (empty) installation.
  const state = await loadWorkspace();
  return {
    value: project(state)[scope],
    settings: scope === "search" ? state.settings : undefined,
  };
}
