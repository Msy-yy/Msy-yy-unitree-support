import { test } from "node:test";
import assert from "node:assert/strict";
import { reply, searchPhrase } from "../lib/engine";
import { products } from "../lib/seed";
import type { Guide, Turn } from "../lib/types";

function article(
  title: string,
  product: string,
  patch: Partial<Guide> = {},
): Guide {
  return {
    id: title,
    title,
    products: [product],
    version: 1,
    updatedAt: "2026-01-01",
    mode: "answer",
    summary: "Example excerpt.",
    keywords: [],
    codes: [],
    steps: [],
    ...patch,
  };
}

function ask(
  text: string,
  product: string,
  guides: Guide[],
  extra: Partial<Turn> = {},
) {
  return reply({ text, product, ...extra }, products, guides);
}

test("numeric motor lookups stay on the released legend and never explain an unknown code", () => {
  const map = article("G1 replaceable components and motor locations", "g1", {
    id: "sop-g1-3-1",
    warning: "Reference drawing only.",
    mode: "steps",
    steps: [
      {
        title: "Arms",
        body: "The right shoulder has motors 22 and 23. The left has 15 and 16.",
      },
      { title: "Waist and hip", body: "The torso includes motors 13 and 14." },
    ],
  });
  const guides = [map];
  const answer = ask("Where's motor #13?", "g1", guides);
  assert.equal(answer.guide?.id, map.id);
  assert.equal(answer.focusStep, 1);
  assert.equal(
    ask("It's motor 15", "g1", guides, { context: answer.context }).focusStep,
    0,
  );
  const unknown = ask("Where is motor 99?", "g1", guides);
  assert.equal(unknown.kind, "clarify");
  assert.equal(unknown.guide, undefined);
  assert.equal(
    ask("13", "g1", guides, { context: unknown.context }).focusStep,
    1,
  );
  assert.equal(
    ask("Which motor is that?", "g1", guides, { context: answer.context })
      .context.step,
    1,
  );
  assert.equal(ask("where is motor 13", "h2", guides).guide, undefined);
  for (const text of [
    "waist motor fault E9911",
    "which part is joint 13? warning XQ-182",
    "error E041 when replacing the waist motor",
    "where is motor 13 with code 999?",
  ]) {
    assert.equal(
      ask(text, "g1", guides, { context: answer.context }).guide,
      undefined,
      text,
    );
    assert.equal(searchPhrase(text, products), "", text);
  }
});

test("connection stage wins over incidental connection keywords and survives product selection", () => {
  const guides = [
    article("Wi-Fi setup fails at step 3 when connecting to the robot", "g1", {
      keywords: ["connection failed", "setup"],
    }),
    article("Public network setup for G1 in Wi-Fi mode", "g1", {
      keywords: ["step 2 of 3"],
    }),
    article("G1 Wi-Fi step 2 fails during cloud registration", "g1"),
    article("AP mode fails at the third connection step", "g1"),
    article("Wi-Fi setup fails at step 2 during cloud registration", "r1"),
  ];
  for (const phrase of [
    "My phone won't connect at step 2 of Wi-Fi setup",
    "WiFi fails at the second step",
    "wifi connection stuck on step two",
  ])
    assert.equal(ask(phrase, "g1", guides).guide?.id, guides[2].id, phrase);
  assert.equal(
    ask("AP mode stopped at step 3", "g1", guides).guide?.id,
    guides[3].id,
  );
  const initial = reply({ text: "Wifi fails at step 2" }, products, guides);
  assert.equal(initial.kind, "clarify");
  assert.equal(
    reply({ text: "R1", context: initial.context }, products, guides).guide?.id,
    guides[4].id,
  );
});

test("a reported part and failure mode outrank other guides mentioning the same region", () => {
  const guides = [
    article("Both H2 head motors lose communication", "h2"),
    article("Binocular camera has no video stream or image", "h2"),
    article("All motors in one leg report a connection timeout", "h2", {
      keywords: ["waist", "right hip"],
    }),
    article("Lumbar motor connection lost", "h2"),
    article("Loss of connection to the hip motor", "h2"),
    article("All motors in one H2 arm are disconnected", "h2"),
    article("One H2 arm motor loses communication", "h2"),
    article("Lower leg motor 5 disconnected while motor 4 works", "h2"),
    article("Shoulder Ethernet connects at 100 Mbps", "h2"),
  ];
  const cases: [string, number][] = [
    ["Both head cameras show a black screen", 1],
    ["my waist motor lost connection", 3],
    ["hip motor is offline", 4],
    ["The whole right arm lost communication", 5],
    ["one arm motor has a connection timeout", 6],
    ["Motor 5 disconnected but 4 still works", 7],
    ["my shoulder Ethernet speed is capped at 100 Mbps", 8],
  ];
  for (const [text, index] of cases)
    assert.equal(ask(text, "h2", guides).guide?.id, guides[index].id, text);
  assert.equal(
    ask("Motor 5 disconnected but 4 still works, error M-99", "h2", guides)
      .guide,
    undefined,
  );
});

