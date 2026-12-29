import { NextResponse, type NextRequest } from "next/server";
import {
  caseInput,
  caseOperation,
} from "../../../../lib/server/case-analytics";
import { purge } from "../../../../lib/server/case-store";
import {
  digest,
  rate,
  readBody,
  session,
  SupportError,
  validateRequest,
} from "../../../../lib/server/security";
import { teamMode } from "../../../../lib/server/persistence";
import { loadWorkspace } from "../../../../lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
function fail(error: unknown) {
  return error instanceof SupportError
    ? json({ error: error.message }, error.code)
    : json({ error: "Case information is unavailable." }, 503);
}
export async function POST(req: NextRequest) {
  try {
    if (teamMode) return json({ error: "Unavailable." }, 404);
    validateRequest(req);
    await rate(req, "case-api", 240, 60);
    const parsed = caseInput.safeParse(await readBody(req, 18000));
    if (!parsed.success)
      throw new SupportError(
        "Check the case details and sharing confirmation.",
      );
    const input = parsed.data;
    const publicWrite = input.op === "event" || input.op === "submitReport";
    const actor = session(req, publicWrite ? "visitor" : "admin");
    if (!actor)
      throw new SupportError(
        publicWrite
          ? "Start a support conversation first."
          : "Sign in to view reports.",
        401,
      );
    if (input.op === "submitReport") {
      await rate(req, "report-ip", 40, 3600);
      await rate(req, "report", 8, 3600, actor.id);
    }
    if (input.op === "event") await rate(req, "case-event", 100, 60, actor.id);
    const state = await loadWorkspace();
    if (!publicWrite && state.revoked[digest(actor.id)])
      throw new SupportError("Please sign in again.", 401);
    return json(
      await caseOperation(input, state, publicWrite ? actor.id : undefined),
    );
  } catch (error) {
    return fail(error);
  }
}

// Scheduled deletion only. The caller cannot select records, change the
// retention window, or discover whether reports exist.
export async function GET(req: NextRequest) {
  try {
    if (teamMode) return json({ error: "Unavailable." }, 404);
    if (
      process.env.CRON_SECRET &&
      req.headers.get("authorization") !== "Bearer " + process.env.CRON_SECRET
    )
      return json({ error: "Unauthorized." }, 401);
    await rate(req, "case-maintenance", 6, 60);
    await purge();
    return json({ ok: true });
  } catch (error) {
    return fail(error);
  }
}
