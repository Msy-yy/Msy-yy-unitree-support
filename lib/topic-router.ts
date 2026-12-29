import type { Guide, Reply, Turn } from "./types";
import { hasVocabulary, topicRank } from "./topic-search";
import { hazard } from "./triage";

const specificCode =
  /\b(?:error|fault|code|alarm|warning|err)\s+(?:code\s+|is\s+)?(?:[a-z]+\s*)?\d+\b/;
const urgent =
  /\b(?:fire|flames?|smok\w*|sparks?|electrocut\w*|electric(?:al)? shock|leaking current|leakage|tingl\w*|shocked|explos\w*|short circuit|swoll\w*|swelling|injur\w*|out of control|uncontrolled|unexpected movement|emergency stop|fell over|caught fire|won t stop|cant stop|burning|burnt|leaking battery)\b/;
const forbidden =
  /\b(?:bypass|disable safety|ignore (?:the )?(?:warning|alarm)|override|defeat|force (?:the )?motor)\b/;
const commercial =
  /\b(?:invoice|repair (?:price|cost|fee|quote|charge|time|service|payment|progress|request|order|duration|tracking)|shipping|quotation|estimate|warranty|pay|payment|carrier|factory repair|free repair|repair in china|cost|coverage)\b/;

export const topicChoice = (g: Guide) => "topic:" + g.id + ":" + g.version;
type Decide = (g: Guide) => Reply;
type Ask = (
  message: string,
  options: Reply["options"],
  product?: string,
) => Reply;

