import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import postgres from "postgres";
import type { Issue } from "../types";

/**
 * One atomic, versioned workspace
 * document means the release pointer, its snapshot and audit commit together.
 * PostgreSQL locks the row across replicas. No network inference in a transaction.
 */
// Team previews use a separately provisioned role with SELECT on the sanitized
// snapshot and write access only to short-lived rate and revocation records.
export const teamMode = process.env.SUPPORT_MODE === "team";
const database = teamMode
  ? process.env.TEAM_DATABASE_URL
  : process.env.DATABASE_URL;
const ephemeral = !database && !!process.env.VERCEL;
export const storage = database
  ? "PostgreSQL"
  : ephemeral
    ? "Temporary preview · resets on instance restart"
    : "SQLite · local persistent storage";

const stateTable =
  "CREATE TABLE IF NOT EXISTS unitree_preview (id INTEGER PRIMARY KEY, body TEXT NOT NULL)";
const mediaTable =
  "CREATE TABLE IF NOT EXISTS unitree_media (id TEXT PRIMARY KEY, jpeg TEXT NOT NULL)";
const vectorTable =
  "CREATE TABLE IF NOT EXISTS unitree_vectors (id TEXT PRIMARY KEY, embedding BYTEA NOT NULL)";
const rateTable =
  "CREATE TABLE IF NOT EXISTS unitree_rate (id TEXT PRIMARY KEY, expires BIGINT NOT NULL, hits INTEGER NOT NULL)";
// Detached pending issue changes are folded into the canonical workspace on
// the next administrative write. Reads and writes share the workspace lock.
const issueTable =
  "CREATE TABLE IF NOT EXISTS unitree_issue_state (id INTEGER PRIMARY KEY, body TEXT NOT NULL)";
export type IssueState = { seen: Record<string, number>; issues: Issue[] };
const servingTable = `CREATE TABLE IF NOT EXISTS unitree_serving (
 id INTEGER PRIMARY KEY, revision TEXT NOT NULL, format TEXT NOT NULL,
 built TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 catalog TEXT NOT NULL, search TEXT NOT NULL, media TEXT NOT NULL, cases TEXT NOT NULL
)`;
// Only used as short-lived validation tokens, never as business identifiers.
// The comparison happens in the same SELECT as the data read, including for
// older writers which do not know about the cache.
export const revisionSQL =
  "p.tableoid::text || ':' || p.xmin::text || ':' || p.ctid::text";
let db: DatabaseSync | undefined;
function local() {
  if (ephemeral && (teamMode || process.env.SUPPORT_MODE === "live")) {
    throw new Error("Configure durable storage for the live environment.");
  }
  if (db) return db;
  const dir = ephemeral
    ? "/tmp/unitree-support"
    : process.env.SUPPORT_DATA_DIR || join(process.cwd(), ".data");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = new DatabaseSync(join(dir, "preview.sqlite"));
  file.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;");
  file.exec(stateTable);
  file.exec(rateTable);
  file.exec(mediaTable);
  file.exec(vectorTable);
  db = file;
  return file;
}

let pool: ReturnType<typeof postgres> | undefined;
let ready: Promise<unknown> | undefined;
async function remote() {
  const sql = (pool ??= postgres(database!, {
    max: 3,
    idle_timeout: 15,
    connect_timeout: 8,
    prepare: false,
  }));
  if (teamMode) return sql;
  ready ??= sql
    .begin(async (tx) => {
      // Concurrent serverless cold starts can race the first CREATE TABLE.
      await tx`SELECT pg_advisory_xact_lock(884318522)`;
      await tx.unsafe(stateTable);
      await tx.unsafe(rateTable);
      await tx.unsafe(mediaTable);
      await tx.unsafe(vectorTable);
      await tx.unsafe(issueTable);
      await tx.unsafe(servingTable);
      await tx`CREATE INDEX IF NOT EXISTS unitree_rate_expiry ON unitree_rate(expires)`;
    })
    .catch((error) => {
      ready = undefined;
      throw error;
    });
  await ready;
  return sql;
}

