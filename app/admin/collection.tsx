"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  LibraryBig,
  LockKeyhole,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  externalUrl,
  inlineOrigins,
  label,
  type CollectionArticle,
  type CollectionIndex,
  type CollectionItem,
} from "../../lib/collection";
import { guidePath, productName, useAdmin } from "./context";
import { Button, Empty, Header, Notice, SearchBox } from "./ui";

const categoryKey = (section: string, category: string) =>
  JSON.stringify([section, category]);
const articlePath = (id: string) => "#collection/" + encodeURIComponent(id);
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/g, "");
const pageSize = 20;

function useCollectionRead<T>(op: "index" | "article", id = "", version = "") {
  const [result, setResult] = useState<{ value?: T; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const data = op === "article" ? { id, version } : id ? { guideId: id } : {};
    setResult({});
    async function read() {
      const response = await fetch("/api/support/collection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, data }),
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        const error =
          response.status === 401
            ? "Your session has expired. Sign in again to view internal references."
            : response.status === 409
              ? "The collection has changed. Refresh data to load the latest version."
              : "Unable to load the help collection. Try again.";
        return { error };
      }
      return { value: (await response.json()) as T };
    }
    read()
      .catch(() => ({
        error: "Unable to load the help collection. Check your connection.",
      }))
      .then((next) => {
        if (!controller.signal.aborted) setResult(next);
      });
    return () => controller.abort();
  }, [op, id, version, attempt]);
  return { ...result, retry: () => setAttempt((n) => n + 1) };
}

function Loading({ error, retry }: { error?: string; retry: () => void }) {
  if (!error) return <small role="status">Loading references…</small>;
  return (
    <div className="ua-actions">
      <Notice message={error} />
      <Button icon={RefreshCw} onClick={retry}>
        Retry
      </Button>
    </div>
  );
}

