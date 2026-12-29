import assert from "node:assert/strict";
import { test } from "node:test";
import { reply, requiresHandoff } from "../lib/engine";
import { publicCopy } from "../lib/disclosure";
import { hasVocabulary, topicRank } from "../lib/topic-search";
import { routeTopic, topicChoice } from "../lib/topic-router";
import type { Guide, Product, Reply, Turn } from "../lib/types";

const device: Product = {
  id: "a2",
  name: "A2",
  aliases: [],
  series: "Quadruped",
  active: true,
};
const battery: Guide = {
  id: "sop-a2-4-2-1-1",
  version: 4,
  products: ["a2"],
  title: "Battery shows a red light",
  summary: "The timing of the indicator matters.",
  warning: "Observe the original alert.",
  mode: "steps",
  steps: [
    { title: "First use", body: "New pack information." },
    { title: "Normal use", body: "Check the protection warning." },
  ],
  codes: [],
  keywords: ["pack", "indicator"],
  updatedAt: "2026-05-01",
};
const ask = (turn: Turn, guides = [battery]) =>
  reply({ product: "a2", ...turn }, [device], guides);
const pick = (r: Reply, n: number, gs?: Guide[]) => {
  const option = r.options?.find((o) => o.value === "row:" + n);
  assert.ok(option);
  return ask(
    {
      context: r.context,
      action: "choose",
      text: option.label,
      choice: option.value,
    },
    gs,
  );
};
test("symptom aliases are revision-bound and only rank the supplied pool", () => {
  assert.ok(hasVocabulary(battery));
  const revision = { ...battery, version: 5 };
  assert.ok(!hasVocabulary(revision));
  assert.deepEqual(topicRank("battery warning", []), []);
  assert.equal(topicRank("power pack blinking red", [battery])[0]?.g, battery);
});
test("confirmation resolves only a current candidate of the requested symptom", () => {
  const other = {
    ...battery,
    id: "other",
    title: "Unrelated information",
    summary: "",
    keywords: [],
    steps: [],
    mode: "answer" as const,
  };
  const select = (choice: string, pool: Guide[]) =>
    routeTopic(
      { action: "choose", choice, text: "That one" },
      "red battery",
      "a2",
      pool,
      false,
      (g) => ({ kind: "answer", message: g.summary, guide: g, context: {} }),
      (m) => ({ kind: "clarify", message: m, context: {} }),
    );
  assert.equal(
    select(topicChoice(battery), [battery, other])?.guide?.id,
    battery.id,
  );
  assert.ok(!select(topicChoice(other), [battery, other]));
  assert.ok(!select(topicChoice(battery), [{ ...battery, version: 5 }]));
});
test("a red light in normal use cannot trigger first-use instructions", () => {
  const initial = ask({
    text: "The battery is blinking red in normal use rather than on first startup",
  });
  assert.equal(initial.focusStep, 1);
  assert.equal(initial.kind, "answer");
  assert.ok(initial.message.includes(battery.steps[1].body));
  assert.ok(!initial.message.includes(battery.steps[0].body));
  for (const action of ["next", "help"] as const) {
    const follow = ask({ action, text: action, context: initial.context });
    assert.equal(follow.context.step, 1);
    assert.equal(follow.kind, "answer");
  }
});
test("ambiguous indicator patterns ask, and removed or changed branches cannot be selected", () => {
  const start = ask({
    text: "Is the red battery indicator an issue on arrival or during normal use?",
  });
  assert.equal(start.kind, "clarify");
  assert.equal(start.focusStep, undefined);
  assert.ok(!start.message.includes(battery.steps[0].body));
  assert.equal(pick(start, 1).focusStep, 1);
  assert.ok(!pick(start, 0, []).guide);
  assert.ok(!pick(start, 0, [{ ...battery, version: 5 }]).guide);
  assert.ok(
    !ask({
      text: "Normal use",
      action: "choose",
      choice: "row:99",
      context: start.context,
    }).guide,
  );
  assert.equal(
    ask({ text: "Flashing during normal use", context: start.context })
      .focusStep,
    1,
  );
});
test("an explicit connection error points to the matching row and retains that row", () => {
  const lookup = {
    ...battery,
    id: "network",
    title: "Connection fault list",
    codes: ["101", "107", "111"],
    steps: [
      { title: "101 or 107", body: "First group." },
      { title: "111", body: "Last group." },
    ],
  };
  const first = ask({ text: "What does error 111 mean after setup?" }, [
    lookup,
  ]);
  assert.equal(first.kind, "answer");
  assert.equal(first.focusStep, 1);
  assert.ok(first.message.includes("Last group."));
  assert.equal(
    ask({ action: "next", text: "Next step", context: first.context }, [lookup])
      .focusStep,
    1,
  );
  assert.ok(!ask({ text: "Error XQ-111 during connection" }, [lookup]).guide);
});
test("new physical hazards interrupt a pending conversation before inference", () => {
  for (const text of [
    "Can I unplug this cable while powered?",
    "It unexpectedly moved. Should I reboot?",
    "The battery is bulging and hissing",
  ]) {
    const t: Turn = {
      text,
      context: { product: "a2", triage: { phase: "voltage" } },
    };
    assert.ok(requiresHandoff(t));
    const result = ask(t);
    assert.equal(result.kind, "contact");
    assert.ok(result.escalated);
    assert.ok(!result.guide?.steps.length);
  }
});
test("redacted link placeholders do not become customer instructions", () => {
  const g = publicCopy({
    ...battery,
    steps: [{ title: "Model A", body: "https://example.test/source" }],
  });
  assert.deepEqual(g.steps, []);
  assert.equal(g.mode, "answer");
  assert.equal(g.summary, battery.summary);
});

test("tied candidates are stable across database reloads", () => {
  const guides = ["Z", "H", "A", "B", "E"].map((tag) => ({
    ...battery,
    id: "hc-" + tag,
    title: "Indicator light " + tag,
  }));
  const sop = { ...guides[0], id: "sop-1" };
  const all = [...guides, sop];
  const options = (list: Guide[]) =>
    topicRank("indicator light", list)
      .slice(0, 4)
      .map((h) => h.g.id);
  assert.deepEqual(options(all), ["sop-1", "hc-A", "hc-B", "hc-E"]);
  assert.deepEqual(options(all), options([...all].reverse()));
});
