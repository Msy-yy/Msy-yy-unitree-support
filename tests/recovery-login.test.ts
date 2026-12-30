import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { NextRequest } from "next/server";

test("suspended Neon accepts a scoped library session only for the approved release", async (t) => {
  // No socket, real database, passwords, release files or remote requests.
  const dir = mkdtempSync(join(tmpdir(), "admin-read-only-"));
  const cwd = process.cwd();
  const env = process.env;
  const stub = join(dir, "suspended.cjs");
  writeFileSync(
    stub,
    `module.exports = () => ({
    async begin() { throw Object.assign(new Error('Quota'), { code: '53000' }); }
  })`,
  );
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier !== "postgres") return next(specifier, context);
      return {
        url: pathToFileURL(stub).href,
        shortCircuit: true,
      };
    },
  });
  t.after(() => {
    hooks.deregister();
    process.chdir(cwd);
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  const password = randomBytes(24).toString("hex");
  const capturedAt = new Date(Date.now() - 1000).toISOString();
  const expiresAt = new Date(Date.now() + 3600_000).toISOString();
  const manifest = JSON.stringify({
    capturedAt,
    expiresAt,
    products: [
      { id: "g1", name: "G1", series: "G", active: true, aliases: [] },
    ],
    guides: [
      {
        id: "sample",
        title: "Approved",
        summary: "Public text.",
        mode: "answer",
        keywords: [],
        codes: [],
        products: ["g1"],
        steps: [],
        version: 1,
        updatedAt: capturedAt,
      },
    ],
    contacts: {
      email: "help@example.com",
      whatsapp: "",
      wechat: "",
      ticket: "",
    },
  });
  mkdirSync("recovery-data");
  writeFileSync("recovery-data/release.json", manifest);
  const pin = createHash("sha256").update(manifest).digest("hex");
  const origin = "https://support.example.com";
  process.env = {
    ...env,
    SUPPORT_MODE: "live",
    ADMIN_PASSWORD: password,
    APP_ORIGIN: origin,
    SESSION_SECRET: randomBytes(32).toString("hex"),
    SUPPORT_RECOVERY_SHA256: pin,
    DATABASE_URL: "postgres://test.example.neon.tech/fixture",
  };
  const { POST } = await import("../app/api/support/route");
  const { session } = await import("../lib/server/security");
  const request = (op: string, data = {}, cookie = "", from = origin) =>
    new NextRequest(origin + "/api/support", {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: from },
      body: JSON.stringify({ op, data }),
    });
  const call = (op: string, data = {}, cookie = "") =>
    POST(request(op, data, cookie));
  const anonymous = await call("admin");
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).readOnly, true);
  assert.equal(
    (
      await POST(
        request("login", { password }, "", "https://other.example.com"),
      )
    ).status,
    403,
  );
  assert.equal((await call("login", { password: "incorrect" })).status, 401);
  const login = await call("login", { password });
  assert.equal(login.status, 200);
  assert.match(login.headers.get("cache-control")!, /no-store/);
  const view = await login.json();
  assert.equal(view.readOnly, true);
  assert.equal(view.guides.length, 1);
  assert.equal(view.expiresAt, expiresAt);
  assert.deepEqual(Object.keys(view).sort(), [
    "capturedAt",
    "expiresAt",
    "guides",
    "procedures",
    "products",
    "readOnly",
  ]);
  const token = login.cookies.get("unitree_recovery")!;
  assert.ok(token.value && token.httpOnly && token.secure);
  assert.equal(token.sameSite, "strict");
  assert.ok(token.maxAge && token.maxAge > 0 && token.maxAge <= 1800);
  assert.equal(login.cookies.get("unitree_admin")?.value, "");
  const cookie = "unitree_recovery=" + token.value;
  assert.equal(
    session(request("admin", {}, "unitree_admin=" + token.value), "admin"),
    undefined,
  );
  assert.deepEqual(await (await call("admin", {}, cookie)).json(), view);
  for (const op of [
    "save",
    "import",
    "review",
    "publish",
    "withdraw",
    "contacts",
    "models",
    "testTurn",
    "revision",
  ]) {
    assert.equal((await call(op, {}, cookie)).status, 503, op);
  }
  assert.equal((await call("catalog")).status, 200);
  process.env.ADMIN_PASSWORD = randomBytes(24).toString("hex");
  assert.equal((await call("admin", {}, cookie)).status, 401);
  process.env.ADMIN_PASSWORD = password;
  process.env.SUPPORT_RECOVERY_SHA256 = "0".repeat(64);
  assert.equal(session(request("admin", {}, cookie), "recovery"), undefined);
  process.env.SUPPORT_RECOVERY_SHA256 = pin;
  const logout = await call("logout", {}, cookie);
  assert.equal(logout.status, 200);
  for (const name of ["unitree_recovery", "unitree_admin"])
    assert.equal(logout.cookies.get(name)?.maxAge, 0);
  for (let i = 0; i < 3; ++i)
    assert.equal((await call("login", { password: "bad" })).status, 401);
  assert.equal((await call("login", { password })).status, 429);
});
