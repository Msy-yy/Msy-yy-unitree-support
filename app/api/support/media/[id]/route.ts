import { NextRequest } from "next/server";
import { teamSession, teamCorpus } from "../../../../../lib/server/team";
import {
  teamMode,
  getIllustration,
} from "../../../../../lib/server/persistence";
import {
  digest,
  rate,
  session,
  SupportError,
} from "../../../../../lib/server/security";
import {
  recoveryImage,
  recoverySnapshot,
} from "../../../../../lib/server/recovery";
import { serving } from "../../../../../lib/server/serving";
import { loadWorkspace, released } from "../../../../../lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
};
const unavailable = () => new Response(null, { status: 404, headers });

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!/^[a-f0-9]{64}$/.test(id)) return unavailable();
  try {
    const snapshot = await rate(req, "illustrations", 360, 60).catch(
      async (error) => {
        const backup = !teamMode && recoverySnapshot(error);
        if (!backup) throw error;
        await rate(req, "illustrations", 360, 60, undefined, true);
        return backup;
      },
    );
    const data = snapshot
      ? await recoveryImage(id, snapshot)
      : (await authorized(req, id))
        ? await getIllustration(id)
        : null;
    if (!data) return unavailable();
    const type =
      data[0] === 0x89
        ? "image/png"
        : data.subarray(0, 4).toString("ascii") === "RIFF"
          ? "image/webp"
          : "image/jpeg";
    return new Response(new Uint8Array(data), {
      headers: { ...headers, "Content-Type": type },
    });
  } catch (error) {
    return new Response(null, {
      status: error instanceof SupportError ? error.code : 503,
      headers,
    });
  }
}

async function authorized(req: NextRequest, id: string) {
  const path = "/api/support/media/" + id;
  const admin = session(req, "admin");
  if (!teamMode && !admin) return (await serving("media")).value.includes(path);
  if (teamMode && !(await teamSession(req))) return false;
  const records = teamMode
    ? (await teamCorpus()).guides
    : await regularMedia(admin);
  return records.some(
    (guide) =>
      guide.figures?.some((f) => f.image === path) ||
      guide.steps.some((step) => step.image === path),
  );
}

async function regularMedia(admin: ReturnType<typeof session>) {
  const state = await loadWorkspace();
  return admin && !state.revoked[digest(admin.id)]
    ? [...state.entries, ...state.history]
    : released(state).guides;
}
