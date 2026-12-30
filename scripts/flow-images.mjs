// Only approved WebP derivatives are shipped. Reject any post-review byte change.
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
const map = JSON.parse(readFileSync("sop-packs/approved.json", "utf8"));
const expected = new Set();
for (const [key, id] of Object.entries(map)) {
  if (
    !/^\/sop-packs\/(?:a2|r1|g1|h2)\/assets\/[a-f0-9]{64}\.webp$/.test(key) ||
    !key.endsWith("/" + id + ".webp")
  )
    throw Error("Unexpected media reference");
  expected.add(id + ".webp");
}
const files = readdirSync("sop-packs/images");
if (files.length !== expected.size)
  throw Error("Missing or unreviewed image in flow library");
for (const f of files) {
  const data = readFileSync("sop-packs/images/" + f);
  if (
    !expected.has(f) ||
    data.toString("ascii", 8, 12) !== "WEBP" ||
    createHash("sha256").update(data).digest("hex") + ".webp" !== f
  )
    throw Error("Recheck changed SOP media");
}
