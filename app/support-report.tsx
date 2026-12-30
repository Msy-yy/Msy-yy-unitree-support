"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  FileText,
  Mail,
  MessageCircle,
  MessagesSquare,
  Ticket,
  X,
} from "lucide-react";
import { redactSummary, submitReport } from "../lib/cases";
import {
  createReport,
  emailDraft,
  handoffSummary,
  removeIdentifiers,
  reportFile,
  reportLabels,
  type CaseReport,
  type DiagnosticReportFields,
  type ReportFields,
  type ReportMessage,
} from "../lib/report";
import type { Catalog, Guide } from "../lib/types";
import { ticketPortal, submitTicket, type TicketAdapter } from "../lib/ticket";
import "./support-report.css";

type Channel = "email" | "whatsapp" | "wechat" | "ticket";
type ContactProps = {
  catalog: Catalog;
  session: ReportMessage[];
  close: () => void;
  product?: string;
  guide?: Guide;
  diagnosticFields?: DiagnosticReportFields;
  caseGuideId?: string;
  caseId: string;
  ticketAdapter?: TicketAdapter;
  onHandoff: (channel: Channel) => void;
};
type Files = { draft: CaseReport; url: string; bytes: Uint8Array };

function download(href: string, name: string) {
  const link = document.createElement("a");
  link.download = name;
  link.href = href;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function ContactPanel({
  catalog,
  session,
  close,
  product,
  guide,
  diagnosticFields,
  caseGuideId,
  caseId,
  ticketAdapter,
  onHandoff,
}: ContactProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { email, ticket, whatsapp, wechat } = catalog.contacts;
  const [draft, setDraft] = useState(() =>
    createReport(session, catalog.products, product, guide, diagnosticFields),
  );
  const [file, setFile] = useState<Files>();
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [selected, setSelected] = useState(false);
  const [consent, setConsent] = useState(false);
  const [ticketReview, setTicketReview] = useState<string>();
  const [ticketConsent, setTicketConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ticketId, setTicketId] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState<string>();
  const summary = preview ?? redactSummary(handoffSummary(draft.fields));
  const available =
    (session.some(
      (m) => !m.widget && !!(m.text.trim() || m.picture || m.reply),
    ) ||
      Object.values(diagnosticFields ?? {}).some((value) => value?.trim())) &&
    !catalog.team;
  const canShare = available && catalog.live && !catalog.readOnly;
  const ready = file?.draft === draft ? file : undefined;
  const pending = available && !ready && !problem;
  const adapter =
    !catalog.readOnly && ticketAdapter ? ticketAdapter : ticketPortal(ticket);
  const ticketLink = adapter.kind === "portal" ? adapter.href : "";
  const canCreate = adapter.kind === "internal" && canShare;
  const hasChannel = !!(email || ticketLink || canCreate || whatsapp || wechat);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    if (!available) return;
    let canceled = false;
    let url = "";
    const timer = window.setTimeout(async () => {
      try {
        const { makeReportPdf } = await import("../lib/report-pdf");
        if (canceled) return;
        const bytes = await makeReportPdf(draft);
        if (canceled) return;
        url = URL.createObjectURL(
          new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
        );
        setFile({ draft, url, bytes });
      } catch {
        if (!canceled)
          setProblem(
            "The PDF could not be prepared. Remove any images and try again, or use a contact link below.",
          );
      }
    }, 230);
    return () => {
      canceled = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [draft, available]);

  function update(value: CaseReport) {
    setConsent(false);
    setPreview(undefined);
    setTicketReview(undefined);
    setTicketConsent(false);
    setProblem("");
    setMessage("");
    setDraft(value);
  }
  function confirm(channel: Channel) {
    setSelected(canShare);
    onHandoff(channel);
  }
  function draftMail() {
    if (!ready || !email) return;
    try {
      const data = emailDraft(email, ready.bytes);
      const url = URL.createObjectURL(
        new Blob([data], { type: "message/rfc822" }),
      );
      download(url, "Unitree-support-request.eml");
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setMessage(
        "Open the .eml draft in a compatible email app, review the attachment and send it. If your app opens it read-only, attach the PDF to a new email.",
      );
      confirm("email");
    } catch {
      setMessage(
        "Could not create a draft. Download the PDF and attach it manually.",
      );
    }
  }
  async function sendTicket() {
    if (
      adapter.kind !== "internal" ||
      !canCreate ||
      !ticketReview?.trim() ||
      !ticketConsent ||
      submitting ||
      ticketId
    )
      return;
    setSubmitting(true);
    try {
      const id = await submitTicket(adapter, {
        caseId,
        product,
        guideId: guide?.id,
        summary: ticketReview,
        consent: true,
      });
      setTicketId(id);
      setTicketReview(undefined);
      setMessage("Ticket " + id + " was created.");
      confirm("ticket");
    } catch {
      setMessage(
        "Ticket creation could not be confirmed. Check your ticket list before retrying.",
      );
    } finally {
      setSubmitting(false);
    }
  }
  async function save() {
    if (
      !selected ||
      !consent ||
      !summary.trim() ||
      saving ||
      saved ||
      !canShare
    )
      return;
    setSaving(true);
    try {
      const recent = session
        .slice()
        .reverse()
        .find((m) => m.reply?.guide)?.reply?.guide;
      await submitReport({
        id: caseId,
        product,
        guideId: caseGuideId ?? recent?.id ?? guide?.id,
        reason: "Customer handoff",
        summary: redactSummary(summary),
        consent: true,
      });
      setSaved(true);
      setMessage("");
    } catch {
      setMessage(
        "The summary could not be saved. You can still use the contact channels.",
      );
    } finally {
      setSaving(false);
    }
  }
  const channels = [
    {
      id: "email",
      label: "Email",
      icon: Mail,
      value: email,
      href: email ? "mailto:" + email : undefined,
    },
    {
      id: "ticket",
      label: "Support ticket",
      icon: Ticket,
      value: canCreate
        ? ticketId
          ? "Ticket " + ticketId
          : "Review ticket summary"
        : ticketLink
          ? available && ready
            ? "Download PDF and open ticket portal"
            : "Open ticket portal"
          : "",
      href: ticketLink,
    },
    {
      id: "whatsapp",
      label: "WhatsApp",
      icon: MessageCircle,
      value: whatsapp,
      href: whatsapp
        ? "https://wa.me/" + whatsapp.replace(/\D/g, "")
        : undefined,
    },
    {
      id: "wechat",
      label: "WeChat",
      icon: MessagesSquare,
      value: wechat,
      href: undefined,
    },
  ] as const;
  return (
    <dialog
      aria-label="Contact support"
      ref={dialog}
      className="sup-modal report-modal"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="sup-modal-content">
        <div className="sup-heading">
          <h2>Contact support</h2>
          <button className="circle" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {available ? (
          <section className="report-draft" aria-label="Support report">
            <div className="report-title">
              <FileText size={19} />
              <strong>Support report</strong>
              <button
                className="report-link"
                aria-expanded={editing}
                onClick={() => setEditing(!editing)}
              >
                {editing ? "Close editor" : "Review & edit"}
              </button>
            </div>
            <div className="step-card">
              <p>
                {draft.fields.evidence ||
                  draft.fields.problem ||
                  draft.fields.product ||
                  "No details added yet."}
              </p>
            </div>
            <p className="report-note">
              Prepared on this device. The PDF includes your edited conversation
              {draft.images.length
                ? ` and ${draft.images.length} attached image${draft.images.length === 1 ? "" : "s"}`
                : ""}
              . Check for personal details before sharing.
              {catalog.readOnly &&
                " Online saving is paused. Download the PDF to keep a copy."}
            </p>
            {editing && (
              <div className="report-editor">
                <button
                  className="report-link"
                  onClick={() =>
                    update(removeIdentifiers(draft, redactSummary))
                  }
                >
                  Remove images and redact common identifiers
                </button>
                <small>
                  Review names, addresses and any details the filter may miss.
                </small>
                {(Object.keys(reportLabels) as (keyof ReportFields)[]).map(
                  (key) => (
                    <label key={key}>
                      {reportLabels[key]}
                      <textarea
                        value={draft.fields[key]}
                        rows={
                          key === "transcript"
                            ? 9
                            : Math.min(
                                4,
                                Math.max(
                                  1,
                                  Math.ceil(draft.fields[key].length / 52),
                                ),
                              )
                        }
                        onChange={(e) =>
                          update({
                            ...draft,
                            fields: { ...draft.fields, [key]: e.target.value },
                          })
                        }
                      />
                    </label>
                  ),
                )}
                {draft.images.map((p) => (
                  <div className="report-img" key={p.turn}>
                    <img
                      alt={"Customer upload for message " + p.turn}
                      src={p.src}
                    />
                    <button
                      className="report-link"
                      onClick={() =>
                        update({
                          ...draft,
                          images: draft.images.filter((i) => i.turn !== p.turn),
                        })
                      }
                    >
                      Remove image from message {p.turn}
                    </button>
                  </div>
                ))}
                <button
                  className="report-link"
                  onClick={() => setEditing(false)}
                >
                  Done editing
                </button>
              </div>
            )}
            <div className="report-files" aria-busy={pending}>
              {ready ? (
                <>
                  <a href={ready.url} target="_blank" rel="noopener noreferrer">
                    Preview PDF <ArrowUpRight size={15} />
                  </a>
                  <a href={ready.url} download={reportFile}>
                    <Download size={15} />
                    Download PDF
                  </a>
                  {email && (
                    <button className="report-mail" onClick={draftMail}>
                      <Mail size={16} />
                      Email draft with PDF (.eml)
                    </button>
                  )}
                </>
              ) : (
                <span role="status">{problem || "Preparing PDF…"}</span>
              )}
            </div>
          </section>
        ) : null}
        <p>
          {!hasChannel
            ? "Contact channels are not connected yet."
            : canCreate
              ? "Review your ticket before submitting it. The PDF and images stay on your device."
              : available
                ? "Only the .eml draft has the PDF attached. For a ticket, attach the downloaded PDF in the portal. Nothing is sent automatically."
                : "Choose an available channel. Nothing is sent automatically."}
        </p>
        <div className="contact-list">
          {channels.map(({ id, label, value, href, icon: Icon }) => {
            const row = (
              <>
                <span className="icon-tile">
                  <Icon size={21} />
                </span>
                <span>
                  {label}
                  <small>{value || "Not connected"}</small>
                </span>
              </>
            );
            if (!value)
              return (
                <div key={id} aria-disabled="true">
                  {row}
                </div>
              );
            if (id === "ticket" && canCreate)
              return (
                <button
                  key={id}
                  disabled={!!ticketId || submitting}
                  aria-expanded={ticketReview !== undefined}
                  onClick={() => {
                    setTicketConsent(false);
                    setTicketReview(
                      ticketReview === undefined ? summary : undefined,
                    );
                  }}
                >
                  {row}
                </button>
              );
            if (href) {
              if (id === "ticket" && pending)
                return (
                  <button key={id} disabled>
                    {row}
                  </button>
                );
              return (
                <a
                  key={id}
                  href={href}
                  rel="noopener noreferrer"
                  target="_blank"
                  onClick={() => {
                    if (id === "ticket" && adapter.kind === "portal" && ready) {
                      adapter.downloadReport(ready.url, download);
                      setMessage(
                        "Attach the downloaded PDF in the ticket portal. The ticket has not been submitted.",
                      );
                    }
                    confirm(id);
                  }}
                >
                  {row}
                  <ArrowUpRight size={18} />
                </a>
              );
            }
            return (
              <button
                key={id}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(value);
                    setCopied(true);
                    confirm("wechat");
                  } catch {
                    setMessage("Copy the displayed WeChat ID manually.");
                  }
                }}
              >
                {row}
                {copied ? <Check size={17} /> : <Copy size={17} />}
              </button>
            );
          })}
        </div>
        {canCreate && ticketReview !== undefined && (
          <section
            className="report-consent"
            aria-label="Review support ticket"
          >
            <strong>Review support ticket</strong>
            <p className="report-note">
              Remove personal details. The ticket includes the reviewed text,
              case ID, product and guide ID.
            </p>
            <textarea
              aria-label="Ticket summary"
              rows={5}
              maxLength={3600}
              value={ticketReview}
              disabled={submitting}
              onChange={(e) => {
                setTicketReview(e.target.value);
                setTicketConsent(false);
              }}
              onBlur={() => setTicketReview(redactSummary(ticketReview))}
            />
            <label>
              <input
                type="checkbox"
                checked={ticketConsent}
                disabled={submitting}
                onChange={(e) => setTicketConsent(e.target.checked)}
              />
              I agree to submit this summary to Unitree as a support ticket.
            </label>
            <button
              className="report-link"
              disabled={submitting || !ticketConsent || !ticketReview.trim()}
              onClick={() => void sendTicket()}
            >
              {submitting ? "Submitting…" : "Create ticket"}
            </button>
          </section>
        )}
        {selected && canShare && !saved && (
          <details className="report-consent">
            <summary>Optional · Share a redacted summary</summary>
            <p className="report-note">
              Review this separate copy and remove names and personal
              information. Only the text below and case details such as product
              and guide ID are saved. Images and the full transcript stay on
              this device.
            </p>
            {typeof catalog.retentionDays === "number" &&
              Number.isInteger(catalog.retentionDays) &&
              catalog.retentionDays > 0 && (
                <p className="report-note">
                  The current retention period for this summary is{" "}
                  {catalog.retentionDays}{" "}
                  {catalog.retentionDays === 1 ? "day" : "days"}.
                </p>
              )}
            <textarea
              aria-label="Redacted summary"
              maxLength={3600}
              value={summary}
              rows={5}
              onChange={(e) => {
                setPreview(e.target.value);
                setConsent(false);
              }}
              onBlur={() => setPreview(redactSummary(summary))}
              disabled={saving}
            />
            <label>
              <input
                type="checkbox"
                checked={consent}
                disabled={saving}
                onChange={(e) => setConsent(e.target.checked)}
              />
              I am referring this case to Unitree and agree to save the reviewed
              summary for support follow-up.
            </label>
            <button
              className="report-link"
              onClick={() => void save()}
              disabled={saving || !consent || !summary.trim()}
            >
              {saving ? "Saving…" : "Save reviewed summary"}
            </button>
          </details>
        )}
        <div className="report-message" role="status">
          {message || (canShare && saved && "Your reviewed summary was saved.")}
        </div>
      </div>
    </dialog>
  );
}
