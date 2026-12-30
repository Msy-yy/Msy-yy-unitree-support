import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import { localSopCatalog } from "../lib/local-catalog";

test("catalog storage failure degrades to local SOPs without weakening request boundaries", async (t) => {
  for (const key of [
    "DATABASE_URL",
    "TEAM_DATABASE_URL",
    "SUPPORT_DATA_DIR",
    "APP_ORIGIN",
    "AI_IMPORT",
  ])
    delete process.env[key];
  process.env.SUPPORT_MODE = "live";
  process.env.VERCEL = "1";
  process.env.ADMIN_PASSWORD = randomBytes(24).toString("hex");
  process.env.SESSION_SECRET = randomBytes(24).toString("hex");
  t.mock.method(console, "error", () => {});

  const { POST } = await import("../app/api/support/route");
  const origin = "https://support.example.com";
  const request = (
    payload: string,
    options: { contentType?: string; from?: string } = {},
  ) =>
    POST(
      new NextRequest(origin + "/api/support", {
        method: "POST",
        body: payload,
        headers: {
          "content-type": options.contentType ?? "application/json",
          host: "support.example.com",
          origin: options.from ?? origin,
        },
      }),
    );

  const degraded = await request(JSON.stringify({ op: "catalog", data: {} }));
  assert.equal(degraded.status, 200);
  assert.deepEqual(await degraded.json(), localSopCatalog());
  assert.equal(degraded.headers.get("set-cookie"), null);
  const fallback = localSopCatalog();
  assert.equal(fallback.degraded, true);
  assert.equal(fallback.live, false);
  assert.equal(fallback.products.length, 9);
  assert.ok(fallback.products.every((product) => product.active));

  const wrongOrigin = await request(JSON.stringify({ op: "catalog", data: {} }), {
    from: "https://external.example.com",
  });
  assert.equal(wrongOrigin.status, 403);
  const wrongType = await request(JSON.stringify({ op: "catalog", data: {} }), {
    contentType: "text/plain",
  });
  assert.equal(wrongType.status, 415);
  assert.equal((await request("not-json")).status, 400);
  assert.equal((await request(JSON.stringify({ op: "catalog" }))).status, 400);

  const otherOperation = await request(
    JSON.stringify({ op: "guide", data: { id: "device-logs" } }),
  );
  assert.equal(otherOperation.status, 503);
});
