"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Hash,
  Inbox,
  Mail,
} from "lucide-react";
import Link from "next/link";
import { MobileAdminShell } from "@/components/admin/mobile/MobileAdminShell";
import { useMobileAdmin } from "@/components/admin/mobile/MobileAdminContext";
import { SyncingPill } from "@/components/ui/LoadingPrimitives";
import { MobileDetailSheet } from "@/components/admin/mobile/MobileDetailSheet";
import {
  MobileEmptyState,
  MobileLoadingSkeleton,
  MobileSearchBar,
} from "@/components/admin/mobile/MobilePrimitives";
import {
  ContactSubmissionRecord,
  ContactSubmissionStatus,
  updateContactSubmissionInFirestore,
  appendTicketMessageInFirestore,
} from "@/lib/firebase/firestore";
import { TICKET_CANNED_REPLIES, TicketMessage } from "@/types/support";
import { useAuth } from "@/context/AuthContext";
import { toast } from "@/lib/toastStore";

type InquiryFilter = "ALL" | ContactSubmissionStatus;

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-amber-100 text-amber-800" },
  in_progress: { label: "In Progress", cls: "bg-blue-50 text-[#17458F]" },
  awaiting_student: { label: "Awaiting Student", cls: "bg-purple-50 text-purple-700" },
  resolved: { label: "Resolved", cls: "bg-emerald-50 text-emerald-700" },
  closed: { label: "Closed", cls: "bg-slate-100 text-slate-600" },
  archived: { label: "Archived", cls: "bg-slate-100 text-slate-600" },
};

const PAGE_SIZE = 25;