test("an exact read-only Help Center title can be read without permitting arbitrary calibration instructions", () => {
  const guide = article("Assisted calibration on G1", "g1", {
    id: "hc-test",
    reference: "unverified",
  });
  assert.equal(ask(guide.title, "g1", [guide]).guide?.id, guide.id);
  assert.equal(ask(guide.title, "h2", [guide]).guide, undefined);
  assert.equal(
    ask(guide.title + " and the battery is smoking", "g1", [guide]).escalated,
    true,
  );
  assert.equal(
    ask(guide.title, "g1", [
      { ...guide, mode: "steps", steps: [{ title: "Step", body: "Test" }] },
    ]).guide,
    undefined,
  );
  const danger = {
    ...guide,
    title: "Why does G1 joint overheat protection activate?",
  };
  const warning = ask(danger.title, "g1", [danger]);
  assert.equal(warning.guide?.id, danger.id);
  assert.equal(warning.escalated, true);
  assert.equal(warning.context.triage?.phase, "urgent");
  assert.equal(
    ask(guide.title, "g1", [guide], { context: warning.context }).escalated,
    true,
  );
});

test("ambiguous symptoms use only same-model observations and retain the question across turns", () => {
  const guides = [
    article("Charger indicates full before the battery is charged", "g1"),
    article("What do the G1 battery indicator lights mean?", "g1"),
    article("Remote controller will not charge", "g1"),
    article("R1 battery flashes red", "r1"),
    article("Red light and one disconnected arm motor", "r1"),
    article("The app reports a motor connection timeout", "r1"),
    article("G1 product information", "g1", {
      keywords: ["power indicator off"],
    }),
  ];
  const question = "Battery not charging";
  const initial = reply({ text: question }, products, guides);
  assert.equal(initial.kind, "clarify");
  const battery = ask("G1", "g1", guides, { context: initial.context });
  assert.equal(battery.kind, "clarify");
  assert.deepEqual(
    battery.options?.map((o) => o.label),
    guides.slice(0, 2).map((g) => g.title),
  );
  assert.equal(
    ask("it says full", "g1", guides, { context: battery.context }).guide?.id,
    guides[0].id,
  );
  const arm = ask("My right arm doesn't move", "r1", guides);
  assert.equal(arm.kind, "clarify");
  assert.deepEqual(
    arm.options?.map((o) => o.label),
    guides.slice(4, 6).map((g) => g.title),
  );
  assert.equal(
    ask("How can I tell whether it's powered on?", "g1", guides).guide?.id,
    guides[6].id,
  );
  assert.equal(
    ask("Battery not charging, error E1299", "g1", guides).guide,
    undefined,
  );
});

test("combination questions require confirmation of one guide that names and covers both models", () => {
  const pair = article(
    "Controlling the G1 arm from a B2 remote controller",
    "g1",
    {
      id: "hc-pair",
      products: ["g1", "b2"],
    },
  );
  const first = ask("Can I use my B2 controller to move the G1 arm?", "b2", [
    pair,
  ]);
  assert.equal(first.kind, "clarify");
  assert.equal(first.options?.[0].label, pair.title);
  const answer = ask(pair.title, "b2", [pair], {
    context: first.context,
    action: "choose",
    choice: pair.title,
  });
  assert.equal(answer.guide?.id, pair.id);
  assert.equal(answer.context.product, "b2");
  assert.equal(ask("G1 or B2?", "b2", [pair]).options?.length, 2);
});

test("a failed operation may show a single warning without returning procedures or clearing escalation", () => {
  const warning = article("Motor calibration failed (248)", "a2", {
    id: "sop-a2-example",
    warning: "Do not repeat the operation.",
  });
  const alarm = ask("Calibration error 248", "a2", [warning]);
  assert.equal(alarm.escalated, true);
  assert.equal(alarm.guide?.id, warning.id);
  assert.equal(ask("Calibration error 249", "a2", [warning]).guide, undefined);
  assert.equal(
    ask("Calibration error 248 and smoking", "a2", [warning]).guide,
    undefined,
  );
  assert.equal(
    ask("Calibration error 248", "a2", [{ ...warning, mode: "steps" }]).guide,
    undefined,
  );
});
