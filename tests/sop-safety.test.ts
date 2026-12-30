import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { editedFlow } from "../lib/flow-editor";
import { customerSafePack } from "../lib/flow-safety";
import {
  advanceSopNode,
  formatDiagnosticSummary,
  goBackSopStep,
  returnFromSubflow,
  startSopFlow,
  validateSopPack,
  type SopAdvanceInput,
  type SopPack,
  type SopSessionState,
} from "../lib/sop-pack";

const models = ["a2", "g1", "h2", "r1"];
const sources: Record<string, SopPack> = Object.fromEntries(
  models.map((k) => [
    k,
    JSON.parse(readFileSync(`sop-packs/${k}/${k}.sop.json`, "utf8")),
  ]),
);
function node(pack: SopPack, s: SopSessionState) {
  return pack.flows.find((f) => f.id === s.activeFlowId)!.nodes[
    s.currentNodeId
  ];
}
function traverse(pack: SopPack, initial: SopSessionState) {
  const paths = [initial];
  const seen = new Set<string>();
  for (const state of paths) {
    const n = node(pack, state);
    assert.ok(n, `${state.activeFlowId}/${state.currentNodeId}`);
    const key = [
      state.activeFlowId,
      state.currentNodeId,
      JSON.stringify(state.subflowStack),
    ].join("/");
    if (seen.has(key)) continue;
    seen.add(key);
    const actions: SopAdvanceInput[] = [];
    if (n.type === "action" || n.type === "question") {
      assert.ok(n.options?.length);
      n.options.forEach((_, index) => actions.push({ kind: "option", index }));
    } else if (n.type === "measurement") {
      const values = [
        -1,
        0,
        1,
        5,
        12,
        30,
        50,
        50.1,
        60,
        ...n.branches.flatMap((b) => [b.value - 0.01, b.value, b.value + 0.01]),
      ];
      for (const v of new Set(values))
        actions.push({ kind: "measurement", value: v });
    } else {
      assert.equal(n.type, "outcome");
      if (state.subflowStack.length) paths.push(returnFromSubflow(pack, state));
    }
    for (const input of actions) {
      const next = advanceSopNode(pack, state, input);
      const back = goBackSopStep(next);
      assert.equal(back.activeFlowId, state.activeFlowId);
      assert.equal(back.currentNodeId, state.currentNodeId);
      assert.equal(back.history.length, state.history.length);
      assert.deepEqual(back.subflowStack, state.subflowStack);
      assert.ok(next.history.at(-1)?.choiceLabel.trim());
      paths.push(next);
    }
    assert.ok(paths.length < 1500, "possible cycle");
  }
  return paths.length;
}
test("walk every choice, linked procedure, reading boundary and Back path in all four manuals and all public graphs", () => {
  let flows = 0,
    rawNodes = 0;
  for (const pack of Object.values(sources)) {
    const copy = structuredClone(pack);
    const release = customerSafePack(pack);
    assert.deepEqual(pack, copy);
    assert.equal(release.flows.length, pack.flows.length);
    flows += pack.flows.length;
    rawNodes += validateSopPack(pack).stats.nodes;
    for (const candidate of [pack, release]) {
      const result = validateSopPack(candidate);
      assert.deepEqual(result.errors, []);
      assert.deepEqual(result.warnings, []);
      for (const f of candidate.flows)
        traverse(candidate, startSopFlow(candidate, f.id));
    }
  }
  assert.equal(flows, 225);
  assert.equal(rawNodes, 1342);
});
test("G1 leakage voltage boundaries route to safe review; no electrical checks, retesting or causal claims", () => {
  for (const p of [sources.g1, customerSafePack(sources.g1)]) {
    const f = p.flows.find((f) => f.id.startsWith("4-1-1-leakage"))!;
    const initial = startSopFlow(p, f.id);
    const ready = advanceSopNode(p, initial, { kind: "option", index: 0 });
    for (const value of [-1, 50.001, 51, 5000, Number.NaN, Infinity]) {
      const result = advanceSopNode(p, ready, { kind: "measurement", value });
      const outcome = node(p, result);
      assert.ok(outcome.type === "outcome" && outcome.status === "escalate");
      assert.doesNotMatch(
        formatDiagnosticSummary(p, result),
        /NaN|Infinity|RS485/,
      );
      if (Number.isFinite(value))
        assert.equal(result.measurements.leakage_voltage, value + " V");
    }
  }
  const p = customerSafePack(sources.g1);
  const f = p.flows.find((f) => f.id.startsWith("4-1-1-leakage"))!;
  assert.doesNotMatch(
    JSON.stringify(f.nodes),
    /RS485|lead into|motherboard|motor winding failure|power cord damage/i,
  );
  const initial = startSopFlow(p, f.id);
  const ready = advanceSopNode(p, initial, { kind: "option", index: 0 });
  for (const value of [0, 5, 6, 30, 30.01, 50]) {
    const result = advanceSopNode(p, ready, { kind: "measurement", value });
    const outcome = node(p, result);
    assert.ok(outcome.type === "outcome" && outcome.status === "escalate");
    assert.equal(outcome.callouts?.[0].level, "danger");
  }
});
test("G1 retains original Body Info illustrations and permits unknown temperature without a motion test", () => {
  const p = customerSafePack(sources.g1);
  const f = p.flows.find((f) => f.id === "2-5-overheating-error")!;
  const first = startSopFlow(p, f.id);
  assert.ok(node(p, first).media?.length);
  const info = advanceSopNode(p, first, { kind: "option", index: 0 });
  assert.match(node(p, info).body!, /Body Info/);
  assert.ok(node(p, info).media?.length);
  const choose = advanceSopNode(p, info, { kind: "option", index: 0 });
  for (const index of [0, 1, 2]) {
    const outcome = node(
      p,
      advanceSopNode(p, choose, { kind: "option", index }),
    );
    assert.ok(outcome.type === "outcome" && outcome.status === "escalate");
    assert.equal(outcome.callouts?.[0].level, "danger");
  }
  assert.doesNotMatch(
    JSON.stringify(f.nodes),
    /calibrat|replace|run basic|safe to use|\d+°C/i,
  );
});
test("A2 whole-leg loss, all-motor timeout and 248 support observation without manual manipulation", () => {
  const p = customerSafePack(sources.a2);
  for (const prefix of ["3-1-2-", "3-1-3-", "2-9-"]) {
    const f = p.flows.find((f) => f.id.startsWith(prefix))!;
    const state = startSopFlow(p, f.id);
    assert.notEqual(node(p, state).type, "outcome");
    assert.doesNotMatch(
      JSON.stringify(f.nodes),
      /manually rotate|rotate the affected|remove and|reseat the|with the device powered|measure the voltage|use a voltmeter/i,
    );
  }
});
test("safe release has no direct source links, weak shared passwords, Chinese service notes, or part-replacement steps", () => {
  for (const source of Object.values(sources)) {
    const pack = customerSafePack(source);
    for (const flow of pack.flows) {
      for (const n of Object.values(flow.nodes)) {
        for (const media of n.media ?? [])
          assert.match(media.url, /^\/sop-packs\/(?:h2|g1|r1|a2)\/assets\//);
        const customerText = JSON.stringify(n, (key, value) =>
          key === "url" ? undefined : value,
        );
        assert.doesNotMatch(
          customerText,
          /https?:|\b\d{8}\b|[\u3400-\u9fff]|replace_part|\[address removed\]|\[private detail removed\]|touch the radar|check the cables|reinstall|rotate the wrist|re-?seat the|re-?insert the|perform .*calibration|probe the|disconnect the battery|glue it/i,
        );
      }
    }
  }
});
test("admin edits cannot expose live test steps, inject external media or bypass withdrawal of subflows", () => {
  const p = structuredClone(sources.a2);
  const flow = p.flows.find((f) => f.id.startsWith("2-1-network"))!;
  flow.guideId = "guide-1";
  flow.guideIds = ["guide-1", "guide-2"];
  flow.version = 7;
  flow.nodes[flow.entry].media = [
    { type: "image", url: "https://example.com/hidden.png" },
  ];
  const one = customerSafePack({ ...p, flows: [flow] }).flows[0];
  assert.equal(one.guideId, "guide-1");
  assert.deepEqual(one.guideIds, ["guide-1", "guide-2"]);
  assert.equal(one.version, 7);
  assert.doesNotMatch(JSON.stringify(one), /example.com|target_flow/);
  flow.nodes[flow.entry].body =
    "Take apart the battery. Probe the positive terminal.";
  const blocked = customerSafePack(p).flows.find((f) => f.id === flow.id)!;
  assert.equal(blocked.nodes[flow.entry].type, "outcome");
  assert.doesNotMatch(JSON.stringify(blocked), /terminal|apart the battery/);
});
test("reject cyclic edits, dead ends and unsafe measurement fallbacks", () => {
  const p = structuredClone(sources.a2);
  const f = p.flows[0];
  f.nodes[f.entry] = {
    type: "action",
    options: [{ label: "Again", next: f.entry }],
  };
  assert.equal(validateSopPack(p).valid, false);
  f.nodes[f.entry] = { type: "jump", target_flow: f.id };
  assert.equal(validateSopPack(p).valid, false);
  f.nodes[f.entry] = { type: "action" };
  assert.equal(validateSopPack(p).valid, false);
  f.nodes[f.entry] = {
    type: "measurement",
    branches: [{ value: 10, op: "<=", next: "done" }],
    otherwise: "done",
  };
  f.nodes.done = { type: "outcome", status: "resolved" };
  assert.equal(validateSopPack(p).valid, false);
});
test("after returning from log upload, Back restores the nested step and its return target", () => {
  const p = customerSafePack(sources.a2);
  const parent = p.flows.find((f) => f.id.startsWith("2-1-network"))!;
  let s = startSopFlow(p, parent.id);
  for (const index of [0, 1, 0])
    s = advanceSopNode(p, s, { kind: "option", index });
  const returned = returnFromSubflow(p, s);
  const back = goBackSopStep(returned);
  assert.equal(back.activeFlowId, s.activeFlowId);
  assert.deepEqual(back.subflowStack, s.subflowStack);
});

test("reviewed wording on safe steps survives projection without exposing redaction markers", () => {
  const p = structuredClone(sources.g1);
  const source = p.flows.find((f) => f.id.startsWith("1-2-how-to-upload"))!;
  const body = "Use the app log for repeated connection failures.";
  const flows = [
    editedFlow(source, {
      enabled: true,
      changes: { [source.entry]: { body } },
    }),
  ];
  const n = customerSafePack({ ...p, flows }).flows[0].nodes[source.entry];
  assert.equal(n.body, body);
  assert.ok(!Object.hasOwn(n, "editorOverride"));
  for (const pack of Object.values(sources))
    assert.doesNotMatch(
      JSON.stringify(customerSafePack(pack)),
      /\[(?:network address|external reference withheld|private detail removed|identifier removed)\]/i,
    );
});
