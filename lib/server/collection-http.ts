import type { NextRequest } from "next/server";
import { teamMode } from "./persistence";
import { digest, rate, session, SupportError, validateOrigin, validateRequest } from "./security";
import { loadWorkspace } from "./workspace";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};

export async function authorizeCollection(req: NextRequest, action: "request" | "download") {
  if (teamMode) throw new SupportError("Collection unavailable.", 404);
  if (action === "download") validateOrigin(req);
  else validateRequest(req);
  const admin = session(req, "admin");
  if (!admin) throw new SupportError("Please sign in to manage the workspace.", 401);
  if (action === "download") await rate(req, "admin-collection-download", 6, 60, admin.id);
  else await rate(req, "admin-collection", 600, 60, admin.id);
  const state = await loadWorkspace();
  if (state.revoked[digest(admin.id)]) throw new SupportError("Please sign in again.", 401);
  return state;
}

// A full HTML export can exceed the buffered response limit. Encode
// on demand rather than allocating a second, complete UTF-8 copy. The stream
// encoder also preserves a surrogate pair split across two chunks.
export function streamCollection(text: string, extra: Record<string, string>) {
  const size = 16_384;
  let offset = 0;
  const stream = new ReadableStream<string>({
    pull(controller) {
      if (offset >= text.length) return controller.close();
      controller.enqueue(text.slice(offset, offset + size));
      offset += size;
    },
  });
  return new Response(stream.pipeThrough(new TextEncoderStream()), {
    headers: { ...headers, ...extra },
  });
}

export function collectionError(error: unknown) {
  if (error instanceof SupportError) {
    const response = Response.json({ error: error.message }, { status: error.code, headers });
    if (error.retry) response.headers.set("Retry-After", String(error.retry));
    return response;
  }
  console.error("[support:collection]", error instanceof Error ? error.name : "Backend error");
  return Response.json(
    { error: "The reference collection is temporarily unavailable." },
    { status: 503, headers },
  );
}
