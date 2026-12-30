import assert from "node:assert/strict";
import { test } from "node:test";
import { localSopAgentTurn, sopAgentTurn } from "../lib/server/sop-agent";
import { rankSopFlows } from "../lib/sop-index";

const standingFlows = new Set([
  "2-10-emergency-stop-triggered",
  "3-1-2-loss-of-communication-with-the-entire-leg-motor-assembly",
  "3-1-3-loss-of-communication-with-all-motors",
]);

function assertStandingTriage(query: string) {
  const ranked = rankSopFlows(query);
  assert.deepEqual(
    new Set(ranked.slice(0, 3).map((candidate) => candidate.flowId)),
    standingFlows,
  );

  const reply = localSopAgentTurn({ text: query });
  assert.equal(reply.mode, "local");
  assert.equal(reply.product, "a2");
  assert.equal(reply.uiAction.type, "triage_card");
  if (reply.uiAction.type !== "triage_card") return;
  assert.equal(reply.uiAction.candidates.length, 3);
  assert.deepEqual(
    new Set(reply.uiAction.candidates.map((candidate) => candidate.flowId)),
    standingFlows,
  );
  assert.equal(
    new Set(
      reply.uiAction.candidates.map(
        (candidate) => `${candidate.packId}:${candidate.flowId}`,
      ),
    ).size,
    3,
  );
  assert.ok(
    reply.uiAction.candidates.every(
      (candidate) => candidate.packId === "a2" && candidate.reason.trim(),
    ),
  );
}

test("Chinese standing symptom recalls all real A2 causes and returns a triage card", () => {
  assertStandingTriage("我的 A2 站不起来了");
  assert.match(localSopAgentTurn({ text: "我的 A2 站不起来了" }).message, /无法站立/);
});

test("English standing symptom recalls all real A2 causes and returns a triage card", () => {
  assertStandingTriage("My A2 won't stand up");
  assert.match(
    localSopAgentTurn({ text: "My A2 won't stand up" }).message,
    /unable to stand/i,
  );
});

test("A2 error 248 launches the exact motor calibration flow", () => {
  const reply = localSopAgentTurn({ text: "A2 248 电机校准失败" });
  assert.equal(reply.mode, "local");
  assert.equal(reply.product, "a2");
  assert.equal(reply.uiAction.type, "launch_flow");
  if (reply.uiAction.type !== "launch_flow") return;
  assert.equal(reply.uiAction.packId, "a2");
  assert.equal(reply.uiAction.flowId, "2-9-motor-calibration-failed-248");
});

test("G1 motor overheating launches the exact overheating flow", () => {
  const reply = localSopAgentTurn({ text: "G1 motor overheating" });
  assert.equal(reply.mode, "local");
  assert.equal(reply.product, "g1");
  assert.equal(reply.uiAction.type, "launch_flow");
  if (reply.uiAction.type !== "launch_flow") return;
  assert.equal(reply.uiAction.packId, "g1");
  assert.equal(reply.uiAction.flowId, "2-5-overheating-error");
});

test("smoke hazards escalate in English and Chinese before model access", async () => {
  for (const text of ["battery smoking", "电池冒烟"]) {
    const reply = await sopAgentTurn({ text });
    assert.equal(reply.mode, "local");
    assert.equal(reply.uiAction.type, "escalate_contact");
    assert.match(reply.message, /Stop using|停止使用/);
    assert.match(reply.message, /move away|远离设备/);
  }
});

test("current-step follow-up preserves active SOP while a new symptom may launch another flow", () => {
  const activeSop = {
    packId: "a2",
    flowId: "3-1-2-loss-of-communication-with-the-entire-leg-motor-assembly",
    currentNodeId: "check_cable",
    currentNodeTitle: "Check the leg cable",
    currentNodeBody: "The (2+2) power line interface is shown in the current step image.",
    trailSummary: "Inspect the leg motor assembly: Cable disconnected",
  };
  const followUp = localSopAgentTurn({
    text: "2+2 电源线在哪？",
    activeSop,
  });
  assert.equal(followUp.uiAction.type, "none");
  assert.equal(followUp.product, "a2");
  assert.match(followUp.message, /保留当前排查进度/);
  assert.match(followUp.message, /Check the leg cable/);
  assert.match(followUp.message, /\(2\+2\) power line interface/);

  const newSymptom = localSopAgentTurn({
    text: "A2 248 电机校准失败",
    activeSop,
  });
  assert.equal(newSymptom.uiAction.type, "launch_flow");
  if (newSymptom.uiAction.type === "launch_flow")
    assert.equal(newSymptom.uiAction.flowId, "2-9-motor-calibration-failed-248");
});
