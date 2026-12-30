// A pack is a service manual. Treat every release (including edited versions)
// as a new disclosure decision. The full graph stays in the admin workspace.
import { maskPublic } from "./disclosure";
import type {
  OutcomeNode,
  SopFlow,
  SopMedia,
  SopNode,
  SopPack,
} from "./sop-pack";

const withheld =
  /\[(?:network address|[^\]]{0,40}(?:withheld|removed|redacted))\]/i;
const operationRisk = [
  withheld,
  /\b(?:re-?install|install|re-?assembl|disassembl|dismantl|replac|hot[ -]?swap|swapp|swap |unscrew|screw|rewir|unplug|re-?seat|reinsert|loosen|tighten|re-?flash|solder|bypass|dismount|detach|pry|peel|glue|re-?attach|re-?affix|cut |weld|open up|unfasten)\w*/i,
  /\b(?:calibrat|multimeter|voltmeter|meter (?:probe|lead)|probe|short[- ]circuit|continuity test|live (?:current|wire|terminal)|hot[ -]?plug|leakage|electric shock|measure a live|exposed wire|test lead|measure\w* .{0,55}(?:voltage|resistance|current|output|terminal|battery))\w*/i,
  /\b(?:touch|push|pull|rotate|press|lift|move|hold|turn|bend|flex|twist|grip|release|switch|suspend|hang|remove|open|adjust|secure|inspect|disconnect|connect|reconnect|access|insert|plug|mount|take (?:out|off))\b.{0,62}\b(?:wires?|cables?|wrists?|motors?|housing|covers?|compartments?|controllers?|contacts?|radar|terminals?|joints?|limbs?|legs?|arms?|finger\w*|hands?|sensors?|plates?|battery|batteries|mainboard|board|ports?|plug|power|waist|shell|servo|chassis|stop|panels?|cap|connectors?|head|module|lights?|pads?|fuses?|encoder|torso)\b/i,
  /\b(?:manually|re-?start|re-?boot|re-?power|reset|re-?connect (?:the |a )?(?:battery|charger|cable)|turn (?:it |the \w+ )?(?:on|off)|power(?:ing|ed)?[ -]?(?:on|off|up|down)|start (?:the |a )?(?:unit|machine|robot)|shut ?down|change .{0,40}parameters?|offset (?:adjustment|configuration)|zero[ -]torque mode|force control|override|voltage output|dock the robot|charge (?:it|the|your)|try .{0,12}(?:battery|charger))\b/i,
  /\b(?:run|perform|test|trigger|enable|execute|repeat|enter|operate|start|verify|switch to)\b.{0,65}\b(?:load|movement|motion|walk\w*|stand\w*|SDK|routine|program|code|test|battery|charger|joint|command|action|motor|robot|emergency stop|control)\b/i,
  /\b(?:ssh|sudo|root|telnet|password (?:to|is)|same (?:Unitree )?account|shared (?:account|login)|public network|internet remote|remote access|remote OTA|factory defaults?|\b\d{8}\b|firmware (?:upgrade|update)|(?:upgrade|update|updating) .{0,30}firmware|flash (?:the |a )?(?:firmware|system)|recovery mode|disable|unblock|download)\b/i,
  /\b(?:glue|hands.on|tape|binding tape|secure it|rotate|debugging mode|bias settings?|move the robot|motor angles?|diagnostic pin|change .{0,15}offset|touch|try .{0,12}(?:usb|type-c)|retest|take apart|strip .{0,15}wire|continuity|bridge .{0,30}pin|apply (?:current|power|voltage)|short(?:ing|ed)? (?:the )?(?:wire|pin|contact)|energiz\w*|measure .{0,28}connector|connect .{0,25}charger|fully charge|charg(?:ed|ing) for|check .{0,28}(?:cables?|battery contact|battery model|securely|connector|harness|the connection of|for resistance|interface board|power supply|power adapter)|attach .{0,20}(?:battery|motor|hand)|remove |protective frame mounted|power (?:the|your) (?:robot|device) (?:on|off)|apply .{0,22}(?:adhesive|grease))\b/i,
  /[\u3400-\u9fff]/u,
];
function risky(text: string) {
  const normalized = text
    .normalize("NFKC")
    .replace(/[\u200b-\u200f\ufeff*_]/g, "")
    .replace(/\s+/g, " ");
  return operationRisk.some((pattern) => pattern.test(normalized));
}
const keepClear =
  "Keep the robot out of operation. Do not open it, run tests or move the joints.";
const electrical =
  "Keep clear of the robot. Do not touch it, test electrical contacts or repeat a measurement.";
const thermal =
  "Keep the robot out of operation. Never judge temperature by touch or trigger motion to reproduce an alert.";

