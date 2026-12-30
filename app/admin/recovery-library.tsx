"use client";

import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  LockKeyhole,
  LogOut,
  RefreshCw,
} from "lucide-react";
import type { Figure, Guide, RecoveryAdminState } from "../../lib/types";
import {
  Button,
  dateText,
  Empty,
  Header,
  Modal,
  Notice,
  SearchBox,
} from "./ui";
import "./recovery-library.css";

const pageSize = 12;

function Illustration({ figure }: { figure: Figure }) {
  const [missing, setMissing] = useState(false);
  return (
    <figure>
      {missing ? (
        <small role="status">This illustration is unavailable.</small>
      ) : (
        <a href={figure.image} target="_blank" rel="noopener noreferrer">
          <img
            src={figure.image}
            alt={figure.caption || "Open full illustration"}
            loading="lazy"
            onError={() => setMissing(true)}
          />
        </a>
      )}
      <figcaption>
        {figure.caption}
        {figure.page && " · p. " + figure.page}
      </figcaption>
    </figure>
  );
}

function GuideBody({ guide }: { guide: Guide }) {
  const figures = guide.figures || [];
  const note =
    guide.reference === "empty"
      ? "Index only. No instructions are available."
      : guide.quality === "safety"
        ? "Service reference only. No self-repair procedure is available."
        : guide.quality === "conflict"
          ? "The sources disagree. Confirm your exact version with support."
          : guide.reference
            ? "Reference only. Verification is pending."
            : "";
  return (
    <>
      <Notice message={note} />
      <p>{guide.summary}</p>
      <Notice message={guide.warning || ""} />
      {figures.map((f, i) =>
        f.step === undefined || !guide.steps[f.step] ? (
          <Illustration key={i} figure={f} />
        ) : null,
      )}
      {guide.steps.map((step, i) => (
        <section key={i}>
          <h3>
            {i + 1}. {step.title}
          </h3>
          <p>{step.body}</p>
          {step.check && (
            <p>
              <strong>Check</strong> · {step.check}
            </p>
          )}
          {figures.map((f, j) =>
            f.step === i ? <Illustration key={j} figure={f} /> : null,
          )}
          {step.image && !figures.some((f) => f.image === step.image) && (
            <Illustration figure={{ image: step.image, caption: step.title }} />
          )}
        </section>
      ))}
      {guide.citation && (
        <a
          className="ua-link"
          href={guide.citation}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open Unitree Help Center article ↗
        </a>
      )}
    </>
  );
}

