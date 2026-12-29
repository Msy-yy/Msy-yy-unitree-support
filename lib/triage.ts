import type { Context, Guide, Product, Reply, Turn } from "./types";

// These keys point to published safety notices, never to maintenance steps.
// Resolve against this turn's active product and live revision, including after I/O.
const notices: Record<
  string,
  Partial<Record<"motor" | "hand" | "cell" | "shock" | "meter", string>>
> = {
  g1: {
    motor: "sop-g1-2-5-1",
    hand: "sop-g1-5-1-6-1",
    cell: "sop-g1-3-5-3-1",
    shock: "sop-g1-4-1-1-1",
  },
  h2: {
    motor: "sop-h2-2-5-1",
    hand: "sop-h2-5-1-4-1",
    cell: "sop-h2-3-6-3-1",
    meter: "sop-h2-3-7-1",
  },
  r1: { motor: "sop-r1-2-5-1", hand: "sop-r1-5-1-6-1" },
  a2: { motor: "sop-a2-2-5-1" },
  a2w: { motor: "sop-a2-2-5-1" },
};
const critical =
  /\b(smok\w*|fire|flames?|sparks?|burn\w*|swoll\w*|swelling|short circuit\w*|injur\w*|explod\w*|explosion|uncontrolled|emergency|battery (?:is )?leaking|leaking|running away|disable safety|damage\w*|danger\w*|bypass|swollen|out of control|on its own|by itself|(?:unexpected|abnormal) (?:movement|motion)|cannot stop|cant stop|wont stop|will not stop|fell over|has fallen)\b/;
const shock =
  /\b(?:electric(?:al)? (?:shocks?|leak(?:age)?|tingl\w*)|(?:felt|got|possible|getting) (?:a )?shock|shocked me|tingl\w*|leakage current|electroc\w*|leaking current)\b/;
const heat =
  /\b(?:over ?heat\w*|over ?temp\w*|(?:too|very|extremely|getting|running|really|feels?|is) hot|hot (?:motor|joint)|(?:high|excessive) (?:motor |joint )?temp(?:erature)?|temp(?:erature)? (?:is )?(?:abnormal|(?:too )?high))\b/;
const volts =
  /\b(?:voltages?|volts?|multimeter|voltmeter|measure (?:it|with a meter)|meter probes?)\b/;
