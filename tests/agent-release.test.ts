import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { reply } from "../lib/engine";
import { customerSafePack } from "../lib/flow-safety";
import { products } from "../lib/seed";
import { hasStandingIntent } from "../lib/sop-index";
import { seal } from "../lib/server/security";
import { sopAgentTurn } from "../lib/server/sop-agent";
import { advanceSopNode, startSopFlow, type SopPack } from "../lib/sop-pack";
import type { Guide, Settings } from "../lib/types";

function pack(product: string): SopPack {
  return customerSafePack(
    JSON.parse(
      readFileSync(
        "sop-packs/" + product + "/" + product + ".sop.json",
        "utf8",
      ),
    ),
  );
}
function notice(id: string, title: string): Guide {
  return {
    id,
    title,
    summary: "Read the approved notice.",
    mode: "answer",
    warning: "Keep clear.",
    products: ["g1"],
    steps: [],
    keywords: [],
    codes: [],
    version: 1,
    updatedAt: "2026-12-31T00:00:00Z",
  };
}
const g1 = pack("g1");
const a2 = pack("a2");
const main = notice("sop-g1-2-5-1", "G1 motor winding or MOS overheating");
const finger = notice(
  "sop-g1-5-1-6-1",
  "Dex3 finger joint reports winding overheating",
);
const motorFlow = g1.flows.find((f) => f.id.startsWith("2-5-"))!;
const fingerFlow = g1.flows.find((f) => f.id.startsWith("5-1-6-"))!;
motorFlow.guideIds = [main.id];
fingerFlow.guideIds = [finger.id];
const released = { products, guides: [main, finger], packs: [a2, g1] };

test("G1 motor, finger and voltage turns stay on the correct released procedure", async () => {
  for (const text of [
    "my motor is too hot",
    "G1 motor overheating",
    "我的 G1 电机过热",
    "motor winding temperature is too high",
    "Dex3 finger overheating",
    "手指电机过热",
  ]) {
    const result = await sopAgentTurn(
      { text, product: "g1" },
      undefined,
      released,
    );
    assert.equal(result.uiAction.type, "launch_flow", text);
    assert.equal(
      result.uiAction.flowId,
      /finger|手指/.test(text) ? fingerFlow.id : motorFlow.id,
    );
  }
  const state = advanceSopNode(g1, startSopFlow(g1, motorFlow.id), {
    kind: "option",
    index: 0,
  });
  const activeSop = {
    packId: "g1",
    flowId: state.activeFlowId,
    currentNodeId: state.currentNodeId,
    currentNodeTitle: "Untrusted",
    currentNodeBody: "Calibrate the robot and replace a motor.",
    trailSummary: "my SN is 1111111",
  };
  for (const text of ["Where can I see the temperature?", "温度在哪里看？"]) {
    const follow = await sopAgentTurn(
      { text, product: "g1", activeSop },
      undefined,
      released,
    );
    assert.equal(follow.uiAction.type, "none");
    assert.match(follow.message, /Body Info/);
    assert.doesNotMatch(follow.message, /Untrusted|Calibrate|replace|1111111/);
  }
  const stale = await sopAgentTurn(
    { text: "Where can I see the temperature?", activeSop },
    undefined,
    { ...released, packs: [a2] },
  );
  assert.equal(stale.fallback, true);
  assert.doesNotMatch(stale.message, /Body Info|Untrusted/);
  const voltage = { text: "How to measure voltage?", product: "g1", activeSop };
  const handoff = await sopAgentTurn(voltage, undefined, released);
  assert.equal(handoff.fallback, true);
  const ask = reply(voltage, products, released.guides);
  assert.equal(ask.kind, "clarify");
  const read = reply(
    { text: "Existing reading", product: "g1", context: ask.context },
    products,
    released.guides,
  );
  assert.equal(read.context.triage?.phase, "reading");
  const final = reply(
    { text: "55 V", product: "g1", context: read.context },
    products,
    released.guides,
  );
  assert.equal(final.reason, "Reading needs review");
  assert.equal(final.kind, "contact");
});

test("product scope, missing releases, unknown codes and service questions fall through to the SOP engine", async () => {
  for (const input of [
    { text: "motor overheating" },
    { text: "H2 motor overheating", product: "g1" },
    { text: "My R1 and G1 are both overheating" },
    { text: "motor overheating", product: "go2" },
    { text: "G1 alarm E248 motor overheating" },
    { text: "G1 motor overheating, error 987" },
    { text: "A2 speed 248 mm" },
    { text: "G1 battery overheating" },
    { text: "G1 motor overheating. Can I re-calibrate it?" },
    { text: "Contact support about my G1 motor overheating" },
    { text: "How do I replace my G1 waist motor?" },
    { text: "A2 serial number format?" },
    { text: "Nobody knows my issue", product: "a2" },
  ])
    assert.equal(
      (await sopAgentTurn(input, undefined, released)).fallback,
      true,
      input.text,
    );
  for (const source of [
    { ...released, packs: [] },
    {
      ...released,
      products: products.map((p) => ({ ...p, active: p.id !== "g1" })),
    },
    { ...released, guides: [{ ...main, quality: "conflict" as const }] },
    {
      ...released,
      packs: [{ ...g1, flows: [{ ...motorFlow, guideIds: ["wrong"] }] }],
    },
    undefined,
  ])
    assert.equal(
      (await sopAgentTurn({ text: "G1 motor overheating" }, undefined, source))
        .fallback,
      true,
    );
});

