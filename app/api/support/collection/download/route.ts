import type { NextRequest } from "next/server";
import { readActiveCollection } from "../../../../../lib/server/collection";
import { renderCollection } from "../../../../../lib/server/collection-html";
import {
  authorizeCollection,
  collectionError,
  streamCollection,
} from "../../../../../lib/server/collection-http";
import { SupportError } from "../../../../../lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    await authorizeCollection(req, "download");
    const data = await readActiveCollection();
    if (!data) throw new SupportError("No active collection.", 404);
    return streamCollection(renderCollection(data), {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": `attachment; filename="unitree-help-${data.version}.html"`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
  } catch (error) {
    return collectionError(error);
  }
}
