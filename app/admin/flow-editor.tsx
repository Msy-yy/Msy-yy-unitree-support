"use client";
import { useState } from "react";
import type { Entry } from "../../lib/types";
import { editedFlow, type FlowEdit } from "../../lib/flow-editor";
import { guidePath, useAdmin } from "./context";
import { Button } from "./ui";

type Props = { draft: Entry; update: (patch: Partial<Entry>) => void };
export function ProcedureEditor({ draft, update }: Props) {
  const { state } = useAdmin();
  const procedure = draft.procedure!;
  const edit = draft.interactive!;
  const flow = editedFlow(procedure.template, edit);
  const [id, select] = useState(flow.entry);
  const n = flow.nodes[id];
  const choices =
    n.type === "question" || n.type === "action" ? n.options : undefined;
  const label = (key: string) =>
    flow.nodes[key]?.title || key.replaceAll("_", " ");
  function change(patch: FlowEdit["changes"][string]) {
    update({
      interactive: {
        ...edit,
        changes: { ...edit.changes, [id]: { ...edit.changes[id], ...patch } },
      },
    });
  }
  return (
    <section className="ua-panel">
      <div className="ua-panel-head">
        <h2>Interactive troubleshooting</h2>
        <span className="ua-badge ua-blue">
          {Object.keys(flow.nodes).length} steps
        </span>
      </div>
      <div className="ua-pad ua-stack">
        <label>
          <input
            type="checkbox"
            checked={edit.enabled}
            onChange={(e) =>
              update({ interactive: { ...edit, enabled: e.target.checked } })
            }
          />{" "}
          Offer the interactive procedure with this guide
        </label>
        <small>
          Review both formats together. Publishing updates the guide and its
          procedure. Disabling the procedure keeps the written guide available.
        </small>
        {procedure.paused && (
          <aside className="ua-source-checks">
            A linked release changed. Check the linked guides and save a new
            reviewed revision before resuming this procedure.
          </aside>
        )}
        {!!procedure.linked.length && (
          <details>
            <summary>
              Related steps · {procedure.linked.length} other guides
            </summary>
            {procedure.linked.map((key) => (
              <p key={key}>
                <a className="ua-link" href={guidePath(key)}>
                  {state.entries.find((e) => e.id === key)?.title || key}
                </a>{" "}
                · {state.live?.[key] ? "v" + state.live[key] : "Offline"}
              </p>
            ))}
          </details>
        )}
        {!!procedure.withheld && (
          <small>
            {procedure.withheld} source image or link references withheld from
            customer view.
          </small>
        )}
        <label className="ua-field">
          Procedure step
          <select value={id} onChange={(e) => select(e.target.value)}>
            {Object.keys(flow.nodes).map((key, i) => (
              <option value={key} key={key}>
                {i + 1}. {label(key)} {key === flow.entry ? " · Start" : ""}
              </option>
            ))}
          </select>
        </label>
        <div className="ua-spread">
          <strong>
            {n.type === "outcome"
              ? "Outcome · " + n.status.replaceAll("_", " ")
              : n.type === "jump"
                ? "Linked procedure"
                : n.type === "measurement"
                  ? "Recorded measurement"
                  : n.type === "action"
                    ? "Instruction"
                    : "Question"}
          </strong>
          {edit.changes[id] && (
            <Button
              onClick={() => {
                const changes = { ...edit.changes };
                delete changes[id];
                update({ interactive: { ...edit, changes } });
              }}
            >
              Restore original step
            </Button>
          )}
        </div>
        {procedure.guarded.includes(id) && (
          <aside className="ua-source-checks">
            Service reference. Customer safety rules can replace or hide this
            step. Editing the source does not override these rules.
          </aside>
        )}
        <label className="ua-field">
          Step title
          <input
            maxLength={300}
            value={n.title ?? ""}
            onChange={(e) => change({ title: e.target.value || undefined })}
          />
        </label>
        <label className="ua-field">
          Step text
          <textarea
            rows={5}
            maxLength={6000}
            value={
              (n.type === "outcome" ? n.summary : undefined) ??
              n.body ??
              n.text ??
              ""
            }
            onChange={(e) => change({ body: e.target.value })}
          />
        </label>
        {n.callouts?.map((c, i) => (
          <small key={i}>{c.text}</small>
        ))}
        {choices?.map((option, i) => {
          const patch = (value: Partial<typeof option>) =>
            change({
              choices: choices.map((o, j) =>
                j === i ? { ...o, ...value } : o,
              ),
            });
          return (
            <div key={i} className="ua-grid">
              <label className="ua-field">
                Choice {i + 1}
                <input
                  maxLength={500}
                  value={option.label}
                  onChange={(e) => patch({ label: e.target.value })}
                />
              </label>
              <label className="ua-field">
                Next step
                <select
                  value={option.next}
                  onChange={(e) => patch({ next: e.target.value })}
                >
                  {Object.keys(flow.nodes)
                    .filter((k) => k !== id)
                    .map((k) => (
                      <option key={k} value={k}>
                        {label(k)}
                      </option>
                    ))}
                </select>
              </label>
              <Button onClick={() => select(option.next)}>
                Follow choice {i + 1}
              </Button>
            </div>
          );
        })}
        {n.type === "measurement" && (
          <>
            <small>Protected measurement rules</small>
            {n.branches.map((b, i) => (
              <p key={i}>
                {b.op} {b.value} {n.unit} → {label(b.next)}
              </p>
            ))}
            <p>Outside range → Technical assessment</p>
          </>
        )}
        {n.type === "jump" && (
          <p>
            {state.entries.find(
              (e) =>
                e.procedure?.template.id === n.target_flow &&
                e.procedure.model === procedure.model,
            )?.title ?? "Linked guide unavailable"}
          </p>
        )}
      </div>
    </section>
  );
}
