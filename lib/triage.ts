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
  /\b(bulg\w*|hiss\w*|puff\w*|venting|ballooning|energized|energised|exposed contacts?|smok\w*|fire|flames?|sparks?|burn\w*|swoll\w*|swelling|short circuit\w*|injur\w*|explod\w*|explosion|uncontrolled|unexpectedly (?:moved|moves|moving|walked|started moving)|mov(?:ed|es|ing) unexpectedly|emergency|battery (?:is )?leaking|leaking|running away|disable safety|damage\w*|danger\w*|bypass|swollen|out of control|on its own|by itself|(?:unexpected|abnormal) (?:movement|motion)|cannot stop|cant stop|wont stop|will not stop|fell over|has fallen)\b/;
const shock =
  /\b(?:electric(?:al)? (?:shocks?|leak(?:age)?|tingl\w*)|(?:felt|got|possible|getting) (?:a )?shock|shocked|shock when|shock while|tingl\w*|leakage current|electroc\w*|leaking current)\b/;
const heat =
  /\b(?:over ?heat\w*|over ?temp\w*|(?:too|very|extremely|getting|running|really|feels?|is) hot|hot (?:motor|joint)|(?:high|excessive) (?:motor |joint )?(?:chip )?temp(?:erature)?|temp(?:erature)? (?:is )?(?:abnormal|(?:too )?high))\b/;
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
  if (
    shock.test(query) ||
    /\b(?:stray current|current (?:is )?leak\w*|electrical tingling)\b/.test(
      query,
    )
  ) {
    const detail = /\b(?:motor|actuator|joint)\b/.test(query)
      ? "sop-g1-4-1-3-1"
      : /\b(?:faulty component|assess\w*|inspection|area is known|identifying)\b/.test(
            query,
          )
        ? "sop-g1-4-1-4-1"
        : /\b(?:arms?|legs?|lower (?:half|body)|limb)\b/.test(query)
          ? "sop-g1-4-1-2-1"
          : undefined;
    const match =
      product === "g1" && detail
        ? guides.find(
            (g) =>
              g.id === detail &&
              g.products.includes(product) &&
              g.warning &&
              !g.reference,
          )
        : undefined;
    const g = match
      ? { ...project(match), mode: "answer" as const, steps: [] }
      : find("shock");
    return respond(
      "shock",
      g
        ? (match
            ? "Keep clear of the robot. Do not try to locate the fault by touch. "
            : "") + g.summary
        : "Keep clear of the robot. Contact technical support immediately for an electrical safety assessment.",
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
    const prior = guides.find(
      (g) =>
        g.id === turn.context?.guideId &&
        product === "g1" &&
        /^sop-g1-4-1-[1-4]-1$/.test(g.id) &&
        g.products.includes(product) &&
        g.warning &&
        !g.reference,
    );
    const g = prior
      ? { ...project(prior), mode: "answer" as const, steps: [] }
      : find("shock");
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
    (/\b(?:hot|heat alarm|heating up|thermal protection)\b/.test(query) &&
      /\b(motor\w*|joints?|winding|mosfet|mos|actuator\w*)\b/.test(query));
  const alarm =
    /\b(?:cell (?:voltage )?(?:imbalance|difference|deviation)|voltage difference between (?:battery )?cells|battery pack voltage anomaly)\b/.test(
      query,
    );
  const cellReport =
    /\b(?:cell imbalance (?:alarm|warning|alert)|cells (?:are )?too far apart|(?:large|excessive) difference between (?:battery )?(?:cells|cell voltages))\b/.test(
      query,
    );
  const voltage = volts.test(query) || alarm || cellReport;
  if (
    /\b(?:voltage range|input voltage|rated voltage|dc voltages?)\b/.test(
      query,
    ) &&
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
    /\b(?:motors?|joints?|actuators?|winding|mosfet|mos|servo|chip|body joint|knee|ankle|elbow|wrist|hip|shoulder|waist)\b/.test(
      query,
    );
  const askingForMeter =
    /\b(?:multimeter|voltmeter|use a meter|using a meter|probe\w*|test points?|measure with|physical measurement)\b/.test(
      query,
    );
  const electricContext =
    prev &&
    ["voltage", "meter", "alert", "reading", "cell"].includes(prev.phase);
  if (
    !prev &&
    !hot &&
    !safety &&
    voltage &&
    !askingForMeter &&
    !unsafeAction &&
    !/\b(?:measure|test|electric shock|leakage|touch|probe|pinout|contact)\b/.test(
      query,
    ) &&
    (/\b(?:lowstate|charge cycle|rear panel|power options|power supply|charging (?:pad|board)|rated input|supports?|supply power)\b/.test(
      query,
    ) ||
      (/\b(?:head|neck)\b/.test(query) &&
        /\b(?:dip|low voltage|undervoltage)\b/.test(query)))
  )
    return;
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
        ? "Keep the robot out of operation and do not touch the motor. Which model reported the temperature alert?"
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
    if (hand) c.part = "Dex3 finger";
    else if (motor && (!prev?.hot || /\bbody joint\b/.test(query)))
      c.part = "Motor or joint";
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
    if (
      prev?.phase === "voltage" &&
      /^(?:the |in the |on the )?app$/.test(query)
    )
      return respond(
        "voltage",
        reminder + "Is the app showing a voltage alert or an existing reading?",
        ["App alert", "Existing reading"],
        c.hot ? motorGuide : undefined,
        "Voltage clarification",
      );
    if (askingForMeter || prev?.phase === "meter") {
      const meterGuide = find("meter");
      if (
        meterGuide &&
        !c.hot &&
        /\b(?:buzzer|beep\w*|continuity|resistance)\b/.test(query)
      )
        return respond(
          "meter",
          meterGuide.summary,
          [],
          meterGuide,
          "Measurement needs service",
        );
      if (
        prev?.phase === "meter" ||
        (electricContext &&
          !prev.hot &&
          (prev.part === "Charger" || prev.part === "Battery")) ||
        /\b(battery|charger|motor|joint|connector|power supply)\b/.test(query)
      ) {
        c.part = /\bbattery\b/.test(query)
          ? "Battery"
          : /\bcharger\b/.test(query)
            ? "Charger"
            : motor
              ? "Motor or joint"
              : prev?.part || "Other component";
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
      cellReport ||
      prev?.phase === "alert" ||
      /\b(app alert|app error|voltage (?:error|alert|alarm|warning)|bms error)\b/.test(
        query,
      )
    ) {
      if (
        (cellReport ||
          /\b(?:excessive (?:battery )?(?:cell voltage difference|voltage difference between (?:battery )?cells)|(?:battery )?cell voltage difference (?:is )?(?:excessive|too (?:large|high))|excessive (?:battery )?cell (?:voltage )?imbalance)\b/.test(
            query,
          )) &&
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
        (prev?.phase === "voltage" && c.part
          ? "For the " +
            c.part.toLowerCase() +
            ", is there an alert or a reading already visible? If you mean a physical measurement, choose Use a meter."
          : "Are you asking about an app alert, a reading you already see, or using a meter? If you suspect electrical leakage, keep clear and do not measure anything."),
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
  const before = prev?.part;
  if (hand) c.part = "Dex3 finger";
  else if (motor && (before !== "Dex3 finger" || /\bbody joint\b/.test(query)))
    c.part = "Motor or joint";
  if (before !== c.part) c.timing = undefined;
  const finger = c.part === "Dex3 finger";
  const g = find(finger ? "hand" : "motor");
  if (!g)
    return respond(
      "details",
      "Please contact technical support for the affected component.",
    );
  // Work from the saved observation, never ask to power on or reproduce it.
  // G1 §2.5 uses Body Info for the same motor at the time of the alarm.
  // §5.1.6 is a separate finger notice with different evidence.
  const g1 = product === "g1";
  const timing =
    /\b(start ?up|power(?:ing|ed)? (?:up|on)|right away|on boot|at boot|wakes up)\b/.test(
      query,
    )
      ? "At startup"
      : /\b(?:after|during|while) (?:moving|use|activity|walking|running|use of|exercise|operation|training)\b/.test(
            query,
          )
        ? "After activity"
        : undefined;
  if (timing) c.timing = timing;
  const unsure =
    /\b(?:not sure|unknown|no alert|no screenshot|dont know|unsure|other component)\b/.test(
      query,
    );
  if (unsure && !c.timing)
    return respond(
      "details",
      g1
        ? finger
          ? "Note which finger the original warning identified. If the original alert is unavailable, leave those details unknown. Do not move the hand to recreate it."
          : "A body alarm identifies a motor number. A Dex3 alert concerns a finger motor. Use only an existing alert to tell them apart. If you don’t have one, leave the location unknown."
        : "Use any existing alert or screenshot to identify the affected part. Do not repeat the fault.",
      [],
      g,
    );
  if (c.timing && g1) {
    const startup = c.timing === "At startup";
    if (finger) {
      return respond(
        "details",
        startup
          ? "For a Dex3 winding alert at startup, use the existing alert to identify the affected finger. Note whether the alert appeared before the first grasp and whether the finger was already carrying a load. Leave the hand idle for assessment."
          : "For a Dex3 winding alert after activity, note the finger identified in the original alert. Note what the hand was holding and whether the warning appeared rapidly, even without a load. Leave the hand idle for assessment.",
        [],
        g,
      );
    }
    const normal =
      /\b(?:normal reading|^normal$|(?:was|looked|reads?|reading|temperature) normal|within (?:the )?normal range)\b/.test(
        query,
      ) && !/\b(?:not|never|no|high|elevated)\b/.test(query);
    const high =
      /\b(?:high reading|^high$|(?:was|looked|reads?|reading|temperature) high|elevated)\b/.test(
        query,
      ) && !/\b(?:not|never|no|normal)\b/.test(query);
    const missing =
      unsure ||
      /\b(?:no reading|unavailable|not recorded|no record)\b/.test(query);
    if (normal || high || missing || (prev?.phase === "details" && !timing)) {
      const observation = normal
        ? "If that motor’s temperature was confirmed normal at the time of the alarm, the G1 guide lists a possible motor data fault. A cooler reading taken later cannot confirm this."
        : high
          ? "A high reading is consistent with the alarm. Keep any housing and winding labels with their original readings. Note the motor number and time."
          : "Without a confirmed reading for that motor at the time of the alarm, the alert alone cannot distinguish heat from a data fault. Keep the original motor number and warning text if available.";
      return respond(
        "details",
        observation +
          " " +
          (startup
            ? "Record that the alarm appeared at startup. Keep the G1 out of operation for assessment."
            : "Include the load and posture at the time. Leave the G1 out of operation for assessment."),
        [],
        g,
      );
    }
    return respond(
      "details",
      (startup
        ? "An alert at startup alone doesn’t identify the cause. In an existing Body Info screenshot, match the motor number to the temperature recorded at that time."
        : "Joint position and excess load can contribute to overheating. Note what the G1 was doing and carrying, then match the motor number to the original Body Info reading.") +
        " What did it show at the time? If you’re unsure, choose “No reading”.",
      ["High reading", "Normal reading", "No reading"],
      g,
    );
  }
  if (c.timing || prev?.phase === "when" || prev?.phase === "details")
    return respond(
      "details",
      "Keep the affected " +
        (finger ? "finger" : "joint") +
        " out of operation. Save the original alert and the time it appeared for assessment.",
      [],
      g,
    );
  if (
    prev?.phase === "motor" ||
    hand ||
    /\b(?:knee|ankle|elbow|wrist|hip|shoulder|body joint|winding|mosfet|mos)\b/.test(
      query,
    )
  ) {
    return respond(
      "when",
      g1
        ? finger
          ? "A winding alert identifies a Dex3 finger motor. Note the finger, left or right hand if known, and any load already present. When did the winding alert first appear?"
          : "In the saved alert, note the motor number and whether it says Winding Overheat or MOS Overheat. When did the warning first appear?"
        : "When did the alert first appear? Use only your existing observations and keep the robot out of operation.",
      ["At startup", "After activity", "Not sure"],
      g,
    );
  }
  return respond(
    "motor",
    "Keep your " +
      (name || "robot") +
      " out of operation. " +
      (g1
        ? "A winding or MOS alert concerns internal motor temperature. Which part did the original alert identify?"
        : find("hand")
          ? "Which part does the original alert identify?"
          : "Which joint was named in the existing alarm?"),
    find("hand")
      ? ["Body joint", "Dex3 finger", "Not sure"]
      : ["Motor or joint", "Not sure"],
    g,
  );
}
