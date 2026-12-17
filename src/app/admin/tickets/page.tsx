"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Inbox,
  Search,
  RefreshCw,
  Mail,
  Building2,
  Clock,
  CheckCircle2,
  Archive,
  Trash2,
  Eye,
  Copy,
  Check,
  Download,
  MessageSquare,
  AlertCircle,
  ExternalLink,
  Calendar,
  Hash,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import {
  ContactSubmissionRecord,
  ContactSubmissionStatus,
  getContactSubmissionsFromFirestore,
  subscribeToContactSubmissionsFromFirestore,
  updateContactSubmissionInFirestore,
  appendTicketMessageInFirestore,
  deleteContactSubmissionFromFirestore,
  setCachedActiveSupportTicketsCount,
} from "@/lib/firebase/firestore";
import { TICKET_CANNED_REPLIES, TicketMessage, TicketPriority } from "@/types/support";
import { getStoredEvents, subscribeToEvents } from "@/lib/eventsStore";
import { getStoredTenures, subscribeToTenures, CouncilTenure } from "@/lib/tenureStore";
import { isEntityOwnedByClub } from "@/types/rbac";
import type { EventItem } from "@/types";
import { useAuth } from "@/context/AuthContext";
import { SyncingPill, SectionCardSkeleton } from "@/components/ui/LoadingPrimitives";
import { toast } from "@/lib/toastStore";
import { cn } from "@/lib/utils";

const STATUS_META: Record<
  string,
  { label: string; variant: "orange" | "navy" | "success" | "slate" | "purple" | "rose" }
> = {
  new: { label: "New", variant: "orange" },
  in_progress: { label: "In Progress", variant: "navy" },
  awaiting_student: { label: "Awaiting Student", variant: "purple" },
  resolved: { label: "Resolved", variant: "success" },
  closed: { label: "Closed", variant: "slate" },
  archived: { label: "Archived", variant: "slate" },
};

