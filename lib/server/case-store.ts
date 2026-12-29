import { collectionConnection } from "./persistence";
import { digest, seal, reveal, SupportError } from "./security";
import type { CaseReport, CaseState } from "../cases";

const schema = [
  `CREATE TABLE IF NOT EXISTS unitree_case_stats (
    id TEXT PRIMARY KEY, seq INTEGER NOT NULL, updated BIGINT NOT NULL,
    outcome TEXT NOT NULL, model TEXT NOT NULL, fault TEXT NOT NULL, guide TEXT NOT NULL,
    reason TEXT NOT NULL, channel TEXT NOT NULL, quality TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS unitree_case_guides (
    id TEXT NOT NULL, guide_id TEXT NOT NULL, title TEXT NOT NULL,
    PRIMARY KEY(id,guide_id))`,
  `CREATE TABLE IF NOT EXISTS unitree_case_reports (
    id TEXT PRIMARY KEY, created BIGINT NOT NULL, content TEXT NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS unitree_case_expiry ON unitree_case_reports (created)",
  "CREATE TABLE IF NOT EXISTS unitree_case_preferences (id INTEGER PRIMARY KEY, days INTEGER NOT NULL)",
  "INSERT INTO unitree_case_preferences (id,days) VALUES(1,90) ON CONFLICT(id) DO NOTHING",
];
async function open() {
  const db = await collectionConnection();
  if (db.sql) {
    await db.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(884318525)`;
      for (const text of schema) await tx.unsafe(text);
    });
  } else for (const text of schema) db.file.exec(text);
  return db;
}
let connection: ReturnType<typeof open> | undefined;
// Only call with literal SQL. Values use positional parameters in both engines.
async function query(text: string, ...values: (string | number)[]) {
  const db = await (connection ??= open().catch((err) => {
    connection = undefined;
    throw err;
  }));
  if (db.sql) {
    let i = 0;
    return [
      ...(await db.sql.unsafe(
        text.replace(/\?/g, () => "$" + ++i),
        values,
      )),
    ] as Record<string, unknown>[];
  }
  return db.file.prepare(text).all(...values);
}
export type Fact = {
  model: string;
  fault: string;
  guide: string;
  reason: string;
  quality: string;
  channel: string;
  outcome: CaseState;
};
export type Stat = Fact & { n: number };
export function problemKey(session: string, id: string) {
  return digest("case:" + session + ":" + id);
}
// Keep only a server-keyed per-problem digest and pre-classified dimensions.
// A closed handoff or confirmed solution wins over late beacons and retries.
export async function track(
  key: string,
  seq: number,
  row: Fact,
  guideId?: string,
) {
  await query(
    `INSERT INTO unitree_case_stats (id,seq,updated,outcome,model,fault,guide,reason,channel,quality)
 VALUES (?,?,?,?,?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET
 seq=excluded.seq, updated=excluded.updated,
 outcome=CASE WHEN unitree_case_stats.outcome='safety' AND excluded.outcome IN ('active','unknown') THEN 'safety' ELSE excluded.outcome END,
 model=COALESCE(NULLIF(excluded.model,''),unitree_case_stats.model),
 fault=COALESCE(NULLIF(excluded.fault,'Other'),unitree_case_stats.fault),
 guide=COALESCE(NULLIF(excluded.guide,''),unitree_case_stats.guide),
 reason=COALESCE(NULLIF(excluded.reason,''),unitree_case_stats.reason),
 channel=excluded.channel,quality=COALESCE(NULLIF(excluded.quality,''),unitree_case_stats.quality)
 WHERE unitree_case_stats.seq < excluded.seq AND unitree_case_stats.outcome NOT IN ('solved','handoff')`,
    key,
    seq,
    Date.now(),
    row.outcome,
    row.model,
    row.fault,
    row.guide,
    row.reason,
    row.channel,
    row.quality,
  );
  // Count each SOP once per case even when the customer returns to the same
  // article. A late event may add evidence but cannot reopen a closed case.
  if (guideId && row.guide)
    await query(
      "INSERT INTO unitree_case_guides (id,guide_id,title) VALUES (?,?,?) ON CONFLICT(id,guide_id) DO NOTHING",
      key,
      guideId,
      row.guide,
    );
}
export async function guideStats() {
  const rows = await query(
    `SELECT g.guide_id AS guide_id, g.title AS title, CASE WHEN c.outcome='active' AND c.updated <= ? THEN 'unknown' ELSE c.outcome END AS state,
    COUNT(*) AS n FROM unitree_case_stats c LEFT JOIN unitree_case_guides g ON c.id=g.id
    GROUP BY g.guide_id,g.title,state`,
    Date.now() - 30 * 60_000,
  );
  return rows.map(({ guide_id, title, state, n }) => ({
    model: "",
    fault: "Other",
    reason: "",
    channel: "",
    quality: "",
    guide: guide_id ? String(title) + " · " + String(guide_id) : "",
    outcome: state as CaseState,
    n: Number(n),
  }));
}
export async function stats() {
  const cutoff = Date.now() - 30 * 60_000;
  const rows = await query(
    `SELECT model,fault,guide,reason,channel,quality,
 CASE WHEN outcome='active' AND updated <= ? THEN 'unknown' ELSE outcome END AS state,
 COUNT(*) AS count FROM unitree_case_stats GROUP BY model,fault,guide,reason,channel,quality,state`,
    cutoff,
  );
  return rows.map(({ state, count, ...rest }) => ({
    ...rest,
    outcome: state,
    n: Number(count),
  })) as Stat[];
}

