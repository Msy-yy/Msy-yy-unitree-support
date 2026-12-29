import {
  externalUrl,
  inlineOrigins,
  label,
  type CollectionArticle,
} from "../collection";

type Collection = {
  version: string;
  title: string;
  sourceUrl: string;
  articles: CollectionArticle[];
};

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escape = (value: string) => value.replace(/[&<>"']/g, (c) => entities[c]);
const number = (n: number) => String(n).padStart(4, "0");
function bilingual(value: string) {
  const english = label(value);
  return (
    escape(value) +
    (english !== value ? ` <span lang="en">${escape(english)}</span>` : "")
  );
}

// Only fixed markup is emitted. Never render source HTML, use source IDs as
// fragment names, or let an arbitrary host receive automatic image requests.
function resource(value: string | undefined, caption: string, image = false) {
  const url = externalUrl(value);
  if (!url) return escape(caption);
  const href = escape(url.href);
  const text = escape(caption);
  const preview =
    image && inlineOrigins.has(url.origin)
      ? `<img src="${href}" alt="${text}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
      : "";
  return `<a href="${href}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${preview}${text} ↗ <small>${escape(url.host)}</small></a>`;
}

function block({ type, text, url }: CollectionArticle["blocks"][number]) {
  switch (type) {
    case "heading":
      return `<h5>${escape(text)}</h5>`;
    case "text":
      return `<p>${escape(text)}</p>`;
    case "code":
      return `<pre><code>${escape(text)}</code></pre>`;
    case "table": {
      const rows = text.split(/\r\n?|\n/).map(
        (row) =>
          "<tr>" +
          row
            .split("\t")
            .map((cell) => `<td>${escape(cell)}</td>`)
            .join("") +
          "</tr>",
      );
      return `<div class="table"><table><tbody>${rows.join("")}</tbody></table></div>`;
    }
    default: {
      const fallback =
        type === "image"
          ? "原图 / Image"
          : type === "video"
            ? "视频 / Video"
            : "资源 / Resource";
      return `<p class="resource">${resource(url, text && text !== url ? text : fallback, type === "image")}</p>`;
    }
  }
}

function related(name: string, values: string[]) {
  return values.length
    ? `<div><b>${name}</b> ${escape(values.join(" · "))}</div>`
    : "";
}

// The plain-text field is normally a transcript of the structured blocks.
// Preserve source-only lines when the rich text did not capture everything.
function sourceText(a: CollectionArticle) {
  if (!a.blocks.length) return a.text;
  const full = a.blocks.map((b) => b.text).join("\n");
  const normalize = (line: string) => line.replace(/\s+/g, "");
  const merged = normalize(full);
  if (merged.includes(normalize(a.text))) return "";
  const lines = new Set(full.split(/\r\n?|\n/).map(normalize));
  return a.text
    .split(/\r\n?|\n/)
    .filter(
      (line) =>
        !lines.has(normalize(line)) && !merged.includes(normalize(line)),
    )
    .join("\n");
}

function article(a: CollectionArticle, n: number, categoryKey: string) {
  const notes = a.notes.length
    ? `<aside><b>核对备注 / Review notes</b><ul>${a.notes.map((note) => `<li>${escape(note)}</li>`).join("")}</ul></aside>`
    : "";
  const body = a.blocks.map(block).join("\n");
  const extra = sourceText(a);
  const fallback = extra.trim() ? `<p>${escape(extra)}</p>` : "";
  const summary =
    a.summary && a.summary !== a.title && a.summary !== a.text
      ? `<p class="summary">${escape(a.summary)}</p>`
      : "";
  return `<article id="article-${n}">
<header>
<div class="path"><b>${number(n)}</b> ${escape(a.section)} › ${escape(a.category)}</div>
<h4>${escape(a.title)}</h4>
<div class="meta">${resource(a.url, "来源 / Original")} · ID ${escape(a.id)}${a.updated ? " · " + escape(a.updated) : ""}</div>
${summary}</header>
${notes}${body}${fallback}
<footer>
${related("产品 / Products", a.productIds)}
${related("关联 SOP / Linked guides", a.guideIds)}
${related("关键词 / Keywords", a.keywords)}
<div class="back"><a href="#toc-${categoryKey}">返回分类 / Category index</a><a href="#top">↑ 页首 / Top</a></div>
</footer>
</article>`;
}

// Group by the complete breadcrumb within its section. Two sections may
// contain identically named categories and two entries can have the same title.
function outline(articles: CollectionArticle[]) {
  const sections = new Map<string, Map<string, CollectionArticle[]>>();
  for (const a of [...articles].sort((a, b) => a.order - b.order)) {
    let categories = sections.get(a.section);
    if (!categories) sections.set(a.section, (categories = new Map()));
    const rows = categories.get(a.category);
    if (rows) rows.push(a);
    else categories.set(a.category, [a]);
  }
  let serial = 0;
  const cards: string[] = [],
    contents: string[] = [],
    entries: string[] = [];
  let total = 0;
  for (const [name, categories] of sections) {
    const start = serial;
    const sectionKey = "section-" + (cards.length + 1);
    const title = bilingual(name);
    contents.push(
      `<section id="toc-${sectionKey}"><h3><a href="#${sectionKey}">${title}</a></h3>`,
    );
    entries.push(`<section id="${sectionKey}"><h2>${title}</h2>`);
    for (const [category, list] of categories) {
      const key = "category-" + ++total;
      const heading = bilingual(category);
      contents.push(
        `<h4 id="toc-${key}"><a href="#${key}">${heading}</a> <small>${list.length}</small></h4><ol>`,
      );
      entries.push(`<h3 id="${key}">${heading}</h3>`);
      for (const a of list) {
        serial++;
        contents.push(
          `<li><a href="#article-${serial}"><b>${number(serial)}</b> ${escape(a.title)}${a.sourceEmpty ? " <small>原站空页 / Title only</small>" : ""}</a></li>`,
        );
        entries.push(article(a, serial, key));
      }
      contents.push("</ol>");
    }
    cards.push(
      `<a href="#toc-${sectionKey}">${title}<b>${serial - start}</b></a>`,
    );
    contents.push("</section>");
    entries.push("</section>");
  }
  return {
    cards: cards.join(""),
    contents: contents.join("\n"),
    entries: entries.join("\n"),
    total,
    sections: sections.size,
  };
}

export function renderCollection(data: Collection): string {
  const { cards, contents, entries, total, sections } = outline(data.articles);
  const title = escape(data.title);
  const empty = data.articles.filter((a) => a.sourceEmpty).length;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${[...inlineOrigins].join(" ")}; base-uri 'none'; form-action 'none'">
<title>${title} · Unitree</title>
<style>${styles}</style>
</head>
<body id="top">
<header class="cover">
<div class="stamp"><b>UNITREE</b> 帮助中心 / Help collection <span>内部资料 / Internal only</span></div>
<h1>${title}</h1>
<div class="meta">${sections} 分区 / Sections · ${total} 分类 / Categories · ${data.articles.length - empty} 篇 / Articles${empty ? ` · ${empty} 原站空页 / Title only` : ""}</div>
<div class="meta">${resource(data.sourceUrl, "帮助中心 / Help Center")} · 版本 / Version ${escape(data.version)}</div>
<nav class="cards" aria-label="分区 / Sections">${cards}</nav>
<p>按 <kbd>Ctrl+F</kbd> 或 <kbd>⌘F</kbd> 查找全文。图片、视频及外部资源需联网查看。</p>
<p lang="en">Use Ctrl+F or ⌘F to search this document. Images, videos and linked resources require internet access.</p>
</header>
<nav class="contents" aria-label="目录 / Contents">
<h2>目录 <span lang="en">Contents</span></h2>
${contents}
</nav>
<main>${entries}</main>
</body>
</html>
`;
}

const styles = `
*{box-sizing:border-box}
body{margin:0 auto;max-width:960px;padding:40px clamp(18px,5vw,48px);color:#152742;background:#fff;
  font:16px/1.75 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
a{color:#124fb7;text-decoration:none}
a:hover,a:focus-visible{text-decoration:underline;text-underline-offset:.22em}
[id]{scroll-margin-top:22px}
:target:not(body){border-left:3px solid #1f66eb;padding-left:16px}
h1,h2,h3,h4,h5{line-height:1.38;break-after:avoid}
h1{font-size:clamp(1.85rem,4vw,2.6rem);margin:1em 0 .4em;letter-spacing:-.025em}
h2{font-size:1.8em;margin:2.25em 0 .7em;padding-top:1em;border-top:3px solid #152742}
h3{font-size:1.3em;margin:1.7em 0 .6em;color:#173f7b}
h4{font-size:1.45em;margin:.4em 0}
h5{font-size:1.12em;margin:1.5em 0 0}
h2 span,h3 span,h4 span{font-size:.8em;font-weight:500;color:#536782;margin-left:.3em}
small,.meta,.path,.cover p,footer{color:#52647e;font-size:.875rem}
.stamp,.back{display:flex;align-items:center;gap:.75em;flex-wrap:wrap;font-size:.85rem}
.stamp{border-bottom:1px solid #d9e2f0;padding-bottom:18px}
.stamp b{color:#144eaa;letter-spacing:.12em;font-size:1rem}
.stamp span,.back a:last-child{margin-left:auto}
.cover p{margin:0;line-height:1.6}
kbd{border:1px solid #cfdae8;border-radius:4px;padding:1px 5px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:10px;margin:30px 0 18px}
.cards a{padding:16px;background:#f3f7fe;border-top:2px solid #2462cd;font-weight:650}
.cards span{display:block;font-size:.8rem;color:#426084;font-weight:500}
.cards b{display:block;font-size:1.6rem;margin-top:10px;color:#142c50;font-variant-numeric:tabular-nums}
.contents h4{font-size:1em;margin:1.5em 0 .4em}
.contents h4 small{font-weight:400;padding-left:6px}
.contents ol{padding:0;margin:0;list-style:none;columns:2 18em;column-gap:2em}
.contents li{break-inside:avoid;font-size:.9rem;border-bottom:1px solid #edf0f5}
.contents li a{display:flex;gap:10px;padding:6px 0;color:#243f64}
.contents li b,.path b{font-weight:600;color:#3861a2;font-variant-numeric:tabular-nums;flex:none}
.path b{margin-right:10px}
article{padding:28px 0;border-top:1px solid #cbd7ea}
article header{margin-bottom:1.5em;break-inside:avoid}
article p,li,td,pre{white-space:pre-wrap}
.summary{color:#52647e}
aside{margin:20px 0;padding:12px 18px;border-left:3px solid #b7760e;color:#6f440b;background:#fff8eb}
aside ul{padding-left:1.35em;margin:.25em 0}
pre{font:14px/1.65 ui-monospace,monospace;tab-size:4;background:#f3f6fa;padding:15px}
.table{overflow:auto;margin:1.2em 0}
table{font-size:.92em;width:100%;border-collapse:collapse}
td{border:1px solid #c9d5e6;padding:6px 9px;vertical-align:top}
tr:nth-child(odd){background:#f5f8fd}
.resource{font-size:.9rem;break-inside:avoid}
.resource img{display:block;max-width:100%;height:auto;max-height:80vh;margin-bottom:8px;object-fit:contain}
footer{margin-top:2em}
footer b{font-weight:600;color:#243f64}
.back{margin-top:16px}
@page{margin:17mm 16mm}
@media print{
  body{max-width:none;padding:0;color:#101828;font-size:10pt}
  h1{font-size:22pt}h2{margin:0 0 14pt}
  .contents,main>section{break-before:page}
  .cards{display:block}.cards a{display:block;border:0;padding:4px}.cards b,.cards span{display:inline;margin-left:10pt;font-size:10pt}
  .contents ol{columns:2}.contents li,.meta,.path,footer,.cover p,small{font-size:9pt}
  .contents li a{padding:2px 0}
  article{padding:12pt 0}article header{break-after:avoid}
  .back{display:none}:target:not(body){border-left:0;padding-left:0}
  .table{overflow:visible}tr,footer{break-inside:avoid}
  .resource img{max-height:170mm}
  p{orphans:3;widows:3}
}
`;
