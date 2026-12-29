import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { redactSummary } from "../lib/cases";
import {
  createReport,
  emailDraft,
  handoffSummary,
  removeIdentifiers,
  type ReportMessage,
} from "../lib/report";
import { makeReportPdf } from "../lib/report-pdf";
import type { Guide, Reply } from "../lib/types";

const guide: Guide = {
  id: "sop-g1-example",
  version: 7,
  summary: "Diagnostic review",
  title: "Check the alert",
  products: ["g1"],
  keywords: [],
  codes: [],
  mode: "guided",
  updatedAt: "",
  warning: "Do not repeat the fault.",
  steps: [
    {
      title: "Read the alarm",
      body: "Read the saved alert",
      check: "What motor ID was reported?",
    },
    { title: "UNDISPLAYED", body: "PRIVATE_STEP" },
  ],
};
const result: Reply = {
  kind: "guided",
  message: "Look for the saved screenshot.",
  guide,
  context: { product: "g1", step: 0 },
};
const session: ReportMessage[] = [
  { text: "Motor overheat. My serial number is GK-123." },
  { text: result.message, reply: result },
  { text: "At startup", picture: "data:image/jpeg;base64,SECRET_IMAGE" },
  {
    text: "Keep clear.",
    reply: {
      ...result,
      message: "Keep clear.",
      escalated: true,
      kind: "contact",
      caseSummary: "G1 · Reported overheating · At startup",
      context: { step: 1, product: "g1" },
    },
  },
];
const model = {
  id: "g1",
  name: "G1",
  aliases: [],
  active: true,
  series: "Humanoid",
};

test("local case report distinguishes displayed guidance and customer feedback", () => {
  const report = createReport(session, [model]);
  assert.equal(report.fields.product, "G1");
  assert.equal(report.fields.serial, "GK-123");
  assert.match(report.fields.evidence, /At startup/);
  assert.match(report.fields.status, /Unresolved/);
  assert.match(report.fields.references, /sop-g1-example .*v7/);
  assert.equal(report.fields.references.split("\n").length, 1);
  assert.match(report.fields.transcript, /What motor ID was reported/);
  assert.match(report.fields.next, /Do not repeat/);
  assert.doesNotMatch(JSON.stringify(report), /UNDISPLAYED|PRIVATE_STEP/);
  assert.equal(report.images[0].turn, 3);
  assert.match(
    createReport([{ text: "Next step" }], []).fields.status,
    /not been confirmed/,
  );
  assert.match(
    createReport(
      [
        {
          text: "Closed",
          reply: { kind: "solved", message: "Closed", context: {} },
        },
      ],
      [],
    ).fields.status,
    /marked the issue solved/,
  );
});
test("image and serial removal applies across local fields and separate text summary", () => {
  const report = createReport(session, [model]);
  report.fields.transcript +=
    "\nNever share this transcript\ncustomer@example.org\n";
  report.fields.next += " See GK-123";
  const redacted = removeIdentifiers(report, redactSummary);
  assert.equal(redacted.images.length, 0);
  assert.doesNotMatch(
    JSON.stringify(redacted),
    /GK-123|SECRET_IMAGE|customer@example/,
  );
  assert.match(report.fields.transcript, /customer@example/);
  const summary = redactSummary(handoffSummary(report.fields));
  assert.doesNotMatch(
    summary,
    /GK-123|SECRET_IMAGE|customer@example|Never share/,
  );
  assert.match(summary, /At startup/);
  assert.match(summary, /Step 1 of 2/);
});
test("editable report paginates and a draft contains the exact PDF without header injection", async () => {
  const report = createReport(session, [model]);
  report.images = [];
  report.fields.transcript +=
    "\n" + "Customer observed a message.\n".repeat(125) + "x".repeat(500);
  const bytes = await makeReportPdf(report);
  assert.ok((await PDFDocument.load(bytes)).getPageCount() > 2);
  const eml = emailDraft("support@example.org", bytes);
  assert.match(eml, /^X-Unsent: 1\r\nTo: support@example.org/);
  assert.match(
    eml,
    /Content-Disposition: attachment; filename="Unitree-support-report.pdf"/,
  );
  const data = eml
    .split("Content-Transfer-Encoding: base64\r\n\r\n")[2]
    .split("\r\n--")[0];
  assert.ok(data.split("\r\n").every((s) => s.length <= 76));
  assert.deepEqual(Buffer.from(data, "base64"), Buffer.from(bytes));
  assert.throws(() =>
    emailDraft("user@example.org\r\nBcc: injected@example.org", bytes),
  );
});
test("EML base64 preserves attachments larger than a single encoding chunk", () => {
  const bytes = Uint8Array.from({ length: 100043 }, (_, i) => i % 256);
  const data = emailDraft("support@example.org", bytes)
    .split("Content-Transfer-Encoding: base64\r\n\r\n")[2]
    .split("\r\n--")[0];
  assert.deepEqual(Buffer.from(data, "base64"), Buffer.from(bytes));
});
test("only the currently displayed step is attached, never a side panel or a later step", () => {
  const visible = createReport(
    [
      {
        text: "Check",
        reply: { ...result, kind: "steps", guide: { ...guide, mode: "steps" } },
      },
    ],
    [],
  );
  assert.match(visible.fields.transcript, /Read the saved alert/);
  assert.doesNotMatch(visible.fields.transcript, /PRIVATE_STEP/);
  const answer = createReport(
    [{ text: "Check", reply: { ...result, kind: "answer", focusStep: 1 } }],
    [],
  );
  assert.doesNotMatch(
    answer.fields.transcript,
    /Read the saved alert|PRIVATE_STEP/,
  );
});

