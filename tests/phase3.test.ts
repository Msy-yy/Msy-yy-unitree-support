import { test } from "node:test";
import assert from "node:assert/strict";
import { maskPublic, checkRelease, publicCopy } from "../lib/disclosure";
import { reply, requiresHandoff } from "../lib/engine";
import { products } from "../lib/seed";
import type { Entry, Guide } from "../lib/types";

test("redact identifiers without hiding serial number instructions, firmware or ROS packages", () => {
  for (const text of [
    "The serial number is on the label",
    "The account is signed in",
    "The serial number is printed above the QR code",
    "Patch X5 version 0.0.0.15",
    "unitree_ros/robots/g1_description",
    "ai_sport 8.2.0.0",
    "motion control below 1.0.3.26",
  ])
    assert.equal(maskPublic(text), text);
  for (const text of [
    "Serial number is ABC92345",
    "Account: test-customer",
    "User is 811321",
    "SSID=Test-network",
    "https://host.test/key",
    "abc@example.org",
    "aa:bb:cc:dd:ee:ff",
    "192.168.0.1",
    "10.1.2.3",
    "G1_ABCD3917",
  ])
    assert.notEqual(maskPublic(text), text);
});
const map: Guide = {
  id: "sop-g1-3-1",
  version: 4,
  products: ["g1"],
  mode: "steps",
  title: "G1 motor locations",
  summary: "See diagram.",
  warning: "Confirm the model.",
  updatedAt: "2026-01-01",
  codes: [],
  keywords: [],
  steps: [
    { title: "Shoulder", body: "The shoulder uses motors 22 and 23." },
    { title: "Waist and hip", body: "The waist uses motors 13 and 14." },
  ],
};
test("customer projection blocks unreviewed photos and masks captions without mutating the source", () => {
  const path = "/api/support/media/" + "a".repeat(64);
  const g: Entry = {
    ...map,
    section: "1",
    sourceName: "Manual",
    source: "For internal review",
    status: "draft",
    visibility: "internal",
    figures: [{ image: path, caption: "Email admin@example.org" }],
    steps: [
      { ...map.steps[0], image: path },
      { ...map.steps[1], image: path, imageReviewed: true },
    ],
  };
  assert.deepEqual(checkRelease(g), { redactions: 1, withheld: 1 });
  const safe = publicCopy(g);
  assert.equal(safe.steps[0].image, undefined);
  assert.equal(safe.steps[1].image, path);
  assert.equal(g.steps[0].image, path);
  assert.equal(safe.figures?.[0].caption, "Email [email removed]");
});
test("waist symptom cross-links must resolve a current revision scoped to the model", () => {
  const symptom: Guide = {
    ...map,
    id: "sop-g1-3-3-1-1",
    title: "Waist clicking",
    mode: "answer",
    steps: [],
    summary: "Check the alert already recorded.",
  };
  const ask = (pool: Guide[]) =>
    reply(
      { product: "g1", text: "how to replace the waist motor" },
      products,
      pool,
    );
  const a = ask([map, symptom]);
  assert.equal(a.focusStep, 1);
  assert.doesNotMatch(a.message, /shoulder/i);
  assert.equal(a.options?.[0].label, "Waist clicking");
  for (const pool of [
    [map],
    [map, { ...symptom, products: ["r1"] }],
    [map, { ...symptom, status: "withdrawn" } as Guide],
  ]) {
    assert.equal(ask(pool).options?.length, 0);
    assert.notEqual(
      reply(
        {
          product: "g1",
          text: "Waist clicking",
          context: a.context,
          action: "choose",
          choice: "Waist clicking",
        },
        products,
        pool,
      ).guide?.id,
      symptom.id,
    );
  }
  const b = reply(
    {
      product: "g1",
      text: "Waist clicking",
      context: a.context,
      action: "choose",
      choice: "Waist clicking",
    },
    products,
    [map, symptom],
  );
  assert.equal(b.message, symptom.summary);
  assert.equal(b.guide?.id, symptom.id);
});
test("foreign-language hazard words cannot be dropped during normalization", () => {
  for (const text of [
    "电池冒烟了",
    "电机触电",
    "battery 冒煙",
    "G1 発煙",
    "batería con humo",
    "accumulateur en fumée",
    "漏电",
    "机器人失控了",
    "电池鼓包",
  ]) {
    assert.equal(requiresHandoff({ text }), true, text);
    const result = reply({ text, product: "g1" }, products, [map]);
    assert.equal(result.kind, "contact", text);
    assert.equal(result.escalated, true, text);
    assert.equal(result.guide, undefined, text);
  }
});
test("a conflict or unverified article cannot feed a procedure to customers", () => {
  for (const patch of [
    { reference: "unverified" as const },
    { quality: "conflict" as const },
    { reference: "empty" as const },
  ]) {
    const g: Entry = {
      ...map,
      ...patch,
      section: "Private chapter",
      sourceName: "Private",
      source: "Private source",
      status: "published",
      visibility: "public",
    };
    const result = publicCopy(g);
    assert.equal(result.mode, "answer");
    assert.deepEqual(result.steps, []);
    assert.doesNotMatch(
      JSON.stringify(result),
      /Private|section|visibility|sourceName/,
    );
  }
});
test("an ambiguous hip click is not diagnosed as a waist fault", () => {
  const click: Guide = {
    ...map,
    id: "sop-g1-3-3-1-1",
    title: "Waist clicks",
    mode: "answer",
    steps: [],
    summary: "Waist only.",
  };
  const result = reply(
    { product: "g1", text: "the hip joint is clicking" },
    products,
    [map, click],
  );
  assert.equal(result.guide?.id, map.id);
  assert.doesNotMatch(result.message, /Waist only/);
  assert.match(result.message, /separate assemblies/);
  assert.equal(result.options?.[0].label, "Waist clicking");
});
test("a partial code, unrecognized prefix or second fault cannot trigger a numeric guide", () => {
  const network: Guide = {
    ...map,
    id: "network",
    title: "Network errors",
    codes: ["103"],
    warning: "",
    keywords: ["wifi"],
  };
  const ask = (text: string) =>
    reply({ product: "g1", text }, products, [network]);
  for (const text of [
    "103",
    "WiFi setup failed, fault 103",
    "I see error code 103",
    "G1 reports 103",
  ])
    assert.equal(ask(text).guide?.id, network.id, text);
  for (const value of [
    "ZZ‐103",
    "XQ-103",
    "XQ_103",
    "103 and E9911",
    "103 and 999",
    "XQ103",
    "103 V",
    "103.5",
    "103 degrees",
    "ＸＱ－１０３",
  ])
    assert.equal(
      ask("WiFi setup failed, fault " + value).guide,
      undefined,
      value,
    );
});
