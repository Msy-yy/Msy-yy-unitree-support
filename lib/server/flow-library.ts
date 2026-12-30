import { containsRisk } from "../engine";
import bindings from "../../sop-packs/bindings.json";
import approved from "../../sop-packs/approved.json";
import a2 from "../../sop-packs/a2/a2.sop.json";
import g1 from "../../sop-packs/g1/g1.sop.json";
import h2 from "../../sop-packs/h2/h2.sop.json";
import r1 from "../../sop-packs/r1/r1.sop.json";
import type { Entry, Guide, Product } from "../types";
import type { Workspace } from "./workspace";
import type { SopFlow, SopPack } from "../sop-pack";
import { validateSopPack } from "../sop-pack";
import { customerSafePack } from "../flow-safety";
import { editedFlow } from "../flow-editor";
import { SupportError } from "./security";

type Corpus = { products: Product[]; guides: Guide[] };
const sources: Record<string, SopPack> = {
  a2,
  g1,
  h2,
  r1,
} as unknown as Record<string, SopPack>;
type Binding = {
  withheld?: number;
  packId: string;
  id: string;
  versions: Record<string, number>;
};
const registry = new Map<string, Binding>(Object.entries(bindings));
const photos = new Map(Object.entries(approved));
function template(b: Binding) {
  return sources[b.packId].flows.find((f) => f.id === b.id)!;
}
function nodeImages(flow: SopFlow) {
  return Object.values(flow.nodes).flatMap((n) => [
    ...(n.media || []).map((item) => item.url),
    ...(n.images || []),
    ...(n.image ? [n.image] : []),
  ]);
}

function scope(model: string, ids: string[]) {
  return (
    (model !== "a2" || (ids.includes("a2") && ids.includes("a2w"))) &&
    ids.length > 0 &&
    ids.every((id) => id === model || (model === "a2" && id === "a2w"))
  );
}
export function adminProcedure(
  entry: Entry,
  live: Record<string, number>,
): Entry {
  const binding = registry.get(entry.id);
  if (!binding) return entry;
  const flow = template(binding);
  const related = Object.keys(binding.versions).filter((id) => id !== entry.id);
  const edits = entry.interactive;
  const paused =
    (!edits && entry.version !== binding.versions[entry.id]) ||
    related.some(
      (id) => live[id] !== (edits?.linkedVersions || binding.versions)[id],
    );
  const pack = sources[binding.packId];
  const edited = editedFlow(flow, edits);
  const safe = customerSafePack({
    ...pack,
    flows: [
      edited,
      ...pack.flows.filter((f) => f.id !== flow.id && f.type === "subflow"),
    ],
  }).flows[0];
  const guarded = Object.keys(flow.nodes).filter((id) => {
    const n = safe.nodes[id];
    return (
      !n ||
      n.type !== flow.nodes[id].type ||
      n.body !== edited.nodes[id].body ||
      n.title !== edited.nodes[id].title ||
      (n.type === "outcome" && n.status === "escalate") ||
      /overheat|leakage/.test(flow.id)
    );
  });
  const withheld =
    (binding.withheld || 0) +
    nodeImages(flow).filter((url) => !photos.has(url)).length;
  return {
    ...entry,
    interactive: edits ?? { enabled: !paused, changes: {} },
    procedure: {
      model: binding.packId,
      template: flow,
      preview: protectMedia({ ...pack, flows: [safe] }, binding.packId)
        .flows[0],
      linked: related,
      withheld,
      guarded,
      paused,
    },
  };
}

