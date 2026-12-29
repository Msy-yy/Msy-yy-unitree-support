import assert from "node:assert/strict";
import test from "node:test";
import type { CollectionArticle } from "../lib/collection";
import { renderCollection } from "../lib/server/collection-html";

const source = "https://serviceconsole.unitree.com/index.html#/help/HowtoUse";
const sample: CollectionArticle = {
  id: "example",
  section: "产品使用",
  category: "G1 › 异常排查",
  title: "常见问题",
  url: source,
  updated: "2024-06-15",
  keywords: ["位置", "同步"],
  productIds: ["g1"],
  guideIds: ["sop-1", "sop-2"],
  summary: "摘要",
  mediaCount: 0,
  linkCount: 0,
  order: 1,
  text: "正文",
  blocks: [],
  notes: ["材料待核实"],
};

const data = { version: "v1", sourceUrl: source, title: "帮助中心合集", articles: [sample] };

test("printable bilingual HTML has stable section, category and article anchors", () => {
  const articles = ["产品使用", "售后处理", "开发帮助", "购买帮助", "产品使用"].map(
    (section, i) => ({
      ...sample,
      id: "example-" + i,
      order: i,
      section,
    }),
  );
  const html = renderCollection({ ...data, articles });
  assert.equal(renderCollection({ ...data, articles: [...articles].reverse() }), html);
  assert.match(html, /4 分区.*4 分类.*5 篇/);
  assert.match(html, /G1 › Fault diagnosis/);
  assert.match(html, /After-sales service/);
  assert.match(html, /Ctrl\+F/);
  assert.match(html, /@media print/);
  assert.match(html, /材料待核实/);
  assert.match(html, /sop-1 · sop-2/);
  assert.match(html, /位置 · 同步/);
  assert.match(html, /正文/);
  assert.match(html, /href="#top"/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  const fragments = [...html.matchAll(/ href="#([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.filter((id) => id.startsWith("article-")).length, articles.length);
  assert.deepEqual(new Set(ids), new Set(fragments));
});

test("source markup stays inert and only official HTTPS images can load automatically", () => {
  const attack = '</title><script>window.name="bad"</script>';
  const unsafe = {
    ...sample,
    title: attack,
    category: attack,
    url: "javascript:alert(1)",
    summary: attack,
    notes: [attack],
    guideIds: [attack],
    blocks: [
      { type: "heading", text: attack },
      { type: "text", text: "正文" },
      { type: "code", text: "a < b\n  x && y" },
      { type: "table", text: "甲\t乙\r\n1\t<2>\n3\t" },
      { type: "image", text: '图" autofocus', url: "https://doc-cdn.unitree.com/one.jpg?a=b&b=c" },
      { type: "image", text: "", url: "https://oss-global-cdn.unitree.com/two.png" },
      { type: "image", text: "", url: "https://doc-cdn.unitree.com.evil.example/three.svg" },
      { type: "image", text: "", url: "http://doc-cdn.unitree.com/four.png" },
      { type: "image", text: "未验证", url: "https://user@doc-cdn.unitree.com/bad" },
      { type: "video", text: "视频", url: "https://doc-cdn.unitree.com/five.mp4" },
      { type: "link", text: attack, url: "data:text/html,ignored" },
      { type: "link", text: "材料", url: "https://docs.example/six" },
    ],
  } satisfies CollectionArticle;
  const html = renderCollection({ ...data, title: attack, version: attack, articles: [unsafe] });
  assert.doesNotMatch(
    html,
    /<script|<iframe|<video|javascript:|data:text\/html|user@|alt="图" autofocus/i,
  );
  assert.match(html, /&lt;\/title&gt;&lt;script&gt;/);
  assert.match(html, /<pre><code>a &lt; b\n  x &amp;&amp; y<\/code>/);
  assert.match(
    html,
    /<tr><td>甲<\/td><td>乙<\/td><\/tr><tr><td>1<\/td><td>&lt;2&gt;<\/td><\/tr><tr><td>3<\/td><td><\/td><\/tr>/,
  );
  assert.match(html, /href="https:\/\/docs\.example\/six"/);
  assert.match(html, /href="https:\/\/doc-cdn\.unitree\.com\/five\.mp4"/);
  assert.match(html, /href="https:\/\/doc-cdn\.unitree\.com\.evil\.example\/three\.svg"/);
  const images = html.match(/<img [^>]+>/g)!;
  assert.equal(images.length, 2);
  assert.match(images[0], /src="https:\/\/doc-cdn\.unitree\.com\/one\.jpg\?a=b&amp;b=c"/);
  assert.match(images[1], /src="https:\/\/oss-global-cdn\.unitree\.com\/two\.png"/);
  for (const image of images) {
    assert.match(image, /loading="lazy"/);
    assert.match(image, /referrerpolicy="no-referrer"/);
  }
  for (const link of html.match(/<a href="https?:\/\/[^>]+>/g) || []) {
    assert.match(link, /rel="noopener noreferrer"/);
    assert.match(link, /referrerpolicy="no-referrer"/);
  }
});

test("an extra plain-text line survives even alongside formatted article blocks", () => {
  const html = renderCollection({
    ...data,
    articles: [
      {
        ...sample,
        text: "已收录的内容\n另行补充的注意事项",
        blocks: [
          { type: "heading", text: "简介" },
          { type: "text", text: "已收录的内容" },
        ],
      },
    ],
  });
  assert.match(html, /另行补充的注意事项/);
  assert.equal(html.match(/已收录的内容/g)?.length, 1);
});
