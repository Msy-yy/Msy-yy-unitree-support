import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  isQuotaError,
  recoveryImage,
  recoverySnapshot,
} from "../lib/server/recovery";

const quota = { code: "53000" };
const database = "postgresql://ep-fixture.example.neon.tech/fixture";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const now = Date.UTC(2030, 0, 1);
const time = (offset: number) => new Date(now + offset).toISOString();
const path = (value: string) => "/api/support/media/" + hash(value);
const guide = {
  id: "fixture",
  title: "Approved guide",
  mode: "steps",
  products: ["r1"],
  summary: "Check the app.",
  version: 1,
  keywords: [],
  codes: [],
  updatedAt: time(-1000),
  steps: [
    { title: "Open the app", body: "Read the message.", image: path("step") },
  ],
  figures: [{ caption: "App", image: path("figure") }],
};

function fixture(t: TestContext) {
  const cwd = process.cwd();
  const env = process.env;
  const dir = mkdtempSync(join(tmpdir(), "unitree-bundle-"));
  t.after(() => {
    process.chdir(cwd);
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ["Date"], now });
  process.chdir(dir);
  process.env = { ...env, DATABASE_URL: database, SUPPORT_MODE: "live" };
  mkdirSync("recovery-data/images", { recursive: true });
  return (overrides: object = {}) => {
    const json = JSON.stringify({
      capturedAt: time(-1000),
      expiresAt: time(1000),
      contacts: {
        email: "service@example.com",
        whatsapp: "",
        wechat: "",
        ticket: "",
      },
      products: [
        { id: "r1", name: "R1", series: "R", active: true, aliases: [] },
      ],
      guides: [guide],
      ...overrides,
    });
    writeFileSync("recovery-data/release.json", json);
    process.env.SUPPORT_RECOVERY_SHA256 = hash(json);
  };
}

test("only explicit quota errors can activate the public bundle", (t) => {
  fixture(t)();
  for (const error of [
    new Error("network timeout"),
    { code: "53100", message: "disk full" },
    { code: "53300" },
    { code: "08006" },
    { status: 402 },
    new Error("model quota exceeded"),
    null,
  ]) {
    assert.equal(isQuotaError(error), false);
    assert.equal(recoverySnapshot(error), undefined);
  }
  const error = new Error(
    'Server error (HTTP status 402): {"message":"Your account or project has exceeded the quota. Upgrade your plan to increase limits."}',
  );
  assert.equal(isQuotaError(error), true);
  assert.deepEqual(recoverySnapshot(error)?.guides, [guide]);
  for (const mode of ["team", "preview", ""]) {
    process.env.SUPPORT_MODE = mode;
    assert.equal(recoverySnapshot(quota), undefined);
  }
  process.env.SUPPORT_MODE = "live";
  for (const url of [
    "",
    "bad url",
    "https://x.neon.tech",
    "postgres://x.neon.tech.invalid",
    "postgres://x.neon.tech@example.com",
  ]) {
    process.env.DATABASE_URL = url;
    assert.equal(recoverySnapshot(quota), undefined);
  }
  process.env.DATABASE_URL = database;
  process.env.SUPPORT_RECOVERY_SHA256 = "0".repeat(64);
  assert.equal(recoverySnapshot(quota), undefined);
  delete process.env.SUPPORT_RECOVERY_SHA256;
  assert.equal(recoverySnapshot(quota), undefined);
});

test("even pinned malformed, private and out-of-window manifests fail closed", (t) => {
  const write = fixture(t);
  for (const invalid of [
    { settings: {} },
    { guides: [guide, guide] },
    { guides: [{ ...guide, source: "private" }] },
    { guides: [{ ...guide, products: ["disabled"] }] },
    { guides: [{ ...guide, reference: "unverified" }] },
    {
      guides: [
        { ...guide, steps: [{ ...guide.steps[0], imageReviewed: false }] },
      ],
    },
    { guides: [{ ...guide, citation: "https://example.com/private" }] },
    { capturedAt: time(1) },
    { capturedAt: "bad time" },
    { expiresAt: time(0) },
    { expiresAt: time(7 * 86400_000) },
  ]) {
    write(invalid);
    assert.equal(recoverySnapshot(quota), undefined);
  }
});

test("pinned releases are immutable in memory and expire before the next read", async (t) => {
  fixture(t)();
  const release = recoverySnapshot(quota)!;
  assert.ok(Object.isFrozen(release.guides[0].steps[0]));
  assert.ok(Object.isFrozen(release.products[0].aliases));
  assert.ok(Object.isFrozen(release.contacts));
  assert.equal(recoverySnapshot(quota), release);
  writeFileSync("recovery-data/images/" + hash("step"), "step");
  t.mock.timers.tick(1000);
  assert.equal(recoverySnapshot(quota), undefined);
  assert.equal(await recoveryImage(hash("step"), release), null);
});

test("only referenced, intact media from the active snapshot can be served", async (t) => {
  fixture(t)();
  const release = recoverySnapshot(quota)!;
  assert.ok(release);
  assert.equal(await recoveryImage(hash("figure"), release), null);
  for (const data of ["figure", "step", "private"])
    writeFileSync("recovery-data/images/" + hash(data), data);
  for (const data of ["figure", "step"])
    assert.deepEqual(
      await recoveryImage(hash(data), release),
      Buffer.from(data),
    );
  for (const id of [
    "../release.json",
    hash("private"),
    hash("figure").toUpperCase(),
  ]) {
    assert.equal(await recoveryImage(id, release), null);
  }
  assert.equal(
    await recoveryImage(hash("figure"), structuredClone(release)),
    null,
  );
  writeFileSync("recovery-data/images/" + hash("figure"), "wrong");
  assert.equal(await recoveryImage(hash("figure"), release), null);
  delete process.env.SUPPORT_RECOVERY_SHA256;
  assert.equal(await recoveryImage(hash("step"), release), null);
});