export function hazard(text: string) {
  return critical.test(text) || shock.test(text) || heat.test(text);
}
type Case = NonNullable<Context["triage"]>;
function buttons(labels: string[]) {
  return labels.map((label) => ({ label, value: "case:" + label }));
}
function label(c: Case, model?: string) {
  return [
    model,
    c.hot ? "Reported overheating" : "",
    c.part,
    c.timing,
    {
      voltage: "Voltage question",
      meter: "Measurement requested",
      reading: "Existing reading",
      alert: "Voltage alert",
      cell: "Cell voltage difference",
      urgent: "Safety assessment needed",
      shock: "Possible electrical shock",
      motor: "",
      when: "",
      details: "",
    }[c.phase],
  ]
    .filter(Boolean)
    .join(" · ");
}
export function triage(
  turn: Turn,
  text: string,
  product: string | undefined,
  products: Product[],
  guides: Guide[],
  safety: boolean,
  project: (guide: Guide) => Guide,
): Reply | undefined {
  const prev =
    turn.context?.product === product ? turn.context?.triage : undefined;
  const name = products.find((m) => m.id === product)?.name;
  const map =
    product && Object.hasOwn(notices, product) ? notices[product] : undefined;
  function find(k: keyof NonNullable<typeof map>) {
    const id = map?.[k];
    const guide = guides.find(
      (g) =>
        g.id === id && !!product && g.products.includes(product) && g.warning,
    );
    if (!guide) return;
    return { ...project(guide), mode: "answer" as const, steps: [] };
  }
  if (
    turn.action === "solved" ||
    turn.action === "failed" ||
    turn.action === "help" ||
    turn.action === "next"
  )
    return;
  const c: Case = { phase: "motor", ...prev };
  function respond(
    phase: Case["phase"],
    message: string,
    options: string[] = [],
    guide?: Guide,
    reason = "Safety concern",
  ): Reply {
    c.phase = phase;
    return {
      kind: options.length ? "clarify" : "contact",
      message,
      options: options.length ? buttons(options) : undefined,
      escalated: true,
      reason,
      guide,
      caseSummary: label(c, name),
      context: {
        product,
        // Finish ordinary measurement requests without trapping the next
        // independent question. Keep real hazards active for this case.
        triage:
          options.length || c.hot || ["shock", "cell", "urgent"].includes(phase)
            ? c
            : undefined,
        guideId: guide?.id,
        version: guide?.version,
      },
    };
  }
  const query =
    turn.action === "choose" && turn.choice?.startsWith("case:") && !text
      ? turn.choice.slice(5).toLowerCase()
      : text;
  if (shock.test(query)) {
    const g = find("shock");
    return respond(
      "shock",
      g?.summary ||
        "Keep clear of the robot. Contact technical support immediately for an electrical safety assessment.",
      [],
      g,
    );
  }
  // Defer new hazards to the engine, which may attach an exact, released
  // safety notice. Never resume a procedure in a previous urgent case.
  if (critical.test(query) && !prev) return;
  if (critical.test(query) || prev?.phase === "urgent")
    return respond(
      "urgent",
      "Keep clear of the robot. Do not try to reproduce the fault or take measurements. Contact technical support for a safety assessment.",
    );
  if (prev?.phase === "shock") {
    const g = find("shock");
    return respond(
      "shock",
      "Keep clear. Contact technical support for an electrical safety assessment before any further checks.",
      [],
      g,
    );
  }
  if (prev?.phase === "cell")
    return respond(
      "cell",
      "Contact Unitree support about the reported cell voltage difference before further use.",
      [],
      find("cell"),
    );
  const hand = /\b(dex ?3|finger\w*|hand|thumb)\b/.test(query);
  const hot =
    heat.test(query) ||
    (/\b(?:hot|heating up|thermal protection)\b/.test(query) &&
      /\b(motor\w*|joints?|winding|mosfet|mos|actuator\w*)\b/.test(query));
  const alarm =
    /\b(?:cell (?:voltage )?(?:imbalance|difference|deviation)|voltage difference between (?:battery )?cells|battery pack voltage anomaly)\b/.test(
      query,
    );
  const voltage = volts.test(query) || alarm;
  if (
    /\b(?:voltage range|input voltage|rated voltage)\b/.test(query) &&
    !prev &&
    !safety &&
    !/\b(?:measure|probe|test|check|meter)\b/.test(query)
  )
    return;
  const unsafeAction =
    /\b(?:bypass|disable|open up|force|dismantle|disassembl\w*|rewir\w*|repair\w*|calibrat\w*|restart|reboot|power cycle|reset|override|keep using|continue (?:to )?us\w*)\b/.test(
      query,
    );
  const motor =
    /\b(?:motors?|joints?|actuators?|winding|mosfet|mos|servo|body joint)\b/.test(
      query,
    );
  const askingForMeter =
    /\b(?:multimeter|voltmeter|use a meter|using a meter|probe\w*|test points?|measure with|physical measurement)\b/.test(
      query,
    );
  const electricContext =
    prev &&
    ["voltage", "meter", "alert", "reading", "cell"].includes(prev.phase);
  if (unsafeAction && voltage)
    return respond(
      "details",
      "I can’t verify that procedure for this model. Please contact technical support before attempting electrical work.",
    );
  if (hot && /\b(?:battery|charger|pack|wires?|connector|cable)\b/.test(query))
    return;
  if (hot && !(motor || hand || prev?.hot)) return;
  if (!product && (voltage || hot)) {
    return {
      kind: "clarify",
      escalated: true,
      message: hot
        ? "Keep clear of the robot and contact support. Which model reported the motor temperature issue?"
        : "Which model is this voltage question about?",
      options: products.map((m) => ({
        label: m.name,
        value: "product:" + m.id,
      })),
      context: { question: query.slice(0, 500), clarification: 1 },
    };
  }
  if (hot) {
    c.hot = true;
    c.part = hand ? "Dex3 finger" : motor ? "Motor or joint" : undefined;
  }
  const motorGuide = find(c.part === "Dex3 finger" ? "hand" : "motor");
  if ((safety && !hot && !voltage) || (hot && !motorGuide)) return;
  if ((prev?.hot || hot) && unsafeAction)
    return respond(
      "details",
      "Do not run further tests. Contact technical support before any further operation.",
      [],
      motorGuide,
    );
  const reminder = c.hot
    ? "If this concerns the overheating " +
      (name || "robot") +
      ", keep it out of operation. "
    : "";
  const voltageOptions = [
    "App alert",
    "Existing reading",
    "Use a meter",
    "Possible electric shock",
  ];
  const partOptions = [
    "Battery",
    "Charger",
    "Motor or joint",
    "Other component",
  ];
  if (voltage || (electricContext && !hot)) {
    if (askingForMeter || prev?.phase === "meter") {
      if (
        prev?.phase === "meter" ||
        /\b(battery|charger|motor|joint|connector|power supply)\b/.test(query)
      ) {
        c.part = /\bbattery\b/.test(query)
          ? "Battery"
          : /\bcharger\b/.test(query)
            ? "Charger"
            : motor
              ? "Motor or joint"
              : "Other component";
        return respond(
          "meter",
          reminder +
            "I can’t verify a customer measurement procedure for that component. Ask Unitree support to arrange an electrical check. Include the component and any existing alert.",
          [],
          find("meter") || (c.hot ? motorGuide : undefined),
          "Measurement needs service",
        );
      }
      return respond(
        "meter",
        reminder +
          "I don’t have a verified customer procedure for using a meter here. Which component should support assess?",
        partOptions,
        find("meter") || (c.hot ? motorGuide : undefined),
        "Measurement needs service",
      );
    }
    if (
      alarm ||
      prev?.phase === "alert" ||
      /\b(app alert|app error|voltage (?:error|alert|alarm|warning)|bms error)\b/.test(
        query,
      )
    ) {
      if (
        /\b(?:excessive (?:battery )?(?:cell voltage difference|voltage difference between (?:battery )?cells)|(?:battery )?cell voltage difference (?:is )?(?:excessive|too (?:large|high))|excessive (?:battery )?cell (?:voltage )?imbalance)\b/.test(
          query,
        ) &&
        !/\b(?:not|no|normal)\b/.test(query)
      ) {
        const g = find("cell");
        if (g) return respond("cell", reminder + g.summary, [], g);
      }
      if (prev?.phase === "alert")
        return respond(
          "alert",
          reminder +
            "A voltage warning alone does not confirm a cell imbalance. Please share the exact message or an existing screenshot with support.",
          [],
          c.hot ? motorGuide : undefined,
          "Unverified voltage alert",
        );
      return respond(
        "alert",
        reminder +
          "What does the existing alert say? Select the first option only if it explicitly reports an excessive difference between cells.",
        ["Excessive voltage difference between cells", "Another message"],
        c.hot ? motorGuide : undefined,
      );
    }
    if (
      prev?.phase === "reading" ||
      (/\b(?:\d+ ?v|\d+ volts?)\b/.test(query) && !!electricContext)
    )
      return respond(
        "reading",
        reminder +
          "I don’t have a confirmed normal range for that reading. Share the existing label, value, unit and component with support.",
        [],
        c.hot ? motorGuide : undefined,
        "Reading needs review",
      );
    if (
      /\b(existing reading|already displayed|reading in|on screen|displayed|app reading)\b/.test(
        query,
      )
    )
      return respond(
        "reading",
        reminder +
          "Which label, value and unit are already shown? You can share an existing screenshot. No new measurement is needed.",
        ["No reading available"],
        c.hot ? motorGuide : undefined,
      );
    if (
      prev?.phase === "voltage" &&
      !voltage &&
      !/\b(battery|motor|charger|joint|app)\b/.test(query)
    )
      return respond(
        "voltage",
        reminder +
          "Please send support the component name and any alert already visible.",
        [],
        c.hot ? motorGuide : undefined,
        "Measurement needs service",
      );
    if (
      prev?.phase === "voltage" &&
      /\b(?:battery|charger|motor|joint)\b/.test(query)
    )
      c.part = /battery/.test(query)
        ? "Battery"
        : /charger/.test(query)
          ? "Charger"
          : "Motor or joint";
    return respond(
      "voltage",
      reminder +
        "Are you asking about an app alert, a reading you already see, or using a meter? If you suspect electrical leakage, keep clear and do not measure anything.",
      voltageOptions,
      c.hot ? motorGuide : undefined,
      "Voltage clarification",
    );
  }
  if (!c.hot) return;
  if (!motorGuide)
    return respond(
      "details",
      "Contact technical support before any further operation.",
    );
  if (
    /\b(?:not sure|unknown|no alert|no screenshot|dont know|unsure|other component)\b/.test(
      query,
    )
  )
    return respond(
      "details",
      "Send support any existing alert text or screenshot. You don’t need to repeat the fault.",
      [],
      motorGuide,
    );
  if (hand && find("hand")) c.part = "Dex3 finger";
  else if (motor) c.part = "Motor or joint";
  const g = find(c.part === "Dex3 finger" ? "hand" : "motor");
  if (!g)
    return respond(
      "details",
      "Please contact technical support for the affected component.",
    );
  if (
    prev?.phase === "when" ||
    prev?.phase === "details" ||
    /\b(startup|power on|after moving|after use|right away|powering on|after activity)\b/.test(
      query,
    )
  ) {
    c.timing = /\b(startup|power on|right away|powering on)\b/.test(query)
      ? "At startup"
      : /\b(after|during|use|moving)\b/.test(query)
        ? "After activity"
        : undefined;
    return respond(
      "details",
      "Please contact Unitree support before further use. Include the affected " +
        (c.part === "Dex3 finger" ? "finger" : "joint") +
        ", when the alert appeared and any existing screenshot.",
      [],
      g,
    );
  }
  if (
    prev?.phase === "motor" ||
    hand ||
    /\b(?:knee|ankle|elbow|wrist|hip|shoulder|body joint|winding|mosfet|mos)\b/.test(
      query,
    )
  ) {
    return respond(
      "when",
      "Keep the " +
        (name || "robot") +
        " out of operation. When did the alert first appear? Please use what you already observed.",
      ["At startup", "After activity", "Not sure"],
      g,
    );
  }
  return respond(
    "motor",
    "Keep your " +
      (name || "robot") +
      " out of operation and contact Unitree support before further use. " +
      (find("hand")
        ? "Which part is affected?"
        : "Which joint was named in the existing alarm?"),
    find("hand")
      ? ["Body joint", "Dex3 finger", "Not sure"]
      : ["Motor or joint", "Not sure"],
    g,
  );
}