function stop(summary: string, warning = keepClear): OutcomeNode {
  return {
    type: "outcome",
    status: "escalate",
    summary,
    callouts: [{ level: "danger", text: warning }],
  };
}
function handoff(flow: SopFlow): OutcomeNode {
  if (
    flow.id.startsWith("4-1-") &&
    /location|motor-precise|supplementary/.test(flow.id)
  )
    return stop(
      "Possible leakage requires immediate assessment by Unitree support. Share the existing incident description from a safe location.",
      electrical,
    );
  if (/remote-ota|prepare-for-ota/.test(flow.id))
    return {
      type: "outcome",
      status: "escalate",
      summary:
        "Remote OTA is a technician-assisted update. Confirm the active support case and the intended device with Unitree before granting any remote access.",
    };
  if (/emergency-stop/.test(flow.id))
    return stop(
      "Describe which stop control was involved and what the robot did. Ask Unitree to assess the stop system before further use.",
    );
  if (/host-computer|pc-software/.test(flow.id))
    return {
      type: "outcome",
      status: "escalate",
      summary:
        "Note the hand model, host software name and any existing detection or error screen. Ask Unitree to confirm the matching software for this hardware.",
    };
  if (/installation|hands-install/.test(flow.id))
    return stop(
      "Include the robot model and exact accessory model in the request. A technician needs to confirm compatibility and the applicable installation procedure.",
    );
  if (/calibration-method|practical-operations/.test(flow.id))
    return stop(
      "Include the affected motor or IMU and any original alert. Unitree must confirm the appropriate setup and tooling before this procedure.",
    );
  if (/replacement|disassembly|board|antenna|fan-malfunction/.test(flow.id))
    return stop(
      "This guide covers hardware service. Include the component named in the guide and any existing fault image so a technician can verify the hardware revision and service procedure.",
    );
  if (
    /network|account|voice|speak|sound|app-connection|audio|firmware|upload-|maintenance|microphone|depth-|flashing-the-system|system-flashing|vocal-timbre/.test(
      flow.id,
    )
  ) {
    return {
      type: "outcome",
      status: "escalate",
      summary:
        "Send the current app message and the steps already completed to Unitree support. Confirm any additional setup with an authorized technician. Never include credentials.",
    };
  }
  return stop(
    "The next step in this guide requires a technician. Send Unitree support the affected component and any existing error message or screenshot for review.",
    /voltage|leakage|electrical|multimeter|power supply|battery|charging|charger/i.test(
      flow.title,
    )
      ? electrical
      : keepClear,
  );
}

// Forward only local pack references. Access checks and image review happen
// separately on the server, after the customer graph has been selected.
function pictures(node?: SopNode, code248 = false) {
  if (!node) return {};
  const media: SopMedia[] = [];
  for (const item of [
    ...(node.media ?? []),
    ...(node.images ?? []).map((url) => ({ url, label: "" })),
    ...(node.image ? [{ url: node.image, label: "" }] : []),
  ]) {
    if (
      !/^\/sop-packs\/(?:g1|r1|a2|h2)\/assets\/[^/\\?#%]+\.(?:jpe?g|png|webp)$/i.test(
        item.url,
      ) ||
      (risky(item.label || "") &&
        !(code248 && item.label === "Motor calibration failed (248)"))
    )
      continue;
    media.push({
      type: "image",
      url: item.url,
      label: item.label && maskPublic(item.label),
    });
  }
  return media.length ? { media } : {};
}

// An overheating notice is not evidence that any specific part has failed.
// Preserve the error illustrations and documented app location. No testing,
// service thresholds, recalibration or replacement advice in the public copy.
function overheating(flow: SopFlow): SopFlow["nodes"] {
  const first = flow.nodes[flow.entry];
  const hand = /finger/.test(flow.id);
  const entry = flow.entry;
  const location = flow.nodes.check_temp;
  const where = /Body Info/i.test(location?.body || "")
    ? "Body Info"
    : "device information";
  const warning = [{ level: "danger" as const, text: thermal }];
  const next =
    entry === "check_temp" || hand || !location ? "temp_q" : "check_temp";
  const nodes: SopFlow["nodes"] = {
    [entry]: {
      type: "action",
      title: hand ? "Finger winding overheating" : "Motor overheating alert",
      body: hand
        ? "Use the existing finger joint alert. Note the affected finger if it was shown."
        : "Use the existing error message to identify the affected motor and the temperature alert. An alert alone does not confirm which part is faulty.",
      ...pictures(first),
      callouts: warning,
      options: [{ label: "Review the existing alert", next }],
    },
    temp_q: {
      type: "question",
      title: "What did the app show?",
      body: "Use only information already available. Do not restart the robot to obtain a reading.",
      options: [
        { label: "High temperature reported", next: "high" },
        { label: "Overheating alert with no high reading", next: "different" },
        { label: "No reading available", next: "unknown" },
      ],
    },
    high: stop(
      "Send the affected joint, existing temperature reading and the operating conditions at the time of the alert to Unitree support. A technician should check the cause before further use.",
      thermal,
    ),
    different: stop(
      "The alert and displayed temperature need to be checked together. Include both in your report to Unitree support. The displayed value alone does not establish that the motor is safe.",
      thermal,
    ),
    unknown: stop(
      "No new measurement is needed. Share the original alert and the affected joint, if known, with Unitree support before further use.",
      thermal,
    ),
  };
  if (next === "check_temp")
    nodes.check_temp = {
      type: "action",
      title: "Reported motor temperature",
      body: `If you have an existing screenshot of the app's ${where} page, note the reported motor temperature for the affected joint. Skip this step if unavailable.`,
      ...pictures(location),
      options: [{ label: "Continue", next: "temp_q" }],
    };
  return nodes;
}

