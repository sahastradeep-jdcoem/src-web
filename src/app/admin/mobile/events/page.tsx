"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  ChevronRight,
  Clock,
  Edit3,
  Globe,
  GraduationCap,
  Link2,
  MapPin,
  Users,
} from "lucide-react";
import { MobileAdminShell } from "@/components/admin/mobile/MobileAdminShell";
import { useMobileAdmin } from "@/components/admin/mobile/MobileAdminContext";
import { MobileDetailSheet } from "@/components/admin/mobile/MobileDetailSheet";
import { MobileConfirmationDialog } from "@/components/admin/mobile/MobileConfirmationDialog";
import {
  MobileEmptyState,
  MobileLoadingSkeleton,
  MobileSearchBar,
} from "@/components/admin/mobile/MobilePrimitives";
import { auth } from "@/lib/firebase/config";
import { EventItem, EventStatus, TargetAudience } from "@/types";
import { toast } from "@/lib/toastStore";

const EVENT_STATUS_OPTIONS: EventStatus[] = [
  "Registration Open",
  "Registration Closed",
  "Dates Coming Soon (Open)",
  "Upcoming",
  "Coming Soon",
  "Completed",
  "Cancelled",
  "draft",
];

function toIsoDateInput(val?: string): string {
  if (!val) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return val.trim();
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().split("T")[0];
}

function getRegistrationWindowBadge(ev: EventItem): { label: string; cls: string } {
  if (ev.isCancelled || ev.status === "Cancelled") {
    return { label: "Cancelled", cls: "bg-rose-50 text-rose-700" };
  }
  if (ev.status === "Registration Closed") {
    return { label: "Closed", cls: "bg-slate-100 text-slate-700" };
  }
  if (ev.status === "Registration Open" || ev.status === "Dates Coming Soon (Open)") {
    const startIso = toIsoDateInput(ev.registrationStartDate);
    if (startIso) {
      const startTime = (ev as any).registrationStartTime || "00:00";
      const startMs = new Date(`${startIso}T${startTime}:00+05:30`).getTime();
      if (!Number.isNaN(startMs) && Date.now() < startMs) {
        return { label: "Scheduled", cls: "bg-blue-50 text-[#17458F]" };
      }
    }
    return { label: "Open", cls: "bg-emerald-50 text-emerald-700" };
  }
  return { label: ev.status, cls: "bg-amber-50 text-amber-800" };
}

