import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import postgres from "postgres";

// Opt in with a local test superuser. Refuse to touch an existing workspace.
// This test owns only the empty random DB that it creates here.
const url = process.env.TEST_POSTGRES_URL;
test(
  "PostgreSQL projections revalidate across writers, rollback and logout",
  { skip: !url },
  async (t) => {
    const target = new URL(url!);
    assert.equal(target.hostname, "127.0.0.1");
    assert.equal(target.search, "");
    assert.equal(target.pathname, "/postgres");
    const dbName = "unitree_test_" + randomBytes(12).toString("hex");
    const root = postgres(target.href, { max: 1 });
    await root`CREATE DATABASE ${root(dbName)}`;
    target.pathname = "/" + dbName;
    process.env.DATABASE_URL = target.href;
    process.env.SUPPORT_MODE = "live";
    const { collectionConnection, changeIssues, withinRate } =
      await import("../lib/server/persistence");
    const { loadWorkspace, updateWorkspace } =
      await import("../lib/server/workspace");
    const { loginState, logout, administrativeOperation } =
      await import("../lib/server/admin");
    const { serving } = await import("../lib/server/serving");
    const { sql } = await collectionConnection();
    assert.ok(sql);
    t.after(async () => {
      await sql.end();
      await root`DROP DATABASE ${root(dbName)}`;
      await root.end();
    });

    const image = "/api/support/media/" + "a".repeat(64);
    const entry = {
      id: "safe",
      title: "Check a connection",
      products: [],
      summary: "Read the display.",
      steps: [
        {
          title: "Read",
          body: "Check the screen.",
          image,
          imageReviewed: true,
        },
      ],
      mode: "steps",
      keywords: [],
      codes: [],
      source: "PRIVATE_INPUT",
      sourceName: "internal",
      visibility: "public",
      status: "published",
      version: 1,
      section: "one",
      updatedAt: new Date().toISOString(),
    } as const;
    await updateWorkspace((s) => {
      const published = {
        ...entry,
        products: [],
        codes: [],
        keywords: [],
        steps: [...entry.steps],
      };
      s.entries = [
        { ...published, status: "draft", version: 2, title: "UNRELEASED" },
      ];
      s.history = [published];
      s.live = { safe: 1 };
      s.settings.chat.key = "PRIVATE_KEY";
    });
    const views = await Promise.all([
      serving("catalog"),
      serving("media"),
      serving("search"),
      serving("cases"),
    ]);
    const rev = views[2].revision!;
    assert.ok(rev);
    assert.deepEqual(views[1].value, [image]);
    assert.equal(views[3].value.guides[0].title, entry.title);
    const [stored] =
      await sql`SELECT catalog,search,media,cases FROM unitree_serving`;
    for (const val of Object.values(stored))
      assert.doesNotMatch(
        gunzipSync(Buffer.from(String(val), "base64")).toString(),
        /PRIVATE_INPUT|UNRELEASED|PRIVATE_KEY/,
      );
    views[2].value.guides.length = 0;
    assert.equal((await serving("search")).value.guides[0].title, entry.title);
    await assert.rejects(
      updateWorkspace((s) => {
        s.live = {};
        throw Error("rollback");
      }),
    );
    assert.equal((await serving("search")).revision, rev);
    const writes = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        changeIssues(rev, (s) => {
          s.seen[String(i)] = Date.now() + 60000;
        }),
      ),
    );
    assert.ok(writes.every(Boolean));
    assert.equal((await serving("search")).revision, rev);
    assert.equal(Object.keys((await loadWorkspace()).seen).length, 8);
    await loginState();
    assert.equal(Object.keys((await loadWorkspace()).seen).length, 8);
    assert.equal((await sql`SELECT id FROM unitree_issue_state`).length, 0);
    assert.equal(
      await changeIssues(rev, () => assert.fail("stale write")),
      false,
    );
    await logout("session");
    await assert.rejects(
      administrativeOperation("admin", {}, "session"),
      /sign in again/i,
    );
    const state = await loadWorkspace();
    state.entries[0].visibility = "internal";
    // Simulate an older writer that does not explicitly evict the projection.
    await sql`UPDATE unitree_preview SET body=${JSON.stringify(state)} WHERE id=1`;
    assert.equal((await serving("search")).value.guides.length, 0);
    assert.deepEqual((await serving("media")).value, []);
    assert.deepEqual((await serving("cases")).value.guides, []);
    assert.deepEqual((await serving("catalog")).value.topics, []);
    const allowed = await Promise.all(
      Array.from({ length: 8 }, () => withinRate("bucket", 3, 60)),
    );
    assert.equal(allowed.filter(Boolean).length, 3);
  },
);