// Cache serialized data, never a shared mutable admin object. Capture the
// candidate before awaiting SQL so concurrent requests cannot mix versions.
type Document = { revision: string; body: string; until: number };
let cached: Document | undefined;
async function document<T extends IssueState>(
  sql: postgres.Sql | postgres.TransactionSql,
  seed: () => T,
  lock = false,
) {
  const prior = cached && cached.until > Date.now() ? cached : undefined;
  const version = sql.unsafe(revisionSQL);
  const [row] = await sql`SELECT ${version} AS revision,
    CASE WHEN ${version} = ${prior?.revision ?? ""} THEN NULL ELSE p.body END AS body,
    q.body AS pending
    FROM unitree_preview p LEFT JOIN unitree_issue_state q ON q.id=p.id
    WHERE p.id=1 ${lock ? sql`FOR UPDATE OF p` : sql``}`;
  if (!row) return { doc: seed() };
  const body = (row.body ?? prior?.body) as string;
  const snapshot = {
    body,
    revision: String(row.revision),
    until: Date.now() + 300_000,
  };
  if (!lock && row.body != null) cached = snapshot;
  const doc = JSON.parse(body) as T;
  if (row.pending) {
    const { issues, seen } = JSON.parse(row.pending);
    doc.issues = issues;
    doc.seen = seen;
  }
  return { doc, body, pending: !!row.pending };
}

export async function read<T extends IssueState>(seed: () => T): Promise<T> {
  if (database) {
    const sql = await remote();
    if (!teamMode) return (await document(sql, seed)).doc;
    const [row] = await sql`SELECT body FROM unitree_team.snapshot WHERE id=1`;
    return row ? JSON.parse(row.body as string) : seed();
  }
  const row = local()
    .prepare("SELECT body FROM unitree_preview WHERE id=1")
    .get();
  return row ? JSON.parse(row.body as string) : seed();
}

export async function mutate<T extends IssueState, R>(
  seed: () => T,
  change: (doc: T) => R,
): Promise<R> {
  if (database) {
    const sql = await remote();
    if (teamMode) throw new Error("The team snapshot is read-only.");
    const result = await sql.begin(async (tx) => {
      // Serialize first creation as well as edits. Do not insert a second seed.
      await tx`SELECT pg_advisory_xact_lock(884318523)`;
      const current = await document(tx, seed, true);
      const value = change(current.doc);
      const body = JSON.stringify(current.doc);
      if (body === current.body && !current.pending) return { value };
      const [row] =
        await tx`INSERT INTO unitree_preview AS p (id,body) VALUES (1,${body})
        ON CONFLICT(id) DO UPDATE SET body=EXCLUDED.body
        RETURNING ${tx.unsafe(revisionSQL)} AS revision`;
      if (current.pending) await tx`DELETE FROM unitree_issue_state WHERE id=1`;
      // Drop old projections, including withdrawn text, within this transaction.
      await tx`DELETE FROM unitree_serving WHERE id=1`;
      return {
        value,
        saved: {
          body,
          revision: String(row.revision),
          until: Date.now() + 300_000,
        },
      };
    });
    // Never install uncommitted data, even if COMMIT fails.
    if (result.saved) cached = result.saved;
    return result.value;
  }
  const file = local();
  file.exec("BEGIN IMMEDIATE");
  try {
    const row = file
      .prepare("SELECT body FROM unitree_preview WHERE id=1")
      .get();
    const doc: T = row ? JSON.parse(row.body as string) : seed();
    const result = change(doc);
    file
      .prepare("INSERT OR REPLACE INTO unitree_preview (id, body) VALUES(1, ?)")
      .run(JSON.stringify(doc));
    file.exec("COMMIT");
    return result;
  } catch (error) {
    file.exec("ROLLBACK");
    throw error;
  }
}

