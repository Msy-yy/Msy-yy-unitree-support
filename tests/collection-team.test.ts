import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NextRequest, NextResponse } from "next/server";

test("team mode denies collection requests before opening storage, even with a signed cookie", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "team-no-collection-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const key of ["DATABASE_URL", "TEAM_DATABASE_URL", "VERCEL", "APP_ORIGIN"])
    delete process.env[key];
  process.env.SUPPORT_MODE = "team";
  process.env.SUPPORT_DATA_DIR = dir;
  process.env.ADMIN_PASSWORD = randomBytes(24).toString("hex");
  process.env.TEAM_PASSWORD = randomBytes(24).toString("hex");
  process.env.SESSION_SECRET = randomBytes(24).toString("hex");
  const { POST } = await import("../app/api/support/collection/route");
  const { GET } = await import("../app/api/support/collection/download/route");
  const { setSession, newSession } = await import("../lib/server/security");
  const site = "https://support.example/api/support/collection";
  for (const role of ["admin", "team"] as const) {
    const res = NextResponse.json({});
    setSession(new NextRequest(site), res, role, newSession());
    const cookie = res.headers.get("set-cookie")!.split(";")[0];
    const download = await GET(new NextRequest(site + "/download", { headers: { cookie } }));
    assert.equal(download.status, 404);
    assert.match(download.headers.get("cache-control")!, /private.*no-store/);
    assert.equal(download.headers.has("content-disposition"), false);
    for (const op of ["stage", "activate", "index", "article"]) {
      const reply = await POST(
        new NextRequest(site, {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({ op, data: {} }),
        }),
      );
      assert.equal(reply.status, 404);
    }
  }
  assert.deepEqual(readdirSync(dir), []);
});