export function RecoveryLibrary({
  state,
  onLogout,
  onRefresh,
  busy,
  error,
}: {
  state: RecoveryAdminState;
  onLogout: () => void;
  onRefresh: () => void;
  busy: boolean;
  error: string;
}) {
  const [query, setQuery] = useState("");
  const [model, setModel] = useState("");
  const [interactive, setInteractive] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");

  const library = useMemo(() => {
    const models = new Map(state.products.map((p) => [p.id, p.name]));
    const procedures = new Map(
      state.procedures.flatMap((p) =>
        [p.guideId, ...p.guideIds].map((id) => [id, p] as const),
      ),
    );
    return state.guides.map((guide) => {
      const scope =
        guide.products.map((id) => models.get(id) || id).join(", ") ||
        "All models";
      const procedure = procedures.get(guide.id);
      const text = [
        scope,
        guide.title,
        guide.summary,
        ...guide.keywords,
        ...guide.codes,
        guide.warning,
        ...guide.steps.flatMap((s) => [s.title, s.body, s.check]),
        procedure?.title,
      ]
        .join(" ")
        .toLowerCase();
      return { guide, scope, procedure, text };
    });
  }, [state]);

  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = library.filter(
    ({ guide, procedure, text }) =>
      (!model || !guide.products.length || guide.products.includes(model)) &&
      (!interactive || !!procedure) &&
      terms.every((term) => text.includes(term)),
  );
  const start =
    Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1)) *
    pageSize;
  const current = library.find((row) => row.guide.id === selected);
  const related = current?.procedure
    ? library.filter(
        (row) => row.procedure === current.procedure && row !== current,
      )
    : [];

  return (
    <div className="ut-admin ua-recovery">
      <header className="ua-spread">
        <div className="ua-actions">
          <img src="/unitree.svg" width="118" alt="Unitree" />
          <strong>Support admin</strong>
        </div>
        <div className="ua-actions">
          <a
            className="ua-btn"
            href="/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Help Center <ArrowUpRight size={16} />
          </a>
          <Button icon={LogOut} onClick={onLogout} disabled={busy}>
            Sign out
          </Button>
        </div>
      </header>
      <main>
        <Header
          title="Published guides"
          subtitle={
            state.guides.length +
            " guides · " +
            state.procedures.length +
            " interactive procedures"
          }
        >
          <Button icon={RefreshCw} busy={busy} onClick={onRefresh}>
            Refresh
          </Button>
        </Header>
        <div className="ur-status">
          <LockKeyhole size={18} />
          <div>
            <strong>Read-only access</strong>
            <p>
              The database is temporarily unavailable. You can browse published
              guides. Sign in again when service returns to edit guides and
              manage settings.
            </p>
            <p>
              Snapshot from {dateText(state.capturedAt, true)} · Expires{" "}
              {dateText(state.expiresAt, true)} (local time)
            </p>
          </div>
        </div>
        <Notice message={error} />
        <section className="ua-panel" aria-label="Guide library">
          <div className="ua-toolbar">
            <SearchBox
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(0);
              }}
              placeholder="Search guides or error codes"
            />
            <select
              aria-label="Filter by model"
              value={model}
              onChange={(e) => {
                setModel(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All models</option>
              {state.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <label className="ua-check">
              <input
                type="checkbox"
                checked={interactive}
                onChange={(e) => {
                  setInteractive(e.target.checked);
                  setPage(0);
                }}
              />
              Linked to an interactive procedure
            </label>
          </div>
          <nav className="ua-pages ua-spread" aria-label="Guide pages">
            <small role="status">
              {matches.length
                ? start +
                  1 +
                  "–" +
                  Math.min(start + pageSize, matches.length) +
                  " of "
                : ""}
              {matches.length} guides
            </small>
            <div className="ua-actions">
              <Button
                icon={ChevronLeft}
                aria-label="Previous page"
                disabled={!start}
                onClick={() => setPage(start / pageSize - 1)}
              />
              <Button
                icon={ChevronRight}
                aria-label="Next page"
                disabled={start + pageSize >= matches.length}
                onClick={() => setPage(start / pageSize + 1)}
              />
            </div>
          </nav>
          {matches
            .slice(start, start + pageSize)
            .map(({ guide, scope, procedure }) => (
              <button
                className="ur-row"
                key={guide.id}
                type="button"
                aria-haspopup="dialog"
                onClick={() => setSelected(guide.id)}
              >
                <span>
                  <strong>{guide.title}</strong>
                  <small>
                    {scope} · Version {guide.version}
                  </small>
                </span>
                {procedure && (
                  <span className="ua-badge ua-blue">
                    <GitBranch size={14} />
                    Interactive
                  </span>
                )}
                {guide.reference && (
                  <span className="ua-badge ua-amber">Reference</span>
                )}
                <ChevronRight size={17} />
              </button>
            ))}
          {!matches.length && (
            <Empty icon={BookOpen} title="No matching guides">
              <Button
                onClick={() => {
                  setQuery("");
                  setModel("");
                  setInteractive(false);
                  setPage(0);
                }}
              >
                Clear filters
              </Button>
            </Empty>
          )}
        </section>
        {current && (
          <Modal
            key={selected}
            wide
            title={current.guide.title}
            onClose={() => setSelected("")}
          >
            <article className="ur-detail ua-pad ua-stack">
              <small>
                {current.scope} · Version {current.guide.version} · Read-only
              </small>
              {current.procedure && (
                <div className="ur-linked">
                  <strong>Interactive procedure</strong>
                  <p>{current.procedure.title}</p>
                  {related.map(({ guide }) => (
                    <button
                      type="button"
                      className="ua-link"
                      key={guide.id}
                      onClick={() => setSelected(guide.id)}
                    >
                      {guide.title} ↗
                    </button>
                  ))}
                </div>
              )}
              <GuideBody guide={current.guide} />
            </article>
          </Modal>
        )}
      </main>
    </div>
  );
}
