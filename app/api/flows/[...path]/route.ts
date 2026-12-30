import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { packKey, recoveryPacks } from "../../../../lib/server/flow-library";
import { teamMode } from "../../../../lib/server/persistence";
import { recoverySnapshot } from "../../../../lib/server/recovery";
import { serving } from "../../../../lib/server/serving";
import { SupportError, rate } from "../../../../lib/server/security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const unavailable = (status = 404) =>
  new NextResponse(null, { status, headers });
async function serve(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const [model, asset] = path;
  if (
    teamMode ||
    !["g1", "a2", "r1", "h2"].includes(model) ||
    path.length > 2 ||
    (asset && !/^[a-f0-9]{64}$/.test(asset))
  )
    return unavailable();
  try {
    const snapshot = await rate(req, "procedures", 300, 60).catch(
      async (error) => {
        const backup = recoverySnapshot(error);
        if (!backup) throw error;
        await rate(req, "procedures", 300, 60, undefined, true);
        return backup;
      },
    );
    const packs = snapshot
      ? recoveryPacks(snapshot)
      : (await serving("search")).value.packs;
    const pack = packs.find((p) => packKey(p) === model);
    if (!pack) return unavailable();
    const head = req.method === "HEAD";
    if (asset) {
      if (
        !pack.flows.some((f) =>
          Object.values(f.nodes).some((n) =>
            n.media?.some((m) => m.url === "/api/flows/" + model + "/" + asset),
          ),
        )
      )
        return unavailable();
      const bytes = await readFile(
        join(process.cwd(), "sop-packs", "images", asset + ".webp"),
      );
      return new NextResponse(head ? null : new Uint8Array(bytes), {
        headers: { ...headers, "Content-Type": "image/webp" },
      });
    }
    const body = JSON.stringify(pack);
    const etag = '"' + createHash("sha256").update(body).digest("hex") + '"';
    const unchanged = req.headers.get("if-none-match") === etag;
    return new NextResponse(head || unchanged ? null : body, {
      status: unchanged ? 304 : 200,
      headers: {
        ...headers,
        ETag: etag,
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  } catch (e) {
    return unavailable(e instanceof SupportError ? e.code : 503);
  }
}
export const GET = serve;
export const HEAD = serve;