// The public form is for a reading already supplied by a technician. A
// numerical match must never authorize a repair or imply a safe voltage.
function recordedVoltage(flow: SopFlow, start = flow.entry): SopFlow["nodes"] {
  const [id, node] = Object.entries(flow.nodes).find(
    ([, n]) => n.type === "measurement",
  )!;
  if (node.type !== "measurement") throw new Error("Invalid measurement step");
  const callouts = [{ level: "danger" as const, text: electrical }];
  const nodes: SopFlow["nodes"] = {
    [start]: {
      type: "question",
      title: "Is a voltage reading already documented?",
      body: "Use only a reading previously recorded by a technician for this issue. If a shock or leakage is suspected, keep away and contact technical support immediately.",
      callouts,
      options: [
        { label: "I have an existing technician reading", next: id },
        { label: "No reading available", next: "no_reading" },
      ],
    },
    [id]: {
      type: "measurement",
      title: "Previously recorded voltage",
      body: "Enter the existing reading in volts only. The value is for the technician’s report, not a safety assessment.",
      record_as: node.record_as,
      unit: node.unit,
      callouts,
      branches: node.branches.map(({ op, value }) => ({
        op,
        value,
        next: "read",
        label: "Recorded for review",
      })),
      otherwise: "reading_review",
    },
    read: stop(
      "Include this reading and the existing fault message in a report for Unitree support. Only a technician can confirm the cause.",
      electrical,
    ),
    reading_review: stop(
      "The reading is outside the documented rules. Contact Unitree support with the existing reading for assessment.",
      electrical,
    ),
    no_reading: stop(
      "No measurement is needed to request support. Include any existing alert or description of the fault.",
      electrical,
    ),
  };
  return nodes;
}

function networkCheck(id: string, node: SopNode): SopNode | undefined {
  if (node.type !== "action" && node.type !== "question") return;
  let body: string;
  if (/^(?:ap_mode_fail|ap_failed|ap_step3)$/.test(id))
    body =
      "Verify that the access point name and credentials match your device settings, then retry the connection. Never share your password.";
  else if (/^(?:wifi_step1|wifi1)$/.test(id))
    body =
      "Check the Wi-Fi name and password on your device, verify a strong phone signal and ask your network administrator about blocked connections. Do not share credentials here.";
  else if (/^(?:wifi_step3|wifi3|robot_fail)$/.test(id))
    body =
      "Check that your phone is connected to the same router. Ask your network administrator whether the router blocks the robot or peer-to-peer connections.";
  else return;
  return {
    type: node.type,
    title: "Check the connection settings",
    body,
    options: (node.options ?? []).map(({ label, next }) => ({
      label: /public|enable/i.test(label)
        ? "The connection is still blocked"
        : maskPublic(label),
      next,
    })),
  };
}

