import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { isHelpUrl } from "../collection";
import type { Contacts, Guide, Product } from "../types";
import { schema } from "./validation";

/** Public, pre-redacted releases only. This is never an input to loadWorkspace. */
export type RecoverySnapshot = {
  capturedAt: string;
  expiresAt: string;
  products: Product[];
  guides: Guide[];
  contacts: Contacts;
};

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  // Neon uses 53000 for suspension. Do not match the rest of class 53
  // (disk full, connection limits, out of memory), timeouts or generic 402s.
  return (
    code === "53000" ||
    (typeof message === "string" &&
      /\bYour (?:account or project|project|account) has exceeded the quota\b/i.test(
        message,
      ))
  );
}

const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const hash = /^[a-f0-9]{64}$/;
const maxAge = 7 * 86400_000;
const mediaPath = /^\/api\/support\/media\/[0-9a-f]{64}$/;
const entry = schema.save.shape.entry;
const step = entry.shape.steps.element
  .omit({ imageReviewed: true })
  .strict()
  .refine(
    ({ image }) =>
      !image || image.startsWith("/guides/") || mediaPath.test(image),
  );
// Fail closed if an export contains a private entry, inline upload, source
// document, unapproved citation or steps attached to an unverified record.
const guide = entry
  .omit({
    source: true,
    sourceName: true,
    sourceUrl: true,
    reviewNotes: true,
    section: true,
    visibility: true,
    status: true,
    withheldFigures: true,
  })
  .extend({
    version: z.int().positive(),
    citation: z.string().refine(isHelpUrl).optional(),
    steps: z.array(step).max(60),
  })
  .strict()
  .refine(
    (g) =>
      !(g.reference || g.quality) ||
      (!!g.reference && g.mode === "answer" && !g.steps.length && !g.citation),
  );
const manifest = z.strictObject({
  capturedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  contacts: schema.contacts.shape.contacts.strict(),
  products: z.array(schema.product.shape.product.strict()).nonempty(),
  guides: z.array(guide).nonempty(),
});

function freeze(value: object) {
  for (const child of Object.values(value)) {
    if (child && typeof child === "object") freeze(child);
  }
  Object.freeze(value);
}

function readRelease(pin: string) {
  const data = readFileSync(
    join(process.cwd(), "recovery-data", "release.json"),
  );
  if (sha256(data) !== pin) return;
  const { capturedAt, expiresAt, products, guides, contacts } = manifest.parse(
    JSON.parse(data.toString("utf8")),
  );
  const start = Date.parse(capturedAt),
    end = Date.parse(expiresAt);
  if (!(end > start && end - start <= maxAge)) return;
  const active = new Set(products.filter((p) => p.active).map((p) => p.id));
  if (
    active.size !== products.length ||
    new Set(guides.map((g) => g.id)).size !== guides.length ||
    guides.some((g) => g.products.some((id) => !active.has(id)))
  )
    return;
  const images = new Set<string>();
  for (const g of guides) {
    for (const { image } of [...g.steps, ...(g.figures || [])]) {
      if (image && mediaPath.test(image)) images.add(image.slice(-64));
    }
  }
  const snapshot: RecoverySnapshot = {
    products,
    guides,
    contacts,
    capturedAt,
    expiresAt,
  };
  freeze(snapshot);
  return { pin, start, end, snapshot, images };
}

let cached: ReturnType<typeof readRelease>;
function current() {
  const pin = process.env.SUPPORT_RECOVERY_SHA256;
  if (process.env.SUPPORT_MODE !== "live" || !pin || !hash.test(pin)) return;
  try {
    const url = new URL(process.env.DATABASE_URL || "");
    if (
      !/^postgres(?:ql)?:$/.test(url.protocol) ||
      !url.hostname.endsWith(".neon.tech")
    )
      return;
    if (cached?.pin !== pin) cached = readRelease(pin);
    const now = Date.now();
    if (cached && cached.start <= now && now < cached.end) return cached;
  } catch {
    // This optional, server-only bundle must never mask a deployment error
    // with sample content or put validation details in client-facing logs.
    return;
  }
}

export function recoverySnapshot(error: unknown): RecoverySnapshot | undefined {
  return isQuotaError(error) ? current()?.snapshot : undefined;
}

export async function recoveryImage(
  id: string,
  snapshot: RecoverySnapshot,
): Promise<Buffer | null> {
  if (!hash.test(id)) return null;
  const release = current();
  if (!release || release.snapshot !== snapshot || !release.images.has(id))
    return null;
  try {
    const bytes = await readFile(
      join(process.cwd(), "recovery-data", "images", id),
    );
    return sha256(bytes) === id && current() === release ? bytes : null;
  } catch {
    return null;
  }
}
