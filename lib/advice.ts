import type { Guide, Product, Reply, Turn } from "./types";
const locationID = "sop-g1-3-1";
const clickID = "sop-g1-3-3-1-1";
const blockID = "sop-g1-3-3-2-1";
const maintenanceID = "sop-g1-1-3-1";
const paths = [locationID, clickID, blockID];

// Reference only. A drawing is evidence of a location, never evidence
// that the part needs replacement. Every route resolves live revisions.
export function componentAdvice(
  turn: Turn,
  query: string,
  product: string | undefined,
  models: Product[],
  pool: Guide[],
  project: (g: Guide) => Guide,
): Reply | undefined {
  if (turn.action && turn.action !== "choose") return;
  const ctx = turn.context;
  if (ctx?.triage) return;
  const follow =
    !!ctx?.guideId &&
    paths.includes(ctx.guideId) &&
    ctx.product === product &&
    pool.some((g) => g.id === ctx.guideId && g.version === ctx.version);
  const waist = /\b(?:waist|torso|hip|waistline)\b/.test(query);
  const component =
    /\b(motors?|actuators?|joints?|limit block|stop block|yaw stop|replacement|replace|yaw|click\w*|noise|kit)\b/.test(
      query,
    );
  const motor =
    query.match(/\b(?:motor|joint)(?: no| number| id)? (\d{1,2})\b/) ||
    (follow && query.match(/^(\d{1,2})$/));
  const motorID = motor ? Number(motor[1]) : undefined;
  if (
    /\b(?:error code|fault code|low voltage|timeout|timed out|overcurrent|batter\w*|disconnect\w*|temperature|voltage|shocks?|alarm code|unlock\w*|firmware|urdf|enable|program\w*)\b/.test(
      query,
    )
  )
    return;
  if (!(
    (waist && component) ||
    (motor &&
      /\b(?:location|locate|which|where|map|replace|position)\b/.test(query)) ||
    (follow &&
      (motor ||
        /\b(?:click\w*|noise|where|limit block|stop block|yaw stop|motor map|replace it|replacement|waist)\b/.test(
          query,
        )))
  ))
    return;
  if (!product && models.some((m) => m.id === "g1"))
    return {
      kind: "clarify",
      message:
        "Which robot is this? Motor numbers and assemblies vary by model.",
      options: models.map((m) => ({ label: m.name, value: "product:" + m.id })),
      context: { question: query.slice(0, 500), clarification: 1 },
    };
  if (product !== "g1") return;
  const scoped = (id: string) =>
    pool.find(
      (g) => g.id === id && g.products.includes(product) && !g.reference,
    );
  const map = scoped(locationID),
    click = scoped(clickID),
    block = scoped(blockID),
    service = scoped(maintenanceID);
  const hip = /\bhip\b/.test(query) && !/\b(?:waist|torso)\b/.test(query);
  const hipNoise = hip && /\b(?:click\w*|noise)\b/.test(query);
  const issue =
    hip || motor
      ? undefined
      : /\b(?:click\w*|noise)\b/.test(query)
        ? click
        : /\b(?:limit block|stop block|yaw stop)\b/.test(query)
          ? block
          : undefined;
  const options = (choices: [Guide | undefined, string][]) =>
    choices.filter(([g]) => !!g).map(([, label]) => ({ label, value: label }));
  if (issue) {
    return {
      kind: "answer",
      guide: project(issue),
      message: issue.summary,
      context: { product, guideId: issue.id, version: issue.version },
      caseSummary: "G1 · " + issue.title,
      options: options([
        [map, "Waist motor map"],
        [
          issue === block ? click : block,
          issue === block ? "Waist clicking" : "WAIST_YAW limit block",
        ],
      ]),
    };
  }
  if (!map || !map.warning || map.mode !== "steps") return;
  const index = map.steps.findIndex((s) => /waist/i.test(s.title));
  if (index < 0) return;
  const focus = map.steps[index];
  const replacing = /\b(replac\w*|chang\w*|swap\w*|install\w*)\b/.test(query);
  const numberText = motorID !== undefined ? "Motor " + motorID + " " : "";
  // Read IDs from the current released legend. Never guess the component from the diagram labels.
  const match =
    motorID === undefined
      ? undefined
      : map.steps.find(
          (s) =>
            /motors?\b/i.test(s.body) &&
            new RegExp("\\b" + motorID + "\\b").test(
              s.body.replace(/\(\d+\)|Fig\.\s*[\d.]+/gi, ""),
            ),
        );
  if (motor && !match) return;
  const step = match || focus;
  const context = {
    product,
    guideId: map.id,
    version: map.version,
    step: map.steps.indexOf(step),
  };
  const related = [click, block, service]
    .filter((g): g is Guide => !!g)
    .map(project);
  const explanation = replacing
    ? "The diagram identifies the assembly. It does not establish that a motor needs replacement. " +
      (service?.warning || "A verified removal procedure isn’t available here.")
    : "";
  const opts = options([
    [click, "Waist clicking"],
    [block, "WAIST_YAW limit block"],
  ]);
  return {
    kind: "answer",
    message: [
      step.body,
      explanation,
      hipNoise
        ? "The hip and waist are separate assemblies. Is the sound from the waist, or do you have the hip motor number from the app? Use only what you already observed."
        : step === focus
          ? "Which symptom or motor number did you observe?"
          : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    guide: project(map),
    context,
    focusStep: context.step,
    related: hip ? [] : related,
    caseSummary:
      "G1 · " +
      (numberText || step.title) +
      (replacing ? " · Replacement inquiry" : " · Component identification"),
    options: hipNoise
      ? options([[click, "Waist clicking"]])
      : step === focus && !hip
        ? opts
        : undefined,
  };
}
