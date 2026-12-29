import type { Guide, Reply } from "./types";

// A row in a decision table is an alternative, not an instruction to
// execute after the row above. Resolve the published row again on each turn.
// Ordering is specific to the reviewed revision. An edit invalidates it.
type Branch = {
  version: number;
  patterns: RegExp[];
  prompt: string;
  initial?: number;
  labels?: string[];
};
const ownership: Branch = {
  version: 5,
  prompt: "Is this a shared robot or a transfer of ownership?",
  patterns: [
    /\b(?:share\w*|team|borrowing)\b/,
    /\b(?:previous owner|secondhand|second hand|transfer|change of ownership|bought used|unbind)\b/,
  ],
};
const feedback: Branch = {
  version: 4,
  prompt: "Do the displayed inputs match the controller at rest?",
  patterns: [
    /\bstatus page\b/,
    /\b(?:wrong|incorrect|mismatch|centered|centred|not accurate|doesnt match)\b/,
    /\b(?:correct|accurate|matches|binding|bound id)\b/,
  ],
  labels: ["Check the display", "Inputs do not match", "Inputs match"],
  initial: 0,
};
const cases: Record<string, Branch> = {
  "sop-a2-4-1-2-1": {
    version: 3,
    prompt: "Which light pattern did you see on the charging pad?",
    patterns: [
      /\b(?:back to green|green (?:to )?red|returns? to green|changed to red)\b/,
      /\b(?:stays?|remains?|solid|steady|constant|always|unchanged) green\b/,
      /\b(?:distributor|arrange service)\b/,
    ],
  },
  "sop-r1-5-1-4-1": {
    version: 4,
    prompt: "Is a marking already visible on the thumb?",
    patterns: [
      /\b(?:l214|r214|marked|engraved)\b/,
      /\b(?:missing|unmarked|no marking|no engraving|unreadable)\b/,
    ],
    initial: 0,
  },
  "sop-g1-3-5-1-1": {
    version: 5,
    prompt: "Which indicator pattern or startup message did you see?",
    patterns: [
      /\b(?:one red|single red|led ?[234])\b/,
      /\b(?:all (?:four|4)|four lights|firmware update)\b/,
      /\bwhite\b.*\b(?:off|dark|darkness|disappear\w*|out|extinguished)\b/,
      /\b(?:startup|boot) (?:alarm|error|alert|check error)\b|\bbattery error after startup\b/,
    ],
  },
  "sop-g1-6-1": {
    version: 3,
    prompt: "Which component are you checking for compatibility?",
    patterns: [
      /\b(?:wrist|clamp|4010|5010)\b/,
      /\b(?:hip|lower leg|connecting rod)\b/,
      /\b(?:battery|bay|pack)\b/,
      /\b(?:controller|receiver|firmware|pairing)\b/,
    ],
  },
  "sop-a2-5-1-1": {
    version: 3,
    prompt: "Which hardware change matters to your installation?",
    patterns: [
      /\b(?:enclosure|seal\w*|weather|water\w*)\b/,
      /\b(?:charg\w*|power board|contact)\b/,
      /\b(?:mount\w*|bracket|antenna|raised cover)\b/,
    ],
  },
  "sop-g1-2-7-2": {
    version: 4,
    prompt: "Did the alert mention startup or a command timeout?",
    patterns: [
      /\b(?:soft start|startup|low voltage|undervoltage)\b/,
      /\b(?:time ?out|timed out)\b/,
    ],
  },
  "sop-r1-4-5-3-1": {
    version: 4,
    prompt: "Which pattern best matches what you already observed?",
    patterns: [
      /\b(?:uneven|asymmetric\w*|single joint|one crooked joint|waist|stance|joint)\b/,
      /\b(?:imu|whole body|entire body|body lean|lean|uniform)\b/,
      /\b(?:drift\w*|turning|stride\w*|direction|speed)\b/,
    ],
  },
  "sop-a2-4-2-1-1": {
    version: 4,
    prompt:
      "Was this the first use of a new battery, or was it flashing during normal use?",
    patterns: [
      /\b(?:new battery|brand new|first use|first startup|arrival|transport mode)\b/,
      /\b(?:normal use|blinking|flashing|during operation|previously used)\b/,
    ],
  },
  "sop-h2-4-6-1-1": {
    ...feedback,
    labels: [...feedback.labels!, "Three beeps while pairing"],
    patterns: [...feedback.patterns, /\b(?:three beeps|r3 pairing)\b/],
  },
  "sop-a2-4-6-2-1": feedback,
  "sop-r1-4-6-2-1": feedback,
  "sop-g1-4-6-2-1": {
    ...feedback,
    labels: ["Check the display", "Inputs match", "Three beeps while pairing"],
    patterns: [
      feedback.patterns[1],
      feedback.patterns[2],
      /\b(?:three beeps|r3 pairing)\b/,
    ],
  },
  "sop-a2-2-2-1": ownership,
  "sop-r1-2-2-1": ownership,
  "sop-r1-4-2-2-1": {
    version: 4,
    initial: 0,
    prompt: "Have you confirmed that the numerical distances are valid?",
    labels: ["Check numerical readings", "Valid distances confirmed"],
    patterns: [
      /\b(?:zero|invalid|unknown|missing)\b/,
      /\b(?:valid distances|valid readings|i get distance values|rendering)\b/,
    ],
  },
};
export function decision(g: Guide) {
  if (!Object.hasOwn(cases, g.id) || g.reference || g.mode !== "steps") return;
  const b = cases[g.id];
  if (b.version === g.version && g.steps.length === b.patterns.length) return b;
}
export function rowFor(g: Guide, text: string) {
  const b = decision(g);
  if (!b) return;
  // Negative clauses must never trigger the excluded operation.
  const evidence = text.split(/\b(?:rather than|instead of)\b/)[0];
  if (/\b(?:not|never|isnt|wasnt|is not|no longer)\b/.test(evidence)) return;
  const hits = b.patterns.flatMap((pattern, i) =>
    pattern.test(evidence) ? [i] : [],
  );
  if (
    g.id === "sop-a2-4-2-1-1" &&
    hits[0] === 0 &&
    /\b(?:used|protection|alarm|fault|flash\w*|blink\w*)\b/.test(evidence)
  )
    return;
  return hits.length === 1
    ? hits[0]
    : hits.length === 0
      ? b.initial
      : undefined;
}
export function explainRow(out: Reply, index?: number) {
  const g = out.guide;
  const b = g && decision(g);
  if (!b || !g) return out;
  out.kind = index === undefined ? "clarify" : "answer";
  out.focusStep = index;
  out.context.step = index;
  out.message = [
    g.summary,
    index === undefined ? "" : g.steps[index].body,
    index === undefined || index === b.initial ? b.prompt : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  out.options = g.steps.map((step, i) => ({
    label: b.labels?.[i] || step.title,
    value: "row:" + i,
  }));
  return out;
}
