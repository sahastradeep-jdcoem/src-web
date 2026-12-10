"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  LifeBuoy,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { SectionCardSkeleton } from "@/components/ui/LoadingPrimitives";
import { TicketAttachmentUploader } from "@/components/support/TicketAttachmentUploader";
import type { StudentTicketDTO } from "@/app/api/student/tickets/route";
import type { EventItem, RegistrationRecord } from "@/types";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toastStore";

const PAYMENT_PASS_ISSUE_SUBJECT = "Payment Done, Pass Not Received";

const TICKET_SUBJECT_OPTIONS = [
  PAYMENT_PASS_ISSUE_SUBJECT,
  "Event Registration & Pass Query",
  "Club Membership & Auditions",
  "Certificate & Verification Query",
  "Technical / Portal Support",
  "Feedback & Suggestions",
  "General Inquiry",
  "Other",
] as const;

interface StudentTicketsSectionProps {
  tickets: StudentTicketDTO[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onTicketsChange: React.Dispatch<React.SetStateAction<StudentTicketDTO[]>>;
  user: {
    uid?: string;
    displayName?: string | null;
    email?: string | null;
    department?: string | null;
    btId?: string | null;
  } | null;
  registrations: RegistrationRecord[];
  events: EventItem[];
}

function formatShortDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getStatusBadge(status?: string) {
  const s = (status || "new").toLowerCase();
  if (s === "resolved") {
    return { label: "Resolved", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" };
  }
  if (s === "awaiting_student") {
    return { label: "Awaiting Your Reply", cls: "bg-orange-50 text-[#E78023] border-orange-200" };
  }
  if (s === "in_progress") {
    return { label: "In Progress", cls: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  if (s === "closed" || s === "archived") {
    return { label: "Closed", cls: "bg-slate-100 text-slate-600 border-slate-200" };
  }
  return { label: "Open / Received", cls: "bg-blue-50 text-[#17458F] border-blue-200" };
}

export function StudentTicketsSection({
  tickets,
  isLoading,
  error,
  onRefresh,
  onTicketsChange,
  user,
  registrations,
  events,
}: StudentTicketsSectionProps) {
  const [selectedTicket, setSelectedTicket] = useState<StudentTicketDTO | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replyAttachments, setReplyAttachments] = useState<string[]>([]);
  const [isSendingReply, setIsSendingReply] = useState(false);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);

  // Inline Create Ticket Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [customSubject, setCustomSubject] = useState("");
  const [selectedEventId, setSelectedEventId] = useState("");
  const [selectedRegistrationId, setSelectedRegistrationId] = useState("");
  const [utrNumber, setUtrNumber] = useState("");
  const [message, setMessage] = useState("");
  const [createAttachments, setCreateAttachments] = useState<string[]>([]);
  const [isCreating, setIsCreating] = useState(false);

  const isPaymentIssue = subject === PAYMENT_PASS_ISSUE_SUBJECT;

  const activeEvents = useMemo(() => {
    return events.filter((e) => e?.name && e.isLive !== false && e.status !== "draft");
  }, [events]);

  const getToken = async () => {
    const { getCurrentIdToken } = await import("@/lib/firebase/auth");
    return getCurrentIdToken(false).catch(() => null);
  };

  const handleOpenTicket = async (ticket: StudentTicketDTO) => {
    setSelectedTicket(ticket);
    setReplyBody("");
    setReplyAttachments([]);

    // Explicit click-only mark_read (Invariant 10: never passive on mount)
    if (ticket.unreadByStudent) {
      onTicketsChange((prev) =>
        prev.map((t) => (t.id === ticket.id ? { ...t, unreadByStudent: false } : t))
      );
      try {
        const token = await getToken();
        if (token) {
          await fetch("/api/student/tickets", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ ticketId: ticket.id, action: "mark_read" }),
          });
        }
      } catch {}
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedSubject = subject === "Other" ? customSubject.trim() : subject.trim();
    const linkedEvent = activeEvents.find((ev) => ev.id === selectedEventId);
    const linkedReg = registrations.find((r) => r.id === selectedRegistrationId);
    const cleanUtr = utrNumber.trim();
    const resolvedMessage =
      isPaymentIssue && !message.trim()
        ? `Event: ${linkedEvent?.name || selectedEventId}\nUTR Number: ${cleanUtr}`
        : message.trim();

    if (!resolvedSubject || (!resolvedMessage && !isPaymentIssue)) {
      toast.error("Please select a subject and enter your query details.");
      return;
    }
    if (isPaymentIssue && (!selectedEventId || cleanUtr.length !== 12)) {
      toast.error("Please select an event and enter your 12-character UTR number.");
      return;
    }

    setIsCreating(true);
    try {
      const token = await getToken();
      if (!token) {
        toast.error("Please sign in again to submit a ticket.");
        return;
      }

      const res = await fetch("/api/student/tickets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: user?.displayName || "Student",
          department: user?.department || "",
          btId: user?.btId || "",
          subject: resolvedSubject,
          message: resolvedMessage,
          eventId: selectedEventId || linkedReg?.eventId || "",
          eventName: linkedEvent?.name || linkedReg?.eventName || "",
          organizerClubSlug: linkedEvent?.organizerClubSlug || "",
          registrationId: selectedRegistrationId || "",
          utrNumber: isPaymentIssue ? cleanUtr : "",
          attachments: createAttachments,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ticket) {
        toast.error(json?.error || "Could not create support ticket.");
        return;
      }

      onTicketsChange((prev) => [json.ticket, ...prev]);
      toast.success(`Ticket ${json.ticket.ticketCode || ""} submitted!`);
      setIsCreateOpen(false);
      setSubject("");
      setCustomSubject("");
      setSelectedEventId("");
      setSelectedRegistrationId("");
      setUtrNumber("");
      setMessage("");
      setCreateAttachments([]);
    } catch {
      toast.error("Failed to submit support ticket.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    if (!replyBody.trim() && replyAttachments.length === 0) {
      toast.warning("Please enter a message or attach a screenshot.");
      return;
    }

    setIsSendingReply(true);
    try {
      const token = await getToken();
      if (!token) {
        toast.error("Session expired. Please sign in again.");
        return;
      }

      const res = await fetch("/api/student/tickets", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ticketId: selectedTicket.id,
          action: "reply",
          body: replyBody.trim(),
          attachments: replyAttachments,
          senderName: user?.displayName || "Student",
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ticket) {
        toast.error(json?.error || "Failed to send reply.");
        return;
      }

      setSelectedTicket(json.ticket);
      onTicketsChange((prev) =>
        prev.map((t) => (t.id === json.ticket.id ? json.ticket : t))
      );
      setReplyBody("");
      setReplyAttachments([]);
      toast.success("Reply sent to SRC Support.");
    } catch {
      toast.error("Failed to send reply.");
    } finally {
      setIsSendingReply(false);
    }
  };

  const handleToggleTicketState = async (action: "reopen" | "close") => {
    if (!selectedTicket) return;
    setIsTogglingStatus(true);
    try {
      const token = await getToken();
      if (!token) return;
      const res = await fetch("/api/student/tickets", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ticketId: selectedTicket.id, action }),
      });
      const json = await res.json();
      if (res.ok && json.ticket) {
        setSelectedTicket(json.ticket);
        onTicketsChange((prev) =>
          prev.map((t) => (t.id === json.ticket.id ? json.ticket : t))
        );
        toast.success(action === "reopen" ? "Ticket reopened." : "Ticket closed.");
      }
    } catch {
      toast.error("Could not update ticket status.");
    } finally {
      setIsTogglingStatus(false);
    }
  };

  // Build normalized thread for a ticket (supports legacy docs without messages[])
  const getThreadMessages = (t: StudentTicketDTO) => {
    if (Array.isArray(t.messages) && t.messages.length > 0) {
      return t.messages;
    }
    const list: NonNullable<StudentTicketDTO["messages"]> = [
      {
        id: "legacy_initial",
        senderRole: "student",
        senderName: user?.displayName || "You",
        body: t.message,
        attachments: t.attachments,
        createdAt: t.submittedAt,
      },
    ];
    if (t.adminNotes) {
      list.push({
        id: "legacy_admin",
        senderRole: "admin",
        senderName: "SRC Council",
        body: t.adminNotes,
        createdAt: t.updatedAt || t.submittedAt,
      });
    }
    return list;
  };

  return (
    <div className="space-y-3.5">
      {/* Mobile Compact Action Row */}
      <div className="md:hidden flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          <span>Refresh</span>
        </button>
        <button
          type="button"
          onClick={() => setIsCreateOpen(true)}
          className="min-h-[44px] px-4 rounded-xl bg-[#17458F] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Raise Ticket</span>
        </button>
      </div>

      {/* Desktop Header Card */}
      <div className="hidden md:flex p-5 rounded-2xl bg-white border border-slate-200 shadow-xs items-center justify-between gap-3">
        <div>
          <h3 className="font-heading font-bold text-sm text-slate-800 uppercase tracking-wider flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-[#17458F]" />
            <span>Support Tickets &amp; Queries</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Track responses from the SRC Secretariat, reply with screenshots, or raise a new support ticket.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={isLoading} className="gap-1.5">
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
            <span>Refresh</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setIsCreateOpen(true)} className="gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            <span>Raise Support Ticket</span>
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
          {error}
        </div>
      )}

      {isLoading && tickets.length === 0 ? (
        <SectionCardSkeleton count={2} variant="row" />
      ) : tickets.length === 0 ? (
        <div className="p-10 sm:p-12 text-center rounded-3xl bg-white border border-dashed border-slate-200 space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#17458F] flex items-center justify-center mx-auto">
            <LifeBuoy className="w-6 h-6" />
          </div>
          <h4 className="font-heading font-bold text-base text-slate-800">No Support Tickets Yet</h4>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            Need help with a registration, payment UTR verification, or certificate? Raise a ticket and track its resolution here.
          </p>
          <button
            type="button"
            onClick={() => setIsCreateOpen(true)}
            className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E78023] hover:bg-[#D26E17] text-white text-xs font-bold uppercase tracking-wider shadow-xs transition-colors cursor-pointer"
          >
            <span>Raise Support Ticket</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.map((ticket) => {
            const badge = getStatusBadge(ticket.status);
            const msgCount = getThreadMessages(ticket).length;
            return (
              <div
                key={ticket.id}
                onClick={() => handleOpenTicket(ticket)}
                className={cn(
                  "rounded-2xl bg-white border p-4 sm:p-5 shadow-xs space-y-2.5 transition-all cursor-pointer hover:border-[#17458F]",
                  ticket.unreadByStudent ? "border-[#E78023] ring-1 ring-[#E78023]/20" : "border-slate-200"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn("text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full border", badge.cls)}>
                      {badge.label}
                    </span>
                    <span className="text-[11px] font-mono font-bold text-slate-500">
                      {ticket.ticketCode || `#${ticket.id.slice(0, 10)}`}
                    </span>
                    {ticket.unreadByStudent && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E78023] text-white">
                        New Reply
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {formatShortDate(ticket.lastMessageAt || ticket.submittedAt)}
                  </span>
                </div>

                <h4 className="font-heading font-extrabold text-sm sm:text-base text-slate-900">
                  {ticket.subject}
                </h4>

                {(ticket.eventName || ticket.utrNumber) && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    {ticket.eventName && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 font-semibold text-slate-700">
                        Event: {ticket.eventName}
                      </span>
                    )}
                    {ticket.utrNumber && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 font-mono font-semibold text-slate-700">
                        UTR: {ticket.utrNumber}
                      </span>
                    )}
                  </div>
                )}

                <p className="text-xs sm:text-sm text-slate-600 line-clamp-2">{ticket.message}</p>

                <div className="flex items-center justify-between pt-1 text-[11px] font-bold text-[#17458F]">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>{msgCount} {msgCount === 1 ? "message" : "messages"}</span>
                  </span>
                  <span>Open Thread →</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Threaded Ticket Detail Modal */}
      <Modal
        isOpen={Boolean(selectedTicket)}
        onClose={() => setSelectedTicket(null)}
        title={selectedTicket?.subject || "Support Ticket"}
        subtitle={
          selectedTicket
            ? `${selectedTicket.ticketCode || selectedTicket.id} • ${getStatusBadge(selectedTicket.status).label}`
            : undefined
        }
        maxWidth="2xl"
      >
        {selectedTicket && (
          <div className="space-y-4">
            {(selectedTicket.eventName || selectedTicket.utrNumber) && (
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                {selectedTicket.eventName && (
                  <span className="font-semibold text-slate-700">
                    Event: <strong>{selectedTicket.eventName}</strong>
                  </span>
                )}
                {selectedTicket.utrNumber && (
                  <span className="font-mono font-semibold text-slate-700">
                    UTR: <strong>{selectedTicket.utrNumber}</strong>
                  </span>
                )}
              </div>
            )}

            {/* Conversation Thread */}
            <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
              {getThreadMessages(selectedTicket).map((msg) => {
                if (msg.senderRole === "system") {
                  return (
                    <div key={msg.id} className="text-center text-[11px] text-slate-400 py-1">
                      {msg.body} • {formatShortDate(msg.createdAt)}
                    </div>
                  );
                }
                const isAdminMsg = msg.senderRole === "admin";
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      "p-3.5 rounded-2xl border space-y-2",
                      isAdminMsg
                        ? "bg-blue-50/70 border-blue-200 ml-0 sm:mr-8"
                        : "bg-slate-50 border-slate-200 mr-0 sm:ml-8"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={cn("font-extrabold uppercase tracking-wider", isAdminMsg ? "text-[#17458F]" : "text-slate-700")}>
                        {isAdminMsg ? `SRC Council (${msg.senderName})` : "You"}
                      </span>
                      <span className="text-slate-400">{formatShortDate(msg.createdAt)}</span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                      {msg.body}
                    </p>
                    {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {msg.attachments.map((url, idx) => (
                          <a
                            key={url + idx}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block h-20 w-20 rounded-xl overflow-hidden border border-slate-200 hover:border-[#17458F]"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={url} alt="Attachment" className="h-full w-full object-cover" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Reply or Reopen/Close */}
            {["resolved", "closed", "archived"].includes((selectedTicket.status || "").toLowerCase()) ? (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>This ticket is currently {getStatusBadge(selectedTicket.status).label.toLowerCase()}.</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  isLoading={isTogglingStatus}
                  onClick={() => handleToggleTicketState("reopen")}
                  className="min-h-[44px] gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reopen Ticket</span>
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSendReply} className="space-y-3 pt-2 border-t border-slate-200">
                <textarea
                  rows={3}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="Write a follow-up message to the SRC team..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm text-slate-900 focus:outline-none focus:border-[#17458F] resize-none"
                />
                <TicketAttachmentUploader
                  attachments={replyAttachments}
                  onChange={setReplyAttachments}
                  maxFiles={2}
                  disabled={isSendingReply}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isTogglingStatus}
                    onClick={() => handleToggleTicketState("close")}
                    className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Close Ticket</span>
                  </button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    isLoading={isSendingReply}
                    className="min-h-[44px] gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Reply</span>
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>

      {/* Inline Raise Support Ticket Modal */}
      <Modal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Raise a Support Ticket"
        subtitle="Your student profile is automatically attached."
        maxWidth="lg"
      >
        <form onSubmit={handleCreateTicket} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
              Topic / Subject *
            </label>
            <select
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm text-slate-900 focus:outline-none focus:border-[#17458F]"
            >
              <option value="" disabled>
                Select a topic...
              </option>
              {TICKET_SUBJECT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          {subject === "Other" && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                Custom Subject *
              </label>
              <input
                type="text"
                required
                value={customSubject}
                onChange={(e) => setCustomSubject(e.target.value)}
                placeholder="Briefly describe your issue"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm text-slate-900 focus:outline-none focus:border-[#17458F]"
              />
            </div>
          )}

          {registrations.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                Related Pass (Optional)
              </label>
              <select
                value={selectedRegistrationId}
                onChange={(e) => {
                  const regId = e.target.value;
                  setSelectedRegistrationId(regId);
                  const reg = registrations.find((r) => r.id === regId);
                  if (reg?.eventId) setSelectedEventId(reg.eventId);
                }}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm text-slate-900 focus:outline-none focus:border-[#17458F]"
              >
                <option value="">None / General query</option>
                {registrations.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.eventName} ({r.ticketCode || r.id})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(isPaymentIssue || subject === "Event Registration & Pass Query") && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                Event {isPaymentIssue ? "*" : "(Optional)"}
              </label>
              <select
                required={isPaymentIssue}
                value={selectedEventId}
                onChange={(e) => setSelectedEventId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm text-slate-900 focus:outline-none focus:border-[#17458F]"
              >
                <option value="">Select event...</option>
                {activeEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isPaymentIssue && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                12-Character UTR / Transaction Reference *
              </label>
              <input
                type="text"
                required
                maxLength={12}
                value={utrNumber}
                onChange={(e) => setUtrNumber(e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase())}
                placeholder="e.g. 632819204112"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-[#17458F]"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
              Details {isPaymentIssue ? "(Optional)" : "*"}
            </label>
            <textarea
              rows={4}
              required={!isPaymentIssue}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe your issue clearly..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm text-slate-900 focus:outline-none focus:border-[#17458F] resize-none"
            />
          </div>

          <TicketAttachmentUploader
            attachments={createAttachments}
            onChange={setCreateAttachments}
            maxFiles={2}
            disabled={isCreating}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsCreateOpen(false)} className="min-h-[44px]">
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isCreating} className="min-h-[44px] gap-1.5">
              <Send className="w-3.5 h-3.5" />
              <span>Submit Ticket</span>
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