// Keep useful observations when the original flow expects hands-on service
// first. Reuse only the symptom options, never an instruction or a diagnosis.
function observations(flow: SopFlow): SopFlow["nodes"] | undefined {
  const { id, nodes, entry } = flow;
  let question: string | undefined;
  let title: string | undefined;
  let followUp: string | undefined;
  if (/^5-1-3-no-calibration-action/.test(id)) {
    question = "lights_q";
    title = "What did the Dex3 motor lights show?";
  } else if (/^4-5-3/.test(id) && (nodes.symptom_q || nodes.symptom)) {
    question = nodes.symptom_q ? "symptom_q" : "symptom";
    title = "Which posture was observed?";
  } else if (/^2-7-other-types/.test(id) && nodes.select_dof) {
    question = "select_dof";
    title = "Which configuration does your robot use?";
  } else if (/joystick-broken|physically-damaged/.test(id)) {
    question = ["q_component", "part_q", "identify_damage"].find(
      (k) => nodes[k],
    );
    title = "Which control is affected?";
  } else if (/single-motor|communication-with-leg-motor/.test(id)) {
    question = ["identify_motor", "motor_q"].find((k) => nodes[k]);
    title = "Which motor was identified in the existing report?";
  } else if (/battery-(?:fault|failure)$/.test(id)) {
    question = nodes.symptom ? "symptom" : entry;
    title = "Which battery symptom was already observed?";
    followUp = ["red_flash", "red_light", "red_indicator"].find(
      (k) => nodes[k],
    );
  } else if (/remote-control.*(?:charge|charged)/.test(id)) {
    question = entry;
    title = "Which remote control is affected?";
  } else if (
    /remote-control.*malfunction|loss-of-remote-controller-control/.test(id)
  ) {
    question = nodes.symptom ? "symptom" : entry;
    title = "What happened when the controller was in use?";
  } else if (
    /battery-fails-to-start|abnormal-battery-usage|tactile-sensor|calibration-(?:behavior|movement)|unable-to-enter-zero-torque|3-5-5-hip-imu/.test(
      id,
    )
  ) {
    question = nodes.cause?.type === "question" ? "cause" : entry;
    title = "Which symptom matches your existing observations?";
  }
  if (!question || !title) return;
  const source = nodes[question];
  if (source?.type !== "question") return;
  const options = source.options.flatMap(({ label, next }) => {
    // "Power-on" describes the time of an observed symptom here.
    const text = label
      .replace(/first power-on/i, "first use")
      .replace(/power on/i, "start")
      .replace(/\s*\((?:skewed|waist tilted).*?\)/i, "")
      .replace(/as if drunk(?: \(IMU offset\))?/i, "");
    return risky(text)
      ? []
      : [
          {
            label: maskPublic(text),
            next: next === followUp ? "led" : "review",
          },
        ];
  });
  if (!options.length) return;
  const output: SopFlow["nodes"] = {
    [entry]: {
      type: "question",
      title,
      body: "Use the existing app message, screenshot or observation only. Do not try to reproduce the fault.",
      callouts: [{ level: "warning", text: keepClear }],
      ...pictures(source),
      options: [...options, { label: "Not listed or unsure", next: "review" }],
    },
    review: handoff(flow),
  };
  if (followUp && options.some((v) => v.next === "led")) {
    const led = nodes[followUp];
    const choices =
      led.type === "question"
        ? led.options
            .filter((o) => !risky(o.label))
            .map(({ label }) => ({ label: maskPublic(label), next: "review" }))
        : [];
    output.led = choices.length
      ? {
          type: "question",
          title: "Which LED flashed red?",
          body: "Only use an existing observation. Do not activate or charge the battery.",
          ...pictures(led),
          options: [...choices, { label: "Not sure", next: "review" }],
        }
      : handoff(flow);
  }
  return output;
}

function powerEvidence(flow: SopFlow): SopFlow["nodes"] | undefined {
  const measurement = Object.entries(flow.nodes).find(
    ([, n]) => n.type === "measurement",
  );
  if (
    !measurement ||
    measurement[0] === flow.entry ||
    measurement[1].type !== "measurement"
  )
    return;
  const field = measurement[1].record_as;
  const first = flow.nodes[flow.entry];
  // Keep the symptom stage, without the original prompts to manually turn a
  // powered leg, swap parts, or probe energized contacts.
  if (field === "leakage_voltage") return recordedVoltage(flow);
  const subjects: Record<string, string> = {
    leg_power_voltage:
      "An entire leg loses motor communication and the robot cannot stand. A single affected leg and a whole-body timeout belong to different checks.",
    motherboard_supply_voltage:
      "The app may show a battery startup error or a battery data timeout. Note the exact error message before requesting help.",
    fan_connector_voltage:
      "The head fan fault can occur with abnormal noise or overheating. Note any alert that accompanied the fan issue.",
    bottom_contact_voltage:
      "Note whether the indicator changed from green to red and back or stayed green. Do not reconnect a charger to check.",
  };
  if (!field || !Object.hasOwn(subjects, field)) return;
  const lights = field === "bottom_contact_voltage";
  return {
    [flow.entry]: {
      type: lights ? "question" : "action",
      title: lights
        ? "What was the charging pad indicator doing?"
        : "Review the existing fault report",
      body: subjects[field],
      ...pictures(first),
      callouts: [{ level: "danger", text: electrical }],
      options: lights
        ? [
            { label: "Green, red, then green", next: "no_reading" },
            { label: "Remained green", next: "record" },
            { label: "Not sure", next: "no_reading" },
          ]
        : [{ label: "Continue with existing information", next: "record" }],
    },
    ...recordedVoltage(flow, "record"),
  };
}

