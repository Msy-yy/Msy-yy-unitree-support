import type { Guide, Reply, Product } from "./types";

export type ReportMessage = {
  text: string;
  picture?: string;
  reply?: Reply;
  widget?: { kind: string };
  fromSupport?: boolean;
  diagnostic?: DiagnosticReportFields;
  prior?: DiagnosticReportFields[];
};
export const reportLabels = {
  product: "Product",
  serial: "Serial number",
  problem: "Customer question",
  evidence: "Reported observations and alerts",
  findings: "Customer follow-ups and observations",
  checks: "Checks shown to the customer",
  status: "Resolution status",
  next: "Latest guidance",
  references: "Guides consulted",
  transcript: "Conversation and displayed steps",
} as const;
export type ReportFields = Record<keyof typeof reportLabels, string>;
export type DiagnosticReportFields = Partial<
  Pick<
    ReportFields,
    "problem" | "evidence" | "findings" | "references" | "serial" | "next"
  >
>;
export type CaseReport = {
  fields: ReportFields;
  created: string;
  images: { turn: number; src: string }[];
};

function lines(values: (string | undefined)[]) {
  return [...new Set(values.filter(Boolean))].join("\n");
}

// Only record visible guidance. A suggestion or a click on Next does not
// establish that a step was carried out or that the diagnostic check passed.
function shownSteps(r: Reply) {
  const g = r.guide;
  if (!g || r.escalated) return [];
  const index = r.context.step ?? 0;
  const step =
    r.kind === "guided" || r.kind === "steps" ? g.steps[index] : undefined;
  return step
    ? [
        `Step ${index + 1} of ${g.steps.length} - ${step.title}`,
        step.body,
        step.check,
      ]
    : [];
}