export default function MobileEventsPage() {
  const { events, registrations, isSyncing } = useMobileAdmin();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<EventItem | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // 10 Basic Editable Fields
  const [rawDate, setRawDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [venue, setVenue] = useState("");
  const [status, setStatus] = useState<EventStatus>("Registration Open");
  const [limitEnabled, setLimitEnabled] = useState(false);
  const [maxRegistrations, setMaxRegistrations] = useState("");
  const [regStartDate, setRegStartDate] = useState("");
  const [regStartTime, setRegStartTime] = useState("00:00");
  const [regCloseDate, setRegCloseDate] = useState("");
  const [regCloseTime, setRegCloseTime] = useState("23:59");
  const [targetAudience, setTargetAudience] = useState<TargetAudience>("inter_college");
  const [whatsappGroupUrl, setWhatsappGroupUrl] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  const regCountsByEvent = useMemo(() => {
    const map = new Map<string, number>();
    registrations.forEach((r) => {
      if (r.status === "CANCELLED" || r.paymentStatus === "FAILED") return;
      if (r.eventId) map.set(r.eventId, (map.get(r.eventId) || 0) + 1);
      if (r.eventSlug) {
        const s = r.eventSlug.toLowerCase();
        map.set(s, (map.get(s) || 0) + 1);
      }
    });
    return map;
  }, [registrations]);

  const getEventCount = (ev: EventItem) =>
    Math.max(
      regCountsByEvent.get(ev.id) || 0,
      regCountsByEvent.get((ev.slug || "").toLowerCase()) || 0
    );

  const filteredEvents = useMemo(() => {
    return events.filter(
      (e) =>
        !debouncedSearch ||
        e.name.toLowerCase().includes(debouncedSearch) ||
        (e.venue || "").toLowerCase().includes(debouncedSearch) ||
        (e.organizer || "").toLowerCase().includes(debouncedSearch)
    );
  }, [events, debouncedSearch]);

  const openEventSummary = (ev: EventItem) => {
    setSelectedEvent(ev);
    setIsEditing(false);
    setFormError(null);
  };

  const getWhatsAppLinkFromEvent = (ev: EventItem): string => {
    const srcFormWa = Array.isArray(ev.customQuestions)
      ? ev.customQuestions.find((q) => q?.type === "whatsapp_link")?.waGroupUrl
      : undefined;
    return (srcFormWa || ev.whatsappGroupUrl || "").trim();
  };

  const startEditing = (ev: EventItem) => {
    setRawDate(toIsoDateInput(ev.rawDate || ev.date));
    setStartTime((ev as any).startTime || "");
    setEndTime((ev as any).endTime || "");
    setVenue(ev.venue || "");
    setStatus(ev.status || "Registration Open");
    const hasCap = typeof ev.maxRegistrations === "number" && ev.maxRegistrations > 0;
    setLimitEnabled(hasCap);
    setMaxRegistrations(hasCap ? String(ev.maxRegistrations) : "");
    setRegStartDate(toIsoDateInput(ev.registrationStartDate));
    setRegStartTime((ev as any).registrationStartTime || "00:00");
    setRegCloseDate(
      toIsoDateInput((ev as any).rawRegistrationDeadline || ev.registrationDeadline)
    );
    setRegCloseTime(ev.registrationCloseTime || "23:59");
    setTargetAudience(ev.targetAudience || "inter_college");
    setWhatsappGroupUrl(getWhatsAppLinkFromEvent(ev));
    setFormError(null);
    setIsEditing(true);
  };

  const validateBeforeConfirm = () => {
    setFormError(null);
    if (!venue.trim()) {
      setFormError("Venue is required.");
      return;
    }
    if (limitEnabled) {
      const n = Number(maxRegistrations);
      if (!maxRegistrations || Number.isNaN(n) || n < 1) {
        setFormError("Response limit must be at least 1.");
        return;
      }
    }
    if (regStartDate && regCloseDate) {
      const sMs = new Date(`${regStartDate}T${regStartTime || "00:00"}:00+05:30`).getTime();
      const eMs = new Date(`${regCloseDate}T${regCloseTime || "23:59"}:00+05:30`).getTime();
      if (eMs <= sMs) {
        setFormError("Registration closing time must be after opening time.");
        return;
      }
    }
    if (whatsappGroupUrl.trim()) {
      try {
        const u = new URL(whatsappGroupUrl.trim());
        if (u.protocol !== "https:" && u.protocol !== "http:") {
          throw new Error("bad protocol");
        }
      } catch {
        setFormError("WhatsApp Group Link must be a valid URL (https://...).");
        return;
      }
    }
    setConfirmSave(true);
  };

  const handleSave = async () => {
    if (!selectedEvent) return;
    setIsSaving(true);
    setFormError(null);
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) {
        toast.error("Session expired. Please sign in again.");
        return;
      }

      const res = await fetch("/api/admin/events/basic", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          eventId: selectedEvent.id,
          updates: {
            rawDate,
            startTime,
            endTime,
            venue: venue.trim(),
            status,
            maxRegistrations: limitEnabled ? Number(maxRegistrations) : null,
            registrationStartDate: regStartDate,
            registrationStartTime: regStartTime,
            registrationDeadline: regCloseDate,
            registrationCloseTime: regCloseTime,
            targetAudience,
            whatsappGroupUrl: whatsappGroupUrl.trim(),
          },
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setFormError(data.error || "Failed to update event.");
        setConfirmSave(false);
        return;
      }

      setSelectedEvent(data.event);
      setIsEditing(false);
      setConfirmSave(false);
      toast.success(`Updated basic details for ${selectedEvent.name}`);
    } catch {
      setFormError("Network error while saving event. Your edits are preserved.");
      setConfirmSave(false);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <MobileAdminShell
      title="Events"
      subtitle={`${events.length} events • Quick basic editor`}
    >
      <div className="space-y-4">
        <MobileSearchBar
          value={searchInput}
          onChange={setSearchInput}
          placeholder="Search events by name, venue, or club..."
        />

        {isSyncing && events.length === 0 ? (
          <MobileLoadingSkeleton count={4} />
        ) : filteredEvents.length === 0 ? (
          <MobileEmptyState
            title="No Events Found"
            description="No events match your search query."
            icon={Calendar}
          />
        ) : (
          <div className="space-y-2.5">
            {filteredEvents.map((ev) => {
              const count = getEventCount(ev);
              const badge = getRegistrationWindowBadge(ev);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => openEventSummary(ev)}
                  className="w-full text-left rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-2 active:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-heading font-bold text-sm text-slate-900 truncate">
                        {ev.name}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {ev.organizer || "SRC JDCOEM"}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${badge.cls}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
                    <span className="truncate">
                      {ev.date} • {ev.venue || "TBD"}
                    </span>
                    <span className="font-bold text-[#17458F] tabular-nums shrink-0 flex items-center gap-1">
                      <Users className="w-3 h-3" />
                      {count}
                      {ev.maxRegistrations ? `/${ev.maxRegistrations}` : ""}
                      <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Event Summary / Basic Editor Sheet */}
      <MobileDetailSheet
        isOpen={Boolean(selectedEvent)}
        onClose={() => {
          if (!isSaving) {
            setSelectedEvent(null);
            setIsEditing(false);
          }
        }}
        title={isEditing ? "Edit Basic Details" : selectedEvent?.name || "Event Details"}
        subtitle={isEditing ? selectedEvent?.name : selectedEvent?.organizer}
        footer={
          selectedEvent ? (
            isEditing ? (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsEditing(false)}
                  className="min-h-[46px] rounded-2xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={validateBeforeConfirm}
                  className="min-h-[46px] rounded-2xl bg-[#17458F] text-white text-sm font-bold cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => startEditing(selectedEvent)}
                className="w-full min-h-[48px] rounded-2xl bg-[#17458F] hover:bg-[#123670] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Edit3 className="w-4 h-4" />
                <span>Edit Basic Details</span>
              </button>
            )
          ) : undefined
        }
      >
        {selectedEvent && !isEditing && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 text-xs">
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" /> Date (IST)
                </span>
                <span className="font-bold text-slate-900">{selectedEvent.date}</span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Time
                </span>
                <span className="font-bold text-slate-900">{selectedEvent.time}</span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" /> Venue
                </span>
                <span className="font-bold text-slate-900 text-right">
                  {selectedEvent.venue || "TBD"}
                </span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500">Status</span>
                <span className="font-bold text-[#17458F]">{selectedEvent.status}</span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500">Registration</span>
                <span className="font-bold text-slate-900 tabular-nums text-right">
                  {selectedEvent.noRegistrationRequired
                    ? "Open Walk-in (Not Required)"
                    : `${getEventCount(selectedEvent)}${
                        selectedEvent.maxRegistrations
                          ? ` / ${selectedEvent.maxRegistrations} (Auto-Close)`
                          : " (Unlimited)"
                      }`}
                </span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500">Event Access</span>
                <span className="font-bold text-slate-900 flex items-center gap-1">
                  {selectedEvent.targetAudience === "jdcoem_only" ? (
                    <>
                      <GraduationCap className="w-3.5 h-3.5 text-[#E78023]" /> JDCOEM Only
                    </>
                  ) : (
                    <>
                      <Globe className="w-3.5 h-3.5 text-[#17458F]" /> Inter-College
                    </>
                  )}
                </span>
              </div>
              <div className="px-4 py-2.5 flex justify-between gap-2">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5" /> WhatsApp Link
                </span>
                <span className="font-semibold text-slate-700 truncate max-w-[180px]">
                  {getWhatsAppLinkFromEvent(selectedEvent) || "Not set"}
                </span>
              </div>
            </div>
          </div>
        )}

        {selectedEvent && isEditing && (
          <div className="space-y-5">
            {formError && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                {formError}
              </div>
            )}

            {/* Section 1: Date, Time & Venue */}
            <div className="space-y-3">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Schedule &amp; Venue (Asia/Kolkata)
              </h3>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Event Date</label>
                <input
                  type="date"
                  value={rawDate}
                  onChange={(e) => setRawDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Start Time</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">End Time</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Venue</label>
                <input
                  type="text"
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="e.g. Main Auditorium, JDCOEM"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                />
              </div>
            </div>

            {/* Section 2: Status & Access */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Status &amp; Access
              </h3>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Event Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as EventStatus)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900"
                >
                  {EVENT_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Event Access</label>
                <select
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value as TargetAudience)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900"
                >
                  <option value="inter_college">Inter-College / Open to All</option>
                  <option value="jdcoem_only">JDCOEM Only</option>
                </select>
              </div>
            </div>

            {/* Section 3: Capacity & Registration Window (Hidden when noRegistrationRequired) */}
            {!selectedEvent.noRegistrationRequired && (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Response Limit (Auto-Close)
                  </h3>
                  <span className="text-[11px] font-bold text-[#17458F]">
                    Current: {getEventCount(selectedEvent)}
                  </span>
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <span className="text-xs font-semibold text-slate-800">
                    Enable Auto-Close Cap
                  </span>
                  <input
                    type="checkbox"
                    checked={limitEnabled}
                    onChange={(e) => setLimitEnabled(e.target.checked)}
                    className="h-5 w-5 accent-[#17458F]"
                  />
                </label>

                {limitEnabled && (
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">
                      Max Registrations
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={maxRegistrations}
                      onChange={(e) => setMaxRegistrations(e.target.value)}
                      placeholder="e.g. 150"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-900"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">Reg Opens Date</label>
                    <input
                      type="date"
                      value={regStartDate}
                      onChange={(e) => setRegStartDate(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">Opens Time</label>
                    <input
                      type="time"
                      value={regStartTime}
                      onChange={(e) => setRegStartTime(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">Reg Closes Date</label>
                    <input
                      type="date"
                      value={regCloseDate}
                      onChange={(e) => setRegCloseDate(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">Closes Time</label>
                    <input
                      type="time"
                      value={regCloseTime}
                      onChange={(e) => setRegCloseTime(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Section 4: WhatsApp Group Link (Synced with SRC Forms) */}
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <label className="text-xs font-semibold text-slate-700">
                WhatsApp Group Link (SRC Forms)
              </label>
              <input
                type="url"
                value={whatsappGroupUrl}
                onChange={(e) => setWhatsappGroupUrl(e.target.value)}
                placeholder="https://chat.whatsapp.com/..."
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
              />
            </div>
          </div>
        )}
      </MobileDetailSheet>

      <MobileConfirmationDialog
        isOpen={confirmSave}
        onClose={() => setConfirmSave(false)}
        onConfirm={handleSave}
        isLoading={isSaving}
        title="Save Event Changes"
        description="Update these basic event details in Firestore. Changes will reflect immediately on the public portal."
        confirmLabel="Save Changes"
        details={
          selectedEvent
            ? [
                { label: "Event", value: selectedEvent.name },
                { label: "Status", value: status },
                { label: "Venue", value: venue },
              ]
            : undefined
        }
      />
    </MobileAdminShell>
  );
}
