import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SafeMarkdown,
  SopTriageCard,
  SopWidget,
} from "../app/components/SopWidget";
import { createReport, handoffSummary } from "../lib/report";
import {
  advanceSopNode,
  findSopFlow,
  getSopNode,
  startSopFlow,
} from "../lib/sop-pack";
import type { SopNode, SopPack, SopSessionState } from "../lib/sop-pack";
import {
  advanceGuideStep,
  buildLookupTables,
  diagnosticTicketFields,
  externalMedia,
  filterSopFlows,
  hasDiagnosticTrail,
  imageMedia,
  listEntryFlows,
  measurementHints,
  measurementInputValue,
  missingContextFields,
  nodeBody,
  nodeTitle,
  normalizeMedia,
  outcomeSummary,
  sopPackIdForProduct,
} from "../lib/sop-widget";
import type { Guide, Reply } from "../lib/types";

const a2 = JSON.parse(
  readFileSync(
    join(process.cwd(), "public", "sop-packs", "a2", "a2.sop.json"),
    "utf8",
  ),
) as SopPack;
const legFlowId =
  "3-1-2-loss-of-communication-with-the-entire-leg-motor-assembly";

function measuredState(value: number, sn?: string): SopSessionState {
  let state = startSopFlow(a2, legFlowId, sn ? { sn } : undefined);
  state = advanceSopNode(a2, state, { kind: "option", index: 0 });
  state = advanceSopNode(a2, state, { kind: "option", index: 1 });
  return advanceSopNode(a2, state, { kind: "measurement", value });
}

test("model aliases resolve only to available SOP packs", () => {
  assert.equal(sopPackIdForProduct("a2"), "a2");
  assert.equal(sopPackIdForProduct("A2W"), "a2");
  assert.equal(sopPackIdForProduct("g1"), "g1");
  assert.equal(sopPackIdForProduct("h2"), "h2");
  assert.equal(sopPackIdForProduct("r1"), "r1");
  assert.equal(sopPackIdForProduct("go2"), undefined);
  assert.equal(sopPackIdForProduct(), undefined);
});

test("R1 media fields merge in order, deduplicate and keep external URLs out of images", () => {
  const first = "/sop-packs/r1/assets/first.jpg";
  const second = "/sop-packs/r1/assets/second.jpg";
  const third = "/sop-packs/r1/assets/third.jpg";
  const external = "https://example.org/reference.jpg";
  const node: SopNode = {
    type: "action",
    text: "R1 fallback body",
    media: [
      { type: "image", url: first, label: "First" },
      { type: "image", url: external, label: "External" },
    ],
    image: second,
    images: [first, third],
  };

  assert.deepEqual(
    normalizeMedia(node).map((item) => item.url),
    [first, external, second, third],
  );
  assert.deepEqual(
    imageMedia(node).map((item) => item.url),
    [first, second, third],
  );
  assert.deepEqual(
    externalMedia(node).map((item) => item.url),
    [external],
  );
  assert.equal(nodeTitle(node, "r1-node"), "r1-node");
  assert.equal(nodeBody(node), "R1 fallback body");
  assert.equal(
    outcomeSummary({ type: "outcome", status: "resolved", text: "R1 outcome" }),
    "R1 outcome",
  );
});