test("default portal adapter downloads only a local blob and preserves the exact configured ticket URL", async (t) => {
  const { ticketPortal } = await import("../lib/ticket");
  const http = t.mock.method(globalThis, "fetch", async () => {
    throw Error("Unexpected network request");
  });
  const url = "https://example.org/#/login?redirect=/work-order";
  const portal = ticketPortal(url);
  const downloads: string[][] = [];
  const download = (src: string, name: string) => {
    downloads.push([src, name]);
  };
  assert.equal(portal.kind, "portal");
  assert.equal(portal.href, url);
  portal.downloadReport("blob:https://example.org/document", download);
  portal.downloadReport("https://example.org/document", download);
  assert.deepEqual(downloads, [
    ["blob:https://example.org/document", "Unitree-support-report.pdf"],
  ]);
  for (const bad of [
    "",
    "javascript:alert(0)",
    "http://example.org",
    "https://user:pass@example.org",
  ]) {
    const disabled = ticketPortal(bad);
    assert.equal(disabled.href, "");
    disabled.downloadReport("blob:document", download);
  }
  assert.equal(downloads.length, 1);
  assert.equal(http.mock.callCount(), 0);
});
test("only an explicitly injected ticket API receives consented redacted text, with no draft, PDF or images", async () => {
  const { submitTicket } = await import("../lib/ticket");
  const calls: unknown[] = [];
  const adapter = {
    kind: "internal" as const,
    async createTicket(input: unknown) {
      calls.push(input);
      return { ticketId: "SERVICE-123" };
    },
  };
  const request = {
    caseId: "test-case",
    consent: true as const,
    summary: "Motor alert for customer@example.org",
    product: "g1",
    guideId: guide.id,
    transcript: "private",
    pdf: "never",
    images: ["raw"],
  };
  await assert.rejects(
    submitTicket(adapter, { ...request, consent: false as unknown as true }),
  );
  await assert.rejects(submitTicket(adapter, { ...request, summary: " " }));
  assert.equal(calls.length, 0);
  assert.equal(await submitTicket(adapter, request), "SERVICE-123");
  assert.deepEqual(calls, [
    {
      caseId: "test-case",
      consent: true,
      summary: redactSummary(request.summary),
      product: "g1",
      guideId: guide.id,
    },
  ]);
  await assert.rejects(
    submitTicket(
      {
        ...adapter,
        async createTicket() {
          return { ticketId: "" };
        },
      },
      request,
    ),
  );
});
