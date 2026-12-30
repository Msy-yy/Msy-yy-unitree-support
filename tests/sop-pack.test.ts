import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  advanceSopNode,
  formatDiagnosticSummary,
  goBackSopStep,
  returnFromSubflow,
  startSopFlow,
  validateSopPack,
} from "../lib/sop-pack";
import type { SopPack } from "../lib/sop-pack";

const MODELS = ["a2", "g1", "h2", "r1"];

const PACK_ROOT = join(process.cwd(), "sop-packs");

function loadPack(model: string): SopPack {
  return JSON.parse(
    readFileSync(join(PACK_ROOT, model, `${model}.sop.json`), "utf8"),
  ) as SopPack;
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>))
      collectStrings(item, out);
    return out;
  }
  if (typeof value === "string") out.push(value);
  return out;
}

test("四款机型 sop-pack 均通过 DAG 校验且无断链", () => {
  for (const model of MODELS) {
    const result = validateSopPack(loadPack(model));
    assert.deepEqual(result.errors, [], `${model} 存在校验错误`);
    assert.equal(result.valid, true, `${model} 校验未通过`);
    assert.ok(result.stats.flows > 0, `${model} 没有 flow`);
    assert.ok(result.stats.nodes > 0, `${model} 没有节点`);
  }
});

test("所有本地图片路径均以 /sop-packs/ 开头且磁盘文件存在", () => {
  for (const model of MODELS) {
    const urls = collectStrings(loadPack(model)).filter(
      (url) => /^(?:\.\/)?assets\//.test(url) || url.startsWith("/sop-packs/"),
    );
    assert.ok(urls.length > 0, `${model} 未找到本地资源引用`);
    for (const url of urls) {
      assert.ok(
        url.startsWith("/sop-packs/"),
        `${model} 存在未归一化的本地路径: ${url}`,
      );
      assert.match(
        url,
        new RegExp("^/sop-packs/" + model + "/assets/[0-9a-f]{64}\\.webp$"),
      );
      const relative = "images/" + url.split("/").pop();
      assert.ok(
        existsSync(join(PACK_ROOT, relative)),
        `${model} 缺失资源文件: ${url}`,
      );
    }
  }
});

test("A2 3-1-2 整条腿失联的测量分支状态机链路", () => {
  const pack = loadPack("a2");
  const flowId =
    "3-1-2-loss-of-communication-with-the-entire-leg-motor-assembly";

  let state = startSopFlow(pack, flowId, { sn: "A2-TEST-001" });
  assert.equal(state.activeFlowId, flowId);
  assert.equal(state.currentNodeId, "q_torque");

  state = advanceSopNode(pack, state, { kind: "option", index: 0 });
  assert.equal(state.currentNodeId, "check_cable");

  state = advanceSopNode(pack, state, { kind: "option", index: 1 });
  assert.equal(state.currentNodeId, "measure_voltage");

  state = advanceSopNode(pack, state, { kind: "measurement", value: 0 });
  assert.equal(state.currentNodeId, "out_interface");
  assert.equal(state.measurements.leg_power_voltage, "0 V");

  state = goBackSopStep(state);
  assert.equal(state.currentNodeId, "measure_voltage");
  assert.equal(state.history.length, 2);
  assert.equal(state.measurements.leg_power_voltage, "0 V");

  state = advanceSopNode(pack, state, { kind: "measurement", value: 48 });
  assert.equal(state.currentNodeId, "out_escalate");
  assert.equal(state.measurements.leg_power_voltage, "48 V");

  state = goBackSopStep(state);
  assert.equal(state.currentNodeId, "measure_voltage");
  assert.equal(state.history.length, 2);
  assert.equal(state.measurements.leg_power_voltage, "48 V");

  state = goBackSopStep(state);
  assert.equal(state.currentNodeId, "check_cable");
  assert.equal(state.measurements.leg_power_voltage, undefined);
});

test("A2 2-1 jump 子流程压栈与 returnFromSubflow 返回父节点", () => {
  const pack = loadPack("a2");
  const parentFlowId = "2-1-network-connection-related-errors";
  const subflowId = "1-2-how-to-upload-app-logs";

  let state = startSopFlow(pack, parentFlowId);
  assert.equal(state.currentNodeId, "q_setup_step");

  state = advanceSopNode(pack, state, { kind: "option", index: 0 });
  assert.equal(state.currentNodeId, "ap_mode_fail");

  state = advanceSopNode(pack, state, { kind: "option", index: 1 });
  assert.equal(state.activeFlowId, subflowId);
  assert.equal(state.currentNodeId, "upload_app_logs");
  assert.equal(state.subflowStack.length, 1);
  assert.deepEqual(state.subflowStack[0], {
    flowId: parentFlowId,
    flowTitle: "Network Connection-Related Errors",
    returnNodeId: "out_escalate",
  });

  state = advanceSopNode(pack, state, { kind: "option", index: 0 });
  assert.equal(state.currentNodeId, "logs_uploaded");

  state = returnFromSubflow(pack, state);
  assert.equal(state.activeFlowId, parentFlowId);
  assert.equal(state.currentNodeId, "out_escalate");
  assert.equal(state.subflowStack.length, 0);
  assert.equal(state.history.length, 3);
});

test("formatDiagnosticSummary 输出包含机型、测量值与步骤记录", () => {
  const pack = loadPack("a2");
  let state = startSopFlow(
    pack,
    "3-1-2-loss-of-communication-with-the-entire-leg-motor-assembly",
    {
      sn: "A2-TEST-001",
    },
  );
  state = advanceSopNode(pack, state, { kind: "option", index: 0 });
  state = advanceSopNode(pack, state, { kind: "option", index: 1 });
  state = advanceSopNode(pack, state, { kind: "measurement", value: 0 });

  const summary = formatDiagnosticSummary(pack, state);
  assert.ok(summary.includes("Unitree A2 / A2W"), "缺少机型");
  assert.ok(summary.includes("A2-TEST-001"), "缺少 SN");
  assert.ok(summary.includes("leg_power_voltage: 0 V"), "缺少测量读数");
  assert.ok(summary.includes("Rotate the affected leg"), "缺少步骤记录");
  assert.ok(summary.includes("No torque (no resistance) felt"), "缺少选项记录");
  assert.ok(summary.includes("Status: ESCALATE"), "缺少结论");
});