function publicNode(
  flow: SopFlow,
  id: string,
  node: SopNode,
  ids: Set<string>,
): SopNode {
  if (node.type === "jump") {
    return ids.has(node.target_flow)
      ? {
          type: "jump",
          target_flow: node.target_flow,
          return_to: node.return_to,
        }
      : {
          type: "outcome",
          status: "escalate",
          summary:
            "The linked procedure is unavailable. Contact Unitree support with the steps you have already completed.",
        };
  }
  if (
    node.type === "measurement" ||
    node.callouts?.some((c) => c.level === "danger")
  )
    return handoff(flow);
  if (node.editorOverride) {
    // A safely worded edit to a standard step is authoritative. The fixed
    // observation-only pathways below remain protected even on later edits.
    const text = [
      node.title,
      node.body,
      node.text,
      ...(node.callouts ?? []).map((c) => c.text),
      node.app_path,
      ...(node.type === "outcome"
        ? [node.summary]
        : (node.options ?? []).map((o) => o.label)),
    ]
      .filter(Boolean)
      .join(" ");
    if (
      risky(text) ||
      maskPublic(text) !== text ||
      /(?:[\w.]+@|https?:|\b(?:mains|live|solder|electricity|jumper|repair|override|unlock|faulty|hotwire|wiring|spin|stand up|unverified|test pins|password|secret|drive.google.com|credentials|access key|token|wire|mains voltage|debug|unsafe)\b)/i.test(
        text,
      )
    )
      return handoff(flow);
    if (node.type !== "outcome") {
      return {
        type: node.type,
        title: node.title,
        body: node.body || node.text,
        app_path: node.app_path,
        ...pictures(node),
        callouts: node.callouts?.map((c) => ({ level: c.level, text: c.text })),
        options: (node.options ?? []).map((o) => ({
          label: o.label,
          next: o.next,
        })),
      };
    }
  }
  if (node.type === "outcome") {
    let summary = node.summary || node.text || node.body || "";
    if (
      /^2-3-insufficient/.test(flow.id) &&
      /account.*(?:credit|restored)/.test(summary)
    )
      summary =
        "A submitted recharge request requires verification. Check the data balance in the app after processing.";
    if (/^4-2-3-depth-/.test(flow.id))
      summary = summary.replace(/Patch X5 (\d+\.)/, "Patch X5 version $1");
    if (node.status === "replace_part" || risky(summary) || !summary)
      return handoff(flow);
    return {
      type: "outcome",
      status: node.status,
      summary: maskPublic(summary),
      ...pictures(node),
    };
  }
  if (flow.id.startsWith("2-1-network-")) {
    const check = networkCheck(id, node);
    if (check) return check;
  }
  let body = node.body ?? node.text ?? "";
  if (
    id === "entry" &&
    flow.id.startsWith("3-1-5-camera") &&
    node.options?.length === 1
  ) {
    return {
      type: "action",
      title: "Camera feed missing in the Go interface",
      body: "Check whether the app is up to date.",
      ...pictures(node),
      options: [{ label: "Check app version", next: node.options[0].next }],
    };
  }
  if (id === "intro" && flow.id.startsWith("1-4-machine-type-")) {
    body =
      "The G1 app shows the current machine type. Use it to select the matching URDF model.";
  }
  // Some app checks also describe controller shortcuts. Keep the app path only.
  if (/(?:check_mode|check_volume|^audio$|wake_mode)/.test(id)) {
    body = body
      .split(/Alternatively,| or press L1|You can (?:also )?use the L1/i)[0]
      .trim();
  }
  if (/^2-3-insufficient/.test(flow.id) && /top_?up|recharge/.test(id))
    body =
      "Use the official Unitree data recharge service if the balance is low. Keep the purchase confirmation for review through the official support ticket system.";
  if (id === "check_versions" && flow.id.startsWith("4-2-1-failed"))
    body = body.replace(
      /(Patch [≥=] |Stereo patch PC1 [≥=] |System_patch_pc4 [≥=] )(\d+\.)/g,
      "$1version $2",
    );
  if (id === "explain" && flow.id.startsWith("4-2-2-depth"))
    body = body.replace(
      / at (?:https?:\/\/\S+|\[external reference withheld\]) /,
      "",
    );
  if (id === "select_urdf") body = body.split("Link:")[0].trim();
  if (/^1-[12]-how-to-upload/.test(flow.id) && id === "notice")
    body =
      "Upload the available log in the app so support can review the original error.";
  if (id === "identify_single" && flow.id.includes("lower-leg-motor"))
    body =
      "Use an existing Body Info screen to identify the motor that reported a timeout.";
  if (id === "step1" && flow.id.startsWith("3-1-5-camera"))
    body = "Check that the app is on its latest version.";
  let title = (node.title || "").replace(/^\d+(?:\.\d+){3}\s+/, "");
  if (id === "step1" && flow.id.startsWith("3-1-5-camera"))
    title = "Update the app to the latest version";
  if (flow.id.startsWith("4-4-2-unable-to-ping"))
    body = body.replace(/ \((?:\d+(?:\.\d+){3}|\[network address\])\)/g, "");
  if (id === "entry" && flow.id.includes("radar-disconnected"))
    body =
      "The app may show an error under Function → Navigation. Include the exact message or an existing screenshot.";
  if (id === "entry" && flow.id.includes("nvidia-system-crash"))
    body =
      "The display shows the NVIDIA logo but the system does not finish starting.";
  if (id === "entry" && flow.id.includes("debugging-line"))
    body = "Record which connection failed and which connection still worked.";
  if (flow.id.startsWith("3-1-5-camera") && id === "step1_q")
    body = "Check whether the camera feed is visible in the app.";
  if (/^2-4-motor/.test(flow.id) && /Body Info/i.test(body))
    body =
      "Use an existing Body Info screen to identify the affected motor or group. Do not attempt to reproduce the issue.";
  const callouts = (node.callouts ?? []).filter(
    (c) => c.level !== "info" || !risky(c.text),
  );
  if (id === "intro" && flow.id.startsWith("1-4-machine-type-"))
    callouts.length = 0;
  if (flow.id === "4-4-1-camera-angle-anomaly" && id === flow.entry) {
    callouts.length = 0;
    body =
      "The app camera view is tilted or at an unusual angle. Include an existing screenshot of the camera view in the report.";
  }
  if (id === flow.entry && flow.id.startsWith("3-3-13-the-ethernet")) {
    body = body.split("The shoulder interface plate needs")[0].trim();
  }
  if (flow.id === "2-9-sn-model-error" && id === flow.entry) {
    body =
      "An SN/Model error after connection may be linked to a network interruption during an update. Provide the error and original update status to support.";
  }
  const text = [
    title,
    body,
    node.app_path,
    ...callouts.map((c) => c.text),
  ].join(". ");
  if (risky(text) || !node.options?.length) return handoff(flow);
  return {
    type: node.type,
    title: maskPublic(title) || undefined,
    body: maskPublic(body),
    ...pictures(node),
    app_path: node.app_path && maskPublic(node.app_path),
    callouts: callouts.map(({ level, text }) => ({
      level,
      text: maskPublic(text),
    })),
    options: node.options.map(({ label, next }) => ({
      label: maskPublic(label),
      next,
    })),
  };
}

