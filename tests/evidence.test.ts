import test from "node:test";
import assert from "node:assert/strict";
import { localRank, fuse } from "../lib/retrieval";
import { infer } from "../lib/inference";
import { reply } from "../lib/engine";
import { schema } from "../lib/server/validation";
import type { Guide, Settings } from "../lib/types";

const products = [
  { id: "g1", name: "G1", active: true, aliases: [], series: "Robot" },
];
const g: Guide = {
  id: "hc-1111111111111111",
  version: 1,
  products: ["g1"],
  codes: [],
  title: "Camera modes",
  keywords: ["camera modes"],
  summary: "Mode A shows depth. Mode B shows color.",
  updatedAt: "",
  steps: [],
  mode: "answer",
  citation: "https://serviceconsole.unitree.com/index.html#/help/camera",
};
const off = { enabled: false, url: "", model: "" };
const settings: Settings = {
  chat: {
    enabled: true,
    key: "FAKE",
    provider: "custom",
    url: "https://demo.invalid/v1",
    model: "MiniMax-M3.1-Flash",
  },
  embedding: off,
  vision: off,
  rerank: off,
};
test("only verified public sentence indices survive an extractive answer plan", async (t) => {
  const prior = process.env.MODEL_ALLOWED_HOSTS;
  process.env.MODEL_ALLOWED_HOSTS = "demo.invalid";
  t.after(() => {
    if (prior === undefined) delete process.env.MODEL_ALLOWED_HOSTS;
    else process.env.MODEL_ALLOWED_HOSTS = prior;
  });
  let result: unknown = { sentences: [1] };
  let hits = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (_u: string, params?: RequestInit) => {
      hits++;
      assert.doesNotMatch(String(params?.body), /PRIVATE_BLOCK|HIDDEN/);
      return Response.json({
        choices: [{ message: { content: JSON.stringify(result) } }],
      });
    },
  );
  const input = { product: "g1", text: "Which camera modes show color?" };
  const v = await infer(input, products, [g], settings);
  assert.equal(reply(v, products, [g]).message, "Mode B shows color.");
  assert.equal(reply(v, products, [{ ...g, version: 2 }]).message, g.summary);
  assert.equal(reply(v, products, []).kind, "contact");
  assert.equal(reply(schema.turn.parse(v), products, [g]).message, g.summary);
  result = { sentences: [99], text: "invented advice" };
  assert.equal(
    reply(await infer(input, products, [g], settings), products, [g]).message,
    g.summary,
  );
  assert.equal(hits, 2);
  await infer(input, products, [{ ...g, warning: "HIDDEN" }], settings);
  await infer(
    { product: "g1", text: "motor overheating" },
    products,
    [g],
    settings,
  );
  await infer(
    { product: "g1", text: "how to measure voltage" },
    products,
    [g],
    settings,
  );
  assert.equal(hits, 2);
});
test("full-text candidates include checks and steps, and dense rank is fused without duplicates", () => {
  const guide = {
    ...g,
    steps: [
      {
        title: "Inspect",
        body: "The amber badge flashes.",
        check: "Observe a violet mark",
      },
    ],
  };
  const other = { ...g, id: "second" };
  const ranked = localRank("violet mark", [other, guide]);
  assert.equal(ranked[0].guide.id, g.id);
  const out = fuse(ranked, [
    { guide: other, score: 0.9 },
    { guide, score: 0.85 },
  ]);
  assert.deepEqual(
    out.map((g) => g.id),
    [g.id, "second"],
  );
});
test("a numeric SDK error requires both the exact domain and exact number", () => {
  const item = {
    ...g,
    title: "Unitree SDK2 runtime error 3104",
    keywords: ["SDK2 error 3104"],
  };
  for (const text of ["SDK2 error 3104", "SDK 2 error 3104"])
    assert.equal(
      reply({ text, product: "g1" }, products, [item]).guide?.id,
      item.id,
    );
  for (const text of [
    "SLAM error 3104",
    "SDK2 error 3199",
    "SDK2 error 3104 and other error 999",
  ])
    assert.equal(
      reply({ text, product: "g1" }, products, [item]).guide,
      undefined,
    );
});
test("identification labels lead to serial information, not incidental maintenance text", () => {
  const serial = {
    ...g,
    title: "Where is the G1 series serial number?",
    keywords: ["serial code"],
  };
  const motor = {
    ...g,
    id: "sop-g1-10",
    title: "Maintenance instructions for motor and mainboard replacement",
    summary: "An identification sticker is present.",
    keywords: ["motor"],
  };
  for (const text of [
    "where is my robot identification sticker",
    "ID label",
    "where is the serial sticker",
    "find my S/N",
  ]) {
    const result = reply({ text, product: "g1" }, products, [motor, serial]);
    assert.equal(result.guide?.id, serial.id, text);
  }
});
test("short SDK error definitions and remedies stay together, even with chat enabled", async () => {
  const error = {
    ...g,
    title: "Unitree SDK2 runtime error 3104",
    summary: "The request expired. Check the connection.",
    keywords: ["SDK2 error 3104"],
  };
  const info: string[] = [];
  const turn = await infer(
    { text: "SDK2 error 3104", product: "g1" },
    products,
    [error],
    settings,
    info,
  );
  assert.equal(reply(turn, products, [error]).message, error.summary);
  assert.deepEqual(info, ["Matched the SOP directly."]);
});

test("a compact numeric specification retains both the values and the applicability check without calling a provider", async (t) => {
  const prior = process.env.MODEL_ALLOWED_HOSTS;
  process.env.MODEL_ALLOWED_HOSTS = "demo.invalid";
  t.after(() => {
    if (prior === undefined) delete process.env.MODEL_ALLOWED_HOSTS;
    else process.env.MODEL_ALLOWED_HOSTS = prior;
  });
  const calls = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("The gateway is offline");
  });
  const spec = {
    ...g,
    summary:
      "The available modes use 2 or 3 channels. Compare the mode with the label on the camera.",
  };
  const turn = { product: "g1", text: "Which camera modes are available?" };
  const search = await infer(turn, products, [spec], settings);
  assert.equal(reply(search, products, [spec]).message, spec.summary);
  assert.equal(calls.mock.callCount(), 0);
  const info = await infer(
    { product: "g1", text: "Which camera modes show color?" },
    products,
    [g],
    settings,
  );
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(reply(info, products, [g]).message, g.summary);
});
