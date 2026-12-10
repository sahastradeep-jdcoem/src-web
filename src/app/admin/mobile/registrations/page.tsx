"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  FileText,
  Mail,
  Phone,
  QrCode,
  UserCheck,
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
import { checkInStudentPass } from "@/lib/firebase/firestore";
import { RegistrationRecord } from "@/types";
import { toast } from "@/lib/toastStore";

type StatusFilter = "all" | "confirmed" | "pending" | "checked_in" | "paid" | "pay_pending";

const PAGE_SIZE = 25;

function formatDateShort(val?: string): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatCustomAnswer(val: any): string {
  if (val === null || val === undefined) return "—";
  if (Array.isArray(val)) return val.join(", ");
  if (typeof val === "object") {
    if ("answer" in val) return formatCustomAnswer(val.answer);
    return JSON.stringify(val);
  }
  return String(val);
}

export default function MobileRegistrationsPage() {
  const { registrations, events, isSyncing, isRegsLoading, hasFullRegsLoaded, setScopedEventSlug, requestAllRegistrations } = useMobileAdmin();

  const [selectedEventSlug, setSelectedEventSlug] = useState<string>("");

  useEffect(() => {
    setScopedEventSlug(selectedEventSlug);
    return () => setScopedEventSlug("");
  }, [selectedEventSlug, setScopedEventSlug]);
  const [isEventPickerOpen, setIsEventPickerOpen] = useState(false);
  const [eventSearch, setEventSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [selectedReg, setSelectedReg] = useState<RegistrationRecord | null>(null);
  const [confirmCheckIn, setConfirmCheckIn] = useState(false);
  const [isCheckingIn, setIsCheckingIn] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedEventSlug, statusFilter, debouncedSearch]);

  const eventCounts = useMemo(() => {
    const counts = new Map<string, number>();
    registrations.forEach((r) => {
      const slug = (r.eventSlug || "").toLowerCase();
      if (slug) counts.set(slug, (counts.get(slug) || 0) + 1);
    });
    return counts;
  }, [registrations]);

  const eventScopedRegs = useMemo(() => {
    if (!selectedEventSlug) return [];
    if (selectedEventSlug === "all") return registrations;
    const target = selectedEventSlug.toLowerCase();
    return registrations.filter(
      (r) => (r.eventSlug || "").toLowerCase() === target || r.eventId === selectedEventSlug
    );
  }, [registrations, selectedEventSlug]);

  const overview = useMemo(() => {
    const total = eventScopedRegs.length;
    const confirmed = eventScopedRegs.filter(
      (r) => r.status === "CONFIRMED" || r.status === "CHECKED_IN" || r.status === "COMPLETED"
    ).length;
    const pending = eventScopedRegs.filter((r) => r.status === "PENDING").length;
    const paid = eventScopedRegs.filter((r) => r.paymentStatus === "PAID").length;
    const payPending = eventScopedRegs.filter(
      (r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED"
    ).length;
    return { total, confirmed, pending, paid, payPending };
  }, [eventScopedRegs]);

  const filteredRegs = useMemo(() => {
    return eventScopedRegs
      .filter((r) => {
        if (statusFilter === "confirmed") {
          return r.status === "CONFIRMED" || r.status === "CHECKED_IN" || r.status === "COMPLETED";
        }
        if (statusFilter === "pending") return r.status === "PENDING";
        if (statusFilter === "checked_in") return r.status === "CHECKED_IN";
        if (statusFilter === "paid") return r.paymentStatus === "PAID";
        if (statusFilter === "pay_pending") {
          return r.paymentStatus === "PENDING" && r.status !== "CANCELLED";
        }
        return true;
      })
      .filter((r) => {
        if (!debouncedSearch) return true;
        return (
          (r.participantName || "").toLowerCase().includes(debouncedSearch) ||
          (r.registrationId || "").toLowerCase().includes(debouncedSearch) ||
          (r.eventName || "").toLowerCase().includes(debouncedSearch) ||
          (r.btId || "").toLowerCase().includes(debouncedSearch) ||
          (r.email || "").toLowerCase().includes(debouncedSearch) ||
          (r.phone || "").toLowerCase().includes(debouncedSearch)
        );
      })
      .sort(
        (a, b) =>
          new Date(b.registeredAt || 0).getTime() -
          new Date(a.registeredAt || 0).getTime()
      );
  }, [eventScopedRegs, statusFilter, debouncedSearch]);

  const visibleRegs = filteredRegs.slice(0, visibleCount);

  const selectedEventLabel =
    !selectedEventSlug
      ? "Select an event..."
      : selectedEventSlug === "all"
      ? `All Events (${registrations.length})`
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

  const handleCheckIn = async () => {
    if (!selectedReg) return;
    setIsCheckingIn(true);
    try {
      const ok = await checkInStudentPass(selectedReg.id);
      if (ok) {
        setSelectedReg({ ...selectedReg, status: "CHECKED_IN" });
        toast.success(`Checked in ${selectedReg.participantName}`);
      } else {
        toast.error("Could not complete check-in.");
      }
    } catch {
      toast.error("Check-in failed. Please retry.");
    } finally {
      setIsCheckingIn(false);
      setConfirmCheckIn(false);
    }
  };

  const customAnswerEntries = useMemo(() => {
    if (!selectedReg?.customAnswers) return [];
    return Object.entries(selectedReg.customAnswers).filter(
      ([k]) => !["isHubBallot", "isHubSubmission", "upiUtr"].includes(k)
    );
  }, [selectedReg]);

  return (
    <MobileAdminShell
      title="Registrations"
      subtitle={
        selectedEventSlug
          ? `${overview.total} total • ${overview.confirmed} confirmed`
          : "Select an event to view registrations"
      }
    >
      <div className="space-y-4">
        {/* Overview Strip */}
        <div className="grid grid-cols-5 gap-1.5">
          {[
            { label: "Total", value: !selectedEventSlug ? "—" : overview.total, cls: "text-slate-900" },
            { label: "Confirmed", value: !selectedEventSlug ? "—" : overview.confirmed, cls: "text-emerald-700" },
            { label: "Pending", value: !selectedEventSlug ? "—" : overview.pending, cls: "text-amber-700" },
            { label: "Paid", value: !selectedEventSlug ? "—" : overview.paid, cls: "text-[#17458F]" },
            { label: "Pay Due", value: !selectedEventSlug ? "—" : overview.payPending, cls: "text-[#E78023]" },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl bg-white border border-slate-200/90 px-2 py-2 text-center"
            >
              <p className={`font-heading font-extrabold text-base tabular-nums ${stat.cls}`}>
                {stat.value}
              </p>
              <p className="text-[10px] font-medium text-slate-500 truncate">{stat.label}</p>
            </div>
          ))}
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
              All-Events Sync Paused to Save Reads
            </p>
            <p className="text-[11px] text-amber-800">
              Select a specific event above for scoped loading, or tap below to load all events.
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
            description="Choose an event above to view its registrations, form responses, and gate check-ins."
            icon={FileText}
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
            {/* Search Bar */}
            <MobileSearchBar
              value={searchInput}
              onChange={setSearchInput}
              placeholder="Search name, Reg ID, BT ID, or phone..."
            />

            {/* Status Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {[
                { id: "all", label: "All" },
                { id: "confirmed", label: "Confirmed" },
                { id: "checked_in", label: "Checked-In" },
                { id: "pending", label: "Pending" },
                { id: "paid", label: "Paid" },
                { id: "pay_pending", label: "Pay Pending" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id as StatusFilter)}
                  className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    statusFilter === tab.id
                      ? "bg-[#17458F] text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* List */}
            {(isRegsLoading || isSyncing) && registrations.length > 0 && (
              <div className="flex justify-end">
                <SyncingPill isSyncing={true} label="Syncing live passes..." />
              </div>
            )}
            {(isRegsLoading || isSyncing) && registrations.length === 0 ? (
              <MobileLoadingSkeleton count={5} />
            ) : visibleRegs.length === 0 ? (
              <MobileEmptyState
                title="No Registrations Found"
                description="Try clearing your search or switching the event/status filter."
                icon={FileText}
              />
            ) : (
          <div className="space-y-2.5">
            {visibleRegs.map((reg) => (
              <button
                key={reg.id}
                type="button"
                onClick={() => setSelectedReg(reg)}
                className="w-full text-left rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-2 active:bg-slate-50 transition-colors cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-heading font-bold text-sm text-slate-900 truncate">
                      {reg.participantName}
                    </p>
                    <p className="text-xs text-slate-500 truncate">{reg.eventName}</p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                      reg.status === "CHECKED_IN"
                        ? "bg-emerald-100 text-emerald-800"
                        : reg.status === "CONFIRMED" || reg.status === "COMPLETED"
                        ? "bg-blue-50 text-[#17458F]"
                        : reg.status === "CANCELLED"
                        ? "bg-rose-50 text-rose-700"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {reg.status}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                  <span className="font-mono font-semibold text-slate-700 truncate">
                    {reg.registrationId || reg.id}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        reg.paymentStatus === "PAID"
                          ? "bg-emerald-50 text-emerald-700"
                          : reg.paymentStatus === "PENDING"
                          ? "bg-amber-50 text-amber-800"
                          : reg.paymentStatus === "FAILED"
                          ? "bg-rose-50 text-rose-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {reg.paymentStatus || "FREE"}
                    </span>
                    <span>{formatDateShort(reg.registeredAt)}</span>
                  </div>
                </div>
              </button>
            ))}

            {filteredRegs.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="w-full min-h-[46px] rounded-2xl bg-white border border-slate-200 text-xs font-bold text-[#17458F] active:bg-slate-50 cursor-pointer"
              >
                Load More ({filteredRegs.length - visibleCount} remaining)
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
        subtitle={`${events.length} available events`}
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

      {/* Registration Detail Sheet */}
      <MobileDetailSheet
        isOpen={Boolean(selectedReg)}
        onClose={() => setSelectedReg(null)}
        title={selectedReg?.participantName || "Registration Details"}
        subtitle={selectedReg?.eventName}
        footer={
          selectedReg &&
          selectedReg.status !== "CHECKED_IN" &&
          selectedReg.status !== "CANCELLED" ? (
            <button
              type="button"
              onClick={() => setConfirmCheckIn(true)}
              className="w-full min-h-[48px] rounded-2xl bg-[#17458F] hover:bg-[#123670] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <UserCheck className="w-4 h-4" />
              <span>Check In Participant</span>
            </button>
          ) : selectedReg?.status === "CHECKED_IN" ? (
            <div className="flex items-center justify-center gap-2 text-emerald-700 font-bold text-sm py-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>Pass Checked-In at Gate</span>
            </div>
          ) : undefined
        }
      >
        {selectedReg && (
          <div className="space-y-4">
            {/* Status Row */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Registration Status
                </span>
                <span className="text-sm font-bold text-slate-900">{selectedReg.status}</span>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Payment Status
                </span>
                <span className="text-sm font-bold text-slate-900">
                  {selectedReg.paymentStatus || "FREE"}
                  {selectedReg.amountPaid ? ` (₹${selectedReg.amountPaid})` : ""}
                </span>
              </div>
            </div>

            {/* Participant & Contact */}
            <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100">
              <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-500">Registration ID</span>
                <span className="font-mono font-bold text-slate-900">
                  {selectedReg.registrationId || selectedReg.id}
                </span>
              </div>
              {selectedReg.ticketCode && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-500 flex items-center gap-1">
                    <QrCode className="w-3.5 h-3.5" /> Pass Code
                  </span>
                  <span className="font-mono font-bold text-[#17458F]">
                    {selectedReg.ticketCode}
                  </span>
                </div>
              )}
              {selectedReg.btId && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-500">BT ID</span>
                  <span className="font-mono font-bold text-slate-900">{selectedReg.btId}</span>
                </div>
              )}
              <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-500 flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5" /> Email
                </span>
                <a
                  href={`mailto:${selectedReg.email}`}
                  className="font-semibold text-[#17458F] truncate"
                >
                  {selectedReg.email}
                </a>
              </div>
              {selectedReg.phone && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-500 flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5" /> Phone
                  </span>
                  <a href={`tel:${selectedReg.phone}`} className="font-semibold text-slate-900">
                    {selectedReg.phone}
                  </a>
                </div>
              )}
              <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-500">Department / Year</span>
                <span className="font-semibold text-slate-900 text-right">
                  {selectedReg.department || "—"} {selectedReg.year ? `• ${selectedReg.year}` : ""}
                </span>
              </div>
              {selectedReg.collegeName && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-500">College</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {selectedReg.collegeName}
                  </span>
                </div>
              )}
              {selectedReg.paymentId && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-500">UTR / Ref</span>
                  <span className="font-mono font-bold text-slate-900">
                    {selectedReg.paymentId}
                  </span>
                </div>
              )}
            </div>

            {/* Team Details */}
            {selectedReg.teamType === "Team" && (
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
                <p className="text-xs font-bold text-slate-900">
                  Team: {selectedReg.teamName || "Squad"}
                </p>
                {Array.isArray(selectedReg.teamMembers) && selectedReg.teamMembers.length > 0 && (
                  <p className="text-xs text-slate-600">
                    Members: {selectedReg.teamMembers.join(", ")}
                  </p>
                )}
              </div>
            )}

            {/* Custom Form Responses */}
            {customAnswerEntries.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Form Responses
                </h3>
                <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100">
                  {customAnswerEntries.map(([key, val]) => {
                    const label =
                      typeof val === "object" && val?.question ? val.question : key;
                    return (
                      <div key={key} className="px-4 py-2.5 space-y-0.5 text-xs">
                        <p className="text-slate-500 font-medium">{label}</p>
                        <p className="font-semibold text-slate-900 break-words">
                          {formatCustomAnswer(val)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </MobileDetailSheet>

      <MobileConfirmationDialog
        isOpen={confirmCheckIn}
        onClose={() => setConfirmCheckIn(false)}
        onConfirm={handleCheckIn}
        title="Confirm Gate Check-In"
        description="Mark this participant's pass as checked-in at the event gate."
        confirmLabel="Confirm Check-In"
        tone="primary"
        isLoading={isCheckingIn}
        details={
          selectedReg
            ? [
                { label: "Participant", value: selectedReg.participantName },
                { label: "Event", value: selectedReg.eventName },
                { label: "Pass Code", value: selectedReg.ticketCode || selectedReg.id },
              ]
            : undefined
        }
      />
    </MobileAdminShell>
  );
}
