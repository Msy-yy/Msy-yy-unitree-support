// Search vocabulary describes symptoms, never answers. An editor's new
// revision cannot inherit a prior revision's aliases or model permissions.
import vocabulary from "./topics.json";
import type { Guide } from "./types";
const termsById: Record<string, (string | number)[]> = vocabulary;
const ignored = new Set(
  (
    "a able about activated after again already also am an and another " +
    "any anymore anyone anything are around as at available away back be " +
    "been before best but by can cant case cause caused causes check " +
    "checking comes correct could customer describe details device devices did didnt do " +
    "does doesnt doing done dont during each else even every everytime exactly " +
    "explain failing find fix for found from get gets getting give gives " +
    "go good got happening happens has hasnt have having help her here " +
    "hes hey himself his how i id if im in including instead " +
    "into is isnt issue issues it itll its itself ive just keep " +
    "keeps know known left let like look looking machine made make makes " +
    "making many match may me mean means meant mentioned mode moment more " +
    "much my myself need never new no normal not now of official " +
    "often on once one only option or our out part person please " +
    "plus possible possibly problem problems purpose put question really reason received recently " +
    "refer requires right robot robotic say says see seeing seem seems seen " +
    "shall shot should show shown shows so solve some someone something sometimes " +
    "specific stays step still suddenly support sure taking tell than thanks that " +
    "thats the their them then there these they think this those though " +
    "to told tried trying understand unit unitree up use using versus via " +
    "want was wasnt way we well went what whats when where wheres " +
    "whether which while who why will with without wondering wont work working " +
    "works would yet you your"
  ).split(/\s+/),
);
const lexicon = new Map<string, string>();
for (const group of [
  "startup boot booting boots powerup started wakeup reboot starts restarted powered powering switchon",
  "move movement moving motion moves",
  "walk walking walks stride strides gait locomotion",
  "turn turns turning rotates rotate rotating rotation",
  "install installs installation installing installed",
  "manual documentation guide guides docs manuals booklet resources references handbook document documents resource materials instruction instructions quickstart",
  "drawing drawings diagrams diagram schematic schematics chart map",
  "config configuration configure configuring configured settings setting",
  "example sample samples examples demo demos",
  "sdk sdk2",
  "ros2 ros",
  "hand hands",
  "finger fingers thumb fingertip fingertips digits",
  "dexterous dex",
  "dex3 dex31",
  "joint joints actuator actuators motor motors servo servos",
  "axis axes",
  "number numbers num",
  "temperature temperatures temp heat heating hot overheating overheat overheated overheats thermal overtemp overtemperature",
  "stiff stiffness rigid rigidity lockedup",
  "force torque torques effort",
  "calibration calibrate calibrating calibrated recalibration recalibrate",
  "fault faults errors error failed fails failure failing",
  "warning alarm alert alerts warnings alarms flagged flags",
  "screen display monitor monitors screens displays",
  "noise loud noises noisy sounds knocking rattling rattle clicking click pop popping",
  "speaker sound audio volume",
  "speak speaking voice conversation speaks talk talking voices speech",
  "foot feet",
  "ankle ankles",
  "arm arms",
  "leg legs",
  "elbow elbows",
  "shoulder shoulders",
  "knee knees",
  "hip hips",
  "wrist wrists",
  "head neck",
  "waist trunk torso lumbar",
  "shift change changed changing behavior behaviour different",
  "replace replaced replacing replacement swap swapped",
  "impact hitting hit hits knock knocks brush brushes brushing collision collides collide catch catches tapping",
  "shake shakes shaking shaky jitter jittery vibration stutter stutters stuttering jerky jittering vibrate vibrates vibrating shudder oscillation oscillates trembling tremble wobble",
  "tilt tilted skew skewed crooked slanted rotated sloping angle angled",
  "load payload weight carrying carry loads",
  "balance unstable wobbly stability instability",
  "drift drifting drifts veers veer pulling pulls deviates deviation sideways",
  "stand standing stands stance",
  "locked lock locking",
  "fall fell falls falling collapse collapses collapsed",
  "forward forwards front",
  "backwards backward back",
  "offline lose disconnected disconnect disconnects timeout drops dropping lost unreachable drop disconnection dropout disconnecting timeouts dropped loses loss unresponsive outage",
  "connect connected connects connecting connection connectivity connections pairing pair paired bind binding bound linked linking pairedto",
  "remote gamepad controller handheld remotecontrol",
  "stick sticks joystick joysticks thumbsticks thumbstick",
  "battery batteries pack packs",
  "charger adaptor adapter chargers",
  "charge charging recharge recharging recharged charged",
  "cost charges price fees costs paid fee payment pay paying expenses",
  "led leds light lights lamp lamps indicator indicators",
  "blink blinks blinking flashes flashing flash pulsing",
  "voltage volts volt voltages",
  "meter multimeter voltmeter probes",
  "update updates updated updating upgrade upgrades upgraded upgrading patch",
  "transfer upload uploading uploaded send sending sent submit submitting",
  "logs log logging diagnosticlogs",
  "download downloads downloading",
  "app phone smartphone mobile cellphone application",
  "wifi wireless wlan",
  "ethernet wired lan rj45 cable",
  "port ports jack socket connector outlets outlet jacks sockets connectors",
  "accessory accessories spare spares parts",
  "link links communication communications comms talkingto",
  "network networking networks subnet",
  "ap hotspot",
  "access password passwords credentials username login signin permission permissions authorized authorization",
  "pc pcs computer computers processor processors computing cpu",
  "board boards mainboard motherboard hardware",
  "developer development develop developing dev",
  "service services",
  "model models",
  "spec specs specification specifications parameters parameter datasheet",
  "lidar laser scanner scanners lidarcloud radar",
  "camera cameras cam",
  "video image images picture pictures view feed footage stream streaming webcam displayvideo",
  "dark black blank",
  "stuck hangs hang hanging frozen freezes freeze",
  "empty missing disappeared absent gone disappear disappears unavailable",
  "red reddened",
  "green greenish",
  "enable activate activating activated enables",
  "disable stop deactivating deactivate disables shutdown off",
  "account accounts profile owner ownership",
  "soundless silent silence muted mute",
  "reset resetting restore restored recovery",
  "troubleshooting troubleshoot identify identifying diagnosis diagnose diagnosing detected detect detection",
  "damaged damage broken broke snapped cracked",
  "probe measure measuring measurement readings reading measured",
  "location located position place placed placement positions",
  "invoice invoicing receipt invoices billing",
  "shipping delivery courier carrier freight postage ship sendback",
  "repair repairs repairing repaired servicing",
  "acquire purchase buy buying order ordering getone sold",
  "china mainland chinese domestic",
  "speed fast faster velocity rate",
  "length long duration",
  "format type types kind",
  "code codes",
  "command commands commanding",
  "state states",
  "status statuses",
  "button buttons keys key",
  "press pressed pressing pushes",
  "serial sn serialnumber",
  "beginner introduction intro overview introductions basic basics",
  "cover casing shell housing enclosure",
  "mount mounts mounting mounted bracket fixings",
  "alignment align misaligned level leveling levelled",
  "software program tool tools utility utilitytools programs applicationsoftware",
  "dock docking docked",
  "estimate estimates quotation quote quoted",
  "internet online web",
  "firmware ota firmwareupdate",
  "confirm verification verify confirms confirmed",
  "cloud p2p peer",
  "3 three",
  "identifier identification",
]) {
  const tokens = group.split(" ");
  for (const t of tokens) lexicon.set(t, tokens[0]);
}
const models = new Set(
  "r1 g1 h2 h1 b2 b1 go2 go1 d1 z1 l1 l2 a1 a2 b2w a2w g1d go2w as2 as2w aliengo r1a".split(
    " ",
  ),
);
const weak = new Set(
  "support startup move update network install contact developer board guide documentation example app code error warning unitree phone number step status use position link lost fault connect robot power offline working control active need command replace normal main buy parts first fast charge part battery version question know recommend".split(
    " ",
  ),
);
function tokens(value: string) {
  const text = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\b(?:goes?|went|stay(?:s|ed)?) out\b/g, " dark ")
    .replace(/\ball about\b/g, " overview ")
    .replace(/\b(?:intro|basics|beginner)\b/g, " introduction ")
    .replace(/\blog into\b/g, " login ")
    .replace(/\bapp['’]s\b/g, " app ")
    .replace(/['’]/g, "")
    .replace(/\b(?:wi[- ]?fi)\b/g, "wifi")
    .replace(/\b(?:s\s*\/\s*n|serial no)\b/g, "serial")
    .replace(
      /\b(?:sdk|ros|dex|sp|pc|mid|xt|imu|im|d|usb|gxt|rtc|v|l|t)[-_ ]+(\d+[ia]?)\b/g,
      (m) => m.replace(/[_ -]/g, ""),
    )
    .replace(
      /\b(?:power(?:s|ing|ed)? (?:on|up)|switch(?:ed|ing)? on|turn(?:s|ed|ing)? on|boot up|start up)\b/g,
      " startup ",
    )
    .replace(/\b(?:sign|log)[ -]?in\b/g, " login ")
    .replace(/\b(?:access point)\b/g, " hotspot ")
    .replace(/\btype[ -]c\b|usb[ -]?c\b/g, " usbc ")
    .replace(
      /\b(?:time[sd]? out|not responding|stopped responding)\b/g,
      " timeout ",
    )
    .replace(/\b(step|stage|phase) one\b/g, "step 1")
    .replace(/\b(?:third party|aftermarket)\b/g, " custom ")
    .replace(/\b(?:stages?|phase)\b/g, "step")
    .replace(/\b(?:one|single|individual|isolated)\b/g, " single ")
    .replace(/\b(?:every|entire|all|whole)\b/g, " entire ")
    .replace(/\b(?:second|two|2nd)\b/g, " 2 ")
    .replace(/\b(?:three|third|3rd|last|final)\b/g, " 3 ")
    .replace(/\b(?:first|1st)\b/g, " 1 ")
    .replace(/\b(?:real ?sense|librealsense)\b/g, "realsense");
  const keys = new Set<string>();
  for (let w of text.match(/[a-z0-9]+/g) ?? []) {
    if (ignored.has(w) || models.has(w) || (w.length === 1 && !/\d/.test(w)))
      continue;
    if (!lexicon.has(w) && w.length > 4 && w.endsWith("s") && !w.endsWith("ss"))
      w = w.slice(0, -1);
    keys.add(lexicon.get(w) || w);
  }
  return keys;
}
type Doc = {
  title: Set<string>;
  tags: Set<string>;
  keywords: Set<string>;
  body: Set<string>;
  notes: Set<string>;
};
const cache = new WeakMap<Guide, Doc>();
function doc(g: Guide) {
  let indexed = cache.get(g);
  if (indexed) return indexed;
  const meta = Object.hasOwn(termsById, g.id) ? termsById[g.id] : undefined;
  indexed = {
    title: tokens(g.title),
    tags: tokens(meta?.[0] === g.version ? String(meta[1]) : ""),
    keywords: tokens(g.keywords.join(" ")),
    body: tokens(g.summary),
    notes: tokens(g.steps.map((s) => s.title + " " + s.body).join(" ")),
  };
  cache.set(g, indexed);
  return indexed;
}
export function topicRank(query: string, pool: Guide[]) {
  const words = [...tokens(query)];
  if (!words.length) return [];
  // Weight uncommon symptoms above routine support terms. A match buried
  // in a procedure contributes context, but is never a strong anchor.
  const counts = words.map(() => 0);
  const rows = pool.map((g) => {
    const d = doc(g);
    const weights = words.map((w, i) => {
      const main = d.title.has(w),
        manual = d.tags.has(w),
        strong = d.keywords.has(w),
        body = d.body.has(w),
        step = d.notes.has(w);
      if (main || manual || strong || body || step) counts[i]++;
      return (
        (main
          ? 1
          : manual
            ? 0.96
            : strong
              ? 0.84
              : body
                ? 0.56
                : step
                  ? 0.3
                  : 0) +
        (main && manual ? 0.1 : 0) +
        ((manual || main) && (strong || body) ? 0.07 : 0)
      );
    });
    return { g, weights };
  });
  const value = words.map(
    (w, i) =>
      (weak.has(w) ? 0.74 : 1) *
      (1 + Math.log((pool.length + 10) / (counts[i] + 3)) * 0.48),
  );
  const denom =
    counts.reduce((s, c, i) => s + value[i] * (c ? 1 : 0.5), 0) || 1;
  return rows
    .map(({ g, weights }) => {
      const matches = weights.filter(Boolean).length,
        anchors = weights.filter((x) => x >= 0.8).length;
      const hit = words.filter((_, i) => weights[i] > 0.5);
      const score = weights.reduce((s, x, i) => s + x * value[i], 0) / denom;
      return { g, score, hit, anchors, matches, words };
    })
    .filter((r) => r.matches && r.hit.length)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.anchors - a.anchors ||
        b.matches - a.matches ||
        // A database reorder must not change which four options can be
        // confirmed. Prefer the SOP over an equally relevant help article.
        Number(a.g.id.startsWith("hc-")) - Number(b.g.id.startsWith("hc-")) ||
        a.g.title.localeCompare(b.g.title, "en") ||
        a.g.id.localeCompare(b.g.id, "en"),
    );
}

export function hasVocabulary(g: Guide) {
  return Object.hasOwn(termsById, g.id) && termsById[g.id][0] === g.version;
}