// A selection is only valid inside its current query's result set and
// released revision. No client-provided transcript, rank or guide is trusted.
export function routeTopic(
  turn: Turn,
  text: string,
  product: string | undefined,
  pool: Guide[],
  risk: boolean,
  answer: Decide,
  ask: Ask,
): Reply | undefined {
  const selection =
    turn.action === "choose" && turn.choice?.startsWith("topic:")
      ? turn.choice
      : "";
  if (!text || turn.context?.triage || forbidden.test(text)) return;
  if (turn.action && !selection && !turn.choice?.startsWith("product:")) return;
  if (
    !selection &&
    /^(?:yes|no|help|next|repeat|solved|fixed|resolved|done|more details|still unresolved|still not working|not working|unknown|what next|continue|what should i check)$/.test(
      text,
    )
  )
    return;
  if (!pool.some(hasVocabulary)) return;
  // The numeric/code resolver and its no-substitution rule take precedence.
  const comparison =
    /\b(?:gom|go m8010)\b/.test(text) &&
    /\b(?:motor|actuator)s?\b/.test(text) &&
    /\b(?:fault|code|error) (?:1|4|6)\b/.test(text) &&
    !/\d/.test(
      text
        .replace(/\ba1\b/g, "")
        .replace(/\b(?:fault|code|error) (?:1|4|6)\b/, ""),
    );
  const mapError =
    /\b3202\b/.test(text) &&
    /\b(?:map|keydemo|slam)\b/.test(text) &&
    !/\d/.test(text.replace(/\b3202\b/, ""));
  const sdk = /\bsdk2?\b/.test(text);
  const sdkNumber = /\b(?:3102|3104|3203)\b/.test(text);
  if (
    !comparison &&
    !mapError &&
    !sdkNumber &&
    (specificCode.test(text) ||
      /\b(?:code|alarm|warning|error|fault|err)\s+(?:is )?[a-z]{1,5}\s*\d+|\b(?:err|xq|zz|e|xyz|rev|abc)\s?\d{2,}\b|^\d+$/.test(
        text,
      ))
  )
    return;
  if (
    sdkNumber &&
    (/\b(?:slam|battery|motor|wifi|network code)\b/.test(text) ||
      /\b(?:[a-z]+ ?\d{4,}|\d{3,})\b/.test(
        text.replace(/\b(?:3102|3104|3203)\b/, ""),
      ))
  )
    return;
  const eligible = comparison
    ? pool.filter(
        (g) =>
          g.products.includes("gom80106") && g.products.includes("a1motor"),
      )
    : mapError
      ? pool.filter(
          (g) => g.products.includes("go2") && /\b3202\b/.test(g.title),
        )
      : pool;
  // OTA alone is not a firmware release number. Preserve preflight intent.
  const phrase =
    /\b(?:before|prepare|ready|prerequisites)\b/.test(text) &&
    /\bota\b/.test(text)
      ? text + " readiness"
      : text;
  const ranked = topicRank(phrase, eligible).filter(({ g }) => {
    const title = g.title.toLowerCase();
    // Multiple accounts on a single robot and a single account on multiple
    // phones have different ownership restrictions.
    if (
      /\b(?:two|2|multiple|several|different) accounts\b/.test(text) &&
      /\bmultiple phones\b/.test(title)
    )
      return false;
    if (
      /\b(?:overheat\w*|overtemp\w*|hot|heat)\b/.test(text) &&
      /\b(?:finger\w*|thumb|dex ?3|hand)\b/.test(text) !==
        /\b(?:finger\w*|thumb|dex ?3|hand)\b/.test(title)
    )
      return false;
    if (
      (/\bbrainco\b/.test(text) && /\bdex3\b/.test(title)) ||
      (/\bdex ?3\b/.test(text) && /\bbrainco\b/.test(title))
    )
      return false;
    if (
      /\b(?:password|credentials|login)\b/.test(text) &&
      !/\b(?:sign.in|password|access|login|log in|credential\w*|account)\b/i.test(
        title,
      )
    )
      return false;
    return true;
  });
  const top = ranked[0];
  if (!top) return;
  const details = top.words;
  // A number from an unidentified label must not be reduced to a text match.
  if (
    details.some(
      (w) =>
        /^(?:[a-z]{1,20}\d{2,}\w*|\d{3,})$/.test(w) &&
        !ranked.slice(0, 4).some((r) => r.hit.includes(w)),
    )
  )
    return;
  const diff = top.score - (ranked[1]?.score || 0);
  const confidence =
    !!product &&
    top.score >= 0.54 &&
    top.anchors >= 2 &&
    diff >= (top.anchors >= 3 ? 0.18 : 0.255) &&
    (!sdkNumber || sdk) &&
    top.g.reference !== "empty";
  const informative =
    (top.anchors > 0 && top.score >= 0.18) ||
    (top.hit.length >= 2 && top.score >= 0.25) ||
    (top.words.length === 1 && top.hit.length && ranked.length <= 2);
  if (!informative) return;
  const candidates = ranked
    .filter(
      (r, i) =>
        r.score >= Math.max(0.14, top.score * 0.42) &&
        (i === 0 || r.anchors + r.hit.length >= 2),
    )
    .slice(0, 4);
  if (!candidates.length) return;
  const selected = selection
    ? candidates.find((r) => topicChoice(r.g) === selection)
    : undefined;
  if (selection && !selected) return;
  // Mentioning an emergency-stop accessory in a compatibility or planning
  // question is different from a report that the stop failed.
  const planning =
    /\b(?:fits?|compatibility|release notes|version history|debugging|development sessions|control tests|installation|mounting)\b/.test(
      text,
    ) &&
    /\bemergency (?:stop|controls?)\b/.test(text) &&
    !hazard(text.replace(/\bemergency (?:stop|controls?)\b/g, "")) &&
    !/\b(?:injur\w*|not|moving|fails?|failure|doesnt|no effect|wont|cant|stuck|broken|malfunction|unresponsive|unsafe)\b/.test(
      text,
    );
  const diskRecovery =
    /\b(?:system disk|system image)\b/.test(text) &&
    /\brecovery\b/.test(text) &&
    !hazard(text.replace(/\bdamaged?\b/g, ""));
  const serviceQuestion =
    /\b(?:service|warranty|coverage)\b/.test(text) &&
    /\b(?:casing|enclosure|housing)\b/.test(text) &&
    !hazard(text.replace(/\bdamaged?\b/g, ""));
  const isUrgent =
    !serviceQuestion &&
    !diskRecovery &&
    !planning &&
    (urgent.test(text) || hazard(text));
  const readonly =
    risk &&
    (!commercial.test(text) ||
      !/(?:warranty|invoice|shipping|repair (?:cost|fee|price)|repair order|payment)/i.test(
        (selected || top).g.title,
      ));
  if (!selected && !confidence && !isUrgent) {
    if (
      !product &&
      !selection &&
      details.length <= 2 &&
      /\b(?:battery|joint|camera|screen|head|leg|motor|servo|temperature|lidar|controller|dex3)\b/.test(
        text,
      )
    )
      return;
    if ((turn.context?.clarification || 0) >= 3 && !turn.choice) return;
    return ask(
      candidates.length === 1
        ? "Does this match what you’re asking about?"
        : "Which of these best describes your situation?",
      candidates.map((r) => ({ label: r.g.title, value: topicChoice(r.g) })),
      product,
    );
  }
  const g = (selected || top).g;
  if (
    isUrgent &&
    !confidence &&
    !selected &&
    !(top.anchors >= 2 && top.score >= 0.42 && diff >= 0.1)
  )
    return;
  if (isUrgent) {
    const source = [g.title, g.summary, g.warning].join(" ").toLowerCase();
    // Avoid attaching a related repair or product description to an emergency.
    if (
      g.steps.length ||
      g.reference === "empty" ||
      (/\bburnt\b/.test(text) && !/\bburnt\b/.test(source)) ||
      /\b(?:smok\w*|fire|flame\w*|spark\w*|burn(?:ing|s|ed)?|swoll\w*|injur\w*|leaking|explos\w*|short circuit|uncontrolled|running away|out of control|(?:moving|moves|walking|running) (?:on its own|by itself)|cannot stop|wont stop|cant stop|fell over|unexpectedly moved)\b/.test(
        text,
      ) ||
      !(
        hazard(source) ||
        /\b(?:damaged|damage|reverses unexpectedly|stop operation)\b/.test(
          source,
        )
      )
    )
      return;
  }
  const out = answer(g);
  if (readonly || isUrgent) {
    if (g.steps.length) return;
    out.related = [];
    if (isUrgent) {
      out.kind = "contact";
      out.reason = "Safety concern";
      out.escalated = true;
      out.context.triage = { phase: "urgent" };
      out.message = "Keep clear and do not reproduce the fault. " + g.summary;
    }
  }
  if (g.reference === "empty") {
    out.kind = "clarify";
    out.reason = "Missing instructions";
    out.related = [];
  }
  return out;
}
