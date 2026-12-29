"use client";

import { useEffect, useState } from "react";
import { ChevronDown, RefreshCw, Trash2 } from "lucide-react";
import {
  caseRequest,
  caseStates,
  type CaseDashboard,
  type GroupRow,
} from "../../lib/cases";
import { dateText } from "./ui";
import "./case-analytics.css";

const outcomes = {
  active: "Active",
  solved: "Solved",
  handoff: "Handoff",
  safety: "Safety",
  unknown: "Unknown",
};
const views = {
  model: "Model",
  fault: "Fault category",
  guide: "Guide",
  repeat: "Repeated problems",
  reason: "Reason",
  quality: "SOP gaps & conflicts",
  channel: "Contact channel",
};
type Dimension = keyof typeof views;
function rate(row: GroupRow) {
  return row.count ? ((100 * row.solved) / row.count).toFixed(1) + "%" : "—";
}
function Breakdown({ data }: { data: CaseDashboard }) {
  const [sort, setSort] = useState<Dimension>("model");
  const [limit, setLimit] = useState(8);
  const [filter, setFilter] = useState("");
  const rows = data.by[sort].filter((i) =>
    i.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <div className="ucase-breakdown">
      <div className="ua-spread">
        <select
          aria-label="Group cases by"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as Dimension);
            setLimit(8);
            setFilter("");
          }}
        >
          {Object.entries(views).map(([val, name]) => (
            <option key={val} value={val}>
              {name}
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Filter rows"
          aria-label="Filter case groups"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(8);
          }}
        />
      </div>
      {sort === "guide" && (
        <small>
          Each guide counts once per case. A case that used multiple guides
          contributes its final outcome to each guide.
        </small>
      )}
      {sort === "repeat" && (
        <small>
          Groups with two or more separate cases for the same model, category
          and guide. Customers are never linked across cases.
        </small>
      )}
      {sort === "reason" && (
        <small>
          Last recorded support reason per case, whether or not the customer
          selected a contact channel.
        </small>
      )}
      {sort === "quality" && (
        <small>
          Cases involving a missing guide, conflicting guidance or an article
          flagged for review.
        </small>
      )}
      {rows.length ? (
        <div className="ua-table">
          <table>
            <thead>
              <tr>
                <th>{views[sort]}</th>
                <th>Cases</th>
                <th>Resolution</th>
                {caseStates.map((s) => (
                  <th key={s}>{outcomes[s]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((row) => (
                <tr key={row.name}>
                  <td>{row.name}</td>
                  <td>{row.count}</td>
                  <td>{rate(row)}</td>
                  {caseStates.map((s) => (
                    <td key={s}>{row[s]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ua-muted">No cases in this group yet.</p>
      )}
      {rows.length > limit && (
        <button className="ua-btn" onClick={() => setLimit(limit + 20)}>
          Show more
        </button>
      )}
    </div>
  );
}
export function CaseAnalytics({
  reportsOnly = false,
}: {
  reportsOnly?: boolean;
}) {
  const [data, setData] = useState<CaseDashboard>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [days, setDays] = useState("90");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  async function update(op: string, params: object = {}) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      const result = await caseRequest<CaseDashboard>(op, params);
      setData(result);
      setDays(String(result.retention));
      if (op === "retention") setNotice("Report retention updated.");
      if (op === "deleteReport")
        setNotice("Report deleted. Anonymous totals are unchanged.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load cases.");
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    void update(reportsOnly ? "dashboard" : "summary");
  }, [reportsOnly]);
  const valid =
    Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 365;
  return (
    <section
      className="ua-panel ucase"
      aria-label={reportsOnly ? "Shared reports" : "Case outcomes"}
    >
      <div className="ua-panel-head">
        <h2>{reportsOnly ? "Shared reports" : "Case outcomes"}</h2>
        <button
          type="button"
          aria-label={reportsOnly ? "Refresh reports" : "Refresh cases"}
          className="ua-btn ua-quiet"
          disabled={pending}
          onClick={() =>
            void update(
              reportsOnly ? "dashboard" : "summary",
              reportsOnly ? { offset: data?.offset || 0 } : {},
            )
          }
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {error && (
        <div className="ua-pad" role="alert">
          {error}
        </div>
      )}
      {!data && pending && (
        <div className="ua-pad ua-muted" role="status">
          Loading…
        </div>
      )}
      {data &&
        (reportsOnly ? (
          <div className="ua-stack ua-pad">
            <div className="ua-spread">
              <span>
                <strong>
                  {data.reportCount} consented{" "}
                  {data.reportCount === 1 ? "report" : "reports"}
                </strong>
                <br />
                <small>
                  Only customer-approved summaries are saved. Reports expire
                  after {data.retention} days.
                </small>
              </span>
              <form
                className="ua-actions"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!valid || Number(days) === data.retention) return;
                  if (
                    Number(days) < data.retention &&
                    !window.confirm(
                      "Shortening retention will permanently delete reports older than " +
                        days +
                        " days. Continue?",
                    )
                  )
                    return;
                  void update("retention", { days: Number(days) });
                }}
              >
                <label>
                  Keep for{" "}
                  <input
                    type="number"
                    min="1"
                    max="365"
                    required
                    value={days}
                    aria-label="Report retention in days"
                    onChange={(e) => setDays(e.target.value)}
                  />{" "}
                  days
                </label>
                <button
                  type="submit"
                  className="ua-btn"
                  disabled={
                    pending || !valid || Number(days) === data.retention
                  }
                >
                  Save
                </button>
              </form>
            </div>
            {notice && <p role="status">{notice}</p>}
            {data.reports.map((r) => (
              <details key={r.key}>
                <summary>
                  <ChevronDown size={16} />
                  <strong>
                    {r.product || "Unspecified"} · {r.fault}
                  </strong>
                  <span>{r.guide || r.reason}</span>
                  <small>{dateText(r.created, true)}</small>
                </summary>
                <div className="ua-stack ua-pad">
                  <p className="ucase-report">{r.summary}</p>
                  <div className="ua-spread">
                    <small>
                      {r.reason}
                      {r.channel && " · " + r.channel}
                      {!!r.version && " · Guide v" + r.version} · Expires{" "}
                      {dateText(r.created + data.retention * 86400000, true)}
                    </small>
                    <button
                      type="button"
                      disabled={pending}
                      className="ua-btn ua-danger"
                      onClick={() => {
                        if (
                          window.confirm(
                            "Permanently delete this report? Anonymous case counts will be kept.",
                          )
                        )
                          void update("deleteReport", {
                            key: r.key,
                            offset: data.offset,
                          });
                      }}
                    >
                      <Trash2 size={15} /> Delete report
                    </button>
                  </div>
                </div>
              </details>
            ))}
            {data.reportCount > 25 && (
              <div className="ua-actions">
                <button
                  className="ua-btn"
                  disabled={pending || !data.offset}
                  onClick={() =>
                    void update("dashboard", { offset: data.offset - 25 })
                  }
                >
                  Previous
                </button>
                <small>
                  {data.offset + 1}–{data.offset + data.reports.length} of{" "}
                  {data.reportCount}
                </small>
                <button
                  className="ua-btn"
                  disabled={pending || data.offset + 25 >= data.reportCount}
                  onClick={() =>
                    void update("dashboard", { offset: data.offset + 25 })
                  }
                >
                  Next
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="ua-pad ua-stack">
            <div className="ucase-metrics">
              <div>
                <small>Confirmed resolution</small>
                <strong>{rate(data.totals)}</strong>
                <small>
                  {data.totals.solved} of {data.totals.count} cases
                </small>
              </div>
              {caseStates.map((s) => (
                <div key={s}>
                  <small>{outcomes[s]}</small>
                  <strong>{data.totals[s]}</strong>
                </div>
              ))}
            </div>
            <small>
              Each problem counts once. Only a customer confirmation counts as
              solved. Handoffs require a channel selection. Leaving or 30
              minutes of inactivity marks an active case unknown. Safety cases
              stay separate.
            </small>
            <div className="ua-spread">
              <button
                className="ua-btn"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? "Hide" : "Show"} breakdown <ChevronDown size={15} />
              </button>
              <a href="#issues" className="ua-link">
                Shared reports · {data.reportCount}
              </a>
            </div>
            {open && <Breakdown data={data} />}
          </div>
        ))}
    </section>
  );
}
