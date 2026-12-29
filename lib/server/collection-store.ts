import type { DatabaseSync } from "node:sqlite";
import type { CollectionArticle, CollectionIndex, CollectionItem } from "../collection";
import { collectionConnection } from "./persistence";
import { SupportError } from "./security";

// Article payloads are immutable within each version. An activated version
// retains its own compact index. Readers only join against the active row.
const schema = [
  `CREATE TABLE IF NOT EXISTS unitree_help_articles (
    version TEXT NOT NULL, id TEXT NOT NULL, info TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (version, id))`,
  `CREATE TABLE IF NOT EXISTS unitree_help_versions (
    version TEXT PRIMARY KEY, active INTEGER NOT NULL, manifest TEXT NOT NULL)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS unitree_help_active ON unitree_help_versions(active) WHERE active=1",
];

async function initialize() {
  const db = await collectionConnection();
  if (db.sql) {
    await db.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(884318524)`;
      for (const statement of schema) await tx.unsafe(statement);
    });
  } else {
    for (const statement of schema) db.file.exec(statement);
  }
  return db;
}

let connection: ReturnType<typeof initialize> | undefined;
function store() {
  return (connection ??= initialize().catch((error) => {
    connection = undefined;
    throw error;
  }));
}

// No awaits between SQLite BEGIN and COMMIT on the shared connection.
function write(file: DatabaseSync, run: () => void) {
  file.exec("BEGIN IMMEDIATE");
  try {
    run();
    file.exec("COMMIT");
  } catch (error) {
    file.exec("ROLLBACK");
    throw error;
  }
}

export async function stage(version: string, articles: CollectionArticle[]) {
  const rows = articles.map(({ text, blocks, notes, ...item }) => ({
    version,
    id: item.id,
    info: JSON.stringify(item),
    body: JSON.stringify({ ...item, text, blocks, notes }),
  }));
  // An identical retry is safe. A conflicting retry must not overwrite data
  // the administrator may already have checked in a previous batch.
  const fresh = (existing: { id: string; body: string }[], sealed: boolean) => {
    const seen = new Map(existing.map((row) => [row.id, row.body]));
    return rows.filter((row) => {
      if (seen.get(row.id) === row.body) return false;
      if (sealed || seen.has(row.id))
        throw new SupportError("This version is immutable. Use a new collection version.", 409);
      return true;
    });
  };

  const { sql, file } = await store();
  const keys = rows.map((row) => row.id);
  if (sql) {
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(884318524)`;
      const [sealed] = await tx`SELECT 1 FROM unitree_help_versions WHERE version=${version}`;
      const prior = await tx<{ id: string; body: string }[]>`
        SELECT id,body FROM unitree_help_articles WHERE version=${version} AND id IN ${tx(keys)}`;
      const pending = fresh(prior, !!sealed);
      if (pending.length)
        await tx`INSERT INTO unitree_help_articles ${tx(pending, "version", "id", "info", "body")}`;
    });
  } else {
    write(file, () => {
      const sealed = file
        .prepare("SELECT 1 FROM unitree_help_versions WHERE version=?")
        .get(version);
      const marks = keys.map(() => "?").join(",");
      const prior = file
        .prepare(`SELECT id,body FROM unitree_help_articles WHERE version=? AND id IN (${marks})`)
        .all(version, ...keys) as { id: string; body: string }[];
      const insert = file.prepare(
        "INSERT INTO unitree_help_articles(version,id,info,body) VALUES(?,?,?,?)",
      );
      for (const row of fresh(prior, !!sealed)) insert.run(version, row.id, row.info, row.body);
    });
  }
}

type Manifest = Omit<CollectionIndex, "items"> & { ids: string[] };
type Version = { active: number; manifest: string };
const maxIndexBytes = 3_400_000;

// Check with database aggregates before materializing the index or the full
// HTML export. PostgreSQL may return SUM as a string, SQLite as a number.
function checkSize(indexBytes: unknown, bodyBytes: unknown) {
  if (Number(indexBytes) > maxIndexBytes)
    throw new SupportError(
      "The collection index is too large. Shorten summaries or keywords.",
      413,
    );
  if (Number(bodyBytes) > 128_000_000)
    throw new SupportError("The collection exceeds the 128 MB export limit.", 413);
}

export async function activate(data: Manifest, validate: (items: CollectionItem[]) => void) {
  const { ids, version, title, sourceUrl } = data;
  function assemble(rows: { info: string }[], prior?: Version) {
    const items: CollectionItem[] = rows.map((row) => JSON.parse(row.info));
    const expected = new Set(ids);
    if (items.length !== ids.length || items.some((item) => !expected.has(item.id)))
      throw new SupportError(
        "The staged collection does not match the complete article list.",
        409,
      );
    if (new Set(items.map((item) => item.order)).size !== items.length)
      throw new SupportError("Article order must be unique within this version.", 409);
    validate(items);
    items.sort((a, b) => a.order - b.order);
    const manifest = JSON.stringify({ version, title, sourceUrl, items });
    checkSize(Buffer.byteLength(manifest), 0);
    if (prior) {
      if (prior.active === 1 && prior.manifest === manifest) return;
      throw new SupportError("This collection version was already activated.", 409);
    }
    return manifest;
  }
  const { sql, file } = await store();
  if (sql) {
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(884318524)`;
      const [prior] = await tx<
        Version[]
      >`SELECT active,manifest FROM unitree_help_versions WHERE version=${version}`;
      const [size] =
        await tx`SELECT sum(octet_length(info)) AS info, sum(octet_length(body)) AS body
        FROM unitree_help_articles WHERE version=${version}`;
      checkSize(size.info, size.body);
      const rows = await tx<
        { info: string }[]
      >`SELECT info FROM unitree_help_articles WHERE version=${version}`;
      const manifest = assemble(rows, prior);
      if (!manifest) return;
      await tx`UPDATE unitree_help_versions SET active=0 WHERE active=1`;
      await tx`INSERT INTO unitree_help_versions(version,active,manifest) VALUES(${version},1,${manifest})`;
    });
  } else {
    write(file, () => {
      const prior = file
        .prepare("SELECT active,manifest FROM unitree_help_versions WHERE version=?")
        .get(version) as Version | undefined;
      const size = file
        .prepare(
          `SELECT sum(octet_length(info)) AS info, sum(octet_length(body)) AS body
          FROM unitree_help_articles WHERE version=?`,
        )
        .get(version)!;
      checkSize(size.info, size.body);
      const rows = file
        .prepare("SELECT info FROM unitree_help_articles WHERE version=?")
        .all(version) as { info: string }[];
      const manifest = assemble(rows, prior);
      if (!manifest) return;
      file.exec("UPDATE unitree_help_versions SET active=0 WHERE active=1");
      file
        .prepare("INSERT INTO unitree_help_versions(version,active,manifest) VALUES(?,1,?)")
        .run(version, manifest);
    });
  }
}

