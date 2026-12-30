import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import type { Entry, Product } from "../lib/types";
import type { SopPack } from "../lib/sop-pack";
import bindings from "../sop-packs/bindings.json";

test("225 procedures share the review, product, analytics and withdrawal boundary of their linked guides", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sop-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  delete process.env.DATABASE_URL;
  process.env.SUPPORT_MODE = "live";
  process.env.SUPPORT_DATA_DIR = dir;
  const { GET, HEAD } = await import("../app/api/flows/[...path]/route");
  const { updateWorkspace, adminView, released, loadWorkspace } =
    await import("../lib/server/workspace");
  const { publishedPacks, checkFlowEdit } =
    await import("../lib/server/flow-library");
  const { administrativeOperation } = await import("../lib/server/admin");
  const { serving } = await import("../lib/server/serving");
  const request = (path: string[], etag?: string) => {
    const req = new NextRequest(
      "http://localhost/api/flows/" + path.join("/"),
      {
        method: etag ? "HEAD" : "GET",
        headers: etag ? { "if-none-match": etag } : {},
      },
    );
    return (etag ? HEAD : GET)(req, { params: Promise.resolve({ path }) });
  };
  const models = ["a2", "a2w", "g1", "r1", "h2"];
  const products: Product[] = models.map((id) => ({
    id,
    active: true,
    series: "Robot",
    aliases: [],
    name: id.toUpperCase(),
  }));
  const entries: Entry[] = [];
  for (const b of Object.values(bindings))
    for (const [id, version] of Object.entries(b.versions)) {
      entries.push({
        id,
        version,
        products: b.packId === "a2" ? ["a2", "a2w"] : [b.packId],
        mode: "answer",
        visibility: "public",
        status: "published",
        updatedAt: new Date().toISOString(),
        summary: "Check the indicated message.",
        title: "Approved procedure " + id,
        source: "UNRELEASED_NOTE",
        sourceName: "manual",
        section: id,
        keywords: [],
        codes: [],
        steps: [],
      });
    }
  assert.equal(new Set(entries.map((e) => e.id)).size, 253);
  await updateWorkspace((state) => {
    state.products = products;
    state.entries = entries;
    state.live = Object.fromEntries(entries.map((e) => [e.id, e.version]));
  });
  const current = await loadWorkspace();
  const editable = adminView(current).entries.filter((e) => e.procedure);
  assert.equal(editable.length, 225);
  for (const e of editable) checkFlowEdit(e, current.live, e);
  const packs = publishedPacks(current, released(current));
  assert.equal(packs.flatMap((p) => p.flows).length, 225);
  assert.doesNotMatch(
    JSON.stringify(packs),
    /UNRELEASED_NOTE|\/sop-packs\/|https?:\/\/|editorOverride|linkedVersions|external reference withheld/,
  );
  const id = "sop-g1-1-2-1";
  const initial = editable.find((e) => e.id === id)!;
  const start = initial.procedure!.template.entry;
  const admin = (op: string, data: unknown) =>
    administrativeOperation(op, data, "synthetic-admin");
  const first = await request(["g1"]);
  const etag = first.headers.get("etag")!;
  assert.equal((await request(["g1"], etag)).status, 304);
  const pack = (await first.json()) as SopPack;
  const flow = pack.flows.find((f) => f.guideId === id)!;
  const media = pack.flows
    .flatMap((f) => Object.values(f.nodes).flatMap((n) => n.media ?? []))
    .map((m) => m.url);
  const link = media[0].split("/").slice(-2);
  assert.equal((await request(link)).status, 200);
  assert.equal((await request(["g1", "0".repeat(64)])).status, 404);
  assert.equal((await request(["h2", link[1], "extra"])).status, 404);
  assert.equal((await request(["../"])).status, 404);
  const edit = {
    ...initial,
    interactive: {
      enabled: true,
      changes: { [start]: { title: "Review the app log screen" } },
    },
  };
  const loop = {
    ...initial,
    interactive: {
      enabled: true,
      changes: { [start]: { choices: [{ label: "Loop", next: start }] } },
    },
  };
  await assert.rejects(admin("save", { entry: loop }), /procedure/);
  await admin("save", { entry: edit });
  assert.equal(
    (await request(["g1"], etag)).status,
    304,
    "draft must not change customer copy",
  );
  await assert.rejects(admin("publish", { ids: [id] }), /reviewed/);
  await admin("review", { ids: [id] });
  await admin("publish", { ids: [id] });
  assert.equal((await request(["g1"], etag)).status, 200);
  const fresh = (await serving("search")).value.packs
    .flatMap((p) => p.flows)
    .find((f) => f.guideId === id)!;
  assert.equal(fresh.version, flow.version! + 1);
  assert.equal(fresh.nodes[start].title, "Review the app log screen");
  assert.ok(
    (await serving("cases")).value.guides.some(
      (g) => g.id === fresh.guideId && g.version === fresh.version,
    ),
  );
  await admin("withdraw", { ids: [id, "sop-g1-2-1-4-1"] });
  const after = await request(["g1"]);
  assert.equal(after.status, 200);
  const lowered = (await after.json()) as SopPack;
  assert.equal(lowered.flows.length, 70);
  assert.ok(
    !lowered.flows.some(
      (f) => f.guideId === id || f.guideIds?.includes("sop-g1-2-1-4-1"),
    ),
  );
  await admin("product", { product: { ...products[2], active: false } });
  assert.equal((await request(["g1"])).status, 404);
  assert.equal((await request(link)).status, 404);
  assert.ok(!(await serving("catalog")).value.flowPacks?.includes("g1"));
  assert.equal((await request(["a2"])).status, 200);
});