const PRIORITY_META: Record<string, { label: string; cls: string }> = {
  urgent: { label: "Urgent", cls: "bg-rose-100 text-rose-800 border-rose-200" },
  high: { label: "High", cls: "bg-amber-100 text-amber-800 border-amber-200" },
  normal: { label: "Normal", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  low: { label: "Low", cls: "bg-slate-50 text-slate-500 border-slate-200" },
};

function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const ACTIVE_TICKET_STATUSES = ["new", "in_progress", "awaiting_student"];
const RESOLVED_TICKET_STATUSES = ["resolved", "closed", "archived"];

function getLatestTenureId(tenures: CouncilTenure[]): string {
  const active = tenures.find((t) => t.isCurrent || t.status === "active");
  return active?.id || tenures[0]?.id || "2026-2027";
}

export default function AdminInquiriesPage() {
  const { user, isOwner, adminAccess, isAuthReady, isFirebaseAuthenticated } = useAuth();
  const [inquiries, setInquiries] = useState<ContactSubmissionRecord[]>([]);
  const [resolvedTickets, setResolvedTickets] = useState<ContactSubmissionRecord[]>([]);
  const [showResolvedTickets, setShowResolvedTickets] = useState(false);
  const [isLoadingResolved, setIsLoadingResolved] = useState(false);
  const [tenuresList, setTenuresList] = useState<CouncilTenure[]>([]);
  const [selectedTenureId, setSelectedTenureId] = useState<string>("2026-2027");
  const [eventsList, setEventsList] = useState<EventItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | ContactSubmissionStatus>("ALL");
  const [priorityFilter, setPriorityFilter] = useState<"ALL" | "payment_pass" | TicketPriority>("ALL");

  const [selectedInquiry, setSelectedInquiry] = useState<ContactSubmissionRecord | null>(null);
  const [editStatus, setEditStatus] = useState<ContactSubmissionStatus>("new");
  const [editPriority, setEditPriority] = useState<TicketPriority>("normal");
  const [editNotes, setEditNotes] = useState("");
  const [replyText, setReplyText] = useState("");
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ContactSubmissionRecord | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedUtr, setCopiedUtr] = useState(false);

  // Outgoing Gmail Sender (srcjdcoem@gmail.com) status
  const [senderStatus, setSenderStatus] = useState<{
    connected: boolean;
    email?: string | null;
    hasCredentials?: boolean;
  } | null>(null);

  // Live onSnapshot listener (delivers initial cloud snapshot & real-time updates, auth-gated)
  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;
    let active = true;

    setEventsList(getStoredEvents());
    const unsubEvents = subscribeToEvents((evts) => {
      if (active && Array.isArray(evts)) setEventsList(evts);
    });

    const initialTenures = getStoredTenures();
    if (initialTenures.length > 0) {
      setTenuresList(initialTenures);
      setSelectedTenureId(getLatestTenureId(initialTenures));
    }
    const unsubTenures = subscribeToTenures((cloudTenures) => {
      if (active && Array.isArray(cloudTenures) && cloudTenures.length > 0) {
        setTenuresList(cloudTenures);
        setSelectedTenureId((prev) => prev || getLatestTenureId(cloudTenures));
      }
    });

    const unsubscribe = subscribeToContactSubmissionsFromFirestore(
      (items) => {
        if (!active) return;
        setInquiries(items);
        setSelectedInquiry((prev) => (prev ? items.find((i) => i.id === prev.id) || prev : null));
        setLoadError(null);
        setIsLoading(false);
      },
      () => {
        if (!active) return;
        setLoadError("Live sync interrupted. Reconnecting automatically...");
      },
      { statuses: ACTIVE_TICKET_STATUSES }
    );

    if (isOwner) {
      fetch("/api/gmail/oauth/status?purpose=sender")
        .then((r) => r.json())
        .then((d) => {
          if (active && d?.success) {
            setSenderStatus({
              connected: Boolean(d.connection?.connected),
              email: d.connection?.email || null,
              hasCredentials: Boolean(d.hasCredentials),
            });
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      unsubscribe();
      unsubEvents();
      unsubTenures();
    };
  }, [isAuthReady, isFirebaseAuthenticated, user?.uid, isOwner]);

  const handleLoadResolvedTickets = async () => {
    setIsLoadingResolved(true);
    try {
      const items = await getContactSubmissionsFromFirestore({ statuses: RESOLVED_TICKET_STATUSES });
      setResolvedTickets(items);
      setShowResolvedTickets(true);
    } catch {
      toast.error("Failed to load resolved tickets.");
    } finally {
      setIsLoadingResolved(false);
    }
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      const activeItems = await getContactSubmissionsFromFirestore({ statuses: ACTIVE_TICKET_STATUSES });
      setInquiries(activeItems);
      if (showResolvedTickets) {
        const resItems = await getContactSubmissionsFromFirestore({ statuses: RESOLVED_TICKET_STATUSES });
        setResolvedTickets(resItems);
      }
      setLoadError(null);
      toast.success("Support tickets synced.");
    } catch {
      toast.error("Failed to refresh tickets.");
    } finally {
      setIsRefreshing(false);
    }
  };

  const openInspectModal = (item: ContactSubmissionRecord) => {
    setSelectedInquiry(item);
    setEditStatus((item.status as ContactSubmissionStatus) || "new");
    setEditPriority((item.priority as TicketPriority) || "normal");
    setEditNotes(item.adminNotes || "");
    setReplyText("");
    setIsInternalNote(false);
    setCopiedEmail(false);
    setCopiedUtr(false);
  };

  const handleSaveInspection = async () => {
    if (!selectedInquiry) return;
    setIsSaving(true);
    try {
      const trimmedReply = replyText.trim();
      const now = new Date().toISOString();

      if (trimmedReply) {
        const newMsg: TicketMessage = {
          id: `msg_${Date.now()}`,
          senderRole: "admin",
          senderName: user?.displayName || user?.email || "SRC Admin",
          senderEmail: user?.email || undefined,
          body: trimmedReply,
          internalOnly: isInternalNote,
          createdAt: now,
        };
        const nextStatus: ContactSubmissionStatus =
          isInternalNote
            ? editStatus
            : editStatus === "new"
            ? "awaiting_student"
            : editStatus;

        await appendTicketMessageInFirestore(selectedInquiry.id, newMsg, {
          status: nextStatus,
          priority: editPriority,
          adminNotes: isInternalNote ? trimmedReply : editNotes.trim(),
          unreadByAdmin: false,
          unreadByStudent: isInternalNote ? selectedInquiry.unreadByStudent : true,
          updatedBy: user?.email || "Admin",
          ...(nextStatus === "resolved" ? { resolvedAt: now } : {}),
        });

        if (!isInternalNote && selectedInquiry.email) {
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
                statusLabel: STATUS_META[nextStatus]?.label || nextStatus,
              }),
            }).catch(() => {});
          }
        }

        setReplyText("");
        toast.success(
          isInternalNote
            ? "Status & internal note saved."
            : "Ticket updated & reply emailed to student!"
        );
      } else {
        await updateContactSubmissionInFirestore(selectedInquiry.id, {
          status: editStatus,
          priority: editPriority,
          adminNotes: editNotes.trim(),
          unreadByAdmin: false,
          updatedBy: user?.email || "Admin",
          ...(editStatus === "resolved" ? { resolvedAt: now } : {}),
        });
        toast.success("Ticket status and details updated.");
      }

      setSelectedInquiry(null);
    } catch {
      toast.error("Failed to update ticket.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickStatusChange = async (
    item: ContactSubmissionRecord,
    nextStatus: ContactSubmissionStatus
  ) => {
    try {
      await updateContactSubmissionInFirestore(item.id, {
        status: nextStatus,
        updatedBy: user?.email || "Admin",
      });
      toast.success(`Marked as ${STATUS_META[nextStatus]?.label || nextStatus}.`);
    } catch {
      toast.error("Failed to update status.");
    }
  };

  const handleDelete = async (item: ContactSubmissionRecord) => {
    setDeletingId(item.id);
    try {
      await deleteContactSubmissionFromFirestore(item.id);
      toast.success("Inquiry deleted.");
      if (selectedInquiry?.id === item.id) {
        setSelectedInquiry(null);
      }
      setConfirmDeleteItem(null);
    } catch {
      toast.error("Failed to delete inquiry.");
    } finally {
      setDeletingId(null);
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

  const handleExportCsv = () => {
    if (filteredInquiries.length === 0) {
      toast.warning("No inquiries to export.");
      return;
    }
    const escapeCsv = (val: unknown) => {
      const str = String(val ?? "").replace(/"/g, '""');
      return `"${str}"`;
    };
    const headers = [
      "ID",
      "Name",
      "Email",
      "Department",
      "Subject",
      "Event Name",
      "UTR Number",
      "Message",
      "Status",
      "Submitted At",
      "Admin Notes",
    ];
    const rows = filteredInquiries.map((item) =>
      [
        item.id,
        item.name,
        item.email,
        item.department || "",
        item.subject,
        item.eventName || "",
        item.utrNumber || "",
        item.message,
        item.status || "new",
        item.submittedAt,
        item.adminNotes || "",
      ]
        .map(escapeCsv)
        .join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `src-support-tickets-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredInquiries.length} support tickets to CSV.`);
  };

  const combinedTickets = useMemo(() => {
    const map = new Map<string, ContactSubmissionRecord>();
    if (showResolvedTickets) {
      for (const t of resolvedTickets) {
        map.set(t.id, t);
      }
    }
    for (const t of inquiries) {
      map.set(t.id, t);
    }
    const activeTenureId = getLatestTenureId(tenuresList);
    return Array.from(map.values())
      .filter((item) => {
        if (!selectedTenureId) return true;
        if (!item.tenureId) return selectedTenureId === activeTenureId;
        return item.tenureId === selectedTenureId;
      })
      .sort((a, b) => {
        const timeA = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
        const timeB = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
        return timeB - timeA;
      });
  }, [inquiries, resolvedTickets, showResolvedTickets, tenuresList, selectedTenureId]);

  const scopedInquiries = useMemo(() => {
    const role = adminAccess?.role;
    const isFullInquiryRole =
      isOwner ||
      role === "ADMIN" ||
      role === "TREASURER" ||
      role === "PUBLIC_RELATIONS_OFFICER";
    if (isFullInquiryRole) return combinedTickets;

    // Scoped CLUB_OWNER / EVENT_COORDINATOR access: only event-linked inquiries for their events/clubs
    const allowedEventIds = new Set(
      eventsList
        .filter((ev) => {
          if (isEntityOwnedByClub(ev, adminAccess)) return true;
          const userBt = (user?.btId || "").trim().toUpperCase();
          if (userBt && Array.isArray(ev.eventAccessBtIds) && ev.eventAccessBtIds.includes(userBt)) {
            return true;
          }
          return false;
        })
        .map((ev) => ev.id)
    );

    return combinedTickets.filter((item) => {
      if (item.eventId && allowedEventIds.has(item.eventId)) return true;
      if (item.organizerClubSlug && isEntityOwnedByClub({ organizerClubSlug: item.organizerClubSlug }, adminAccess)) {
        return true;
      }
      return false;
    });
  }, [combinedTickets, isOwner, adminAccess, eventsList, user?.btId]);

  const counts = useMemo(() => {
    let newCount = 0;
    let inProgressCount = 0;
    let resolvedCount = 0;
    let archivedCount = 0;
    for (const item of scopedInquiries) {
      const st = (item.status || "new").toLowerCase();
      if (st === "new") newCount++;
      else if (st === "in_progress" || st === "awaiting_student") inProgressCount++;
      else if (st === "resolved") resolvedCount++;
      else if (st === "archived" || st === "closed") archivedCount++;
    }
    return {
      total: scopedInquiries.length,
      new: newCount,
      in_progress: inProgressCount,
      resolved: resolvedCount,
      archived: archivedCount,
    };
  }, [scopedInquiries]);

  useEffect(() => {
    if (isLoading || typeof window === "undefined") return;
    const activeCount = counts.new + counts.in_progress;
    setCachedActiveSupportTicketsCount(activeCount);
    window.dispatchEvent(
      new CustomEvent("src_support_tickets_updated", {
        detail: { activeCount },
      })
    );
  }, [isLoading, counts.new, counts.in_progress]);

  const filteredInquiries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedInquiries.filter((item) => {
      const st = (item.status || "new").toLowerCase();
      if (statusFilter !== "ALL" && st !== statusFilter) return false;
      if (priorityFilter === "payment_pass" && item.category !== "payment_pass" && !item.utrNumber) {
        return false;
      }
      if (
        priorityFilter !== "ALL" &&
        priorityFilter !== "payment_pass" &&
        (item.priority || "normal") !== priorityFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        (item.ticketCode || "").toLowerCase().includes(q) ||
        (item.department || "").toLowerCase().includes(q) ||
        item.subject.toLowerCase().includes(q) ||
        (item.eventName || "").toLowerCase().includes(q) ||
        (item.utrNumber || "").toLowerCase().includes(q) ||
        item.message.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [scopedInquiries, searchQuery, statusFilter, priorityFilter]);

  return (
    <div className="space-y-8 pb-12">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-heading font-black text-2xl sm:text-3xl text-[#17458F] tracking-tight uppercase">
              Support Tickets
            </h1>
            {counts.new > 0 ? (
              <Badge variant="orange" size="sm">
                {counts.new} NEW
              </Badge>
            ) : (
              <Badge variant="success" size="sm">
                QUEUE CLEAR
              </Badge>
            )}
            <SyncingPill isSyncing={isLoading || isRefreshing} label="Syncing..." />
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Active student tickets, UTR payment queries, and support threads from{" "}
            <Link href="/support" className="font-semibold text-[#17458F] hover:underline">
              /support
            </Link>{" "}
            and Student Dashboard.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner && senderStatus && (
            senderStatus.connected ? (
              <button
                type="button"
                onClick={async () => {
                  await fetch("/api/gmail/oauth/status?purpose=sender", { method: "DELETE" });
                  setSenderStatus({ ...senderStatus, connected: false, email: null });
                  toast.info("Outgoing email sender disconnected.");
                }}
                title="Click to disconnect srcjdcoem@gmail.com sender"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold hover:bg-emerald-100 transition-colors cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>{senderStatus.email || "srcjdcoem@gmail.com"}</span>
              </button>
            ) : (
              <a
                href="/api/gmail/oauth/connect?purpose=sender&redirect=true"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[#E78023] text-xs font-bold hover:bg-amber-100 transition-colors"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Connect srcjdcoem@gmail.com</span>
              </a>
            )
          )}
          <Button
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            variant="outline"
            size="sm"
            className="gap-1.5"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isRefreshing && "animate-spin")} />
            <span>Refresh</span>
          </Button>
          <Button
            onClick={handleExportCsv}
            variant="secondary"
            size="sm"
            className="gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </Button>
        </div>
      </div>

      {/* Clickable Operational Queue Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          {
            key: "ALL" as const,
            label: showResolvedTickets ? "All Loaded" : "Active Queue",
            value: counts.total,
            sub: showResolvedTickets ? "Active + Resolved" : "Open tickets",
            icon: Inbox,
            tone: "text-[#17458F] bg-blue-50",
          },
          {
            key: "new" as const,
            label: "New / Unread",
            value: counts.new,
            sub: "Needs first reply",
            icon: MessageSquare,
            tone: "text-[#E78023] bg-amber-50",
          },
          {
            key: "in_progress" as const,
            label: "In Progress",
            value: counts.in_progress,
            sub: "Active & awaiting",
            icon: Clock,
            tone: "text-sky-700 bg-sky-50",
          },
          {
            key: "resolved" as const,
            label: "Resolved",
            value: showResolvedTickets ? counts.resolved : null,
            sub: showResolvedTickets ? "Closed in tenure" : "Click Show Resolved",
            icon: CheckCircle2,
            tone: "text-emerald-700 bg-emerald-50",
          },
        ].map((card) => {
          const Icon = card.icon;
          const isSelected = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                if (card.key === "resolved" && !showResolvedTickets) {
                  handleLoadResolvedTickets();
                  setStatusFilter("resolved");
                } else {
                  setStatusFilter(card.key);
                }
              }}
              className={cn(
                "p-4 rounded-2xl bg-white border text-left transition-all cursor-pointer flex items-center justify-between gap-3 shadow-2xs",
                isSelected
                  ? "border-[#17458F] ring-1 ring-[#17458F]/20"
                  : "border-slate-200 hover:border-slate-300"
              )}
            >
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 truncate">
                  {card.label}
                </p>
                <p className="font-heading font-black text-2xl text-slate-900 mt-0.5 tabular-nums">
                  {card.value === null ? "—" : card.value}
                </p>
                <p className="text-[11px] text-slate-500 truncate">{card.sub}</p>
              </div>
              <div className={cn("h-10 w-10 rounded-xl flex items-center justify-center shrink-0", card.tone)}>
                <Icon className="w-5 h-5" />
              </div>
            </button>
          );
        })}
      </div>

      {/* Unified Filter Toolbar */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {tenuresList.length > 0 && (
            <select
              value={selectedTenureId}
              onChange={(e) => setSelectedTenureId(e.target.value)}
              aria-label="Filter by Tenure"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-[#17458F] focus:border-[#17458F] focus:outline-none"
            >
              {tenuresList.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.academicYear || t.label} {t.isCurrent || t.status === "active" ? "• Active" : ""}
                </option>
              ))}
            </select>
          )}
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search TKT code, student name, email, UTR, or subject..."
              className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#17458F] focus:outline-none text-xs sm:text-sm text-slate-800"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              setPriorityFilter((prev) => (prev === "payment_pass" ? "ALL" : "payment_pass"))
            }
            className={cn(
              "px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer border shrink-0",
              priorityFilter === "payment_pass"
                ? "bg-[#E78023] text-white border-[#E78023]"
                : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
            )}
          >
            UTR / Pass Issues
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
          {(
            [
              { key: "ALL", label: showResolvedTickets ? `All (${counts.total})` : `All Active (${counts.total})` },
              { key: "new", label: `New (${counts.new})` },
              { key: "in_progress", label: `In Progress (${counts.in_progress})` },
              { key: "awaiting_student", label: "Awaiting Student" },
              ...(showResolvedTickets
                ? ([
                    { key: "resolved", label: `Resolved (${counts.resolved})` },
                    { key: "archived", label: `Archived (${counts.archived})` },
                  ] as const)
                : []),
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer",
                statusFilter === tab.key
                  ? "bg-[#17458F] text-white shadow-xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Error Banner */}
      {loadError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Inquiries Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        {isLoading ? (
          <div className="p-6">
            <SectionCardSkeleton count={4} variant="row" />
          </div>
        ) : filteredInquiries.length === 0 ? (
          <div className="p-14 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="font-heading font-bold text-base text-slate-900">
              {scopedInquiries.length === 0
                ? "All Caught Up — 0 Active Tickets"
                : "No Matching Support Tickets"}
            </h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              {scopedInquiries.length === 0
                ? "New tickets from /support or the Student Dashboard appear here in real time. Resolved tickets stay archived until you load them."
                : "Try adjusting your search query, tenure, or status filter."}
            </p>
            {!showResolvedTickets && scopedInquiries.length === 0 && (
              <div className="pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  isLoading={isLoadingResolved}
                  onClick={handleLoadResolvedTickets}
                >
                  Show Resolved Tickets
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3.5 px-5">Ticket &amp; Sender</th>
                  <th className="py-3.5 px-4">Subject &amp; Message</th>
                  <th className="py-3.5 px-4">Department</th>
                  <th className="py-3.5 px-4">Submitted</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredInquiries.map((item) => {
                  const st = (item.status || "new").toLowerCase();
                  const meta = STATUS_META[st] || { label: st, variant: "slate" as const };
                  return (
                    <tr
                      key={item.id}
                      onClick={() => openInspectModal(item)}
                      className={cn(
                        "hover:bg-slate-50/80 transition-colors cursor-pointer",
                        st === "new" && "bg-amber-50/25"
                      )}
                    >
                      <td className="py-4 px-5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          {item.ticketCode && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-[10px] font-extrabold text-[#17458F]">
                              {item.ticketCode}
                            </span>
                          )}
                          {(item.priority === "urgent" || item.priority === "high") && (
                            <span className={cn("inline-flex items-center px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase", PRIORITY_META[item.priority]?.cls)}>
                              {PRIORITY_META[item.priority]?.label}
                            </span>
                          )}
                        </div>
                        <div className="font-bold text-slate-900">{item.name}</div>
                        <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                          <Mail className="w-3 h-3 shrink-0 text-slate-400" />
                          <span className="truncate max-w-[200px]">{item.email}</span>
                        </div>
                      </td>

                      <td className="py-4 px-4 align-top max-w-md">
                        <div className="font-bold text-[#17458F] line-clamp-1">{item.subject}</div>
                        {(item.eventName || item.utrNumber) && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {item.eventName && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-50 border border-orange-200 text-[11px] font-semibold text-orange-800 max-w-[210px] truncate">
                                <Calendar className="w-3 h-3 shrink-0" />
                                <span className="truncate">{item.eventName}</span>
                              </span>
                            )}
                            {item.utrNumber && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigator.clipboard.writeText(item.utrNumber).then(() => toast.success("UTR copied!"));
                                }}
                                title="Click to copy UTR"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[11px] font-mono font-bold text-[#17458F] cursor-pointer transition-colors"
                              >
                                <Hash className="w-3 h-3 shrink-0" />
                                <span>{item.utrNumber}</span>
                              </button>
                            )}
                          </div>
                        )}
                        <p className="text-xs text-slate-600 line-clamp-2 mt-0.5 leading-relaxed">
                          {item.message}
                        </p>
                        {Array.isArray(item.messages) && item.messages.length > 1 && (
                          <p className="text-[10px] font-bold text-slate-400 mt-1">
                            {item.messages.length} messages in thread
                          </p>
                        )}
                      </td>

                      <td className="py-4 px-4 align-top">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg">
                          <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate max-w-[160px]">{item.department || "—"}</span>
                        </span>
                      </td>

                      <td className="py-4 px-4 align-top whitespace-nowrap text-xs text-slate-500">
                        {formatDateTime(item.submittedAt)}
                      </td>

                      <td className="py-4 px-4 align-top" onClick={(e) => e.stopPropagation()}>
                        <Badge variant={meta.variant} size="sm">
                          {meta.label}
                        </Badge>
                      </td>

                      <td
                        className="py-4 px-5 align-top text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openInspectModal(item)}
                            title="View Ticket"
                            className="p-2 rounded-xl text-slate-600 hover:text-[#17458F] hover:bg-blue-50 transition-colors cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteItem(item)}
                            title="Delete Ticket"
                            className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Lazy-Load Resolved & Archived Tickets Footer */}
        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500 font-medium">
            {showResolvedTickets
              ? `Showing active + ${resolvedTickets.length} resolved/archived tickets for this tenure.`
              : "Showing active open tickets only to preserve database reads."}
          </p>
          {showResolvedTickets ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setShowResolvedTickets(false);
                if (statusFilter === "resolved" || statusFilter === "archived") {
                  setStatusFilter("ALL");
                }
              }}
            >
              Hide Resolved Tickets
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              isLoading={isLoadingResolved}
              onClick={handleLoadResolvedTickets}
            >
              Show Resolved Tickets
            </Button>
          )}
        </div>
      </div>

      {/* Inspect / Respond Modal */}
      <Modal
        isOpen={Boolean(selectedInquiry)}
        onClose={() => setSelectedInquiry(null)}
        title={selectedInquiry?.subject || "Inquiry Details"}
        subtitle={
          selectedInquiry
            ? `${selectedInquiry.ticketCode || selectedInquiry.id} • Submitted ${formatDateTime(selectedInquiry.submittedAt)}`
            : undefined
        }
        maxWidth="2xl"
        footer={
          selectedInquiry ? (
            <div className="flex flex-wrap items-center justify-between gap-3 w-full">
              <div className="flex items-center gap-2">
                <a
                  href={`mailto:${encodeURIComponent(selectedInquiry.email)}?subject=${encodeURIComponent(
                    `Re: ${selectedInquiry.subject}`
                  )}`}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold uppercase tracking-wider transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Reply via Email</span>
                  <ExternalLink className="w-3 h-3" />
                </a>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteItem(selectedInquiry)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setSelectedInquiry(null)}>
                  Close
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleSaveInspection}
                  isLoading={isSaving}
                >
                  {replyText.trim()
                    ? isInternalNote
                      ? "Save & Add Note"
                      : "Save & Send Reply"
                    : "Save Status & Notes"}
                </Button>
              </div>
            </div>
          ) : null
        }
      >
        {selectedInquiry && (
          <div className="space-y-5">
            {/* Sender Metadata */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Sender Name
                </p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">{selectedInquiry.name}</p>
              </div>

              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Email Address
                </p>
                <div className="flex items-center gap-2 mt-0.5">
                  <a
                    href={`mailto:${selectedInquiry.email}`}
                    className="text-sm font-semibold text-[#17458F] hover:underline truncate"
                  >
                    {selectedInquiry.email}
                  </a>
                  <button
                    type="button"
                    onClick={() => handleCopyText(selectedInquiry.email, "email")}
                    className="p-1 rounded-lg hover:bg-slate-200 text-slate-500 cursor-pointer"
                    title="Copy email"
                  >
                    {copiedEmail ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Department / Affiliation
                </p>
                <p className="text-xs font-semibold text-slate-700 mt-0.5">
                  {selectedInquiry.department || "Not specified"}
                </p>
              </div>
            </div>

            {/* Payment / Pass Issue Details */}
            {(selectedInquiry.eventName || selectedInquiry.utrNumber) && (
              <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                    Payment &amp; Pass Verification Details
                  </p>
                  <Link
                    href="/admin/payments"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#17458F] hover:underline"
                  >
                    <span>Verify in Payments</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Selected Event
                    </p>
                    <p className="text-sm font-bold text-slate-900 mt-0.5">
                      {selectedInquiry.eventName || "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      UTR / Reference Number
                    </p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-sm font-mono font-bold text-[#17458F]">
                        {selectedInquiry.utrNumber || "—"}
                      </span>
                      {selectedInquiry.utrNumber && (
                        <button
                          type="button"
                          onClick={() => handleCopyText(selectedInquiry.utrNumber!, "utr")}
                          className="p-1 rounded-lg hover:bg-amber-100 text-slate-600 cursor-pointer"
                          title="Copy UTR"
                        >
                          {copiedUtr ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Threaded Conversation Timeline */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Conversation Thread
                </p>
                {selectedInquiry.ticketCode && (
                  <span className="text-[11px] font-mono font-bold text-[#17458F]">
                    {selectedInquiry.ticketCode}
                  </span>
                )}
              </div>
              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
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
                    className={cn(
                      "p-3.5 rounded-2xl border text-xs space-y-1.5",
                      msg.internalOnly
                        ? "bg-amber-50/70 border-amber-200"
                        : msg.senderRole === "admin"
                        ? "bg-blue-50/60 border-blue-200"
                        : "bg-white border-slate-200"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800">
                        {msg.senderRole === "admin" ? `SRC (${msg.senderName})` : msg.senderName}
                        {msg.internalOnly && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-900 text-[9px] uppercase">
                            Internal Note
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] text-slate-400">{formatDateTime(msg.createdAt)}</span>
                    </div>
                    <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{msg.body}</p>
                    {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {msg.attachments.map((url, idx) => (
                          <a
                            key={url + idx}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block h-16 w-16 rounded-xl overflow-hidden border border-slate-200"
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

            {/* Reply Composer with Canned Templates */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5">
                  <button
                    type="button"
                    onClick={() => setIsInternalNote(false)}
                    className={cn(
                      "px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors",
                      !isInternalNote ? "bg-[#17458F] text-white" : "text-slate-600"
                    )}
                  >
                    Reply to Student
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsInternalNote(true)}
                    className={cn(
                      "px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors",
                      isInternalNote ? "bg-amber-600 text-white" : "text-slate-600"
                    )}
                  >
                    Internal Note
                  </button>
                </div>

                <select
                  value=""
                  onChange={(e) => {
                    const tpl = TICKET_CANNED_REPLIES.find((c) => c.id === e.target.value);
                    if (tpl) {
                      setReplyText(tpl.body);
                      if (tpl.suggestedStatus) setEditStatus(tpl.suggestedStatus);
                      setIsInternalNote(false);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-700"
                >
                  <option value="">Insert Canned Reply...</option>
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
                placeholder={
                  isInternalNote
                    ? "Write a private internal note (hidden from student)..."
                    : "Write your reply to the student (saved & emailed via srcjdcoem@gmail.com when you click Save)..."
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:border-[#17458F] focus:outline-none resize-none"
              />
            </div>

            {/* Status & Priority */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Status
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as ContactSubmissionStatus)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:border-[#17458F] focus:outline-none"
                >
                  <option value="new">New</option>
                  <option value="in_progress">In Progress</option>
                  <option value="awaiting_student">Awaiting Student</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Priority
                </label>
                <select
                  value={editPriority}
                  onChange={(e) => setEditPriority(e.target.value as TicketPriority)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:border-[#17458F] focus:outline-none"
                >
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Legacy Summary Note
                </label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Optional short status note..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:border-[#17458F] focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(confirmDeleteItem)}
        onClose={() => setConfirmDeleteItem(null)}
        title="Delete Inquiry?"
        subtitle="This permanently removes the submission from Firestore."
        maxWidth="md"
        footer={
          confirmDeleteItem ? (
            <div className="flex items-center justify-end gap-2 w-full">
              <Button variant="outline" size="sm" onClick={() => setConfirmDeleteItem(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                isLoading={deletingId === confirmDeleteItem.id}
                onClick={() => handleDelete(confirmDeleteItem)}
              >
                Delete Permanently
              </Button>
            </div>
          ) : null
        }
      >
        {confirmDeleteItem && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
            <p className="font-bold">
              {confirmDeleteItem.name} ({confirmDeleteItem.email})
            </p>
            <p className="text-rose-700">Subject: {confirmDeleteItem.subject}</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
