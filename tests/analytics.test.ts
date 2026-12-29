import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { redactSummary, reportEvent } from "../lib/cases";
import type { CaseDashboard } from "../lib/cases";

test("anonymous outcomes and consented case reports are independent", async (t) => {
  for (const key of [
    "DATABASE_URL",
    "SESSION_SECRET",
    "VERCEL",
    "APP_ORIGIN",
    "CRON_SECRET",
  ])
    delete process.env[key];
  const dir = mkdtempSync(join(tmpdir(), "support-cases-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.ADMIN_PASSWORD = randomBytes(24).toString("hex");
  process.env.SUPPORT_MODE = "live";
  process.env.SUPPORT_DATA_DIR = dir;
  const { POST: base } = await import("../app/api/support/route");
  const { POST, GET } = await import("../app/api/support/cases/route");
  const { updateWorkspace } = await import("../lib/server/workspace");
  const { collectionConnection } = await import("../lib/server/persistence");
  const url = "https://support.example.org/api/support";
  const req = (
    op: string,
    data: object,
    cookie = "",
    origin = "https://support.example.org",
  ) =>
    new NextRequest(url + "/cases", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        host: "support.example.org",
        origin,
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({ op, data }),
    });
  const auth = async (op: string, data: object = {}) => {
    const res = await base(req(op, data));
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie")!.split(";")[0];
  };
  const admin = await auth("login", { password: process.env.ADMIN_PASSWORD });
  const visitor = await auth("catalog");
  const visitor2 = await auth("catalog");
  await updateWorkspace((state) => {
    state.contacts.email = "help@example.org";
    const entry = {
      id: "g1-guide",
      title: "Motor overheating",
      summary: "Example",
      section: "2",
      sourceName: "review",
      source: "private",
      version: 1,
      keywords: [],
      codes: [],
      updatedAt: new Date().toISOString(),
      mode: "answer" as const,
      products: ["g1"],
      steps: [],
      status: "published" as const,
      visibility: "public" as const,
      quality: "conflict" as const,
    };
    state.entries = [
      entry,
      { ...entry, id: "other-guide", title: "Wrist motor connections" },
      { ...entry, id: "internal", visibility: "internal", status: "draft" },
    ];
    state.live = { [entry.id]: 1, "other-guide": 1 };
  });
  const db = (await collectionConnection()).file!;
  const dashboard = async (op = "dashboard", data: object = {}) => {
    const result = await POST(req(op, data, admin));
    assert.equal(result.status, 200);
    return (await result.json()) as CaseDashboard;
  };
  const event = (data: object, cookie = visitor) =>
    POST(req("event", data, cookie));
  const a = {
    id: randomUUID(),
    event: "turn",
    seq: 1,
    product: "g1",
    guideId: "g1-guide",
    reason: "Steps unsuccessful",
  };
  await t.test(
    "anonymous event labels are restricted and private guide IDs do not pass",
    async () => {
      assert.equal((await POST(req("dashboard", {}, visitor))).status, 401);
      assert.equal(
        (await POST(req("summary", {}, admin, "https://other.example"))).status,
        403,
      );
      assert.equal((await event(a, "")).status, 401);
      assert.equal((await event({ ...a, guideId: "internal" })).status, 409);
      assert.equal((await event({ ...a, product: "other" })).status, 409);
      assert.equal(
        (await event({ ...a, topic: "SENSITIVE CONTENT" })).status,
        400,
      );
      assert.equal(
        (await event({ ...a, text: "Do not retain this" })).status,
        400,
      );
      assert.equal(
        (await event({ ...a, reason: "Customer example" })).status,
        400,
      );
      assert.equal((await dashboard()).totals.count, 0);
    },
  );
  await t.test(
    "a repeated turn, late leave and actual handoff are counted once, scoped to the visitor",
    async () => {
      assert.equal(
        (
          await event({
            ...a,
            guideId: "other-guide",
            reason: "Safety concern",
            safety: false,
          })
        ).status,
        200,
      );
      assert.equal((await dashboard()).totals.active, 1);
      assert.equal((await event({ ...a, seq: 2 })).status, 200);
      assert.equal(
        (await event({ ...a, seq: 3, event: "handoff" })).status,
        400,
      );
      assert.equal(
        (await event({ ...a, seq: 3, event: "handoff", channel: "wechat" }))
          .status,
        400,
      );
      const first = await dashboard();
      assert.equal(first.totals.active, 1);
      assert.equal(first.totals.handoff, 0);
      assert.equal(
        (await event({ ...a, seq: 3, event: "handoff", channel: "email" }))
          .status,
        200,
      );
      assert.equal((await event({ ...a, seq: 4, event: "leave" })).status, 200);
      assert.equal((await event({ ...a, seq: 2, event: "turn" })).status, 200);
      assert.equal(
        (await event({ ...a, seq: 2, event: "solved" }, visitor2)).status,
        200,
      );
      const second = await dashboard();
      assert.equal(second.totals.count, 2);
      assert.equal(second.totals.handoff, 1);
      assert.equal(second.totals.solved, 1);
      assert.equal(second.by.model[0].name, "G1");
      assert.equal(second.by.fault[0].name, "Temperature");
      assert.equal(second.by.repeat[0].count, 2);
      assert.equal(second.by.guide[0].count, 2);
      assert.equal(second.by.guide.length, 2);
      assert.equal(second.by.guide[1].handoff, 1);
      assert.match(second.by.guide[1].name, /other-guide/);
      assert.equal(second.by.channel[0].name, "email");
      assert.equal(second.by.reason[0].name, "Steps unsuccessful");
      assert.equal(second.by.quality[0].name, "Conflicting guidance");
    },
  );
  await t.test(
    "an elapsed or abandoned session stays unknown, safety is its own outcome",
    async () => {
      const unsafe = { ...a, id: randomUUID(), reason: "Safety concern" };
      await event(unsafe);
      await event({ ...unsafe, seq: 2, event: "leave" });
      await event({ ...a, id: randomUUID(), event: "leave" });
      await event({
        id: randomUUID(),
        seq: 1,
        event: "turn",
        reason: "No matching guide",
      });
      db.prepare("UPDATE unitree_case_stats SET updated=?").run(
        Date.now() - 31 * 60_000,
      );
      const info = await dashboard();
      assert.equal(info.totals.safety, 1);
      assert.equal(info.totals.unknown, 2);
      assert.equal(info.totals.solved, 1);
      assert.equal(info.totals.handoff, 1);
      assert.equal(
        info.by.quality.find((v) => v.name === "Missing guidance")?.count,
        1,
      );
      assert.doesNotMatch(
        JSON.stringify(db.prepare("SELECT * FROM unitree_case_stats").all()),
        new RegExp(a.id + "|private|SENSITIVE"),
      );
    },
  );
  const share = {
    id: a.id,
    product: "g1",
    guideId: a.guideId,
    reason: "Customer handoff",
    summary:
      "Heats at startup\nName: Clare\nSN: U37371\nprivate@example.org\n+1 (312) 555-0100\nWi-Fi drops",
    consent: true,
  };
  const report = (data: object) => POST(req("submitReport", data, visitor));
  await t.test(
    "explicit report consent, at-rest encryption and server redaction",
    async () => {
      assert.equal((await report({ ...share, consent: false })).status, 400);
      assert.equal((await report({ ...share, image: "picture" })).status, 400);
      assert.equal((await report({ ...share, serial: "U37371" })).status, 400);
      assert.equal((await report({ ...share, id: randomUUID() })).status, 409);
      assert.equal((await report(share)).status, 200);
      assert.equal((await report(share)).status, 200);
      const info = await dashboard();
      assert.equal(info.retention, 90);
      assert.equal(info.reports.length, 1);
      assert.equal(info.reports[0].channel, "email");
      assert.match(info.reports[0].summary, /Heats at startup/);
      assert.doesNotMatch(
        info.reports[0].summary,
        /Clare|U37371|example.org|555/,
      );
      assert.doesNotMatch(
        JSON.stringify(db.prepare("SELECT * FROM unitree_case_reports").all()),
        /Clare|U37371|example\.org|555-0100|Heats at startup/,
      );
      const overview = await dashboard("summary");
      assert.equal(overview.reports.length, 0);
      assert.equal(overview.reportCount, 1);
      assert.equal(info.totals.count, 5);
    },
  );
  await t.test(
    "administrators can delete and shorten retention without losing analytics",
    async () => {
      const key = (await dashboard()).reports[0].key;
      assert.equal(
        (await POST(req("deleteReport", { key }, visitor))).status,
        401,
      );
      assert.equal((await dashboard("deleteReport", { key })).reportCount, 0);
      await report(share);
      db.prepare("UPDATE unitree_case_reports SET created=?").run(
        Date.now() - 7 * 86400000,
      );
      assert.equal(
        (await POST(req("retention", { days: 0 }, admin))).status,
        400,
      );
      const info = await dashboard("retention", { days: 5 });
      assert.equal(info.retention, 5);
      assert.equal(info.reportCount, 0);
      assert.equal(info.totals.count, 5);
      await report(share);
      db.prepare("UPDATE unitree_case_reports SET created=?").run(
        Date.now() - 8 * 86400000,
      );
      process.env.CRON_SECRET = "cron-test-only";
      assert.equal((await GET(new NextRequest(url + "/cases"))).status, 401);
      assert.equal(
        (
          await GET(
            new NextRequest(url + "/cases", {
              headers: { authorization: "Bearer cron-test-only" },
            }),
          )
        ).status,
        200,
      );
      assert.equal(
        db.prepare("SELECT * FROM unitree_case_reports").all().length,
        0,
      );
      assert.equal((await dashboard()).totals.count, 5);
      const another = randomUUID();
      await event({ ...a, id: another, guideId: "other-guide", event: "turn" });
      await event({
        ...a,
        id: another,
        guideId: "other-guide",
        event: "solved",
        seq: 2,
      });
      const next = await dashboard();
      assert.equal(next.totals.solved, 2);
      assert.equal(next.totals.count, 6);
      await base(req("logout", {}, admin));
      assert.equal((await POST(req("dashboard", {}, admin))).status, 401);
    },
  );
});

test("client event transport contains no raw user or guide text", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init?: RequestInit) => {
      calls.push(String(init?.body));
      return Response.json({ ok: true });
    },
  );
  const id = randomUUID();
  await reportEvent(
    id,
    {
      kind: "clarify",
      reason: "Arbitrary customer name",
      message: "Private reply",
      context: { product: "g1", question: "raw question" },
    },
    "turn",
    undefined,
    "camera U903052",
  );
  await reportEvent(id, undefined, "leave");
  assert.equal(calls.length, 2);
  assert.doesNotMatch(
    calls.join(""),
    /U903052|Arbitrary customer name|Private reply|raw question/,
  );
  assert.equal(JSON.parse(calls[1]).data.topic, "Vision & sensors");
  assert.equal(JSON.parse(calls[1]).data.seq, 2);
  await reportEvent(randomUUID(), {
    kind: "clarify",
    message: "choose",
    options: [{ label: "Motor", value: "motor" }],
    reason: "Safety concern",
    escalated: true,
    context: { product: "g1" },
  });
  assert.equal(JSON.parse(calls[2]).data.safety, false);
  await reportEvent(randomUUID(), {
    kind: "contact",
    message: "keep clear",
    reason: "Safety concern",
    escalated: true,
    context: { product: "g1" },
  });
  assert.equal(JSON.parse(calls[3]).data.safety, true);
  const redacted = redactSummary(
    "S/N: 45-HELLO\nSN01234\nhttps://private.local\ncustomer@example.com\n192.168.20.20",
  );
  assert.doesNotMatch(
    redacted,
    /45-HELLO|SN01234|private\.local|example\.com|192\.168/,
  );
});