function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MobileInquiriesPage() {
  const { user } = useAuth();
  const { inquiries, isSyncing, isInquiriesLoading } = useMobileAdmin();

  const [statusFilter, setStatusFilter] = useState<InquiryFilter>("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [selectedInquiry, setSelectedInquiry] = useState<ContactSubmissionRecord | null>(null);
  const [notes, setNotes] = useState("");
  const [replyText, setReplyText] = useState("");
  const [isInternalReply, setIsInternalReply] = useState(false);
  const [isSendingReply, setIsSendingReply] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedUtr, setCopiedUtr] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [statusFilter, debouncedSearch]);

  const counts = useMemo(() => {
    let n = 0;
    let p = 0;
    let r = 0;
    let a = 0;
    inquiries.forEach((i) => {
      const st = (i.status || "new").toLowerCase();
      if (st === "new") n++;
      else if (st === "in_progress") p++;
      else if (st === "resolved") r++;
      else if (st === "archived") a++;
    });
    return { total: inquiries.length, new: n, in_progress: p, resolved: r, archived: a };
  }, [inquiries]);

  const filtered = useMemo(() => {
    return inquiries
      .filter((i) => {
        const st = (i.status || "new").toLowerCase();
        if (statusFilter !== "ALL" && st !== statusFilter) return false;
        if (!debouncedSearch) return true;
        return (
          i.name.toLowerCase().includes(debouncedSearch) ||
          i.email.toLowerCase().includes(debouncedSearch) ||
          (i.ticketCode || "").toLowerCase().includes(debouncedSearch) ||
          i.subject.toLowerCase().includes(debouncedSearch) ||
          (i.eventName || "").toLowerCase().includes(debouncedSearch) ||
          (i.utrNumber || "").toLowerCase().includes(debouncedSearch) ||
          (i.department || "").toLowerCase().includes(debouncedSearch)
        );
      })
      .sort(
        (a, b) =>
          new Date(b.submittedAt || 0).getTime() -
          new Date(a.submittedAt || 0).getTime()
      );
  }, [inquiries, statusFilter, debouncedSearch]);

  const visibleInquiries = filtered.slice(0, visibleCount);

  const openDetail = (item: ContactSubmissionRecord) => {
    setSelectedInquiry(item);
    setNotes(item.adminNotes || "");
    setReplyText("");
    setIsInternalReply(false);
    setCopiedEmail(false);
    setCopiedUtr(false);
  };

  const handleSendMobileReply = async () => {
    if (!selectedInquiry || !replyText.trim()) return;
    setIsSendingReply(true);
    try {
      const now = new Date().toISOString();
      const newMsg: TicketMessage = {
        id: `msg_${Date.now()}`,
        senderRole: "admin",
        senderName: user?.displayName || user?.email || "Mobile Admin",
        senderEmail: user?.email || undefined,
        body: replyText.trim(),
        internalOnly: isInternalReply,
        createdAt: now,
      };
      const cur = (selectedInquiry.status || "new") as ContactSubmissionStatus;
      const nextStatus: ContactSubmissionStatus =
        !isInternalReply && cur === "new" ? "awaiting_student" : cur;

      await appendTicketMessageInFirestore(selectedInquiry.id, newMsg, {
        status: nextStatus,
        unreadByAdmin: false,
        unreadByStudent: !isInternalReply,
        updatedBy: user?.email || "Mobile Admin",
      });

      if (!isInternalReply && selectedInquiry.email) {
        const { getCurrentIdToken } = await import("@/lib/firebase/auth");
        const token = await getCurrentIdToken(false).catch(() => null);
        if (token) {
          fetch("/api/admin/notifications/email", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              type: "ticket_reply",
              to: selectedInquiry.email,
              studentName: selectedInquiry.name,
              ticketCode: selectedInquiry.ticketCode || selectedInquiry.id.slice(0, 10),
              subject: selectedInquiry.subject,
              replyBody: replyText.trim(),
              statusLabel: STATUS_BADGE[nextStatus]?.label || nextStatus,
            }),
          }).catch(() => {});
        }
      }

      setSelectedInquiry({
        ...selectedInquiry,
        status: nextStatus,
        messages: [...(selectedInquiry.messages || []), newMsg],
      });
      setReplyText("");
      toast.success(isInternalReply ? "Internal note saved." : "Reply sent to student!");
    } catch {
      toast.error("Failed to send reply.");
    } finally {
      setIsSendingReply(false);
    }
  };

  const handleUpdate = async (nextStatus?: ContactSubmissionStatus) => {
    if (!selectedInquiry) return;
    setIsSaving(true);
    try {
      const targetStatus = nextStatus || (selectedInquiry.status as ContactSubmissionStatus) || "new";
      const trimmedReply = replyText.trim();
      if (trimmedReply) {
        const now = new Date().toISOString();
        const newMsg: TicketMessage = {
          id: `msg_${Date.now()}`,
          senderRole: "admin",
          senderName: user?.displayName || user?.email || "Mobile Admin",
          senderEmail: user?.email || undefined,
          body: trimmedReply,
          internalOnly: isInternalReply,
          createdAt: now,
        };
        await appendTicketMessageInFirestore(selectedInquiry.id, newMsg, {
          status: targetStatus,
          adminNotes: notes.trim(),
          unreadByAdmin: false,
          unreadByStudent: !isInternalReply,
          updatedBy: user?.email || "Mobile Admin",
        });
        if (!isInternalReply && selectedInquiry.email) {
          const { getCurrentIdToken } = await import("@/lib/firebase/auth");
          const token = await getCurrentIdToken(false).catch(() => null);
          if (token) {
            fetch("/api/admin/notifications/email", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                type: "ticket_reply",
                to: selectedInquiry.email,
                studentName: selectedInquiry.name,
                ticketCode: selectedInquiry.ticketCode || selectedInquiry.id.slice(0, 10),
                subject: selectedInquiry.subject,
                replyBody: trimmedReply,
                statusLabel: STATUS_BADGE[targetStatus]?.label || targetStatus,
              }),
            }).catch(() => {});
          }
        }
        setSelectedInquiry({
          ...selectedInquiry,
          status: targetStatus,
          adminNotes: notes.trim(),
          messages: [...(selectedInquiry.messages || []), newMsg],
        });
        setReplyText("");
        toast.success(isInternalReply ? "Saved with internal note" : "Updated & reply emailed!");
      } else {
        await updateContactSubmissionInFirestore(selectedInquiry.id, {
          status: targetStatus,
          adminNotes: notes.trim(),
          updatedBy: user?.email || "Mobile Admin",
        });
        setSelectedInquiry({
          ...selectedInquiry,
          status: targetStatus,
          adminNotes: notes.trim(),
        });
        toast.success(
          nextStatus
            ? `Ticket marked as ${STATUS_BADGE[nextStatus]?.label || nextStatus}`
            : "Admin notes saved"
        );
      }
    } catch {
      toast.error("Failed to update ticket.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyText = async (value: string, target: "email" | "utr") => {
    try {
      await navigator.clipboard.writeText(value);
      if (target === "email") {
        setCopiedEmail(true);
        setTimeout(() => setCopiedEmail(false), 2000);
      } else {
        setCopiedUtr(true);
        setTimeout(() => setCopiedUtr(false), 2000);
      }
    } catch {
      toast.error(`Could not copy ${target === "email" ? "email" : "UTR"}.`);
    }
  };

  return (
    <MobileAdminShell
      title="Support Tickets"
      subtitle={`${counts.new} new • ${counts.total} total`}
    >
      <div className="space-y-4">
        {/* Status Counts Strip */}
        <div className="grid grid-cols-5 gap-1.5">
          {[
            { id: "ALL", label: "Total", count: counts.total, cls: "text-slate-900" },
            { id: "new", label: "New", count: counts.new, cls: "text-[#E78023]" },
            { id: "in_progress", label: "Active", count: counts.in_progress, cls: "text-[#17458F]" },
            { id: "resolved", label: "Done", count: counts.resolved, cls: "text-emerald-700" },
            { id: "archived", label: "Arch", count: counts.archived, cls: "text-slate-500" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id as InquiryFilter)}
              className={`rounded-xl px-1.5 py-2 text-center border cursor-pointer ${
                statusFilter === item.id
                  ? "bg-blue-50/70 border-[#17458F]"
                  : "bg-white border-slate-200"
              }`}
            >
              <p className={`font-heading font-extrabold text-base tabular-nums ${item.cls}`}>
                {item.count}
              </p>
              <p className="text-[10px] font-medium text-slate-500 truncate">{item.label}</p>
            </button>
          ))}
        </div>

        <MobileSearchBar
          value={searchInput}
          onChange={setSearchInput}
          placeholder="Search name, subject, event, UTR, or email..."
        />

        {(isInquiriesLoading || isSyncing) && inquiries.length > 0 && (
          <div className="flex justify-end">
            <SyncingPill isSyncing={true} label="Syncing inquiries..." />
          </div>
        )}
        {(isInquiriesLoading || isSyncing) && inquiries.length === 0 ? (
          <MobileLoadingSkeleton count={4} />
        ) : visibleInquiries.length === 0 ? (
          <MobileEmptyState
            title="No Inquiries Found"
            description="No contact submissions match your current filter."
            icon={Inbox}
          />
        ) : (
          <div className="space-y-2.5">
            {visibleInquiries.map((item) => {
              const st = STATUS_BADGE[(item.status || "new").toLowerCase()] || STATUS_BADGE.new;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openDetail(item)}
                  className="w-full text-left rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-1.5 active:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        {item.ticketCode && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] font-extrabold text-[#17458F]">
                            {item.ticketCode}
                          </span>
                        )}
                      </div>
                      <p className="font-heading font-bold text-sm text-slate-900 truncate">
                        {item.subject}
                      </p>
                      <p className="text-xs text-slate-600 truncate">
                        {item.name} • {item.email}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${st.cls}`}
                    >
                      {st.label}
                    </span>
                  </div>
                  {(item.eventName || item.utrNumber) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {item.eventName && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-50 border border-orange-200 text-[10px] font-semibold text-orange-800 max-w-full truncate">
                          <Calendar className="w-3 h-3 shrink-0" />
                          <span className="truncate">{item.eventName}</span>
                        </span>
                      )}
                      {item.utrNumber && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[10px] font-mono font-bold text-[#17458F]">
                          <Hash className="w-3 h-3 shrink-0" />
                          <span>{item.utrNumber}</span>
                        </span>
                      )}
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                    <span className="truncate">{item.department || "General"}</span>
                    <span className="shrink-0">{formatDateTime(item.submittedAt)}</span>
                  </div>
                </button>
              );
            })}

            {filtered.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="w-full min-h-[46px] rounded-2xl bg-white border border-slate-200 text-xs font-bold text-[#17458F] cursor-pointer"
              >
                Load More ({filtered.length - visibleCount} remaining)
              </button>
            )}
          </div>
        )}
      </div>

      {/* Inquiry Detail Sheet */}
      <MobileDetailSheet
        isOpen={Boolean(selectedInquiry)}
        onClose={() => setSelectedInquiry(null)}
        title={selectedInquiry?.subject || "Inquiry"}
        subtitle={
          selectedInquiry
            ? `${selectedInquiry.ticketCode ? `${selectedInquiry.ticketCode} • ` : ""}${selectedInquiry.name}`
            : undefined
        }
        footer={
          selectedInquiry ? (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleUpdate("in_progress")}
                  className="min-h-[44px] rounded-xl bg-blue-50 text-[#17458F] border border-blue-200 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>In Progress</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleUpdate("resolved")}
                  className="min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Resolve</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleUpdate("archived")}
                  className="min-h-[44px] rounded-xl bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>Archive</span>
                </button>
              </div>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleUpdate()}
                className="w-full min-h-[44px] rounded-xl bg-[#17458F] text-white text-xs font-bold cursor-pointer"
              >
                {isSaving ? "Saving..." : "Save Admin Notes"}
              </button>
            </div>
          ) : undefined
        }
      >
        {selectedInquiry && (
          <div className="space-y-4">
            {/* Contact Info & Quick Email Actions */}
            <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-xs">
              <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-500">Email</span>
                <span className="font-semibold text-slate-900 truncate">
                  {selectedInquiry.email}
                </span>
              </div>
              {selectedInquiry.department && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Department</span>
                  <span className="font-semibold text-slate-900">
                    {selectedInquiry.department}
                  </span>
                </div>
              )}
              <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-500">Submitted</span>
                <span className="font-semibold text-slate-900">
                  {formatDateTime(selectedInquiry.submittedAt)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleCopyText(selectedInquiry.email, "email")}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedEmail ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedEmail ? "Copied!" : "Copy Email"}</span>
              </button>
              <a
                href={`mailto:${selectedInquiry.email}?subject=${encodeURIComponent(`Re: ${selectedInquiry.subject}`)}`}
                className="min-h-[44px] rounded-xl border border-blue-200 bg-blue-50 text-[#17458F] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Reply via Email</span>
              </a>
            </div>

            {/* Payment / Pass Issue Details */}
            {(selectedInquiry.eventName || selectedInquiry.utrNumber) && (
              <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                    Payment &amp; Pass Details
                  </span>
                  <Link
                    href="/admin/mobile/payments"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#17458F]"
                  >
                    <span>Verify Payments</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
                <div className="space-y-2 text-xs">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Event
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5">
                      {selectedInquiry.eventName || "—"}
                    </p>
                  </div>
                  {selectedInquiry.utrNumber && (
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          UTR Number
                        </p>
                        <p className="font-mono font-bold text-[#17458F] mt-0.5">
                          {selectedInquiry.utrNumber}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText(selectedInquiry.utrNumber!, "utr")}
                        className="min-h-[44px] px-3 rounded-xl border border-amber-200 bg-white text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedUtr ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedUtr ? "Copied" : "Copy UTR"}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Threaded Conversation */}
            <div className="space-y-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Conversation Thread
              </span>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {(Array.isArray(selectedInquiry.messages) && selectedInquiry.messages.length > 0
                  ? selectedInquiry.messages
                  : [
                      {
                        id: "initial",
                        senderRole: "student" as const,
                        senderName: selectedInquiry.name,
                        body: selectedInquiry.message,
                        attachments: selectedInquiry.attachments,
                        createdAt: selectedInquiry.submittedAt,
                      },
                    ]
                ).map((msg) => (
                  <div
                    key={msg.id}
                    className={`p-3 rounded-2xl border text-xs space-y-1 ${
                      msg.internalOnly
                        ? "bg-amber-50 border-amber-200"
                        : msg.senderRole === "admin"
                        ? "bg-blue-50 border-blue-200"
                        : "bg-slate-50 border-slate-200"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800">
                        {msg.senderRole === "admin" ? `SRC (${msg.senderName})` : msg.senderName}
                        {msg.internalOnly ? " • Internal" : ""}
                      </span>
                      <span className="text-[10px] text-slate-400">{formatDateTime(msg.createdAt)}</span>
                    </div>
                    <p className="text-slate-700 whitespace-pre-wrap">{msg.body}</p>
                    {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {msg.attachments.map((url, idx) => (
                          <a
                            key={url + idx}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block h-14 w-14 rounded-lg overflow-hidden border border-slate-200"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={url} alt="Attachment" className="h-full w-full object-cover" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Mobile Reply Composer */}
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsInternalReply((v) => !v)}
                  className={`min-h-[36px] px-3 rounded-xl text-[11px] font-bold cursor-pointer ${
                    isInternalReply
                      ? "bg-amber-600 text-white"
                      : "bg-[#17458F] text-white"
                  }`}
                >
                  {isInternalReply ? "Mode: Internal Note" : "Mode: Reply to Student"}
                </button>
                <select
                  value=""
                  onChange={(e) => {
                    const tpl = TICKET_CANNED_REPLIES.find((c) => c.id === e.target.value);
                    if (tpl) {
                      setReplyText(tpl.body);
                      setIsInternalReply(false);
                    }
                  }}
                  className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 max-w-[160px]"
                >
                  <option value="">Templates...</option>
                  {TICKET_CANNED_REPLIES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={3}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={isInternalReply ? "Private note..." : "Reply to student (emailed via srcjdcoem@gmail.com)..."}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-base sm:text-sm text-slate-900 focus:outline-none focus:border-[#17458F]"
              />
              <button
                type="button"
                disabled={isSendingReply || !replyText.trim()}
                onClick={handleSendMobileReply}
                className="w-full min-h-[44px] rounded-xl bg-[#E78023] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {isSendingReply ? "Sending..." : isInternalReply ? "Add Internal Note" : "Send Reply"}
              </button>
            </div>

            {/* Internal Admin Notes */}
            <div className="space-y-1.5">
              <label
                htmlFor="mobile-inquiry-notes"
                className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block"
              >
                Internal Admin Notes
              </label>
              <textarea
                id="mobile-inquiry-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Add internal notes or follow-up details..."
                className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#17458F]"
              />
            </div>
          </div>
        )}
      </MobileDetailSheet>
    </MobileAdminShell>
  );
}
