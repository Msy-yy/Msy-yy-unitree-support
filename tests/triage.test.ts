import assert from "node:assert/strict";
import { test } from "node:test";
import { reply } from "../lib/engine";
import { schema } from "../lib/server/validation";
import type { Guide, Product, Reply, Turn } from "../lib/types";

const products: Product[] = ["g1", "h2"].map((id) => ({
  id,
  name: id.toUpperCase(),
  active: true,
  aliases: [],
  series: "Test",
}));

// Use the release IDs, with invented test content. A real notice can be
// withdrawn or edited between two turns, even when a client resends its ID.
function notice(id: string, title: string, warning: string): Guide {
  return {
    id,
    title,
    products: [id.split("-")[1]],
    version: 4,
    mode: "answer",
    steps: [],
    warning,
    summary: title + ". Contact support for assessment.",
    codes: [],
    keywords: [],
    updatedAt: "2025-01-01T00:00:00Z",
  };
}

const motor = notice(
  "sop-g1-2-5-1",
  "G1 motor winding or MOS overheating",
  "Do not touch the motor or trigger any movement.",
);
const finger = notice(
  "sop-g1-5-1-6-1",
  "Dex3 finger joint overheating",
  "Do not repeat the movement.",
);
const cell = notice(
  "sop-g1-3-5-3-1",
  "Excessive battery cell voltage difference",
  "Do not reuse the battery.",
);
const shock = notice(
  "sop-g1-4-1-1-1",
  "Suspected electrical shock",
  "Keep clear. Do not touch or measure voltage.",
);
const h2Motor = notice(
  "sop-h2-2-5-1",
  "H2 motor overheating",
  "Do not operate the H2.",
);
const h2Finger = notice(
  "sop-h2-5-1-4-1",
  "Dex3 finger overheating on H2",
  "Stop using the H2 hand.",
);
const h2Cell = notice(
  "sop-h2-3-6-3-1",
  "H2 excessive cell voltage difference",
  "Ask service about safe return.",
);
const h2Meter = notice(
  "sop-h2-3-7-1",
  "Multimeter checks on H2",
  "Leave live checks to qualified service personnel.",
);
const charger = {
  ...notice(
    "charger",
    "Charger indicates full too early",
    "Check with support.",
  ),
  products: ["g1", "h2"],
  keywords: ["battery", "charger"],
};
const library = [
  charger,
  motor,
  finger,
  cell,
  shock,
  h2Motor,
  h2Finger,
  h2Cell,
  h2Meter,
];

function run(turn: Turn, guides = library): Reply {
  // Exercise the actual turn schema, including the fields kept over the wire.
  return reply(
    schema.turn.parse(JSON.parse(JSON.stringify(turn))),
    products,
    guides,
  );
}
function ask(text: string, product = "g1") {
  return run({ text, product });
}
function follow(previous: Reply, text: string) {
  return run({
    text,
    product: previous.context.product,
    context: previous.context,
  });
}
function choose(previous: Reply, label: string, sendLabel = true) {
  const option = previous.options?.find((o) => o.label === label);
  assert.ok(option, "Missing option " + label);
  return run({
    text: sendLabel ? option.label : "",
    action: "choose",
    choice: option.value,
    context: previous.context,
  });
}
function warningOnly(result: Reply, expected: Guide) {
  assert.equal(result.guide?.id, expected.id);
  assert.equal(result.guide?.warning, expected.warning);
  assert.deepEqual(result.guide?.steps, []);
  assert.equal(result.escalated, true);
  assert.equal(result.context.product, expected.products[0]);
  assert.ok(!result.related?.length);
}

