"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  CreditCard,
  Flag,
  XCircle,
} from "lucide-react";
import { MobileAdminShell } from "@/components/admin/mobile/MobileAdminShell";
import { useMobileAdmin } from "@/components/admin/mobile/MobileAdminContext";
import { SyncingPill } from "@/components/ui/LoadingPrimitives";
import { MobileDetailSheet } from "@/components/admin/mobile/MobileDetailSheet";
import { MobileConfirmationDialog } from "@/components/admin/mobile/MobileConfirmationDialog";
import {
  MobileEmptyState,
  MobileLoadingSkeleton,
  MobileSearchBar,
} from "@/components/admin/mobile/MobilePrimitives";
import { auth } from "@/lib/firebase/config";
import { RegistrationRecord } from "@/types";
import { toast } from "@/lib/toastStore";

type PaymentTab = "pending" | "verified" | "flagged" | "duplicates" | "all";
type ReviewActionType = "APPROVE" | "REJECT" | "MARK_REVIEW";

const PAGE_SIZE = 25;

function getUtr(r: any): string {
  return String(
    r.paymentId ||
      r.submittedUtr ||
      r.customAnswers?.upiUtr ||
      r.paymentDetails?.bankUtr ||
      r.paymentDetails?.utr ||
      ""
  ).trim();
}

function getPaymentSource(r: any): string {
  if (r.verifiedBy) return String(r.verifiedBy);
  const utr = getUtr(r);
  if (r.isManualUtr === true || r.paymentDetails?.isManualUtr === true || (/^\d{12}$/.test(utr) && r.paymentStatus === "PENDING")) {
    return "Manual UTR";
  }
  if (r.orderId?.startsWith("SRC-PTM-")) return "Paytm UPI";
  if (r.orderId?.startsWith("CF_")) return "Cashfree";
  if (r.orderId?.startsWith("IM_")) return "Instamojo";
  if (r.paymentDetails?.source) return String(r.paymentDetails.source);
  return "UPI / Manual UTR";
}