// A contact must not rewrite all SOPs or invalidate the public release.
// The caller retries selection if a concurrent withdrawal wins the lock.
export async function changeIssues(
  revision: string,
  change: (state: IssueState) => void,
) {
  if (!database || teamMode) throw Error("A writable workspace is required.");
  const sql = await remote();
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(884318523)`;
    const [row] = await tx`SELECT COALESCE(q.body, json_build_object(
      'issues', p.body::jsonb->'issues', 'seen', p.body::jsonb->'seen')::text) AS body
      FROM unitree_preview p LEFT JOIN unitree_issue_state q ON q.id=p.id
      WHERE p.id=1 AND ${tx.unsafe(revisionSQL)}=${revision} FOR SHARE OF p`;
    if (!row) return false;
    const state = JSON.parse(row.body) as IssueState;
    change(state);
    const body = JSON.stringify(state);
    if (body !== row.body)
      await tx`INSERT INTO unitree_issue_state(id,body) VALUES(1,${body})
      ON CONFLICT(id) DO UPDATE SET body=EXCLUDED.body`;
    return true;
  });
}

let nextRateCleanup = 0;
// Fixed-window counters contain only a keyed digest, expiry and count.
export async function withinRate(id: string, limit: number, seconds: number) {
  const now = Date.now();
  const until = now + 1000 * seconds;
  if (database) {
    const sql = await remote();
    const table = sql(teamMode ? "unitree_team.unitree_rate" : "unitree_rate");
    const [row] =
      await sql`INSERT INTO ${table} (id, expires, hits) VALUES (${id}, ${until}, 1)
      ON CONFLICT (id) DO UPDATE SET
        hits=CASE WHEN unitree_rate.expires<=${now} THEN 1 ELSE unitree_rate.hits+1 END,
        expires=CASE WHEN unitree_rate.expires<=${now} THEN ${until} ELSE unitree_rate.expires END
      RETURNING hits`;
    if (Number(row.hits) === 1 && now >= nextRateCleanup) {
      nextRateCleanup = now + 60_000;
      await sql`DELETE FROM ${table} WHERE expires <= ${now}`;
    }
    return Number(row.hits) <= limit;
  }
  const file = local();
  const row = file
    .prepare(
      `INSERT INTO unitree_rate (id, expires, hits) VALUES (?,?,1)
    ON CONFLICT(id) DO UPDATE SET
      hits=CASE WHEN expires<=? THEN 1 ELSE hits+1 END,
      expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
    RETURNING hits`,
    )
    .get(id, until, now, now)!;
  if (Number(row.hits) === 1)
    file.prepare("DELETE FROM unitree_rate WHERE expires <= ?").run(now);
  return Number(row.hits) <= limit;
}

// Store a signed-out session digest until its cookie expires. Rate counter
// cleanup also removes expired revocations. The snapshot stays immutable.
export async function teamRevoked(id: string, revokeUntil?: number) {
  if (!teamMode) return true;
  if (database) {
    const sql = await remote();
    if (revokeUntil) {
      await sql`INSERT INTO unitree_team.unitree_rate (id,expires,hits)
        VALUES (${id},${revokeUntil},0) ON CONFLICT(id) DO NOTHING`;
      return true;
    }
    const [row] =
      await sql`SELECT id FROM unitree_team.unitree_rate WHERE id=${id}`;
    return !!row;
  }
  if (revokeUntil) {
    local()
      .prepare(
        "INSERT OR IGNORE INTO unitree_rate (id,expires,hits) VALUES (?,?,0)",
      )
      .run(id, revokeUntil);
    return true;
  }
  return !!local().prepare("SELECT id FROM unitree_rate WHERE id=?").get(id);
}

// Store turn-by-turn illustrations outside the workspace snapshot. The importer
// writes immutable JPEGs before making the referencing internal drafts available.
export async function putIllustration(id: string, bytes: Buffer) {
  const jpeg = bytes.toString("base64");
  if (database) {
    const sql = await remote();
    await sql`INSERT INTO unitree_media (id,jpeg) VALUES (${id},${jpeg}) ON CONFLICT(id) DO NOTHING`;
  } else {
    local()
      .prepare("INSERT OR IGNORE INTO unitree_media (id,jpeg) VALUES (?,?)")
      .run(id, jpeg);
  }
}
// Bytes are immutable by content hash. The caller must still authorize the
// current release (or non-revoked admin) before every hit.
let mediaBytes = 0;
const images = new Map<string, Buffer>();
const mediaLimit = 12 * 1024 * 1024;
export async function getIllustration(id: string) {
  const hit = images.get(id);
  if (hit) {
    images.delete(id);
    images.set(id, hit);
    return Buffer.from(hit);
  }
  let jpeg: unknown;
  if (database) {
    const sql = await remote();
    const [row] = teamMode
      ? await sql`SELECT jpeg FROM unitree_team.media WHERE id=${id}`
      : await sql`SELECT jpeg FROM unitree_media WHERE id=${id}`;
    jpeg = row?.jpeg;
  } else {
    jpeg = local()
      .prepare("SELECT jpeg FROM unitree_media WHERE id=?")
      .get(id)?.jpeg;
  }
  if (typeof jpeg !== "string") return null;
  const bytes = Buffer.from(jpeg, "base64");
  if (bytes.length && bytes.length <= mediaLimit && !images.has(id)) {
    images.set(id, Buffer.from(bytes));
    mediaBytes += bytes.length;
    while (mediaBytes > mediaLimit || images.size > 256) {
      const oldest = images.keys().next().value!;
      mediaBytes -= images.get(oldest)!.length;
      images.delete(oldest);
    }
  }
  return bytes;
}

// This cache never stores input text or model configuration. Resolve only the
// fingerprints of currently eligible, public guides, never enumerate old rows.
export async function readVectors(ids: string[]): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>();
  for (let i = 0; i < ids.length; i += 256) {
    const keys = ids.slice(i, i + 256);
    if (database) {
      const sql = await remote();
      const rows =
        await sql`SELECT id, embedding FROM unitree_vectors WHERE id IN ${sql(keys)}`;
      for (const row of rows) result.set(row.id, row.embedding);
    } else {
      const marks = keys.map(() => "?").join(",");
      const rows = local()
        .prepare(
          `SELECT id, embedding FROM unitree_vectors WHERE id IN (${marks})`,
        )
        .all(...keys);
      for (const row of rows)
        result.set(String(row.id), Buffer.from(row.embedding as Uint8Array));
    }
  }
  return result;
}

export async function writeVectors(batch: { id: string; embedding: Buffer }[]) {
  if (!batch.length) return;
  if (database) {
    const sql = await remote();
    // Consistent row order avoids deadlocks on overlapping serverless batches.
    const rows = [...batch].sort((a, b) => a.id.localeCompare(b.id));
    await sql`INSERT INTO unitree_vectors ${sql(rows, "id", "embedding")}
      ON CONFLICT(id) DO UPDATE SET embedding=excluded.embedding`;
  } else {
    const values = batch.map(() => "(?,?)").join(",");
    local()
      .prepare(
        `INSERT OR REPLACE INTO unitree_vectors (id,embedding) VALUES ${values}`,
      )
      .run(...batch.flatMap((row) => [row.id, row.embedding]));
  }
}

// Reuse the connection pool but keep the authenticated reference library
// outside the workspace document and out of the restricted team database.
export async function collectionConnection() {
  if (teamMode) throw new Error("The team snapshot has no collection access.");
  if (database) {
    const sql = await remote();
    return { sql };
  }
  return { file: local() };
}