const DAY = 86400000;
export async function purge(now = Date.now()) {
  await query(
    "DELETE FROM unitree_case_reports WHERE created <= CAST(? AS BIGINT) - (SELECT CAST(days AS BIGINT) FROM unitree_case_preferences WHERE id=1) * 86400000",
    now,
  );
}
export async function setRetention(days: number) {
  await query("UPDATE unitree_case_preferences SET days=? WHERE id=1", days);
  await purge();
}
export async function submit(
  key: string,
  report: Omit<CaseReport, "created" | "key" | "channel">,
) {
  // The report key is distinct from the anonymous stats key; neither contains
  // a session ID, account identifier, IP address or raw conversation data.
  const id = digest("report:" + key);
  const [selection] = await query(
    "SELECT channel,model FROM unitree_case_stats WHERE id=? AND outcome='handoff'",
    key,
  );
  if (
    !selection?.channel ||
    (selection.model && report.product && selection.model !== report.product)
  ) {
    throw new SupportError(
      "Choose a contact channel for this problem first.",
      409,
    );
  }
  const encrypted = seal(
    JSON.stringify({ ...report, channel: selection.channel }),
    "customer-report:" + id,
  );
  await query(
    "INSERT INTO unitree_case_reports (id,created,content) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content,created=excluded.created",
    id,
    Date.now(),
    encrypted,
  );
}
export async function removeReport(key: string) {
  await query("DELETE FROM unitree_case_reports WHERE id=?", key);
}
export async function reportPage(offset: number, includeReports = true) {
  await purge();
  const [prefs] = await query(
    "SELECT days FROM unitree_case_preferences WHERE id=1",
  );
  const retention = Number(prefs.days);
  const cutoff = Date.now() - retention * DAY;
  const [counts] = await query(
    "SELECT COUNT(*) AS n FROM unitree_case_reports WHERE created>?",
    cutoff,
  );
  const reportCount = Number(counts.n);
  if (!includeReports)
    return { retention, reportCount, offset: 0, reports: [] };
  const first = Math.min(
    offset,
    Math.floor(Math.max(0, reportCount - 1) / 25) * 25,
  );
  const rows = await query(
    "SELECT id,created,content FROM unitree_case_reports WHERE created>? ORDER BY created DESC,id LIMIT 25 OFFSET ?",
    cutoff,
    first,
  );
  const reports = rows.map(({ id, created, content }) => {
    try {
      return {
        ...JSON.parse(reveal(String(content), "customer-report:" + id)),
        created: Number(created),
        key: String(id),
      } as CaseReport;
    } catch {
      throw new SupportError(
        "Unable to open a saved report. Check the server encryption configuration.",
        503,
      );
    }
  });
  return { retention, reportCount, offset: first, reports };
}
export async function retentionDays() {
  const [prefs] = await query(
    "SELECT days FROM unitree_case_preferences WHERE id=1",
  );
  return Number(prefs.days);
}
