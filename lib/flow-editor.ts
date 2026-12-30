import type { SopFlow } from "./sop-pack";

export type FlowEdit = {
  enabled: boolean;
  changes: Record<
    string,
    {
      title?: string;
      body?: string;
      choices?: { label: string; next: string }[];
    }
  >;
  // Set by the server. An updated dependency pauses the affected procedure.
  linkedVersions?: Record<string, number>;
};

export type Procedure = {
  model: string;
  template: SopFlow;
  preview: SopFlow;
  linked: string[];
  withheld: number;
  guarded: string[];
  paused?: boolean;
};

// The immutable source topology and original media stay on the server. Editors
// store only per-revision changes, never an additional copy of the source.
export function editedFlow(source: SopFlow, edit?: FlowEdit) {
  const flow = structuredClone(source);
  for (const [id, patch] of Object.entries(edit?.changes ?? {})) {
    if (!Object.hasOwn(flow.nodes, id)) throw Error("Unknown procedure step");
    const node = flow.nodes[id];
    node.editorOverride = true;
    if (patch.title !== undefined) node.title = patch.title;
    if (patch.body !== undefined) {
      if (node.type === "outcome") node.summary = patch.body;
      else {
        node.body = patch.body;
        delete node.text;
      }
    }
    if (patch.choices) {
      if (
        (node.type !== "question" && node.type !== "action") ||
        !node.options ||
        patch.choices.length !== node.options.length
      )
        throw Error("Invalid procedure choices");
      node.options = patch.choices;
    }
  }
  return flow;
}