test("G1 keeps the reported overheating and offers voltage clarification in the same chat", () => {
  const first = ask("motor overheating");
  assert.equal(first.kind, "clarify");
  warningOnly(first, motor);
  assert.match(first.message, /out of operation|stop using/i);
  const second = follow(first, "how to measure voltage");
  assert.equal(second.kind, "clarify");
  assert.equal(second.context.triage?.phase, "voltage");
  assert.equal(second.context.triage.hot, true);
  assert.match(second.message, /overheat/i);
  assert.ok(second.options?.some((o) => o.label === "App alert"));
  assert.ok(second.options?.some((o) => o.label === "Existing reading"));
  assert.ok(second.options?.some((o) => o.label === "Use a meter"));
  const which = choose(second, "Use a meter");
  const service = choose(which, "Motor or joint");
  assert.equal(service.kind, "contact");
  assert.match(service.caseSummary || "", /G1.*overheat.*motor/i);
  assert.match(service.message, /support|service/i);
  assert.notEqual(service.guide?.id, h2Meter.id);
  assert.ok(!service.guide?.steps.length);
});

test("temperature aliases and typed follow-ups resolve the right joint and timing", () => {
  for (const query of [
    "motor overheating",
    "motor temperature is too high",
    "my motor is too hot",
    "joint getting hot",
    "motor over-temperature",
  ]) {
    warningOnly(ask(query), motor);
  }
  const first = ask("motor overheating");
  const body = choose(first, "Body joint");
  warningOnly(body, motor);
  const when = follow(body, "at startup");
  assert.equal(when.kind, "clarify");
  assert.equal(when.context.triage?.timing, "At startup");
  assert.equal(when.context.triage?.part, "Motor or joint");
  const hand = choose(first, "Dex3 finger", false);
  warningOnly(hand, finger);
  const after = choose(hand, "After activity", false);
  assert.equal(after.kind, "contact");
  assert.equal(after.context.triage?.part, "Dex3 finger");
  assert.equal(after.context.triage?.timing, "After activity");
  assert.equal(choose(first, "Not sure").kind, "contact");
});

test("choosing an initially unknown model preserves the hazard without guessing the notice", () => {
  const start = run({ text: "motor overheating" });
  assert.equal(start.guide, undefined);
  assert.equal(start.kind, "clarify");
  warningOnly(choose(start, "H2", false), h2Motor);
  warningOnly(follow(start, "G1"), motor);
  const v = run({ text: "how to measure voltage" });
  assert.equal(v.guide, undefined);
  assert.equal(choose(v, "G1").context.triage?.phase, "voltage");
});

test("explicit models, model conflicts and missing notices cannot substitute another product", () => {
  warningOnly(run({ text: "H2 motor overheating" }), h2Motor);
  warningOnly(run({ text: "My G1 finger joint is too hot" }), finger);
  for (const result of [
    ask("H2 motor overheating", "g1"),
    ask("motor overheating", "unknown"),
    run({ text: "G1 or H2 motor overheating" }),
    run({ text: "motor overheating", product: "g1" }, [h2Motor, finger]),
    run({ text: "electric shock", product: "h2" }),
  ]) {
    assert.equal(result.guide, undefined);
    assert.equal(result.kind, "contact");
  }
});

test("G1 and H2 have independent hand, meter and battery notices", () => {
  const hot = ask("motor overheating", "h2");
  warningOnly(hot, h2Motor);
  warningOnly(follow(hot, "Dex3 finger"), h2Finger);
  const v = ask("how to measure voltage", "h2");
  const check = choose(v, "Use a meter", false);
  warningOnly(check, h2Meter);
  const end = follow(check, "the charger");
  warningOnly(end, h2Meter);
  assert.equal(end.kind, "contact");
  const alert = choose(v, "App alert", false);
  warningOnly(
    choose(alert, "Excessive voltage difference between cells", false),
    h2Cell,
  );
  const switched = run({
    text: "how to measure voltage",
    product: "g1",
    context: hot.context,
  });
  assert.equal(switched.context.product, "g1");
  assert.ok(!switched.context.triage?.hot);
  assert.doesNotMatch(JSON.stringify(switched), /sop-h2-|H2 motor/i);
});

