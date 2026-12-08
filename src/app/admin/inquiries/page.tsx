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
  deleteContactSubmissionFromFirestore,
} from "@/lib/firebase/firestore";
import { useAuth } from "@/context/AuthContext";
import { SyncingPill, SectionCardSkeleton } from "@/components/ui/LoadingPrimitives";
import { toast } from "@/lib/toastStore";
import { cn } from "@/lib/utils";

const STATUS_META: Record<
  string,
  { label: string; variant: "orange" | "navy" | "success" | "slate" }
> = {
  new: { label: "New", variant: "orange" },
  in_progress: { label: "In Progress", variant: "navy" },
  resolved: { label: "Resolved", variant: "success" },
  archived: { label: "Archived", variant: "slate" },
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

export default function AdminInquiriesPage() {
  const { user, isAuthReady, isFirebaseAuthenticated } = useAuth();
  const [inquiries, setInquiries] = useState<ContactSubmissionRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | ContactSubmissionStatus>("ALL");

  const [selectedInquiry, setSelectedInquiry] = useState<ContactSubmissionRecord | null>(null);
  const [editStatus, setEditStatus] = useState<ContactSubmissionStatus>("new");
  const [editNotes, setEditNotes] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ContactSubmissionRecord | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedUtr, setCopiedUtr] = useState(false);

  // Live onSnapshot listener (delivers initial cloud snapshot & real-time updates, auth-gated)
  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;
    let active = true;

    const unsubscribe = subscribeToContactSubmissionsFromFirestore(
      (items) => {
        if (!active) return;
        setInquiries(items);
        setLoadError(null);
        setIsLoading(false);
      },
      () => {
        if (!active) return;
        setLoadError("Live sync interrupted. Reconnecting automatically...");
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isAuthReady, isFirebaseAuthenticated, user?.uid]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      const items = await getContactSubmissionsFromFirestore();
      setInquiries(items);
      setLoadError(null);
      toast.success("Contact inquiries synced.");
    } catch {
      toast.error("Failed to refresh inquiries.");
    } finally {
      setIsRefreshing(false);
    }
  };

  const openInspectModal = (item: ContactSubmissionRecord) => {
    setSelectedInquiry(item);
    setEditStatus((item.status as ContactSubmissionStatus) || "new");
    setEditNotes(item.adminNotes || "");
    setCopiedEmail(false);
  };

  const handleSaveInspection = async () => {
    if (!selectedInquiry) return;
    setIsSaving(true);
    try {
      await updateContactSubmissionInFirestore(selectedInquiry.id, {
        status: editStatus,
        adminNotes: editNotes.trim(),
        updatedBy: user?.email || "Admin",
      });
      toast.success("Inquiry status and notes updated.");
      setSelectedInquiry(null);
    } catch {
      toast.error("Failed to update inquiry.");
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
    a.download = `src-contact-inquiries-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredInquiries.length} inquiries to CSV.`);
  };

  const counts = useMemo(() => {
    let newCount = 0;
    let inProgressCount = 0;
    let resolvedCount = 0;
    let archivedCount = 0;
    for (const item of inquiries) {
      const st = (item.status || "new").toLowerCase();
      if (st === "new") newCount++;
      else if (st === "in_progress") inProgressCount++;
      else if (st === "resolved") resolvedCount++;
      else if (st === "archived") archivedCount++;
    }
    return {
      total: inquiries.length,
      new: newCount,
      in_progress: inProgressCount,
      resolved: resolvedCount,
      archived: archivedCount,
    };
  }, [inquiries]);

  const filteredInquiries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return inquiries.filter((item) => {
      const st = (item.status || "new").toLowerCase();
      if (statusFilter !== "ALL" && st !== statusFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        (item.department || "").toLowerCase().includes(q) ||
        item.subject.toLowerCase().includes(q) ||
        (item.eventName || "").toLowerCase().includes(q) ||
        (item.utrNumber || "").toLowerCase().includes(q) ||
        item.message.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [inquiries, searchQuery, statusFilter]);

  return (
    <div className="space-y-8 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="font-heading font-black text-2xl sm:text-3xl text-[#17458F] tracking-tight uppercase">
              Contact Inquiries
            </h1>
            <Badge variant="orange" size="sm">
              {counts.new} NEW
            </Badge>
            <SyncingPill isSyncing={isLoading || isRefreshing} label="Syncing inquiries..." />
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Live messages, pass queries, and proposals submitted through the public{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-xs">/contact</code> form.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            variant="outline"
            size="sm"
            className="gap-2"
          >
            <RefreshCw className={cn("w-4 h-4", isRefreshing && "animate-spin")} />
            <span>Refresh</span>
          </Button>
          <Button
            onClick={handleExportCsv}
            variant="secondary"
            size="sm"
            className="gap-2"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </Button>
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
            <span>Total Messages</span>
            <Inbox className="w-4 h-4 text-[#17458F]" />
          </div>
          <p className="font-heading font-black text-3xl text-[#17458F]">{counts.total}</p>
          <p className="text-[11px] text-slate-500 font-medium">All-time submissions</p>
        </div>

        <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
            <span>New / Unread</span>
            <MessageSquare className="w-4 h-4 text-[#E78023]" />
          </div>
          <p className="font-heading font-black text-3xl text-[#E78023]">{counts.new}</p>
          <p className="text-[11px] text-slate-500 font-medium">Awaiting review</p>
        </div>

        <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
            <span>In Progress</span>
            <Clock className="w-4 h-4 text-sky-600" />
          </div>
          <p className="font-heading font-black text-3xl text-sky-700">{counts.in_progress}</p>
          <p className="text-[11px] text-slate-500 font-medium">Being followed up</p>
        </div>

        <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
            <span>Resolved</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="font-heading font-black text-3xl text-emerald-700">{counts.resolved}</p>
          <p className="text-[11px] text-slate-500 font-medium">Closed queries</p>
        </div>
      </div>

      {/* Search & Status Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, email, department, subject, or message..."
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#17458F] focus:outline-none text-xs sm:text-sm text-slate-800"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "ALL", label: `All (${counts.total})` },
              { key: "new", label: `New (${counts.new})` },
              { key: "in_progress", label: `In Progress (${counts.in_progress})` },
              { key: "resolved", label: `Resolved (${counts.resolved})` },
              { key: "archived", label: `Archived (${counts.archived})` },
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
          <div className="p-16 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <Inbox className="w-7 h-7" />
            </div>
            <h3 className="font-heading font-bold text-base text-slate-800">
              {inquiries.length === 0 ? "No Contact Inquiries Yet" : "No Matching Inquiries"}
            </h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              {inquiries.length === 0
                ? "Messages submitted through the public Contact Us page will appear here in real time."
                : "Try adjusting your search query or status filter."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3.5 px-5">Sender</th>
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
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] font-mono font-bold text-[#17458F]">
                                <Hash className="w-3 h-3 shrink-0" />
                                <span>{item.utrNumber}</span>
                              </span>
                            )}
                          </div>
                        )}
                        <p className="text-xs text-slate-600 line-clamp-2 mt-0.5 leading-relaxed">
                          {item.message}
                        </p>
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
                            title="View Full Message"
                            className="p-2 rounded-xl text-slate-600 hover:text-[#17458F] hover:bg-blue-50 transition-colors cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {st !== "resolved" && (
                            <button
                              type="button"
                              onClick={() => handleQuickStatusChange(item, "resolved")}
                              title="Mark as Resolved"
                              className="p-2 rounded-xl text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteItem(item)}
                            title="Delete Inquiry"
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
      </div>

      {/* Inspect / Respond Modal */}
      <Modal
        isOpen={Boolean(selectedInquiry)}
        onClose={() => setSelectedInquiry(null)}
        title={selectedInquiry?.subject || "Inquiry Details"}
        subtitle={
          selectedInquiry
            ? `Submitted ${formatDateTime(selectedInquiry.submittedAt)} • ID: ${selectedInquiry.id}`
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
                  Save Status &amp; Notes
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

            {/* Full Message Body */}
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Message Content
              </p>
              <div className="p-4 rounded-2xl bg-white border border-slate-200 text-sm text-slate-800 leading-relaxed whitespace-pre-wrap max-h-64 overflow-y-auto">
                {selectedInquiry.message}
              </div>
            </div>

            {/* Status & Admin Notes */}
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
                  <option value="resolved">Resolved</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              <div className="sm:col-span-2 space-y-1.5">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Internal Admin Notes
                </label>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Add internal resolution notes or follow-up details..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:border-[#17458F] focus:outline-none resize-none"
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