export function LinkedArticles({ guideId }: { guideId: string }) {
  const result = useCollectionRead<CollectionIndex>("index", guideId);
  const items = result.value?.items.filter((item) =>
    item.guideIds.includes(guideId),
  );
  return (
    <section className="uc-references" aria-label="Internal help references">
      <div className="ua-spread">
        <strong className="ua-actions">
          <LibraryBig size={15} /> Help collection
        </strong>
        <a
          className="ua-link ua-back"
          href="#collection"
          target="_blank"
          rel="noopener noreferrer"
        >
          Browse all <ArrowUpRight size={14} />
        </a>
      </div>
      {!items ? (
        <Loading {...result} />
      ) : !items.length ? (
        <small>No linked articles for this guide.</small>
      ) : (
        <>
          <small>
            {items.length} internal{" "}
            {items.length === 1 ? "reference" : "references"} · Opens in a new
            tab
          </small>
          <div className="uc-reference-list">
            {items.map((item) => (
              <a
                key={item.id}
                href={articlePath(item.id)}
                target="_blank"
                rel="noopener noreferrer"
                className="ua-link"
              >
                <span>
                  <span lang="zh-CN">{item.title}</span>
                  {item.sourceEmpty && (
                    <span className="ua-badge ua-amber">No source body</span>
                  )}
                  {item.summary && item.summary !== item.title && (
                    <small className="uc-summary">{item.summary}</small>
                  )}
                </span>
                <ArrowUpRight size={14} />
              </a>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

// Source material is untrusted. Render text nodes only, never source HTML.
function ReferenceBlock({
  block,
}: {
  block: CollectionArticle["blocks"][number];
}) {
  const { type, text } = block;
  if (type === "heading") return <h3>{text}</h3>;
  if (type === "table" || type === "code")
    return (
      <pre className={"uc-" + type} tabIndex={0} aria-label={type}>
        {text}
      </pre>
    );
  if (type === "text") return <p>{text}</p>;
  const url = externalUrl(block.url);
  if (!url) return <p>{text || "Source link unavailable"}</p>;
  const inline = type === "image" && inlineOrigins.has(url.origin);
  const caption =
    text && text !== block.url
      ? text
      : type === "image"
        ? "Open original image"
        : type === "video"
          ? "Watch video"
          : "Open resource";
  return (
    <a
      className="uc-resource ua-link"
      target="_blank"
      rel="noopener noreferrer"
      href={url.href}
      referrerPolicy="no-referrer"
    >
      {inline && (
        <img
          src={url.href}
          loading="lazy"
          decoding="async"
          alt={caption}
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      )}
      <span>
        {caption} <ExternalLink size={13} /> <small>{url.host}</small>
      </span>
    </a>
  );
}

function Article({ item, version }: { item: CollectionItem; version: string }) {
  const { state } = useAdmin();
  const result = useCollectionRead<CollectionArticle>(
    "article",
    item.id,
    version,
  );
  const article = result.value;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [item.id]);
  const original = externalUrl(item.url);
  const reviewed =
    state.helpReview?.version === version
      ? state.helpReview.rows[item.id]
      : undefined;
  return (
    <div className="uc-reader">
      <article className="ua-panel">
        <header className="ua-pad ua-stack">
          <div className="ua-spread">
            <small>
              {label(item.section)} / {label(item.category)}
            </small>
            <span className="ua-badge">
              <LockKeyhole size={12} />
              Internal only
            </span>
          </div>
          {item.sourceEmpty && (
            <span className="ua-badge ua-amber">No source body</span>
          )}
          <h1 ref={title} tabIndex={-1} lang="zh-CN">
            {item.title}
          </h1>
          {item.summary && item.summary !== item.title && <p>{item.summary}</p>}
          {reviewed && (
            <aside className="ua-source-checks">
              <strong>
                Import review ·{" "}
                {reviewed.decision === "hold"
                  ? "Held for review"
                  : reviewed.decision === "reference"
                    ? "Source link"
                    : "Approved excerpt"}
              </strong>
              <div lang="zh-CN">{reviewed.reason}</div>
            </aside>
          )}
          <div className="ua-actions">
            {item.productIds.map((id) => (
              <span key={id} className="ua-badge ua-blue">
                {productName(state, id)}
              </span>
            ))}
            <small>
              {item.mediaCount} media {item.mediaCount === 1 ? "file" : "files"}{" "}
              · {item.linkCount} {item.linkCount === 1 ? "link" : "links"}
            </small>
          </div>
          <div className="ua-spread">
            <small>
              {item.updated &&
                "Updated " + item.updated.replace(/^更新时间[：:]\s*/, "")}
            </small>
            {original && (
              <a
                href={original.href}
                className="ua-link ua-back"
                rel="noopener noreferrer"
                target="_blank"
              >
                Open original <ArrowUpRight size={14} />
              </a>
            )}
          </div>
        </header>
        <div className="uc-body ua-pad">
          {!article ? (
            <Loading {...result} />
          ) : (
            <>
              {!!article.notes.length && (
                <aside className="ua-source-checks">
                  <strong>Review notes</strong>
                  <ul>
                    {article.notes.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </aside>
              )}
              <div lang="zh-CN" className="uc-prose">
                {article.blocks.length ? (
                  article.blocks.map((block, i) => (
                    <ReferenceBlock key={i} block={block} />
                  ))
                ) : (
                  <p>
                    {article.text ||
                      "Refer to the original article for additional material."}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </article>
      <aside className="ua-panel uc-links">
        <div className="ua-panel-head">
          <h2>Linked guides</h2>
          <span className="ua-badge">{item.guideIds.length}</span>
        </div>
        <div className="ua-pad ua-stack">
          {item.guideIds.length ? (
            item.guideIds.map((id) => {
              const guide = state.entries.find((entry) => entry.id === id);
              return guide ? (
                <a
                  key={id}
                  className="ua-link"
                  href={guidePath(id)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {guide.title} <ArrowUpRight size={14} />
                </a>
              ) : (
                <small key={id}>Guide unavailable · {id}</small>
              );
            })
          ) : (
            <div>
              <span className="ua-badge ua-amber">No linked guide</span>
              <p className="ua-muted">
                Review this topic before creating a guide.
              </p>
            </div>
          )}
          <small>
            The original stays internal. Only approved guide revisions can
            appear in customer answers.
          </small>
        </div>
      </aside>
    </div>
  );
}

const emptyFilters = {
  section: "",
  category: "",
  product: "",
  query: "",
  link: "",
  page: 0,
};

export function Collection({ detail }: { detail: string }) {
  const { state } = useAdmin();
  const result = useCollectionRead<CollectionIndex>("index");
  const [filters, setFilters] = useState(emptyFilters);
  const index = result.value;
  const items = useMemo(
    () => [...(index?.items || [])].sort((a, b) => a.order - b.order),
    [index],
  );
  const searchTerms = useMemo(() => {
    const guides = new Map(state.entries.map((e) => [e.id, e.title]));
    return new Map(
      items.map((item) => [
        item.id,
        normalize(
          [
            item.title,
            item.summary,
            item.searchBody,
            item.section,
            item.category,
            label(item.section),
            label(item.category),
            ...item.keywords,
            ...item.productIds,
            ...item.productIds.map((id) => productName(state, id)),
            ...item.guideIds,
            ...item.guideIds.map((id) => guides.get(id)),
          ].join("\u0000"),
        ),
      ]),
    );
  }, [items, state]);
  if (!index)
    return (
      <div className="ua-pad ua-panel">
        <Loading {...result} />
      </div>
    );
  if (!items.length)
    return (
      <div className="ua-panel">
        <Empty icon={LibraryBig} title="No collection available yet">
          <p>Articles appear here after a complete import.</p>
        </Empty>
      </div>
    );

  function change(values: Partial<typeof emptyFilters>) {
    setFilters((current) => ({ ...current, page: 0, ...values }));
  }
  const { section, category, product, query, link } = filters;
  const sections = [...new Set(items.map((item) => item.section))];
  const categoryGroups = (section ? [section] : sections).map((name) => ({
    name,
    categories: [
      ...new Set(
        items.filter((m) => m.section === name).map((m) => m.category),
      ),
    ],
  }));
  const products = [...new Set(items.flatMap((m) => m.productIds))];
  const terms = query.split(/\s+/).map(normalize).filter(Boolean);
  const matches = items.filter(
    (item) =>
      (!section || item.section === section) &&
      (!category || categoryKey(item.section, item.category) === category) &&
      (!product || item.productIds.includes(product)) &&
      (!link ||
        (link === "held"
          ? !item.sourceEmpty &&
            state.helpReview?.rows[item.id]?.decision === "hold"
          : link === "empty"
            ? item.sourceEmpty
            : (link === "linked") === !!item.guideIds.length)) &&
      terms.every((term) => searchTerms.get(item.id)?.includes(term)),
  );
  const activeIndex = matches.findIndex((m) => m.id === detail);
  const page = Math.min(
    filters.page,
    Math.max(0, Math.ceil(matches.length / pageSize) - 1),
  );
  const first = page * pageSize;
  if (detail) {
    const selected = items.find((m) => m.id === detail);
    return (
      <>
        <div className="ua-spread uc-navigation">
          <a className="ua-back ua-muted" href="#collection">
            <ArrowLeft size={15} />
            Back to collection
          </a>
          {activeIndex >= 0 && (
            <div className="ua-actions">
              <small>
                {activeIndex + 1} of {matches.length}
              </small>
              {[activeIndex - 1, activeIndex + 1].map(
                (pos) =>
                  matches[pos] && (
                    <a
                      className="ua-btn"
                      key={pos}
                      href={articlePath(matches[pos].id)}
                      aria-label={
                        pos < activeIndex ? "Previous article" : "Next article"
                      }
                      onClick={() =>
                        change({ page: Math.floor(pos / pageSize) })
                      }
                    >
                      {pos < activeIndex ? (
                        <ChevronLeft size={16} />
                      ) : (
                        <ChevronRight size={16} />
                      )}
                    </a>
                  ),
              )}
            </div>
          )}
        </div>
        {selected ? (
          <Article key={detail} item={selected} version={index.version} />
        ) : (
          <Notice message="This article is not in the current collection." />
        )}
      </>
    );
  }

  return (
    <>
      <Header
        title="Help collection"
        subtitle="Internal source articles for guide review. Customer answers use published guides only."
      >
        <a className="ua-btn" href="/api/support/collection/download" download>
          <Download size={16} /> Download all articles
        </a>
      </Header>
      <section className="ua-panel uc-browser">
        <div className="ua-toolbar">
          <div className="ua-tags" role="group" aria-label="Filter by section">
            {["", ...sections].map((name) => (
              <button
                type="button"
                key={name}
                aria-pressed={section === name}
                onClick={() => change({ section: name, category: "" })}
              >
                {label(name) || "All sections"}{" "}
                <span>
                  {name
                    ? items.filter((m) => m.section === name).length
                    : items.length}
                </span>
              </button>
            ))}
          </div>
          <div className="ua-filter-row">
            <SearchBox
              value={query}
              onChange={(query) => change({ query })}
              placeholder="Search in Chinese or English"
            />
            <select
              value={category}
              onChange={(e) => change({ category: e.target.value })}
              aria-label="Filter by category"
            >
              <option value="">All categories</option>
              {categoryGroups.map(({ name, categories }) => (
                <optgroup key={name} label={label(name)}>
                  {categories.map((category) => (
                    <option key={category} value={categoryKey(name, category)}>
                      {section
                        ? label(category)
                        : label(name) + " / " + label(category)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <select
              value={product}
              onChange={(e) => change({ product: e.target.value })}
              aria-label="Filter by model"
            >
              <option value="">All models</option>
              {products.map((id) => (
                <option key={id} value={id}>
                  {productName(state, id)}
                </option>
              ))}
            </select>
            <select
              value={link}
              onChange={(e) => change({ link: e.target.value })}
              aria-label="Filter by guide link or source body"
            >
              <option value="">All articles</option>
              <option value="linked">Linked to guides</option>
              <option value="unlinked">No linked guide</option>
              {state.helpReview?.version === index.version && (
                <option value="held">Held for review</option>
              )}
              <option value="empty">
                No source body (
                {items.filter((item) => item.sourceEmpty).length})
              </option>
            </select>
          </div>
        </div>
        <div className="ua-spread uc-matches">
          <small role="status">
            {matches.length} of {items.length} articles ·{" "}
            {matches.filter((m) => !m.guideIds.length).length} without a linked
            guide · {matches.filter((m) => m.sourceEmpty).length} without a
            source body
          </small>
          {(section || category || product || query || link) && (
            <Button
              variant="quiet"
              icon={X}
              onClick={() => setFilters(emptyFilters)}
            >
              Clear filters
            </Button>
          )}
        </div>
        {!matches.length && (
          <Empty icon={Search} title="No matching articles">
            <p>Try another keyword or clear the filters.</p>
          </Empty>
        )}
        {matches.slice(first, first + pageSize).map((item) => (
          <a key={item.id} className="uc-row" href={articlePath(item.id)}>
            <div>
              <small>
                {label(item.section)} / {label(item.category)}
              </small>
              <strong lang="zh-CN">{item.title}</strong>
              {item.sourceEmpty && (
                <span className="ua-badge ua-amber">No source body</span>
              )}
              {!item.sourceEmpty &&
                state.helpReview?.rows[item.id]?.decision === "hold" && (
                  <span className="ua-badge ua-amber">Held for review</span>
                )}
              {item.summary && item.summary !== item.title && (
                <small className="uc-summary">{item.summary}</small>
              )}
            </div>
            <span
              className={
                "ua-badge " + (item.guideIds.length ? "ua-blue" : "ua-amber")
              }
            >
              {item.guideIds.length
                ? item.guideIds.length +
                  (item.guideIds.length === 1
                    ? " linked guide"
                    : " linked guides")
                : "No linked guide"}
            </span>
            <ChevronRight size={17} />
          </a>
        ))}
        {matches.length > pageSize && (
          <div className="ua-spread ua-pages">
            <small>
              Page {page + 1} of {Math.ceil(matches.length / pageSize)}
            </small>
            <div className="ua-actions">
              <Button
                icon={ChevronLeft}
                disabled={!page}
                onClick={() => {
                  change({ page: page - 1 });
                  window.scrollTo(0, 0);
                }}
              >
                Previous
              </Button>
              <Button
                disabled={first + pageSize >= matches.length}
                onClick={() => {
                  change({ page: page + 1 });
                  window.scrollTo(0, 0);
                }}
              >
                Next <ChevronRight size={16} />
              </Button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