export async function getIndex(): Promise<CollectionIndex> {
  const { sql, file } = await store();
  const row = sql
    ? (await sql`SELECT manifest FROM unitree_help_versions WHERE active=1`)[0]
    : file.prepare("SELECT manifest FROM unitree_help_versions WHERE active=1").get();
  return row
    ? JSON.parse(row.manifest as string)
    : { version: "", title: "", sourceUrl: "", items: [] };
}

export async function getArticle(id: string, expected?: string): Promise<CollectionArticle> {
  const { sql, file } = await store();
  const row = sql
    ? (
        await sql`SELECT v.version,a.body FROM unitree_help_versions v
      LEFT JOIN unitree_help_articles a ON a.version=v.version AND a.id=${id}
      WHERE v.active=1`
      )[0]
    : file
        .prepare(
          `SELECT v.version,a.body FROM unitree_help_versions v
      LEFT JOIN unitree_help_articles a ON a.version=v.version AND a.id=?
      WHERE v.active=1`,
        )
        .get(id);
  if (expected && row?.version !== expected)
    throw new SupportError("The collection changed. Refresh the index.", 409);
  if (!row?.body) throw new SupportError("Article unavailable.", 404);
  return JSON.parse(row.body as string);
}

// An authenticated export takes two bounded queries regardless of the number
// of articles. Refuse a partial response if the active version changed between them.
export async function readActiveCollection(): Promise<{
  version: string;
  title: string;
  sourceUrl: string;
  articles: CollectionArticle[];
} | null> {
  const { version, title, sourceUrl, items } = await getIndex();
  if (!version) return null;
  const { sql, file } = await store();
  const articles: CollectionArticle[] = [];
  // Parse rows as the driver provides them instead of retaining an additional
  // copy of the entire collection as JSON alongside the parsed articles.
  if (sql) {
    await sql`SELECT a.body FROM unitree_help_articles a
        JOIN unitree_help_versions v ON a.version=v.version
        WHERE v.active=1 AND v.version=${version}`.forEach((row) => {
      articles.push(JSON.parse(row.body as string));
    });
  } else {
    const rows = file
      .prepare(
        `SELECT a.body FROM unitree_help_articles a
        JOIN unitree_help_versions v ON a.version=v.version
        WHERE v.active=1 AND v.version=?`,
      )
      .iterate(version);
    for (const row of rows) articles.push(JSON.parse(row.body as string));
  }
  articles.sort((a, b) => a.order - b.order);
  if (articles.length !== items.length || articles.some((a, i) => a.id !== items[i].id))
    throw new SupportError("The collection changed. Retry the download.", 409);
  return { version, title, sourceUrl, articles };
}