export function createReport(
  session: ReportMessage[],
  products: Product[],
  product?: string,
  guide?: Guide,
  diagnostic?: DiagnosticReportFields,
): CaseReport {
  const replies = session.flatMap((m) => (m.reply ? [m.reply] : []));
  const latest = replies.at(-1);
  const diagnostics = session.flatMap((m) => [
    ...(m.prior ?? []).filter(
      (d) => d.references !== (m.diagnostic ?? diagnostic)?.references,
    ),
    ...(m.diagnostic ? [m.diagnostic] : []),
  ]);
  if (diagnostic) diagnostics.push(diagnostic);
  const customer = session
    .filter((m) => !m.reply && !m.widget && !m.fromSupport)
    .map((m) => m.text.trim())
    .filter(Boolean);
  const guides = replies.flatMap((r) => (r.guide ? [r.guide] : []));
  if (guide) guides.push(guide);
  const transcript = session
    .flatMap((m, i) => {
      const r = m.reply;
      if (m.widget && !r && !m.text.trim()) return [];
      const prior = session[i - 2]?.reply?.guide;
      const warning =
        prior?.id === r?.guide?.id && prior?.warning === r?.guide?.warning
          ? undefined
          : r?.guide?.warning;
      return [
        `${i + 1}. ${r || m.widget || m.fromSupport ? "Unitree" : "Customer"}\n` +
          (r ? lines([m.text, warning, ...shownSteps(r)]) : m.text),
      ];
    })
    .join("\n\n");
  const model = product || latest?.context.product;
  const serial = customer
    .map(
      (t) =>
        t.match(
          /\b(?:s\/?n|serial(?:[ -]number| no\.?)?)\s*(?:is\s+|[:=#-]\s*|\s+)([A-Z0-9][A-Z0-9-]{4,49})\b/i,
        )?.[1],
    )
    .find((sn) => sn && /\d/.test(sn));
  const status =
    !diagnostic && latest?.kind === "solved"
      ? "Customer marked the issue solved."
      : customer.at(-1)?.toLowerCase() === "still unresolved" ||
          (!diagnostic && latest?.kind === "contact")
        ? "Unresolved. Review requested."
        : "Resolution has not been confirmed.";
  const marks = replies
    .map((r) => r.caseSummary)
    .filter((s): s is string => !!s);
  const reported = customer.filter((t) =>
    /\b(?:error|warning|alerts?|fault|overheat\w*|voltage|temperature|shock|winding|mos|alert|\d+\s*(?:°c|v))\b/i.test(
      t,
    ),
  );
  const findings = customer
    .slice(1)
    .filter((t) => !/^next step$|^more details$/i.test(t));
  return {
    created: new Date().toISOString(),
    fields: {
      product: products.find((p) => p.id === model)?.name || model || "",
      serial: diagnostic?.serial || serial || diagnostics.at(-1)?.serial || "",
      problem: customer[0] || diagnostics[0]?.problem || "",
      evidence: lines([
        marks.at(-1),
        ...reported.filter((t) => t !== customer[0]),
        ...diagnostics.map((d) => d.evidence),
      ]),
      findings: lines([
        findings.join("\n"),
        ...diagnostics.map((d) => d.findings),
      ]),
      checks: lines(
        replies.map((r) => {
          const step = shownSteps(r);
          return step.length
            ? step[0] + (step[2] ? " · " + step[2] : "")
            : undefined;
        }),
      ),
      status,
      next:
        diagnostic?.next || lines([latest?.message, latest?.guide?.warning]),
      references: lines([
        ...guides.map((g) => `${g.title} · ${g.id} · v${g.version}`),
        ...diagnostics.map((d) => d.references),
      ]),
      transcript,
    },
    images: session.flatMap((m, i) =>
      !m.reply &&
      !m.widget &&
      !m.fromSupport &&
      m.picture &&
      /^data:image\/(?:jpeg|png);base64,/.test(m.picture)
        ? [{ turn: i + 1, src: m.picture }]
        : [],
    ),
  };
}

// Shared summary has an independent allowlist. Image data, the transcript and
// the serial field never enter this function's output.
export function handoffSummary(fields: ReportFields) {
  const text = lines([
    fields.product,
    fields.problem,
    fields.evidence,
    fields.findings,
    fields.checks,
    fields.status,
    fields.next,
    fields.references,
  ]).replace(/data:image\/[^,\s]+,[^\s]+/gi, "[image removed]");
  return maskSerial(text, fields.serial.trim());
}

function maskSerial(text: string, serial: string) {
  return serial
    ? text.replace(
        new RegExp(serial.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
        "[removed]",
      )
    : text;
}

export function removeIdentifiers(
  report: CaseReport,
  redact: (value: string) => string,
) {
  const fields = { ...report.fields };
  const serial = fields.serial.trim();
  for (const key of Object.keys(fields) as (keyof ReportFields)[]) {
    fields[key] = fields[key]
      .split("\n")
      .map((s) => {
        const text = maskSerial(s, serial);
        return text.trim() ? redact(text) : "";
      })
      .join("\n");
  }
  fields.serial = "";
  return { ...report, fields, images: [] };
}

function encoded(bytes: Uint8Array) {
  let output = "";
  for (let i = 0; i < bytes.length; i += 0x6000)
    output += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
  return output.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}
export const reportFile = "Unitree-support-report.pdf";
// RFC 2045 multipart draft for mail clients that support X-Unsent. No user
// supplied text is interpolated into an address, filename or header.
export function emailDraft(address: string, bytes: Uint8Array): string {
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(address))
    throw Error("Invalid email address");
  const boundary = "Unitree-support-" + crypto.randomUUID();
  const body =
    "Hello Unitree Support,\r\n\r\nPlease review the attached support report and advise on the next step.\r\n\r\nThank you.";
  return [
    "X-Unsent: 1",
    "To: " + address,
    "Subject: Unitree technical support request",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    encoded(new TextEncoder().encode(body)),
    "--" + boundary,
    'Content-Type: application/pdf; name="' + reportFile + '"',
    'Content-Disposition: attachment; filename="' + reportFile + '"',
    "Content-Transfer-Encoding: base64",
    "",
    encoded(bytes),
    "--" + boundary + "--",
    "",
  ].join("\r\n");
}
