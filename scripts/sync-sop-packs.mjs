#!/usr/bin/env node
/**
 * 同步上游 `sop-pack v1.0` 资产到 `private-data/incoming-sop-packs/`。
 *
 * - 复制 `../workspace/SOPS/<model>/output/<model>.sop.json` 与 `assets/`；
 * - 把包内所有本地资源相对路径（`./assets/xxx`、`assets/xxx`）归一化为
 *   `/sop-packs/<model>/assets/xxx`，`https://` 外链原样保留，
 *   以满足 `next.config.mjs` 的 `img-src 'self'` CSP；
 * - 校验每个本地引用在 `private-data/incoming-sop-packs/<model>/assets/` 中真实存在，缺失则打印警告；
 * - 生成 `private-data/incoming-sop-packs/manifest.json`。
 *
 * 用法（仓库根目录）：`node scripts/sync-sop-packs.mjs`
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODELS = ["a2", "g1", "h2", "r1"];

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const upstreamRoot = resolve(repoRoot, "../workspace/SOPS");
// Never overwrite a reviewed release during a raw source import.
const outputRoot = join(repoRoot, "private-data", "incoming-sop-packs");

const EXTERNAL_URL = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const LOCAL_ASSET = /^(?:\.\/)?assets\/(.+)$/;

/** 归一化单个 URL 字符串；非本地资源路径原样返回。 */
function normalizeUrl(value, model) {
  if (typeof value !== "string" || value.length === 0) return value;
  if (EXTERNAL_URL.test(value)) return value;
  if (value.startsWith("/sop-packs/")) return value;
  const matched = LOCAL_ASSET.exec(value);
  if (!matched) return value;
  return `/sop-packs/${model}/assets/${matched[1]}`;
}

/** 递归归一化整包，并收集所有本地资源引用。 */
function normalizePack(value, model, refs, path) {
  if (Array.isArray(value)) {
    return value.map((item, index) => normalizePack(item, model, refs, `${path}[${index}]`));
  }
  if (value && typeof value === "object") {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = normalizePack(item, model, refs, path ? `${path}.${key}` : key);
    }
    return result;
  }
  if (typeof value === "string") {
    const normalized = normalizeUrl(value, model);
    if (normalized.startsWith(`/sop-packs/${model}/assets/`)) refs.push({ path, url: normalized });
    return normalized;
  }
  return value;
}

function decodePath(url) {
  const withoutPrefix = url.slice(url.lastIndexOf("/assets/") + "/assets/".length);
  try {
    return decodeURIComponent(withoutPrefix);
  } catch {
    return withoutPrefix;
  }
}

function countNodes(pack) {
  return (pack.flows ?? []).reduce((total, flow) => total + Object.keys(flow?.nodes ?? {}).length, 0);
}

const manifest = [];
const missing = [];

for (const model of MODELS) {
  const sourceDir = join(upstreamRoot, model, "output");
  const sourcePack = join(sourceDir, `${model}.sop.json`);
  if (!existsSync(sourcePack)) {
    console.error(`[sync-sop-packs] 上游包缺失，已跳过：${sourcePack}`);
    process.exitCode = 1;
    continue;
  }

  const targetDir = join(outputRoot, model);
  const targetAssets = join(targetDir, "assets");
  mkdirSync(targetDir, { recursive: true });
  rmSync(targetAssets, { recursive: true, force: true });
  cpSync(join(sourceDir, "assets"), targetAssets, { recursive: true });

  const pack = JSON.parse(readFileSync(sourcePack, "utf8"));
  const refs = [];
  const normalized = normalizePack(pack, model, refs, "");

  for (const ref of refs) {
    const file = join(targetAssets, decodePath(ref.url));
    if (!existsSync(file)) missing.push(`${model}: ${ref.path} -> ${ref.url}`);
  }

  const targetPack = join(targetDir, `${model}.sop.json`);
  writeFileSync(targetPack, `${JSON.stringify(normalized, null, 2)}\n`);

  const flowCount = Array.isArray(normalized.flows) ? normalized.flows.length : 0;
  const nodeCount = countNodes(normalized);
  manifest.push({
    productId: model,
    productName: normalized.meta?.product ?? model,
    version: normalized.meta?.version ?? "",
    packUrl: `/api/flows/${model}`,
    flowCount,
    nodeCount,
  });

  console.log(
    `[sync-sop-packs] ${model}: flows=${flowCount} nodes=${nodeCount} ` +
      `assets=${readdirSync(targetAssets).length} refs=${refs.length}`,
  );
}

writeFileSync(join(outputRoot, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

if (missing.length > 0) {
  console.warn(`\n[sync-sop-packs] 警告：${missing.length} 个本地资源引用在 assets/ 中缺失：`);
  for (const item of missing) console.warn(`  - ${item}`);
} else {
  console.log("\n[sync-sop-packs] 所有本地资源引用均已确认存在于 assets/。");
}
