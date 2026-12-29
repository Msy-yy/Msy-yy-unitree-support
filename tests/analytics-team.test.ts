import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

test("team mode never reads reports, records events or runs cleanup", async () => {
  process.env.SUPPORT_MODE = "team";
  const { GET, POST } = await import("../app/api/support/cases/route");
  const url = "https://support.example.org/api/support/cases";
  assert.equal((await GET(new NextRequest(url))).status, 404);
  for (const op of [
    "dashboard",
    "event",
    "submitReport",
    "retention",
    "deleteReport",
  ]) {
    const req = new NextRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, data: {} }),
    });
    assert.equal((await POST(req)).status, 404);
  }
});