function formatDateTime(val?: string): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MobilePaymentsPage() {
  const { registrations, events, isSyncing, isRegsLoading, hasFullRegsLoaded, setScopedEventSlug, requestAllRegistrations } = useMobileAdmin();

  const [selectedEventSlug, setSelectedEventSlug] = useState<string>("");

  useEffect(() => {
    setScopedEventSlug(selectedEventSlug);
    return () => setScopedEventSlug("");
  }, [selectedEventSlug, setScopedEventSlug]);
  const [isEventPickerOpen, setIsEventPickerOpen] = useState(false);
  const [eventSearch, setEventSearch] = useState("");
  const [activeTab, setActiveTab] = useState<PaymentTab>("pending");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [selectedRecord, setSelectedRecord] = useState<RegistrationRecord | null>(null);
  const [utrInput, setUtrInput] = useState("");
  const [pendingAction, setPendingAction] = useState<ReviewActionType | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedEventSlug, activeTab, debouncedSearch]);

  // All payable registrations (across current tenure) for event picker counts
  const allPayableRecords = useMemo(
    () =>
      registrations.filter(
        (r) =>
          r.paymentStatus === "PENDING" ||
          r.paymentStatus === "PAID" ||
          r.paymentStatus === "FAILED" ||
          r.paymentStatus === "REFUNDED" ||
          (r.amountPaid && r.amountPaid > 0)
      ),
    [registrations]
  );

  const eventPayCounts = useMemo(() => {
    const map = new Map<string, number>();
    allPayableRecords.forEach((r) => {
      const slug = (r.eventSlug || "").toLowerCase();
      if (slug) map.set(slug, (map.get(slug) || 0) + 1);
    });
    return map;
  }, [allPayableRecords]);

  // Event-scoped payable records (empty until an event is selected)
  const payableRecords = useMemo(() => {
    if (!selectedEventSlug) return [];
    if (selectedEventSlug === "all") return allPayableRecords;
    const target = selectedEventSlug.toLowerCase();
    return allPayableRecords.filter(
      (r) => (r.eventSlug || "").toLowerCase() === target || r.eventId === selectedEventSlug
    );
  }, [allPayableRecords, selectedEventSlug]);

  const selectedEventLabel =
    !selectedEventSlug
      ? "Select an event..."
      : selectedEventSlug === "all"
      ? `All Events (${allPayableRecords.length})`
      : events.find((e) => e.slug === selectedEventSlug || e.id === selectedEventSlug)?.name ||
        selectedEventSlug;

  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    return events.filter(
      (e) =>
        !q ||
        e.name.toLowerCase().includes(q) ||
        (e.organizer || "").toLowerCase().includes(q)
    );
  }, [events, eventSearch]);

  // Duplicate UTR detection map
  const duplicateUtrMap = useMemo(() => {
    const counts = new Map<string, RegistrationRecord[]>();
    payableRecords.forEach((r) => {
      const utr = getUtr(r);
      if (utr && utr.length >= 6 && r.status !== "CANCELLED") {
        const list = counts.get(utr) || [];
        list.push(r);
        counts.set(utr, list);
      }
    });
    const dupes = new Map<string, RegistrationRecord[]>();
    counts.forEach((list, utr) => {
      if (list.length > 1) dupes.set(utr, list);
    });
    return dupes;
  }, [payableRecords]);

  const stats = useMemo(() => {
    const pending = payableRecords.filter(
      (r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED"
    ).length;
    const verified = payableRecords.filter((r) => r.paymentStatus === "PAID").length;
    const flagged = payableRecords.filter(
      (r: any) =>
        r.paymentStatus === "FAILED" ||
        r.reviewFlagged === true ||
        (r.paymentStatus === "PENDING" && !getUtr(r))
    ).length;
    const duplicates = payableRecords.filter((r) => {
      const u = getUtr(r);
      return Boolean(u && duplicateUtrMap.has(u));
    }).length;
    return { pending, verified, flagged, duplicates };
  }, [payableRecords, duplicateUtrMap]);

  const filteredRecords = useMemo(() => {
    return payableRecords
      .filter((r: any) => {
        if (activeTab === "pending") {
          return r.paymentStatus === "PENDING" && r.status !== "CANCELLED";
        }
        if (activeTab === "verified") return r.paymentStatus === "PAID";
        if (activeTab === "flagged") {
          return (
            r.paymentStatus === "FAILED" ||
            r.reviewFlagged === true ||
            (r.paymentStatus === "PENDING" && !getUtr(r))
          );
        }
        if (activeTab === "duplicates") {
          const u = getUtr(r);
          return Boolean(u && duplicateUtrMap.has(u));
        }
        return true;
      })
      .filter((r) => {
        if (!debouncedSearch) return true;
        const utr = getUtr(r).toLowerCase();
        return (
          (r.participantName || "").toLowerCase().includes(debouncedSearch) ||
          (r.eventName || "").toLowerCase().includes(debouncedSearch) ||
          (r.registrationId || "").toLowerCase().includes(debouncedSearch) ||
          (r.orderId || "").toLowerCase().includes(debouncedSearch) ||
          utr.includes(debouncedSearch)
        );
      })
      .sort(
        (a, b) =>
          new Date(b.paidAt || b.registeredAt || 0).getTime() -
          new Date(a.paidAt || a.registeredAt || 0).getTime()
      );
  }, [payableRecords, activeTab, debouncedSearch, duplicateUtrMap]);

  const visibleRecords = filteredRecords.slice(0, visibleCount);

  const openDetail = (record: RegistrationRecord) => {
    setSelectedRecord(record);
    setUtrInput(getUtr(record));
  };

  const selectedUtrDuplicates = useMemo(() => {
    if (!selectedRecord) return [];
    const u = (utrInput || getUtr(selectedRecord)).trim();
    if (!u) return [];
    return (duplicateUtrMap.get(u) || []).filter((r) => r.id !== selectedRecord.id);
  }, [selectedRecord, utrInput, duplicateUtrMap]);

  const handleExecuteReview = async () => {
    if (!selectedRecord || !pendingAction) return;
    setIsSubmitting(true);
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) {
        toast.error("Session expired. Please sign in again.");
        return;
      }

      const res = await fetch("/api/admin/payments/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          registrationId: selectedRecord.id,
          action: pendingAction,
          utr: utrInput.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || "Payment review action failed.");
        return;
      }

      if (pendingAction === "APPROVE") {
        toast.success(`Payment approved for ${selectedRecord.participantName}`);
      } else if (pendingAction === "REJECT") {
        toast.success(`Payment rejected for ${selectedRecord.participantName}`);
      } else {
        toast.success(`Marked for further review`);
      }

      setPendingAction(null);
      setSelectedRecord(null);
    } catch {
      toast.error("Network error. Please retry.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const isAlreadyPaid = selectedRecord?.paymentStatus === "PAID";
  const isEligibleForApproval =
    selectedRecord &&
    selectedRecord.paymentStatus === "PENDING" &&
    selectedRecord.status !== "CANCELLED";

  return (
    <MobileAdminShell
      title="Payments"
      subtitle={
        selectedEventSlug
          ? `${stats.pending} awaiting verification`
          : "Select an event to review payments"
      }
    >
      <div className="space-y-4">
        {/* 4 Overview Cards */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("pending")}
            className={`rounded-2xl p-3 text-left border transition-colors cursor-pointer ${
              activeTab === "pending"
                ? "bg-amber-50 border-[#E78023]"
                : "bg-white border-slate-200"
            }`}
          >
            <p className="text-[11px] font-semibold text-slate-500">Awaiting Verification</p>
            <p className="font-heading font-extrabold text-xl text-[#E78023] tabular-nums mt-0.5">
              {!selectedEventSlug ? "—" : stats.pending}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("verified")}
            className={`rounded-2xl p-3 text-left border transition-colors cursor-pointer ${
              activeTab === "verified"
                ? "bg-emerald-50 border-emerald-500"
                : "bg-white border-slate-200"
            }`}
          >
            <p className="text-[11px] font-semibold text-slate-500">Verified Payments</p>
            <p className="font-heading font-extrabold text-xl text-emerald-700 tabular-nums mt-0.5">
              {!selectedEventSlug ? "—" : stats.verified}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("flagged")}
            className={`rounded-2xl p-3 text-left border transition-colors cursor-pointer ${
              activeTab === "flagged"
                ? "bg-rose-50 border-rose-500"
                : "bg-white border-slate-200"
            }`}
          >
            <p className="text-[11px] font-semibold text-slate-500">Rejected / Review</p>
            <p className="font-heading font-extrabold text-xl text-rose-700 tabular-nums mt-0.5">
              {!selectedEventSlug ? "—" : stats.flagged}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("duplicates")}
            className={`rounded-2xl p-3 text-left border transition-colors cursor-pointer ${
              activeTab === "duplicates"
                ? "bg-orange-50 border-orange-500"
                : "bg-white border-slate-200"
            }`}
          >
            <p className="text-[11px] font-semibold text-slate-500">Duplicate Alerts</p>
            <p className="font-heading font-extrabold text-xl text-orange-700 tabular-nums mt-0.5">
              {!selectedEventSlug ? "—" : stats.duplicates}
            </p>
          </button>
        </div>

        {/* Searchable Event Selector Trigger */}
        <button
          type="button"
          onClick={() => setIsEventPickerOpen(true)}
          className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-white border border-slate-200 flex items-center justify-between gap-3 text-left active:bg-slate-50 cursor-pointer"
        >
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              Event Filter
            </span>
            <span
              className={`text-sm font-bold truncate block ${
                selectedEventSlug ? "text-slate-900" : "text-slate-400"
              }`}
            >
              {selectedEventLabel}
            </span>
          </div>
          <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
        </button>

        {selectedEventSlug === "all" && !hasFullRegsLoaded && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2.5">
            <p className="text-xs font-bold text-amber-950">
              All-Events Payment Sync Paused to Save Reads
            </p>
            <p className="text-[11px] text-amber-800">
              Select a specific event above for scoped loading, or tap below to load all payments.
            </p>
            <button
              type="button"
              onClick={requestAllRegistrations}
              className="w-full py-2.5 rounded-xl bg-amber-600 text-white text-xs font-bold cursor-pointer"
            >
              Load All Events
            </button>
          </div>
        )}

        {!selectedEventSlug ? (
          <MobileEmptyState
            title="Select an Event"
            description="Choose an event above to review pending UTRs, verified payments, and duplicate alerts."
            icon={CreditCard}
            action={
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsEventPickerOpen(true)}
                  className="min-h-[44px] px-4 rounded-2xl bg-[#17458F] text-white text-xs font-bold cursor-pointer"
                >
                  Browse Events ({events.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedEventSlug("all")}
                  className="min-h-[44px] px-4 rounded-2xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  All Events
                </button>
              </div>
            }
          />
        ) : (
          <>
            {/* Search & Filter */}
            <MobileSearchBar
              value={searchInput}
              onChange={setSearchInput}
              placeholder="Search UTR, name, event, or Reg ID..."
            />

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {[
                { id: "pending", label: `Pending (${stats.pending})` },
                { id: "verified", label: `Verified (${stats.verified})` },
                { id: "flagged", label: `Flagged (${stats.flagged})` },
                { id: "duplicates", label: `Duplicates (${stats.duplicates})` },
                { id: "all", label: `All (${payableRecords.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id as PaymentTab)}
                  className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    activeTab === t.id
                      ? "bg-[#17458F] text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* List */}
            {(isRegsLoading || isSyncing) && registrations.length > 0 && (
              <div className="flex justify-end">
                <SyncingPill isSyncing={true} label="Syncing live payments..." />
              </div>
            )}
            {(isRegsLoading || isSyncing) && registrations.length === 0 ? (
              <MobileLoadingSkeleton count={4} />
            ) : visibleRecords.length === 0 ? (
              <MobileEmptyState
                title="No Matching Payments"
                description="No payment records match this filter."
                icon={CreditCard}
              />
            ) : (
          <div className="space-y-2.5">
            {visibleRecords.map((rec: any) => {
              const utr = getUtr(rec);
              const isDupe = Boolean(utr && duplicateUtrMap.has(utr));
              return (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => openDetail(rec)}
                  className="w-full text-left rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-2 active:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-heading font-bold text-sm text-slate-900 truncate">
                        {rec.participantName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">{rec.eventName}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-heading font-extrabold text-sm text-[#17458F] tabular-nums">
                        ₹{rec.amountPaid || 0}
                      </p>
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          rec.paymentStatus === "PAID"
                            ? "bg-emerald-100 text-emerald-800"
                            : rec.paymentStatus === "FAILED"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {rec.paymentStatus}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
                    <span className="font-mono font-semibold text-slate-700 truncate">
                      UTR: {utr || "Not provided"}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isDupe && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-orange-100 text-orange-800 text-[10px] font-bold">
                          <Copy className="w-2.5 h-2.5" /> Dupe
                        </span>
                      )}
                      {rec.reviewFlagged && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                          <Flag className="w-2.5 h-2.5" /> Review
                        </span>
                      )}
                      <span>{formatDateTime(rec.paidAt || rec.registeredAt)}</span>
                    </div>
                  </div>
                </button>
              );
            })}

            {filteredRecords.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="w-full min-h-[46px] rounded-2xl bg-white border border-slate-200 text-xs font-bold text-[#17458F] active:bg-slate-50 cursor-pointer"
              >
                Load More ({filteredRecords.length - visibleCount} remaining)
              </button>
            )}
          </div>
        )}
          </>
        )}
      </div>

      {/* Event Picker Sheet */}
      <MobileDetailSheet
        isOpen={isEventPickerOpen}
        onClose={() => setIsEventPickerOpen(false)}
        title="Select Event"
        subtitle={`${events.length} current-tenure events`}
      >
        <div className="space-y-3">
          <MobileSearchBar
            value={eventSearch}
            onChange={setEventSearch}
            placeholder="Search events..."
          />
          <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setSelectedEventSlug("all");
                setIsEventPickerOpen(false);
              }}
              className={`w-full px-4 py-3 text-left flex items-center justify-between text-sm font-semibold min-h-[48px] cursor-pointer ${
                selectedEventSlug === "all" ? "bg-blue-50 text-[#17458F]" : "bg-white text-slate-800"
              }`}
            >
              <span>All Events</span>
            </button>
            {filteredEvents.map((ev) => {
              const isSelected = selectedEventSlug === ev.slug;
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    setSelectedEventSlug(ev.slug);
                    setIsEventPickerOpen(false);
                  }}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-2 min-h-[48px] cursor-pointer ${
                    isSelected ? "bg-blue-50 text-[#17458F]" : "bg-white text-slate-800"
                  }`}
                >
                  <span className="text-sm font-semibold truncate">{ev.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </MobileDetailSheet>

      {/* Payment Verification Sheet */}
      <MobileDetailSheet
        isOpen={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        title="Payment Verification"
        subtitle={selectedRecord?.eventName}
        footer={
          selectedRecord && !isAlreadyPaid ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!isEligibleForApproval}
                  onClick={() => setPendingAction("APPROVE")}
                  className="min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Approve</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingAction("REJECT")}
                  className="min-h-[46px] rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Reject</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPendingAction("MARK_REVIEW")}
                className="w-full min-h-[42px] rounded-2xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Flag className="w-3.5 h-3.5 text-[#E78023]" />
                <span>Mark for Further Review</span>
              </button>
            </div>
          ) : isAlreadyPaid ? (
            <div className="flex items-center justify-center gap-2 text-emerald-700 font-bold text-xs py-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>Verified by {selectedRecord?.verifiedBy || "Admin"}</span>
            </div>
          ) : undefined
        }
      >
        {selectedRecord && (
          <div className="space-y-4">
            {/* Duplicate Alert */}
            {selectedUtrDuplicates.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-orange-50 border border-orange-200 flex items-start gap-2.5 text-xs text-orange-900">
                <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Duplicate UTR Alert</p>
                  <p className="mt-0.5">
                    This UTR also appears on {selectedUtrDuplicates.length} other registration(s) (
                    {selectedUtrDuplicates.map((d) => d.participantName).join(", ")}).
                  </p>
                </div>
              </div>
            )}

            {/* Amount & Status Summary */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Amount
                </span>
                <span className="font-heading font-extrabold text-2xl text-[#17458F] tabular-nums">
                  ₹{selectedRecord.amountPaid || 0}
                </span>
              </div>
              <div className="text-right">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Status
                </span>
                <span className="text-sm font-bold text-slate-900">
                  {selectedRecord.paymentStatus}
                </span>
              </div>
            </div>

            {/* Metadata Table */}
            <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-xs">
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500">Participant</span>
                <span className="font-bold text-slate-900 text-right">
                  {selectedRecord.participantName}
                </span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500">Registration ID</span>
                <span className="font-mono font-bold text-slate-900">
                  {selectedRecord.registrationId || selectedRecord.id}
                </span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500">Source / Method</span>
                <span className="font-semibold text-slate-900 text-right">
                  {getPaymentSource(selectedRecord)}
                </span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> Submitted
                </span>
                <span className="font-semibold text-slate-900">
                  {formatDateTime(selectedRecord.paidAt || selectedRecord.registeredAt)}
                </span>
              </div>
              {selectedRecord.verifiedBy && (
                <div className="px-4 py-2.5 flex justify-between gap-2">
                  <span className="text-slate-500">Verified By</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {selectedRecord.verifiedBy}
                  </span>
                </div>
              )}
            </div>

            {/* Editable UTR when not paid */}
            {!isAlreadyPaid && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="mobile-utr-input"
                    className="text-xs font-bold text-slate-700 block"
                  >
                    UTR / Transaction Reference
                  </label>
                  <input
                    id="mobile-utr-input"
                    type="text"
                    value={utrInput}
                    onChange={(e) => setUtrInput(e.target.value)}
                    placeholder="Enter 12-digit UTR or reference..."
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm font-bold text-slate-900 focus:outline-none focus:border-[#17458F]"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </MobileDetailSheet>

      {/* Confirmation Dialog */}
      <MobileConfirmationDialog
        isOpen={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        onConfirm={handleExecuteReview}
        isLoading={isSubmitting}
        tone={
          pendingAction === "APPROVE"
            ? "success"
            : pendingAction === "REJECT"
            ? "danger"
            : "primary"
        }
        title={
          pendingAction === "APPROVE"
            ? "Confirm Payment Approval"
            : pendingAction === "REJECT"
            ? "Confirm Payment Rejection"
            : "Mark for Further Review"
        }
        description={
          pendingAction === "APPROVE"
            ? "Server will check for duplicate UTRs, activate the delegate pass, and log this approval in the audit trail."
            : pendingAction === "REJECT"
            ? "This will mark the payment as FAILED and cancel the pending registration."
            : "This keeps the payment pending and flags it for manual follow-up."
        }
        confirmLabel={
          pendingAction === "APPROVE"
            ? "Approve Payment"
            : pendingAction === "REJECT"
            ? "Reject Payment"
            : "Flag for Review"
        }
        details={
          selectedRecord
            ? [
                { label: "Participant", value: selectedRecord.participantName },
                { label: "Amount", value: `₹${selectedRecord.amountPaid || 0}` },
                { label: "UTR / Ref", value: utrInput.trim() || "None" },
              ]
            : undefined
        }
      />
    </MobileAdminShell>
  );
}