// The same symptom sets occur in several product manuals. These deliberately
// contain no service parameters, mechanical tests or diagnostic conclusions.
const symptomChecks: [RegExp, string, string[]][] = [
  [
    /^4-1-1-no-indicator-light/,
    "What was known about the charging adapter when the light went out?",
    ["Adapter was already connected", "Adapter status unknown"],
  ],
  [
    /^3-1-1-abnormal-head-angle/,
    "When was the head angle unusual?",
    ["Only during startup", "Still unusual after startup"],
  ],
  [
    /^4-5-4-(?:practical-operations|operation)/,
    "Which setting needs technical review?",
    ["Motor calibration", "Motor offset", "IMU calibration", "IMU offset"],
  ],
  [
    /^3-7-how-to-use-a-multimeter/,
    "What was the purpose of the measurement request?",
    ["Voltage reading", "Continuity check"],
  ],
  [
    /^3-2-[235]-replacement-of-prosthetic-hand/,
    "Which type of hand is involved?",
    ["Custom prosthetic hand", "Dexterous hand"],
  ],
  [
    /^4-4-2radar-data-anomalies/,
    "Which radar data problem was visible?",
    ["Trailing or ghosting", "Image distortion", "Noise"],
  ],
  [
    /^4-3-docking-station-issue/,
    "Did the existing display show a system image?",
    ["Normal display", "No image"],
  ],
  [
    /^5-\d-\d-unable-to-connect-to-the-(?:host|pc)/,
    "How did the host software respond over Ethernet?",
    ["Hand detected", "Hand not detected"],
  ],
  [
    /^5-\d-\d-(?:fingers-cannot-bend|unable-to-bend-fingers)/,
    "Which movement problem did you observe?",
    ["No finger movement", "Movement smaller than commanded"],
  ],
  [
    /^5-2-5-hand-cannot-be-detected/,
    "Which existing connection did not detect the hand?",
    ["Serial port", "Network port"],
  ],
  [
    /^5-2-6-dfx-hand/,
    "What happened to the data while the hand responded?",
    ["Abnormal values", "Data stopped changing"],
  ],
  [
    /^3-15-transient-undervoltage/,
    "What state was the unit in before the alert?",
    ["Upright and locked", "Damped or zero torque"],
  ],
  [
    /^3-5-2-the-charger-isn/,
    "Did the charger indicate a full charge while the battery was not full?",
    ["Yes", "No"],
  ],
  [
    /^4-3-1-2-lie-down/,
    "When did unexpected reclining occur?",
    ["On entering motion control", "After standing"],
  ],
  [
    /^4-4-3-nvidia-system-crash/,
    "What was already visible on the display?",
    ["NVIDIA logo only", "System did not start"],
  ],
  [
    /^4-5-3-detailed-analysis/,
    "Which behavior was observed?",
    [
      "Posture was already abnormal at startup",
      "Walking direction changed",
      "Unexpected rotation",
    ],
  ],
  [
    /^3-3-10-pc1-2/,
    "Which computer was identified by the fault?",
    ["PC1", "PC2"],
  ],
  [
    /^4-1-the-robot-exhibits-jitter/,
    "Did the jitter begin when the SDK program started?",
    ["Yes", "No"],
  ],
  [
    /abnormal-.*imu-data|hip-imu-abnormality/,
    "What did the IMU data show?",
    [
      "Data unavailable",
      "Values fluctuated while stationary",
      "Unusual angle readings",
    ],
  ],
  [
    /lower-leg-link/,
    "What happened at the lower leg?",
    ["Bent linkage", "Abnormal noise", "Abnormal ankle motion"],
  ],
  [
    /foot-damage/,
    "What was affected?",
    ["Broken foot connection", "Worn sole"],
  ],
  [
    /abnormal-rgb/,
    "Which light symptom occurred?",
    ["Unlit", "Wrong color", "Flashing between colors"],
  ],
  [
    /3-5-6-.*limp/,
    "Which leg had the unusual roll motor reading?",
    ["Left leg", "Right leg", "Both legs"],
  ],
  [
    /3-1-1-neck-loosening/,
    "What preceded the loose neck?",
    ["Frequent adjustment", "A drop"],
  ],
  [
    /5-1-4-calibration-action/,
    "Which problem was observed at startup?",
    [
      "Fingers collided or ended in the wrong position",
      "One finger did not complete the motion",
    ],
  ],
  [
    /4-4-3-lost-from-radar/,
    "What was missing?",
    ["Point cloud data", "Network response from radar"],
  ],
  [
    /3-2-1-wrist-failure/,
    "What did the app show when the joint stopped responding?",
    ["An error was reported", "No app error"],
  ],
  [
    /3-3-12-h2-fell/,
    "Were four red battery lights already visible after the fall?",
    ["Yes", "No"],
  ],
  [
    /4-2-2-battery-hot-swap/,
    "Which startup behavior was observed?",
    ["Normal startup with both batteries", "Second battery flashed red"],
  ],
  [
    /3-2-\d-.*hand.*affects-motion/,
    "What changed after fitting the hand?",
    ["Interference near the thigh", "Squatting failed"],
  ],
];

