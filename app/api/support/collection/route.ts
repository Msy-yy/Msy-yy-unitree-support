import type { NextRequest } from "next/server";
import { collectionOperation } from "../../../../lib/server/collection";
import {
  authorizeCollection,
  collectionError,
  streamCollection,
} from "../../../../lib/server/collection-http";
import { releaseReviewed } from "../../../../lib/server/help-review";
import { readBody, session } from "../../../../lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const state = await authorizeCollection(req, "request");
    const input = await readBody(req, 4_000_000);
    const result =
      input &&
      typeof input === "object" &&
      "op" in input &&
      input.op === "releaseReviewed" &&
      "data" in input
        ? await releaseReviewed(input.data, session(req, "admin")!.id)
        : await collectionOperation(input, state);
    return streamCollection(JSON.stringify(result), {
      "Content-Type": "application/json; charset=utf-8",
    });
  } catch (error) {
    return collectionError(error);
  }
}