test("a measurement request is neither charger trouble nor confirmation of a battery fault", () => {
  for (const query of [
    "how to measure voltage",
    "how to measure battery voltage",
    "battery voltage",
    "check voltage",
  ]) {
    const v = ask(query);
    assert.equal(v.kind, "clarify", query);
    assert.equal(v.context.triage?.phase, "voltage");
    assert.equal(v.guide, undefined);
    const shown = choose(v, "Existing reading");
    assert.match(shown.message, /label|unit/i);
    const end = follow(shown, "The display says 48 V");
    assert.equal(end.kind, "contact");
    assert.equal(end.guide, undefined);
    assert.doesNotMatch(end.caseSummary || "", /48/);
  }
  const v = ask("how to measure voltage");
  const alert = follow(v, "app alert");
  assert.equal(alert.kind, "clarify");
  assert.equal(choose(alert, "Another message").guide, undefined);
  assert.equal(
    follow(alert, "No excessive voltage difference between cells").guide,
    undefined,
  );
  assert.equal(
    follow(
      alert,
      "There is a voltage alert and excessive vibration among cells",
    ).guide,
    undefined,
  );
  warningOnly(
    follow(alert, "Excessive voltage difference between cells"),
    cell,
  );
});

test("an electrical shock takes precedence over meter requests and stays active on follow-up", () => {
  const v = follow(ask("motor overheating"), "how to measure voltage");
  for (const risk of [
    choose(v, "Possible electric shock"),
    follow(v, "the housing shocked me"),
    ask("electric shock, how to measure battery voltage?"),
  ]) {
    assert.equal(risk.kind, "contact");
    warningOnly(risk, shock);
    const followUp = follow(risk, "use a multimeter");
    assert.equal(followUp.kind, "contact");
    warningOnly(followUp, shock);
  }
});

test("urgent hazards, unsafe retesting and requests for a human never enter routine clarification", () => {
  const hot = ask("motor overheating");
  for (const query of [
    "battery overheating",
    "smoke from a hot motor",
    "motor overheating and moving on its own",
    "the motor is too hot, robot running away",
    "I cannot stop it, how to measure voltage?",
    "sparks while checking voltage",
    "the battery is swollen",
    "battery short circuit",
    "how to measure voltage on a leaking battery?",
    "the battery is damaged, how to measure the voltage?",
    "how to disable safety and check the voltage?",
  ]) {
    const result = ask(query);
    assert.equal(result.kind, "contact", query);
    assert.equal(result.guide, undefined, query);
    assert.ok(!result.options?.length);
  }
  for (const query of [
    "Can I restart it?",
    "Can I keep using it?",
    "I need technical support",
    "The motor is overheating and I need a technician",
  ]) {
    const result = follow(hot, query);
    assert.equal(result.kind, "contact", query);
    assert.ok(!result.guide?.steps.length);
  }
});

test("triage rechecks product, visibility, warning and revision on every turn", () => {
  const first = ask("motor overheating");
  for (const replacement of [
    { ...motor, products: ["h2"] },
    { ...motor, warning: undefined },
    { ...motor, status: "withdrawn" as const },
    { ...motor, status: "draft" as const },
    { ...motor, visibility: "internal" as const },
  ]) {
    const result = run({ text: "Body joint", context: first.context }, [
      replacement,
    ]);
    assert.equal(result.kind, "contact");
    assert.equal(result.guide, undefined);
  }
  const updated = { ...motor, version: 5, warning: "Revised notice." };
  const current = run({ text: "Body joint", context: first.context }, [
    updated,
  ]);
  warningOnly(current, updated);
  assert.equal(current.context.version, 5);
  assert.doesNotMatch(JSON.stringify(current), /trigger any movement/);
  const changed = {
    ...motor,
    mode: "steps" as const,
    steps: [
      { title: "UNSAFE_STEP", body: "UNSAFE_STEP" },
      { title: "UNSAFE_STEP_2", body: "UNSAFE_STEP_2" },
    ],
  };
  const card = run({ text: "motor overheating", product: "g1" }, [changed]);
  assert.doesNotMatch(JSON.stringify(card), /UNSAFE_STEP/);
  for (const action of ["help", "next"] as const) {
    const more = run({ text: action, action, context: card.context }, [
      changed,
    ]);
    assert.doesNotMatch(JSON.stringify(more), /UNSAFE_STEP/);
    assert.ok(!more.guide?.steps.length);
  }
});