test("safe Markdown renders formatting and bare links without raw HTML", () => {
  const html = renderToStaticMarkup(
    createElement(SafeMarkdown, {
      text: "**Bold** and `code`\n- https://example.org/docs\n<script>alert(1)</script>",
    }),
  );
  assert.match(html, /<strong>Bold<\/strong>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /href="https:\/\/example.org\/docs"/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test("SopWidget renders local media as images and external media only as links", () => {
  const pack: SopPack = {
    schema_version: "1.0",
    meta: { product: "r1" },
    flows: [
      {
        id: "flow",
        type: "troubleshoot",
        title: "Flow",
        entry: "node",
        nodes: {
          node: {
            type: "action",
            title: "Media",
            image: "/sop-packs/r1/assets/local.jpg",
            media: [
              { type: "image", url: "https://example.org/external.jpg" },
            ],
          },
        },
      },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(SopWidget, { pack, packId: "r1", flowId: "flow" }),
  );
  assert.match(html, /<img[^>]+src="\/sop-packs\/r1\/assets\/local.jpg"/);
  assert.match(html, /href="https:\/\/example.org\/external.jpg"/);
  assert.doesNotMatch(html, /<img[^>]+src="https:\/\/example.org/);
});

test("measurement hints, recorded values and required context fields use real A2 data", () => {
  let state = startSopFlow(a2, legFlowId);
  state = advanceSopNode(a2, state, { kind: "option", index: 0 });
  state = advanceSopNode(a2, state, { kind: "option", index: 1 });
  const flow = findSopFlow(a2, state.activeFlowId)!;
  const node = getSopNode(flow, state.currentNodeId);
  assert.deepEqual(measurementHints(node), [
    { label: "Reading is 0", op: "==", value: 0 },
    { label: "Voltage present", op: ">", value: 0 },
  ]);
  assert.equal(
    measurementInputValue(node, {
      ...state,
      measurements: { leg_power_voltage: "48 V" },
    }),
    "48",
  );

  const missing = missingContextFields(a2, measuredState(0));
  assert.deepEqual(missing, [{ id: "sn", label: "Robot SN" }]);
  assert.deepEqual(
    missingContextFields(a2, measuredState(0, "A2-TEST-001")),
    [],
  );
  assert.deepEqual(
    missingContextFields(a2, {
      ...measuredState(0),
      activeFlowId: "missing-flow",
    }),
    [],
  );
});

test("flow catalog and generic lookup tables retain real pack data", () => {
  const entries = listEntryFlows(a2);
  assert.ok(entries.some((flow) => flow.flowId === legFlowId));
  assert.ok(
    entries.every((flow) => flow.flowId !== "1-2-how-to-upload-app-logs"),
  );
  assert.ok(
    filterSopFlows(entries, "network").some(
      (flow) => flow.flowId === "2-1-network-connection-related-errors",
    ),
  );
  assert.ok(
    buildLookupTables(a2).some((table) => table.key === "remote_controller_parts"),
  );

  const tables = buildLookupTables({
    ...a2,
    lookups: {
      custom: [
        { component: "Motor", module: "M1" },
        { component: "Board", connector: "J2" },
      ],
    },
  });
  assert.deepEqual(tables[0], {
    key: "custom",
    title: "custom",
    columns: ["component", "module", "connector"],
    rows: [
      ["Motor", "M1", ""],
      ["Board", "", "J2"],
    ],
  });
});

test("diagnostic report fields preserve 0 V and 48 V and widget-only messages stay out of transcripts", () => {
  for (const value of [0, 48]) {
    const state = measuredState(value, "A2-TEST-001");
    assert.equal(hasDiagnosticTrail(state), true);
    const diagnostic = diagnosticTicketFields(a2, state);
    assert.match(diagnostic.evidence, new RegExp(`leg_power_voltage: ${value} V`));
    const report = createReport(
      [{ text: "", widget: { kind: "sop" } }],
      [],
      "a2",
      undefined,
      diagnostic,
    );
    assert.equal(report.fields.serial, "A2-TEST-001");
    assert.match(report.fields.problem, /Interactive SOP troubleshooting/);
    assert.match(report.fields.evidence, new RegExp(`${value} V`));
    assert.match(report.fields.references, new RegExp(legFlowId));
    assert.equal(report.fields.transcript, "");
    assert.match(handoffSummary(report.fields), new RegExp(`${value} V`));
  }

  const report = createReport([
    { text: "First question" },
    { text: "", widget: { kind: "triage" } },
    { text: "Follow up", picture: "data:image/png;base64,SECRET" },
  ], []);
  assert.equal(
    report.fields.transcript,
    "1. Customer\nFirst question\n\n3. Customer\nFollow up",
  );
  assert.equal(report.images[0]?.turn, 3);
  assert.doesNotMatch(report.fields.transcript, /2\. Customer|^2\. Unitree/m);
});

test("triage mode flattens same-model candidates with reasons while catalog mode stays unchanged", () => {
  const candidates = [
    {
      packId: "a2",
      flowId: "2-10-emergency-stop-triggered",
      title: "Emergency stop",
      category: "Startup checks",
      reason: "The emergency stop may still be active.",
    },
    {
      packId: "a2",
      flowId: legFlowId,
      title: "Leg motor assembly communication",
      category: "Communication",
      reason: "The whole leg motor assembly may be disconnected.",
    },
    {
      packId: "a2",
      flowId: "3-1-3-loss-of-communication-with-all-motors",
      title: "All motors communication",
      category: "Communication",
      reason: "All motors may have lost communication.",
    },
  ];
  const loadPack = async () => a2;
  const html = renderToStaticMarkup(
    createElement(SopTriageCard, {
      candidates,
      mode: "triage",
      prompt: "Choose the matching symptom",
      loadPack,
    }),
  );
  assert.match(html, /aria-label="SOP triage"/);
  assert.match(html, /Choose the matching symptom/);
  assert.equal(
    html.match(/class="sop-catalog-flow sop-triage-candidate"/g)?.length,
    3,
  );
  for (const candidate of candidates) {
    assert.ok(html.includes(candidate.title));
    assert.ok(html.includes(candidate.reason));
  }
  assert.doesNotMatch(html, /sop-catalog-groups|Search SOP flows|Quick lookups/);

  const catalog = renderToStaticMarkup(
    createElement(SopTriageCard, {
      candidates: candidates.slice(0, 1),
      loadPack,
    }),
  );
  assert.match(catalog, /aria-label="SOP catalogue"/);
  assert.match(catalog, /Search SOP flows/);
  assert.match(catalog, /Quick lookups/);
});

test("agent text replies remain Unitree messages in local support reports", () => {
  const report = createReport(
    [
      { text: "My A2 cannot stand" },
      { text: "Choose the matching check.", fromSupport: true },
      { text: "Where is the power cable?" },
      { text: "I will preserve the current step.", fromSupport: true },
    ],
    [],
  );
  assert.equal(report.fields.problem, "My A2 cannot stand");
  assert.equal(report.fields.findings, "Where is the power cable?");
  assert.match(report.fields.transcript, /2\. Unitree\nChoose the matching check/);
  assert.match(
    report.fields.transcript,
    /4\. Unitree\nI will preserve the current step/,
  );
});

test("legacy guided Next step is immutable, local and bounded", () => {
  const guide: Guide = {
    id: "guide",
    version: 1,
    summary: "Guide",
    title: "Guide",
    products: ["a2"],
    keywords: [],
    codes: [],
    mode: "guided",
    updatedAt: "",
    steps: [
      { title: "One", body: "First" },
      { title: "Two", body: "Second" },
    ],
  };
  const reply: Reply = {
    kind: "guided",
    message: "First",
    guide,
    context: { product: "a2", step: 0 },
  };
  const next = advanceGuideStep(reply);
  assert.equal(next?.context.step, 1);
  assert.equal(reply.context.step, 0);
  assert.equal(next?.guide, guide);
  assert.equal(advanceGuideStep(next!), undefined);
  assert.equal(
    advanceGuideStep({ ...reply, guide: { ...guide, mode: "steps" } }),
    undefined,
  );
  assert.equal(
    advanceGuideStep({ ...reply, context: { step: -1 } }),
    undefined,
  );
});
