import { redactSummary } from "./cases";
import { reportFile } from "./report";

// A portal handoff is browser navigation only. Keep the configured URL intact,
// including a work-order SPA fragment. Never append the case or attachment.
export type PortalTicketAdapter = {
  kind: "portal";
  href: string;
  downloadReport: (
    blobUrl: string,
    download: (url: string, name: string) => void,
  ) => void;
};

export type TicketRequest = Readonly<{
  caseId: string;
  product?: string;
  guideId?: string;
  summary: string;
  consent: true;
}>;

// Inject an implementation from the client shell once a first-party API is
// available. Authentication and service credentials belong on the server.
// Use caseId as the idempotency key for retries with uncertain outcomes.
export type InternalTicketAdapter = {
  kind: "internal";
  createTicket(request: TicketRequest): Promise<{ ticketId: string }>;
};
export type TicketAdapter = PortalTicketAdapter | InternalTicketAdapter;

export function ticketPortal(url: string): PortalTicketAdapter {
  let href = "";
  try {
    const target = new URL(url);
    if (
      target.protocol === "https:" &&
      !target.username &&
      !target.password &&
      !url.includes("\\")
    )
      href = url;
  } catch {
    // A disconnected channel stays visible but disabled.
  }
  return {
    kind: "portal",
    href,
    downloadReport(blobUrl, download) {
      if (!href || !blobUrl.startsWith("blob:")) return;
      download(blobUrl, reportFile);
    },
  };
}

export async function submitTicket(
  adapter: InternalTicketAdapter,
  input: TicketRequest,
) {
  if (input.consent !== true)
    throw new Error("Review the ticket and confirm sharing.");
  const summary = redactSummary(input.summary);
  if (!summary || !input.caseId.trim())
    throw new Error("A case and summary are required.");
  // A future integration never receives the draft, images, transcript or PDF.
  const result = await adapter.createTicket({
    caseId: input.caseId,
    product: input.product,
    guideId: input.guideId,
    summary,
    consent: true,
  });
  if (
    !result ||
    typeof result.ticketId !== "string" ||
    !/^[a-zA-Z0-9._-]{1,120}$/.test(result.ticketId)
  )
    throw new Error("Ticket creation was not confirmed.");
  return result.ticketId;
}