// The admin payload may change wording/targets, never product bindings, source
// artwork, safety overrides or measurement limits. Reject cycles and dead ends.
export function checkFlowEdit(
  entry: Entry,
  live: Record<string, number>,
  prior?: Entry,
) {
  const binding = registry.get(entry.id);
  if (!binding) {
    if (entry.interactive)
      throw new SupportError(
        "No interactive procedure is linked to this guide.",
      );
    return;
  }
  if (!prior) throw new SupportError("Reserved SOP identifier.");
  const edit = entry.interactive ??
    prior.interactive ?? { enabled: false, changes: {} };
  if (edit.enabled && !scope(binding.packId, entry.products))
    throw new SupportError(
      "Keep this procedure within its original product family.",
    );
  try {
    const flow = editedFlow(template(binding), edit);
    const seen = new Set<string>(),
      stack = new Set<string>();
    function walk(id: string) {
      if (stack.has(id) || !Object.hasOwn(flow.nodes, id)) throw Error();
      if (seen.has(id)) return;
      stack.add(id);
      const node = flow.nodes[id];
      if (node.type === "action" || node.type === "question")
        node.options?.forEach((o) => walk(o.next));
      if (node.type === "measurement") {
        node.branches.forEach((b) => walk(b.next));
        if (node.otherwise) walk(node.otherwise);
      }
      if (node.type === "jump" && node.return_to) walk(node.return_to);
      stack.delete(id);
      seen.add(id);
    }
    walk(flow.entry);
    if (
      Object.keys(flow.nodes).some((id) => !seen.has(id)) &&
      Object.values(edit.changes).some((e) => e.choices)
    )
      throw Error();
  } catch {
    throw new SupportError(
      "Check the procedure. Every choice must lead to a valid step without loops or unreachable steps.",
    );
  }
  entry.interactive = {
    ...edit,
    linkedVersions: Object.fromEntries(
      Object.keys(binding.versions)
        .filter((id) => id !== entry.id)
        .map((id) => [id, live[id] || 0]),
    ),
  };
}
function protectMedia(pack: SopPack, model: string) {
  for (const f of pack.flows)
    for (const n of Object.values(f.nodes)) {
      delete n.image;
      delete n.images;
      if (n.media)
        n.media = n.media.flatMap((m) => {
          const hash = photos.get(m.url);
          return hash && m.url.startsWith("/sop-packs/" + model + "/")
            ? [{ ...m, url: "/api/flows/" + model + "/" + hash }]
            : [];
        });
    }
  return pack;
}
export function packKey(pack: SopPack) {
  return Object.keys(sources).find(
    (id) => sources[id].meta.product === pack.meta.product,
  )!;
}
function compile(corpus: Corpus, entries?: Map<string, Entry>): SopPack[] {
  const visible = new Map(corpus.guides.map((g) => [g.id, g]));
  const groups = new Map<string, SopFlow[]>();
  for (const [guideId, b] of registry) {
    const guide = visible.get(guideId);
    const edit = entries?.get(guideId)?.interactive;
    if (
      !guide ||
      (edit ? !edit.enabled : guide.version !== b.versions[guideId])
    )
      continue;
    const guideIds = Object.keys(b.versions);
    if (
      !guideIds.every((id) => {
        const g = visible.get(id);
        return (
          g &&
          !g.reference &&
          !g.quality &&
          scope(b.packId, g.products) &&
          (id === guideId ||
            g.version === (edit?.linkedVersions || b.versions)[id])
        );
      })
    )
      continue;
    const flow = editedFlow(template(b), edit);
    const list = groups.get(b.packId) ?? [];
    list.push({
      ...flow,
      guideId,
      guideIds,
      version: guide.version,
      title: guide.title,
      triggers: [
        ...new Set([
          flow.title,
          ...(flow.triggers || []),
          ...guide.codes,
          ...guide.keywords,
        ]),
      ],
    });
    groups.set(b.packId, list);
  }
  return [...groups].flatMap(([model, flows]) => {
    const safe = protectMedia(
      customerSafePack({ ...sources[model], flows }),
      model,
    );
    if (!validateSopPack(safe).valid) return [];
    for (const flow of safe.flows) {
      flow.guideRefs = (flow.guideIds ?? []).flatMap((id) => {
        const g = visible.get(id);
        if (!g || g.reference || g.quality) return [];
        const text = [
          g.title,
          g.summary,
          g.warning,
          ...g.steps.flatMap((s) => [s.title, s.body, s.check]),
        ].join(" ");
        return containsRisk(text) ||
          /\b(?:multimeter|voltage|leakage|disassembly|calibration|emergency|replace|repair|restart|reboot|power on|power off)\b/i.test(
            text,
          )
          ? []
          : [{ id, title: g.title, version: g.version }];
      });
    }
    return [safe];
  });
}
export function publishedPacks(state: Workspace, corpus: Corpus) {
  const current = new Map<string, Entry>();
  for (const e of [...state.entries, ...state.history])
    if (e.version === state.live[e.id]) current.set(e.id, e);
  return compile(corpus, current);
}
const recoveryCache = new WeakMap<Corpus, SopPack[]>();
export function recoveryPacks(snapshot: Corpus) {
  let packs = recoveryCache.get(snapshot);
  if (!packs) {
    packs = compile(snapshot);
    recoveryCache.set(snapshot, packs);
  }
  return packs;
}
