import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NextRequest } from "next/server";
import type { CollectionArticle } from "../lib/collection";

const base = "https://serviceconsole.unitree.com/index.html#/help/";
function source(order: number, empty = false): CollectionArticle {
  return {
    id: "hc-" + String(order).padStart(16, "0"),
    order,
    url: base + order,
    title: "PRIVATE_TITLE " + order,
    section: "PRIVATE_SECTION",
    category: "PRIVATE_CATEGORY",
    updated: "2026-01-02",
    summary: "PRIVATE_PREVIEW",
    keywords: ["PRIVATE_KEYWORD"],
    productIds: [],
    guideIds: [],
    mediaCount: 0,
    linkCount: empty ? 0 : 1,
    sourceEmpty: empty,
    searchBody: empty ? "" : "PRIVATE_SEARCH",
    text: empty ? "" : "PRIVATE_TEXT",
    blocks: empty
      ? []
      : [
          {
            type: "link",
            text: "PRIVATE_BLOCK",
            url: "https://internal.example/file",
          },
        ],
    notes: ["PRIVATE_NOTE"],
  };
}

test("Help Center review releases only explicit excerpts through the admin session", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "support-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const key of ["DATABASE_URL", "VERCEL", "APP_ORIGIN", "AI_IMPORT"])
    delete process.env[key];
  process.env.SUPPORT_MODE = "live";
  process.env.SUPPORT_DATA_DIR = dir;
  process.env.ADMIN_PASSWORD = randomBytes(24).toString("hex");
  process.env.SESSION_SECRET = randomBytes(24).toString("hex");
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Review must not send reference data to a provider.");
  });
  const { POST: support } = await import("../app/api/support/route");
  const { POST: collection } =
    await import("../app/api/support/collection/route");
  const { loadWorkspace, released } = await import("../lib/server/workspace");

  const site = "https://support.example";
  const post = (op: string, data: object = {}, cookie = "", origin = site) => {
    const privateRoute = [
      "stage",
      "activate",
      "index",
      "releaseReviewed",
    ].includes(op);
    const request = new NextRequest(
      site + "/api/support" + (privateRoute ? "/collection" : ""),
      {
        method: "POST",
        headers: {
          host: "support.example",
          origin,
          cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({ op, data }),
      },
    );
    return privateRoute ? collection(request) : support(request);
  };
  async function read(response: Promise<Response>, status = 200) {
    const result = await response;
    const payload = await result.json();
    assert.equal(result.status, status, payload.error);
    assert.match(result.headers.get("cache-control")!, /private.*no-store/);
    return payload;
  }
  const login = await post("login", { password: process.env.ADMIN_PASSWORD });
  assert.equal(login.status, 200);
  const admin = login.headers.get("set-cookie")!.split(";")[0];
  const visitor = (await post("catalog")).headers
    .get("set-cookie")!
    .split(";")[0];
  const version = "review-sample";
  const articles = [source(1), source(2), source(3), source(4, true)];
  const [guide, reference, pending, blank] = articles;
  await read(post("stage", { version, articles }, admin));
  await read(
    post(
      "activate",
      {
        version,
        title: "Help Center",
        sourceUrl: base + "HowtoUse",
        ids: articles.map((a) => a.id),
      },
      admin,
    ),
  );

  const answer = {
    id: guide.id,
    decision: "answer",
    reason: "PRIVATE_REASON",
    title: "Read the camera model",
    summary: "The camera model is listed under Device.",
    models: ["g1"],
    terms: ["camera identification"],
  };
  const link = {
    ...answer,
    id: reference.id,
    decision: "reference",
    title: "Camera drawings",
    summary: "The drawings show the camera dimensions.",
    terms: ["camera dimensions"],
    models: ["q7"],
  };
  const hold = {
    id: pending.id,
    decision: "hold",
    reason: "PRIVATE_REVIEW_PENDING",
  };
  const empty = { ...hold, id: blank.id, reason: "PRIVATE_BLANK" };
  const rows = [answer, link, hold, empty];
  const batch = {
    version,
    rows,
    additions: [
      { id: "q7", name: "Q7", series: "Test", aliases: [], active: true },
    ],
  };
  const release = (change: object = {}, status = 200) =>
    read(post("releaseReviewed", { ...batch, ...change }, admin), status);

  await t.test(
    "only an authenticated same-origin admin can submit a review",
    async () => {
      await read(post("releaseReviewed", batch), 401);
      await read(post("releaseReviewed", batch, visitor), 401);
      await read(
        post("releaseReviewed", batch, admin, "https://other.example"),
        403,
      );
    },
  );

  await t.test(
    "failed reviews cannot partially install products or publish earlier rows",
    async () => {
      const before = await loadWorkspace();
      await release({ version: "stale" }, 409);
      await release({ rows: rows.slice(0, 3) }, 409);
      await release({ rows: [answer, link, hold, hold] }, 409);
      await release(
        { rows: [answer, link, hold, { ...empty, id: source(5).id }] },
        409,
      );
      await release(
        { rows: [answer, link, hold, { ...answer, id: blank.id }] },
        400,
      );
      await release(
        { rows: [answer, link, hold, { ...link, id: blank.id }] },
        400,
      );
      await release({ additions: [] }, 400);
      await release(
        {
          rows: [
            { ...answer, summary: "See https://internal.example/file" },
            link,
            hold,
            empty,
          ],
        },
        400,
      );
      await release(
        {
          rows: [
            { ...answer, sourceUrl: "https://internal.example/file" },
            link,
            hold,
            empty,
          ],
        },
        400,
      );
      const after = await loadWorkspace();
      assert.deepEqual(after, before);
      await read(post("guide", { id: guide.id }, visitor), 404);
    },
  );

  await t.test(
    "one release publishes both approved types and keeps private content out of search",
    async () => {
      assert.deepEqual(await release(), { version, published: 2, held: 2 });
      await release({}, 409);
      const state = await loadWorkspace();
      assert.deepEqual(state.live, { [guide.id]: 1, [reference.id]: 1 });
      assert.equal(state.entries.length, 3);
      const draft=state.entries.find(x=>x.id===pending.id)!;
      assert.equal(draft.visibility,"internal"); assert.equal(draft.status,"draft"); assert.equal(draft.summary,"");
      assert.ok(!state.entries.some(e=>e.id===blank.id));
      assert.equal(state.helpReview?.rows[pending.id].decision, "hold");
      const linked = await read(post("index", { guideId: guide.id }, admin));
      assert.deepEqual(
        linked.items.map((a: CollectionArticle) => a.id),
        [guide.id],
      );
      const publicGuide = await read(
        post("guide", { id: guide.id, product: "g1" }, visitor),
      );
      assert.equal(publicGuide.guide.summary, answer.summary);
      assert.deepEqual(publicGuide.guide.keywords, answer.terms);
      assert.equal(publicGuide.guide.citation, guide.url);
      const drawings = await read(
        post("guide", { id: reference.id, product: "q7" }, visitor),
      );
      assert.equal(drawings.guide.citation, reference.url);
      assert.equal(drawings.guide.summary, link.summary);
      for (const id of [pending.id, blank.id, reference.id]) {
        await read(post("guide", { id, product: "g1" }, visitor), 404);
      }
      const turn = await read(
        post("turn", { product: "g1", text: answer.title }, visitor),
      );
      assert.equal(turn.guide?.id, guide.id);
      assert.equal(turn.guide.citation, guide.url);
      const catalog = await read(post("catalog", {}, visitor));
      const visible = JSON.stringify([
        released(state),
        publicGuide,
        drawings,
        turn,
        catalog,
      ]);
      assert.doesNotMatch(
        visible,
        /PRIVATE_|internal\.example|helpReview|searchBody|sourceName/,
      );
      assert.ok(!visible.includes(pending.id) && !visible.includes(blank.id));
    },
  );

  await t.test(
    "withdrawal removes a reviewed answer and a repeated import cannot restore it",
    async () => {
      await read(
        post(
          "withdraw",
          { ids: [guide.id], versions: { [guide.id]: 1 } },
          admin,
        ),
      );
      await release({}, 409);
      await read(post("guide", { id: guide.id }, visitor), 404);
      const turn = await read(
        post("turn", { product: "g1", text: answer.title }, visitor),
      );
      assert.ok(!JSON.stringify(turn).includes(guide.id));
      assert.deepEqual(
        released(await loadWorkspace()).guides.map((g) => g.id),
        [reference.id],
      );
      await read(post("logout", {}, admin));
      await release({}, 401);
    },
  );
  assert.equal(network.mock.callCount(), 0);
});
