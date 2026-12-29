import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NextRequest } from "next/server";
import { splitText } from "../lib/import";
import type { CollectionArticle, CollectionItem } from "../lib/collection";

test("private reference snapshots stay outside the workspace and customer corpus", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "unitree-reference-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const key of ["DATABASE_URL", "VERCEL", "APP_ORIGIN", "AI_IMPORT"]) delete process.env[key];
  process.env.SUPPORT_MODE = "live";
  process.env.SUPPORT_DATA_DIR = dir;
  process.env.ADMIN_PASSWORD = randomBytes(24).toString("hex");
  process.env.SESSION_SECRET = randomBytes(24).toString("hex");
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No network access for reference imports");
  });
  const { readActiveCollection } = await import("../lib/server/collection");
  const { POST: api } = await import("../app/api/support/route");
  const { POST: collection } = await import("../app/api/support/collection/route");
  const { GET: download } = await import("../app/api/support/collection/download/route");
  const { loadWorkspace, updateWorkspace, released, testCorpus } =
    await import("../lib/server/workspace");
  const site = "https://support.example";
  let cookie = "";
  function request(
    op: string,
    data: object = {},
    credentials = cookie,
    origin = site,
    path = "/collection",
  ) {
    return new NextRequest(site + "/api/support" + path, {
      method: "POST",
      headers: {
        cookie: credentials,
        origin,
        host: "support.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ op, data }),
    });
  }
  async function call(op: string, data: object = {}, expected = 200) {
    const r = await collection(request(op, data));
    assert.match(r.headers.get("cache-control")!, /private.*no-store/);
    const result = await r.json();
    assert.equal(r.status, expected, op + " " + (result.error || ""));
    if (expected !== 200) assert.doesNotMatch(JSON.stringify(result), /PRIVATE_DATA|SECRET_TEXT/);
    return result;
  }

  async function attachment(expected: number, headers: Record<string, string> = {}) {
    const result = await download(
      new NextRequest(site + "/api/support/collection/download", {
        headers: { host: "support.example", cookie, ...headers },
      }),
    );
    assert.equal(result.status, expected);
    assert.match(result.headers.get("cache-control")!, /private.*no-store/);
    assert.match(result.headers.get("x-robots-tag")!, /noindex/);
    assert.equal(result.headers.get("cross-origin-resource-policy"), "same-origin");
    if (expected !== 200) {
      assert.equal(result.headers.has("content-disposition"), false);
      assert.doesNotMatch(await result.text(), /PRIVATE_DATA|SECRET_TEXT/);
    }
    return result;
  }

  const [guide] = splitText("# Sample app guide\nProducts: G1\n1. Open the app.", "Mock article");
  const [other] = splitText("# Other app guide\nProducts: G1\n1. Read the guide.", "Mock article");
  await updateWorkspace((s) => {
    s.entries = [guide, other].map((item) => ({
      ...item,
      version: 1,
      status: "published",
      visibility: "public",
      products: ["g1"],
    }));
    s.live = { [guide.id]: 1, [other.id]: 1 };
  });
  const before = await loadWorkspace();
  const source = "https://serviceconsole.unitree.com/index.html#/help/";
  const sample: CollectionArticle = {
    id: "sample-1",
    title: "PRIVATE_DATA 测试文章",
    category: "G1",
    section: "产品使用",
    productIds: ["g1"],
    guideIds: [guide.id, other.id],
    url: source + "example",
    updated: "2025-11-28 16:01:04",
    keywords: ["sample"],
    searchBody: "synchronization机身",
    summary: "Synthetic example",
    mediaCount: 1,
    linkCount: 1,
    order: 1,
    text: "SECRET_TEXT",
    blocks: [
      { type: "code", text: "  preserve  \n  <tag>" },
      { type: "table", text: "a | b" },
      { type: "image", text: "Figure", url: "https://images.example/test.png" },
      { type: "link", text: "Reference", url: "http://example.org/readme" },
    ],
    notes: ["Internal review only"],
  };
  const second = {
    ...sample,
    id: "sample-2",
    sourceEmpty: true,
    text: "",
    blocks: [],
    searchBody: "",
    notes: [],
    order: 2,
    url: source + "other",
    guideIds: [guide.id],
  };
  const third = { ...second, id: "sample-3", order: 3, url: source + "third" };
  const first = { version: "v1", articles: [sample] };
  const initial = {
    version: "v1",
    title: "Unitree Help",
    sourceUrl: source + "HowtoUse",
    ids: [sample.id, second.id],
  };

  await t.test(
    "original admin cookie, not anonymous, visitor or cross-origin requests",
    async () => {
      await call("index", {}, 401);
      await call("article", { id: sample.id }, 401);
      await call("stage", first, 401);
      await call("activate", initial, 401);
      await attachment(401);
      const visitor = await api(request("catalog", {}, "", site, ""));
      const value = visitor.headers.get("set-cookie")!.split(";")[0];
      assert.equal((await collection(request("index", {}, value))).status, 401);
      await attachment(401, { cookie: value });
      const login = await api(
        request("login", { password: process.env.ADMIN_PASSWORD }, "", site, ""),
      );
      assert.equal(login.status, 200);
      cookie = login.headers.get("set-cookie")!.split(";")[0];
      await attachment(403, { origin: "https://other.example" });
      await attachment(403, { "sec-fetch-site": "cross-site" });
      await attachment(404);
      assert.equal(
        (await collection(request("index", {}, cookie, "https://other.example"))).status,
        403,
      );
      assert.deepEqual(await call("index"), {
        version: "",
        title: "",
        sourceUrl: "",
        items: [],
      });
      assert.equal(await readActiveCollection(), null);
      await call("publish", { ids: [guide.id] }, 400);
    },
  );

  await t.test(
    "invalid metadata, scope, URLs, oversize data and invalid batches are rejected",
    async () => {
      for (const invalid of [
        { id: "../other" },
        { sourceEmpty: "true" },
        { searchBody: "a".repeat(1_000_001) },
        { title: "a".repeat(4001) },
        { order: -1 },
        { visibility: "public" },
        {
          url: "https://example.org/serviceconsole.unitree.com/index.html#/help/123",
        },
        { url: source },
        { productIds: ["missing"] },
        { productIds: ["h2"] },
        { guideIds: ["unknown"] },
        { guideIds: [guide.id, guide.id] },
        { blocks: [{ type: "link", text: "SECRET_TEXT" }] },
        ...[
          "javascript:alert(0)",
          "https://name:pass@example.org",
          "data:image/png;base64,AA==",
          "http://a\\b",
          "https://a\nb",
        ].map((url) => ({
          blocks: [{ type: "image", text: "", url }],
        })),
      ]) {
        await call("stage", { ...first, articles: [{ ...sample, ...invalid }] }, 400);
      }
      await call("stage", { ...first, articles: [sample, sample] }, 400);
      await call("stage", { ...first, articles: Array(51).fill(sample) }, 400);
      await call(
        "stage",
        { ...first, articles: [{ ...sample, text: "s".repeat(4_000_001) }] },
        413,
      );
      await call("activate", { ...initial, ids: [] }, 400);
      await call("activate", { ...initial, ids: [sample.id, sample.id] }, 400);
      await call(
        "activate",
        { ...initial, ids: Array.from({ length: 2001 }, (_, i) => String(i)) },
        400,
      );
    },
  );

  await t.test(
    "only exact, validated snapshots activate and retries cannot overwrite references",
    async () => {
      assert.deepEqual(await call("stage", first), { ok: true });
      await call("stage", first);
      await call("stage", { ...first, articles: [third, { ...sample, title: "conflict" }] }, 409);
      await call("activate", initial, 409);
      await call("article", { id: sample.id }, 404);
      await attachment(404);
      assert.equal((await call("index")).version, "");
      await call("stage", { ...first, articles: [second] });
      await call("activate", { ...initial, ids: [sample.id] }, 409);
      await updateWorkspace((s) => {
        s.entries = s.entries.filter((entry) => entry.id !== guide.id);
      });
      await call("activate", initial, 400);
      await updateWorkspace((s) => {
        s.entries = before.entries;
      });
      await call("activate", { ...initial, ids: [second.id, sample.id] });
      await call("activate", initial);
      await call("stage", first);
      await call("stage", { ...first, articles: [third] }, 409);
      await call("activate", { ...initial, title: "Changed title" }, 409);
      const current = await call("index");
      assert.equal(current.version, "v1");
      assert.deepEqual((await readActiveCollection())?.articles, [sample, second]);
      assert.deepEqual(
        current.items.map((item: CollectionItem) => item.id),
        initial.ids,
      );
      assert.doesNotMatch(JSON.stringify(current), /SECRET_TEXT|blocks|notes/);
      assert.equal(current.items[0].searchBody, sample.searchBody);
      assert.equal(current.items[1].sourceEmpty, true);
      const linked = await call("index", { guideId: other.id });
      assert.equal(linked.items.length, 1);
      assert.equal(linked.items[0].id, sample.id);
      assert.equal("searchBody" in linked.items[0], false);
      assert.equal((await call("index", { guideId: guide.id })).items[1].sourceEmpty, true);
      assert.deepEqual((await call("index", { guideId: "other" })).items, []);
      assert.deepEqual(await call("article", { id: sample.id, version: "v1" }), sample);
      await call("article", { id: third.id }, 404);
      await call("stage", {
        version: "v2",
        articles: [sample, { ...second, order: 1 }],
      });
      await call("activate", { ...initial, version: "v2" }, 409);
      assert.equal((await call("index")).version, "v1");
    },
  );

  await t.test("oversized UTF-8 indexes cannot replace an active snapshot", async () => {
    const version = "oversize";
    const articles = Array.from({ length: 100 }, (_, n) => ({
      ...sample,
      id: "oversize-" + n,
      order: n,
      searchBody: "索".repeat(13000),
    }));
    for (let i = 0; i < articles.length; i += 50) {
      await call("stage", { version, articles: articles.slice(i, i + 50) });
    }
    await call("activate", { ...initial, version, ids: articles.map((a) => a.id) }, 413);
    assert.equal((await call("index")).version, "v1");
    await call("article", { id: articles[0].id }, 404);
  });

  await t.test(
    "a 2,000-article snapshot does not inflate admin, expose partial data or change SOPs",
    async () => {
      const version = "v3";
      const articles = Array.from({ length: 2000 }, (_, n) => ({
        ...sample,
        id: "case-" + n,
        title: n ? "PRIVATE_DATA " + n : "多层级标题".repeat(220),
        category: "产品 / G1 / 日常操作 / 常见问题 / 设备检查".repeat(n ? 1 : 80),
        order: n,
        url: source + n,
        text: "SECRET_TEXT".repeat(250),
        blocks: [{ type: "text" as const, text: "SECRET_TEXT".repeat(250) + "📚" }],
      }));
      for (let i = 0; i < articles.length; i += 50) {
        await call("stage", { version, articles: articles.slice(i, i + 50) });
      }
      assert.equal((await call("index")).version, "v1");
      await call("article", { id: articles[2].id }, 404);
      assert.deepEqual((await readActiveCollection())?.articles, [sample, second]);
      await call("activate", {
        ...initial,
        version,
        ids: articles.map((item) => item.id),
      });
      await call("activate", initial, 409);
      assert.equal((await call("index")).items.length, articles.length);
      await call("article", { id: sample.id, version: "v1" }, 409);
      await call("article", { id: sample.id }, 404);
      assert.deepEqual(await call("article", { id: articles[42].id }), articles[42]);
      assert.deepEqual(await readActiveCollection(), {
        version,
        title: initial.title,
        sourceUrl: initial.sourceUrl,
        articles,
      });
      const after = await loadWorkspace();
      assert.deepEqual(after.entries, before.entries);
      assert.deepEqual(after.live, before.live);
      assert.deepEqual(after.history, before.history);
      assert.deepEqual(after.settings, before.settings);
      assert.deepEqual(after.contacts, before.contacts);
      assert.deepEqual(released(after), released(before));
      assert.deepEqual(testCorpus(after), testCorpus(before));
      assert.doesNotMatch(JSON.stringify(after), /PRIVATE_DATA|SECRET_TEXT/);
      assert.equal(fetch.mock.callCount(), 0);
    },
  );

  await t.test(
    "the full active collection downloads as a private, streamed HTML attachment",
    async () => {
      await attachment(401, { cookie: "" });
      await attachment(401, { cookie: cookie + "x" });
      await attachment(403, { "sec-fetch-site": "same-site" });
      const result = await attachment(200, { "sec-fetch-site": "same-origin" });
      assert.match(result.headers.get("content-type")!, /^text\/html; charset=utf-8/);
      assert.equal(
        result.headers.get("content-disposition"),
        'attachment; filename="unitree-help-v3.html"',
      );
      assert.equal(result.headers.get("x-content-type-options"), "nosniff");
      assert.match(result.headers.get("content-security-policy")!, /sandbox/);
      assert.equal(result.headers.has("content-length"), false);
      let chunks = 0;
      let bytes = 0;
      const reader = result.body!.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let html = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
        bytes += value.byteLength;
        chunks++;
      }
      html += decoder.decode();
      assert.ok(chunks > 1 && bytes > 4_500_000);
      assert.match(html, /PRIVATE_DATA 1999/);
      assert.match(html, /SECRET_TEXT/);
      assert.match(html, /📚/);
      assert.doesNotMatch(html, /\uFFFD/);
      assert.equal(fetch.mock.callCount(), 0);
    },
  );

  await t.test("sign-out revokes read and write access", async () => {
    await api(request("logout", {}, cookie, site, ""));
    await attachment(401);
    await call("index", {}, 401);
    await call("article", { id: "case-42" }, 401);
    await call("stage", first, 401);
    await call("activate", initial, 401);
  });
});