// Only return nodes the customer can reach. A browser must never receive
// unused maintenance instructions, even if the UI would skip those nodes.
function projected(flow: SopFlow, ids: Set<string>): SopFlow["nodes"] {
  if (/overheat/i.test(flow.id)) return overheating(flow);
  if (flow.id === "4-3-1-3-r1-docking-station-cannot-be-reached-via-ping") {
    return {
      [flow.entry]: stop(
        "The R1 guide lists mechanical stress on the docking station board as a possible reason for lost connectivity. Send the original connectivity result and dock model for inspection.",
      ),
    };
  }
  if (/^3-1-3-the-camera-feed-is-not-visible/.test(flow.id)) {
    return {
      [flow.entry]: {
        type: "question",
        title: "Was the camera missing in the Go interface?",
        body: "The R1 guide identifies a possible connection issue inside the head. Use only an existing app screenshot or observation.",
        callouts: [{ level: "warning", text: keepClear }],
        options: [
          { label: "No image in Go", next: "review" },
          { label: "Another camera issue", next: "review" },
        ],
      },
      review: stop(
        "Send the camera view or app error to Unitree. Access to the head module requires a technician.",
      ),
    };
  }
  if (/^3-3-1-no-sound-from-the-speaker/.test(flow.id)) {
    return {
      [flow.entry]: {
        type: "question",
        title: "Is speaker volume enabled?",
        body: "Check App → Device → Audio Configuration. If sound is missing only during wake-up conversations, note that separately.",
        options: [
          { label: "Sound restored", next: "done" },
          { label: "Still silent or intermittent", next: "review" },
        ],
      },
      done: {
        type: "outcome",
        status: "resolved",
        summary: "Speaker volume checked in Audio Configuration.",
      },
      review: handoff(flow),
    };
  }
  if (/^4-7-abnormal-vocal-timbre/.test(flow.id)) {
    return {
      [flow.entry]: {
        type: "question",
        title: "Did the voice change during an unstable connection?",
        body: "The R1 guide notes that an unstable connection to the voice model may switch the robot to a local female voice.",
        options: [
          { label: "That explains the change", next: "done" },
          { label: "I still need help", next: "review" },
        ],
      },
      done: {
        type: "outcome",
        status: "resolved",
        summary: "The local voice can be used during a network interruption.",
      },
      review: handoff(flow),
    };
  }
  if (/^4-4-2-?system-flashing|^4-4-2-tutorial-on-flashing/.test(flow.id)) {
    return {
      [flow.entry]: {
        type: "question",
        title: "Is there an existing backup?",
        body: "The recovery guide requires an important-data backup before recovery. Do not start recovery or open the equipment.",
        options: [
          { label: "Backup available", next: "review" },
          { label: "No backup or unsure", next: "review" },
        ],
      },
      review: stop(
        "Tell Unitree support the backup status and the original startup fault. Request the recovery procedure for your exact hardware revision.",
      ),
    };
  }
  if (flow.id === "4-5-1-abnormal-fall")
    return {
      [flow.entry]: {
        type: "question",
        title: "Was a router already connected on the 123 subnet?",
        body: "The guide notes that a router on this subnet can interfere with motor communication. Use only the configuration already known.",
        callouts: [{ level: "danger", text: keepClear }],
        options: [
          { label: "Yes", next: "review" },
          { label: "No or unsure", next: "review" },
        ],
      },
      review: stop(
        "Include the network setup, any existing error messages and when the fall occurred. Have Unitree support review the incident before further use.",
      ),
    };
  if (flow.id === "2-9-motor-calibration-failed-248")
    return {
      [flow.entry]: {
        type: "question",
        title: "Does the app show error 248?",
        body: "The A2 guide identifies error 248 as a motor reset failure during calibration. Use the existing error message only.",
        ...pictures(flow.nodes[flow.entry], true),
        callouts: [
          {
            level: "warning",
            text: "Do not repeat the calibration or move the affected motor.",
          },
        ],
        options: [
          { label: "Yes, the code was 248", next: "confirmed" },
          { label: "Another code or unsure", next: "different" },
        ],
      },
      confirmed: stop(
        "Include error 248 and the affected motor ID, if available, when requesting a motor assessment from Unitree support.",
      ),
      different: stop(
        "This procedure applies only to error 248. Record the exact code for Unitree support instead of applying this diagnosis.",
      ),
    };
  if (
    flow.id.startsWith("3-1-3-loss-of-communication-with-all-motors") ||
    flow.entry === "check_battery_contact"
  )
    return {
      [flow.entry]: {
        type: "question",
        title: "Which timeout did the app report?",
        body: "A whole-body motor timeout can involve the power supply. Use only the original app report. Do not change or reconnect the battery.",
        ...pictures(flow.nodes[flow.entry]),
        callouts: [{ level: "warning", text: keepClear }],
        options: [
          { label: "All motors plus a battery data timeout", next: "battery" },
          { label: "All motors without a battery alert", next: "review" },
          { label: "Not sure", next: "review" },
        ],
      },
      review: handoff(flow),
      battery: stop(
        "Include both the battery data timeout and the motor communication errors in your report for Unitree support.",
        electrical,
      ),
    };
  const limited = powerEvidence(flow) ?? observations(flow);
  if (limited) return limited;
  // These guides are technical interventions. Only the documented, already
  // observed symptoms can be selected, not a repair or an unverified cause.
  const symptom = symptomChecks.find(([pattern]) => pattern.test(flow.id));
  if (symptom) {
    const [, title, labels] = symptom;
    const meter = flow.id === "3-7-how-to-use-a-multimeter";
    return {
      [flow.entry]: {
        type: "question",
        title,
        body: meter
          ? "Only classify your question. No reading is needed."
          : "Use only information already available. Do not run the robot to reproduce the fault.",
        callouts: [{ level: "warning", text: meter ? electrical : keepClear }],
        options: [...labels, "Other or unsure"].map((label) => ({
          label,
          next: "review",
        })),
      },
      review: handoff(flow),
    };
  }
  const nodes: SopFlow["nodes"] = Object.create(null);
  const pending = [flow.entry];
  while (pending.length) {
    const id = pending.pop()!;
    if (Object.hasOwn(nodes, id)) continue;
    const raw = flow.nodes[id];
    const node = (nodes[id] = raw
      ? publicNode(flow, id, raw, ids)
      : handoff(flow));
    if (node.type === "jump" && node.return_to) pending.push(node.return_to);
    if (node.type !== "action" && node.type !== "question") continue;
    for (const choice of node.options ?? []) {
      if (risky(choice.label)) {
        choice.label = "Review with a technician";
        nodes[choice.next] = handoff(flow);
      } else pending.push(choice.next);
    }
  }
  // A stopped action must not still be requested by its incoming button.
  for (const node of Object.values(nodes)) {
    if (node.type !== "action" || node.options?.length !== 1) continue;
    const next = nodes[node.options[0].next];
    if (
      next?.type === "outcome" &&
      next.status === "escalate" &&
      next.callouts?.some((c) => c.level === "danger")
    ) {
      node.options[0].label = "Review next steps";
    }
  }
  return nodes;
}

export function customerSafePack(pack: SopPack): SopPack {
  const ids = new Set(pack.flows.map((f) => f.id));
  return {
    schema_version: pack.schema_version,
    meta: {
      product: pack.meta.product,
      version: pack.meta.version,
      lang: "en",
    },
    context_fields: pack.context_fields?.map(
      ({ id, label, type, options }) => ({
        id,
        label: maskPublic(label),
        type,
        options: options?.map(maskPublic),
      }),
    ),
    lookups: pack.lookups,
    flows: pack.flows.map((f) => {
      const nodes = projected(f, ids);
      const withSerial = Object.values(f.nodes).some(
        (n) => n.type === "outcome" && n.require_fields?.includes("sn"),
      );
      if (withSerial)
        for (const n of Object.values(nodes)) {
          if (n.type === "outcome" && n.status === "escalate")
            n.require_fields = ["sn"];
        }
      return {
        id: f.id,
        type: f.type,
        guideId: f.guideId,
        guideIds: f.guideIds,
        version: f.version,
        entry: f.entry,
        title: maskPublic(f.title),
        category: f.category && maskPublic(f.category),
        triggers: f.triggers?.map(maskPublic).filter((t) => !withheld.test(t)),
        nodes,
      };
    }),
  };
}
