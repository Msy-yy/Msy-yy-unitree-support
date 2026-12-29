import type { Guide } from "./types";

// Local, field-weighted document search. The body, checks, warning and
// illustrations stay on the support server, even with a remote vector index.
const stop = new Set(
  "i you a an the for at this that my your on in to and or how can do does me have from use using where is are of with it need if cannot not could please what which will unitree robot device problem issue help tell there why when".split(
    " ",
  ),
);
const aliases = new Map(
  Object.entries({
    cellphone: "app",
    mobile: "app",
    application: "app",
    smartphone: "app",
    phone: "app",
    pair: "connect",
    paired: "connect",
    pairing: "connect",
    connection: "connect",
    connecting: "connect",
    connections: "connect",
    connectivity: "connect",
    disconnected: "connect",
    log: "logs",
    sending: "upload",
    send: "upload",
    uploading: "upload",
    controller: "remote",
    gamepad: "remote",
    joystick: "stick",
    batteries: "battery",
    charging: "charge",
    motors: "motor",
    joints: "joint",
    indicator: "led",
    lights: "led",
    flashes: "flash",
    blinking: "flash",
    flashing: "flash",
    wireless: "wifi",
    sn: "serial",
    screenshot: "screen",
    errors: "error",
    upgrading: "update",
    upgrade: "update",
    updating: "update",
    cameras: "camera",
    jittering: "jitter",
    shakes: "shake",
    shaking: "shake",
    serialnumber: "serial",
  }),
);
function terms(value: string) {
  const s = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/wi[- ]fi/g, "wifi")
    .replace(/\b(?:ros|sdk) 2\b/g, (x) => x.replace(" ", ""));
  return new Set(
    (s.match(/[a-z0-9]+/g) ?? [])
      .filter((x) => x.length > 1 && !stop.has(x))
      .map((x) => aliases.get(x) || x),
  );
}
export function localRank(query: string, guides: Guide[]) {
  const counts = new Map<string, number>();
  const rows = guides.map((guide) => {
    const head = terms(
      [guide.title, ...guide.codes, ...guide.keywords].join(" "),
    );
    const core = terms(guide.summary);
    const body = terms(
      [
        guide.warning,
        ...guide.steps.flatMap((s) => [s.title, s.body, s.check]),
      ].join(" "),
    );
    for (const t of new Set([...head, ...core, ...body]))
      counts.set(t, (counts.get(t) || 0) + 1);
    return { guide, head, core, body };
  });
  const needle = terms(query);
  const idf = (w: string) =>
    1 + Math.log((guides.length + 1) / ((counts.get(w) || 0) + 1));
  const norm = [...needle].reduce((s, w) => s + idf(w), 0) || 1;
  return rows
    .map(({ guide, head, core, body }) => {
      let score = 0,
        overlap = 0,
        strong = 0;
      for (const w of needle) {
        const factor = head.has(w)
          ? 1
          : core.has(w)
            ? 0.76
            : body.has(w)
              ? 0.58
              : 0;
        if (factor) {
          score += factor * idf(w);
          overlap++;
          if (factor >= 0.76) strong++;
        }
      }
      return { guide, score: score / norm, overlap, strong };
    })
    .sort((a, b) => b.score - a.score || b.strong - a.strong);
}

// Reciprocal rank fusion preserves exact terminology and dense paraphrases.
// Irrelevant zero-hit text rows must not displace a semantic hit.
export function fuse(
  sparse: ReturnType<typeof localRank>,
  dense: { guide: Guide; score: number }[],
) {
  const ranked = new Map<string, { guide: Guide; score: number }>();
  for (const list of [dense, sparse.filter((r) => r.score > 0)]) {
    list.slice(0, 24).forEach(({ guide }, n) => {
      const item = ranked.get(guide.id) ?? { guide, score: 0 };
      item.score += 1 / (15 + n);
      ranked.set(guide.id, item);
    });
  }
  return [...ranked.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map((r) => r.guide);
}
