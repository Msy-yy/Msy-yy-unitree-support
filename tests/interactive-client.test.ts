import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SopWidget } from "../app/components/SopWidget";
import { reportEvent } from "../lib/cases";
import { createReport, handoffSummary } from "../lib/report";
import { advanceSopNode, startSopFlow, type SopPack } from "../lib/sop-pack";
import {
  activeSopContext,
  diagnosticTicketFields,
  fetchPublishedPack,
  flowReply,
  imageMedia,
  isPublishedPackCurrent,
} from "../lib/sop-widget";

const pack: SopPack = {
  schema_version: "1.0",
  meta: { product: "A2 / A2W" },
  flows: [
    {
      id: "network",
      title: "Network status",
      version: 7,
      guideId: "flow-network",
      guideIds: ["flow-network", "flow-AP"],
      guideRefs: [
        { id: "flow-network", title: "Approved network guide", version: 7 },
        { id: "flow-AP", title: "AP setup", version: 5 },
        { id: "flow-other", title: "Unrelated guide", version: 1 },
      ],
      type: "troubleshoot",
      entry: "check",
      nodes: {
        check: {
          type: "question",
          title: "Status shown",
          options: [
            { label: "Connected", next: "done" },
            { label: "Safety alert", next: "alert" },
          ],
          image: "/api/flows/a2/abcd",
        },
        done: { type: "outcome", status: "resolved", summary: "Connected" },
        alert: {
          type: "outcome",
          status: "escalate",
          callouts: [{ level: "danger", text: "Keep clear." }],
          summary: "A technician should review this alert.",
        },
      },
    },
  ],
};

test("flow loading and navigation require the current published revision", async (t) => {
  const responses = [
    Response.json(pack, { headers: { etag: '"v1"' } }),
    new Response(null, { status: 304 }),
    new Response(null, { headers: { etag: '"v1"' } }),
    new Response(null, { headers: { etag: '"v2"' } }),
    new Response(null, { status: 404 }),
    Response.json(pack),
  ];
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, "/api/flows/a2");
    assert.equal(opts.cache, "no-store");
    if (opts.method === "HEAD")
      assert.deepEqual(opts.headers, { "If-None-Match": '"v1"' });
    return responses.shift()!;
  });
  const p = await fetchPublishedPack("a2w");
  const entry = p.flows[0].nodes.check;
  assert.equal(imageMedia(entry)[0].url, "/api/flows/a2/abcd");
  for (const expected of [true, true, false, false])
    assert.equal(await isPublishedPackCurrent("a2", p), expected);
  await assert.rejects(fetchPublishedPack("a2"), /verified/);
  await assert.rejects(fetchPublishedPack("../private"), /no interactive/);
  assert.equal(responses.length, 0);
});

test("guide clicks preserve product and guide attribution without reporting a solved outcome or customer data", async (t) => {
  const fake = "FAKE-SERIAL-78531";
  const state = startSopFlow(pack, "network", { sn: fake });
  const progress = { packId: "a2", pack, state };
  const done = advanceSopNode(pack, state, { kind: "option", index: 0 });
  const stop = advanceSopNode(pack, state, { kind: "option", index: 1 });
  const events: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, req: RequestInit) => {
    events.push(JSON.parse(String(req.body)).data);
    return Response.json({ ok: true });
  });
  const id = crypto.randomUUID();
  const confirm = flowReply({ ...progress, state: done }, "a2w");
  assert.equal(confirm.kind, "guided");
  assert.deepEqual(confirm.context, {
    product: "a2w",
    guideId: "flow-network",
    version: 7,
  });
  await reportEvent(id, flowReply(progress, "a2w"));
  await reportEvent(id, confirm);
  assert.deepEqual(
    events.map((e) => e.event),
    ["turn", "turn"],
  );
  await reportEvent(id, confirm, "solved");
  const danger = flowReply({ ...progress, state: stop }, "a2w");
  await reportEvent(crypto.randomUUID(), danger);
  assert.equal(events[2].event, "solved");
  assert.equal(events[3].reason, "Safety concern");
  assert.equal(events[3].safety, true);
  assert.ok(
    events.every((e) => e.product === "a2w" && e.guideId === "flow-network"),
  );
  assert.doesNotMatch(
    JSON.stringify(events),
    /FAKE-SERIAL|Connected|Status shown/,
  );
  assert.deepEqual(activeSopContext(progress), {
    packId: "a2",
    flowId: "network",
    currentNodeId: "check",
    currentNodeTitle: "Status shown",
  });
  const old = diagnosticTicketFields(pack, done);
  const report = createReport(
    [{ text: "First guide", fromSupport: true, diagnostic: old }],
    [],
    "a2w",
    undefined,
    diagnosticTicketFields(pack, stop),
  );
  assert.equal(report.fields.serial, fake);
  assert.match(report.fields.findings, /Connected/);
  assert.match(report.fields.findings, /Keep clear/);
  assert.match(report.fields.references, /v7/);
  assert.match(report.fields.status, /not been confirmed/);
  assert.doesNotMatch(handoffSummary(report.fields), /FAKE-SERIAL/);
  const markup = (initialState: typeof state) =>
    renderToStaticMarkup(
      createElement(SopWidget, {
        packId: "a2",
        pack,
        flowId: "network",
        initialState,
        onConfirmSolved: () => {},
        onOpenGuide: () => {},
      }),
    );
  assert.match(markup(done), /Solved/);
  assert.match(markup(state), /Approved network guide/);
  assert.match(markup(state), /AP setup/);
  assert.doesNotMatch(markup(done), /Unrelated guide/);
  assert.doesNotMatch(markup(stop), /View full guide/);
  assert.match(markup(stop), /Keep clear/);
  assert.doesNotMatch(markup(stop), /Solved/);
});