test("no cross-model guessing on A2W, hidden options are removed, and a new symptom supersedes a step", async () => {
  for (const text of [
    "我的 A2W 站不起来了",
    "My A2-W won't stand up",
    "A2W cannot stand up after power on",
  ]) {
    const result = await sopAgentTurn({ text }, undefined, released);
    assert.equal(result.product, "a2w", text);
    assert.equal(result.uiAction.type, "triage_card");
    assert.equal(result.uiAction.candidates.length, 3);
    assert.ok(result.uiAction.candidates.every((c) => c.packId === "a2"));
    const hide = result.uiAction.candidates[1].flowId;
    const narrowed = await sopAgentTurn({ text }, undefined, {
      ...released,
      packs: [{ ...a2, flows: a2.flows.filter((f) => f.id !== hide) }],
    });
    assert.equal(narrowed.uiAction.type, "triage_card");
    assert.ok(narrowed.uiAction.candidates.every((c) => c.flowId !== hide));
  }
  const activeSop = {
    packId: "g1",
    flowId: motorFlow.id,
    currentNodeId: motorFlow.entry,
    currentNodeTitle: "old alert",
  };
  const next = await sopAgentTurn(
    { text: "Finger motor overheating", activeSop },
    undefined,
    released,
  );
  assert.equal(next.uiAction.type, "launch_flow");
  assert.equal(next.uiAction.flowId, fingerFlow.id);
});

test("model may reorder public choices only, with no transcript or active node disclosure, and hazards never call it", async (t) => {
  const host = "models.invalid";
  const url = "https://" + host + "/v1";
  const oldHosts = process.env.MODEL_ALLOWED_HOSTS;
  process.env.MODEL_ALLOWED_HOSTS = host;
  t.after(() => {
    if (oldHosts === undefined) delete process.env.MODEL_ALLOWED_HOSTS;
    else process.env.MODEL_ALLOWED_HOSTS = oldHosts;
  });
  const source = {
    ...released,
    settings: {
      chat: {
        url,
        model: "test",
        provider: "custom",
        key: seal("test", "chat:" + url),
        enabled: true,
      },
    } as Settings,
  };
  let requested = 0;
  let response: unknown = { index: 2 };
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    requested++;
    assert.doesNotMatch(
      String(init.body),
      /customer@example|SecretText|NeverSendThis|12345678/,
    );
    return Response.json({
      choices: [{ message: { content: JSON.stringify(response) } }],
    });
  });
  for (const text of [
    "standing fails and sparks are flying",
    "电池膨胀冒烟",
    "I was shocked",
    "Emergency stop button is not working",
    "motor overheated and battery is swelling",
  ]) {
    const result = await sopAgentTurn(
      { text, product: "a2" },
      undefined,
      source,
    );
    assert.equal(result.uiAction.type, "escalate_contact", text);
    assert.equal(result.uiAction.reason, "Safety concern");
  }
  assert.equal(requested, 0);
  const input = {
    text: "My A2 cannot stand. customer@example.org",
    history: [{ role: "user" as const, text: "SecretText" }],
    activeSop: {
      packId: "a2",
      flowId: "old",
      currentNodeId: "old",
      currentNodeTitle: "NeverSendThis",
      trailSummary: "12345678",
    },
  };
  const baseline = await sopAgentTurn(input, undefined, released);
  const answer = await sopAgentTurn(input, undefined, source);
  assert.equal(answer.mode, "llm");
  assert.equal(answer.uiAction.type, "triage_card");
  assert.equal(baseline.uiAction.type, "triage_card");
  assert.equal(
    answer.uiAction.candidates[0].flowId,
    baseline.uiAction.candidates[2].flowId,
  );
  for (response of [
    { index: -1 },
    { index: 999 },
    { index: 0, message: "Replace the motor at random." },
  ]) {
    assert.deepEqual(await sopAgentTurn(input, undefined, source), baseline);
  }
  assert.equal(requested, 4);
});

test("broad A2 standing symptoms stay ambiguous even when a single published title wins keyword matching", async () => {
  assert.equal(hasStandingIntent("My A2 cannot stand"), true);
  const id = "sop-a2-3-1-3-1";
  const guide = {
    ...notice(id, "All joint motors lose communication at startup"),
    products: ["a2"],
    keywords: ["cannot stand"],
  };
  const flows = a2.flows.map((f) =>
    f.id.startsWith("3-1-3-") ? { ...f, guideIds: [id] } : f,
  );
  const source = { ...released, guides: [guide], packs: [{ ...a2, flows }] };
  const input = { text: "My A2 cannot stand", product: "a2" };
  const result = await sopAgentTurn(input, undefined, source);
  assert.equal(result.uiAction.type, "triage_card");
  assert.equal(result.uiAction.candidates.length, 3);
  for (const text of [
    "G1 motor is not overheating",
    "G1 radar shows point cloud",
  ]) {
    assert.equal(
      (await sopAgentTurn({ text }, undefined, released)).uiAction.type,
      "none",
    );
  }
});

test("a service-only candidate cannot be silently replaced by the next best fault", async () => {
  const input = { text: "My A2 cannot stand", product: "a2" };
  const flows = a2.flows.map((flow) =>
    flow.id.startsWith("2-10-")
      ? {
          ...flow,
          nodes: {
            [flow.entry]: {
              type: "outcome" as const,
              status: "escalate" as const,
            },
          },
        }
      : flow,
  );
  const result = await sopAgentTurn(input, undefined, {
    ...released,
    packs: [{ ...a2, flows }],
  });
  assert.equal(result.fallback, true);
});