test("emergency conditions persist across the same case, including after a support request", () => {
  const first = ask("motor overheating");
  for (const problem of [
    "abnormal movement, how to measure voltage?",
    "I see sparks and smoke",
    "dangerous movement and voltage test",
  ]) {
    const urgent = follow(first, problem);
    assert.equal(urgent.kind, "contact");
    assert.equal(urgent.context.triage?.phase, "urgent");
    const again = follow(follow(urgent, "contact support"), charger.title);
    assert.equal(again.kind, "contact");
    assert.equal(again.guide, undefined);
    assert.equal(again.context.triage?.phase, "urgent");
  }
});
test("an ordinary closed measurement inquiry allows another topic", () => {
  const result = follow(
    choose(ask("how to measure voltage"), "Use a meter"),
    "motor",
  );
  assert.equal(result.kind, "contact");
  assert.equal(result.context.triage, undefined);
  assert.match(result.caseSummary || "", /Motor or joint/);
  assert.equal(follow(result, charger.title).guide?.id, charger.id);
});

test("G1 joint alerts use prior observations and separate possible data faults from heat", () => {
  const first = ask("motor overheating");
  const body = choose(first, "Body joint");
  const atStart = choose(body, "At startup");
  const inUse = choose(body, "After activity");
  for (const turn of [first, body, atStart, inUse]) {
    assert.equal(turn.kind, "clarify");
    assert.doesNotMatch(turn.message, /contact|support/i);
    warningOnly(turn, motor);
  }
  assert.match(body.message, /motor number.*winding.*MOS/i);
  assert.match(atStart.message, /startup.*Body Info/i);
  assert.match(inUse.message, /position.*load.*Body Info/i);
  assert.deepEqual(
    atStart.options?.map((o) => o.label),
    ["High reading", "Normal reading", "No reading"],
  );
  const normal = choose(atStart, "Normal reading", false);
  const high = choose(inUse, "High reading");
  const missing = choose(atStart, "No reading");
  assert.match(normal.message, /possible motor data fault/i);
  assert.match(high.message, /housing and winding/i);
  assert.match(missing.message, /cannot distinguish/i);
  assert.doesNotMatch(
    follow(atStart, "not a normal reading").message,
    /possible motor data fault/i,
  );
  for (const result of [normal, high, missing]) {
    warningOnly(result, motor);
    assert.equal(result.kind, "contact");
    assert.doesNotMatch(
      result.message,
      /calibrat|restart|reboot|replace|touch|°|test the/i,
    );
    assert.match(result.message, /out of operation/i);
  }
  assert.equal(
    follow(atStart, "there is smoke").context.triage?.phase,
    "urgent",
  );
  assert.equal(follow(atStart, "can I restart it?").kind, "contact");
  assert.equal(
    follow(atStart, "how to measure voltage").context.triage?.phase,
    "voltage",
  );
});
test("G1 hand questions use the finger diagram and never substitute body advice", () => {
  const hand = choose(ask("motor overheating"), "Dex3 finger");
  assert.match(hand.message, /finger.*left or right/i);
  const startup = choose(hand, "At startup");
  const use = choose(hand, "After activity");
  assert.notEqual(startup.message, use.message);
  for (const r of [startup, use]) {
    warningOnly(r, finger);
    assert.match(r.message, /load/i);
    assert.doesNotMatch(
      r.message,
      /body info|run the|restart|replace|contact|support/i,
    );
  }
  const withdrawn = run(
    {
      text: "Dex3 finger",
      product: "g1",
      context: ask("motor overheating").context,
    },
    [motor],
  );
  assert.equal(withdrawn.kind, "contact");
  assert.equal(withdrawn.guide, undefined);
  const h2 = follow(ask("H2 motor overheating", "h2"), "at startup");
  assert.doesNotMatch(h2.message, /G1|Body Info|data fault/i);
});
