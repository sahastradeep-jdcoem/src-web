import { EventItem } from "@/types";
import { isEntityOwnedByClub, AdminAccessAssignment } from "@/types/rbac";
import type { CouncilTenure } from "./tenureStore";
import { 
  saveEventToFirestore,
  deleteEventFromFirestore,
  deleteEventPermanentlyFromFirestore,
  getAllEventsFromFirestore,
  subscribeToEventsFromFirestore,
  subscribeToTenureEventsFromFirestore,
  getEventDocId,
  cleanUndefined
} from "./firebase/firestore";
import { 
  enqueueCloudWrite, 
  reconcileArrayDatasets, 
  hasPendingWritesFor, 
  markLocalWrite,
  markLocalDelete,
  getLastLocalWriteTime,
  purgePendingQueueFor,
  getPendingQueue,
  isSessionSyncFresh,
  markSessionSynced
} from "./dataSyncEngine";
import { safeStorageSet } from "@/lib/safeStorage";
import { invalidatePublicCatalogOnServer } from "@/lib/publicCatalog";
import { upsertDocInDeltaBucket } from "@/lib/deltaCache";

const EVENTS_STORAGE_KEY = "src_events";

// Backward compatibility stubs
export function getEventMediaDocId(slugOrId: string): string {
  return getEventDocId(slugOrId);
}
export async function saveEventMediaDocument(): Promise<void> {}
export async function getEventMediaDocument(): Promise<null> { return null; }
export function hydrateEventMedia(events: EventItem[]): EventItem[] { return events; }


/**
 * Sanitize an event item, deduplicating primitive arrays such as whatToExpect and rules
 */
export function sanitizeEventItem(event: EventItem): EventItem {
  if (!event || typeof event !== "object") return event;
  const isNoReg = Boolean(event.noRegistrationRequired);
  const isPaidVal = isNoReg
    ? false
    : event.isPaid !== undefined
    ? Boolean(event.isPaid)
    : Boolean((event.feeAmount && event.feeAmount > 0) || (event.entryFee && event.entryFee.includes("₹")));

  const organizerVal = (event.organizer || "").trim();

  // Shift status to "Completed" if event date has passed (next day of event date),
  // OR auto-revert from "Completed" back to active if event was rescheduled to a future date.
  const isAutoCompleted = isEventCompletedByDate(event);
  let effectiveStatus: EventItem["status"] = event.status || "Upcoming";
  if (isAutoCompleted) {
    effectiveStatus = "Completed";
  } else if (event.status === "Registration Closed") {
    effectiveStatus = "Registration Closed";
  } else if (event.status === "Dates Coming Soon (Open)") {
    effectiveStatus = "Dates Coming Soon (Open)";
  } else if (event.status === "Completed" || event.status?.toLowerCase() === "completed") {
    effectiveStatus = isNoReg ? "Upcoming" : "Registration Open";
  }

  // Auto-heal registrationDeadline if event was rescheduled to a future date
  // and deadline is in the past (outdated past deadline from before rescheduling)
  let effectiveRegDeadline = event.registrationDeadline;
  if (!isNoReg && effectiveRegDeadline && effectiveRegDeadline !== "Not Required") {
    const deadlineTs = parseDateStringToTimestamp(effectiveRegDeadline, true);
    const targetDateStr = event.rawDate || event.date;
    const eventDateTs = targetDateStr ? parseDateStringToTimestamp(targetDateStr, true) : null;
    if (eventDateTs && eventDateTs >= Date.now() && deadlineTs && deadlineTs < Date.now()) {
      // Outdated deadline that passed before the future event date: heal to the event date
      effectiveRegDeadline = event.date || (event.rawDate ? event.rawDate : effectiveRegDeadline);
    }
  }

  return {
    ...event,
    tenureId: event.tenureId || undefined,
    tenureLabel: event.tenureLabel || undefined,
    status: effectiveStatus,
    registrationDeadline: isNoReg ? "Not Required" : effectiveRegDeadline,
    organizer: organizerVal,
    organizerClubSlug: event.organizerClubSlug || (organizerVal === "SRC JDCOEM" || organizerVal.toLowerCase().includes("council") ? "src-council" : undefined),
    isPaid: isPaidVal,
    feeAmount: isNoReg
      ? 0
      : typeof event.feeAmount === "number" && event.feeAmount > 0
      ? event.feeAmount
      : event.entryFee && event.entryFee.match(/₹\s*(\d+)/)
      ? parseInt(event.entryFee.match(/₹\s*(\d+)/)![1], 10)
      : isPaidVal
      ? 100
      : 0,
    teamType: event.isParentFest ? "Individual" : event.teamType,
    minTeamSize: !event.isParentFest && event.teamType !== "Individual" ? event.minTeamSize : undefined,
    maxTeamSize: !event.isParentFest && event.teamType !== "Individual" ? event.maxTeamSize : undefined,
    teamFeeAmount: !isNoReg && isPaidVal && event.teamType !== "Individual" && typeof event.teamFeeAmount === "number" ? event.teamFeeAmount : undefined,
    feePricingModel: event.teamType === "Individual" ? "per_person" : (event.feePricingModel || "per_person"),
    entryFee: isNoReg
      ? "Free Walk-in Entry"
      : isPaidVal
      ? (() => {
          const resolvedFee =
            typeof event.feeAmount === "number" && event.feeAmount > 0
              ? event.feeAmount
              : event.entryFee && event.entryFee.match(/₹\s*(\d+)/)
              ? parseInt(event.entryFee.match(/₹\s*(\d+)/)![1], 10)
              : 100;
          if (event.teamType === "Individual") {
            return `₹${resolvedFee}`;
          }
          if (event.entryFee && !event.entryFee.toLowerCase().includes("free")) {
            return event.entryFee;
          }
          return event.feePricingModel === "per_team" && event.teamFeeAmount
            ? `₹${event.teamFeeAmount} / team`
            : `₹${resolvedFee} / person`;
        })()
      : "Free Entry",
    collaboratingClubs: Array.isArray(event.collaboratingClubs)
      ? event.collaboratingClubs.filter((c) => c && c.name && c.slug)
      : undefined,
    coOrganizers: Array.isArray(event.coOrganizers)
      ? event.coOrganizers.filter(Boolean)
      : undefined,
    rawDate: event.rawDate || undefined,
    rawEndDate: event.rawEndDate || undefined,
    endDate: event.endDate || undefined,
    isMultiDay: Boolean(event.isMultiDay),
    noRegistrationRequired: isNoReg,
    maxRegistrations: !isNoReg && typeof event.maxRegistrations === "number" && event.maxRegistrations > 0
      ? Math.floor(event.maxRegistrations)
      : undefined,
    registrationCloseTime:
      !isNoReg &&
      typeof event.registrationCloseTime === "string" &&
      /^\d{1,2}:\d{2}$/.test(event.registrationCloseTime.trim())
        ? event.registrationCloseTime.trim()
        : undefined,
    coordinatorContacts: Array.isArray(event.coordinatorContacts)
      ? event.coordinatorContacts
          .filter((c) => c && (Boolean(c.name?.trim()) || Boolean(c.phone?.trim())))
          .map((c) => ({
            id: c.id || undefined,
            name: (c.name || "").trim(),
            role: (c.role || "").trim(),
            phone: (c.phone || "").trim(),
          }))
      : event.coordinatorContact && (Boolean(event.coordinatorContact.name?.trim()) || Boolean(event.coordinatorContact.phone?.trim()))
      ? [
          {
            name: (event.coordinatorContact.name || "").trim(),
            role: (event.coordinatorContact.role || "").trim(),
            phone: (event.coordinatorContact.phone || "").trim(),
          },
        ]
      : undefined,
    coordinatorContact:
      Array.isArray(event.coordinatorContacts) && event.coordinatorContacts.length > 0
        ? (() => {
            const first = event.coordinatorContacts.find((c) => c && (Boolean(c.name?.trim()) || Boolean(c.phone?.trim())));
            return first
              ? {
                  name: (first.name || "").trim(),
                  role: (first.role || "").trim(),
                  phone: (first.phone || "").trim(),
                }
              : undefined;
          })()
        : event.coordinatorContact &&
          (Boolean(event.coordinatorContact.name?.trim()) || Boolean(event.coordinatorContact.phone?.trim()))
        ? {
            name: (event.coordinatorContact.name || "").trim(),
            role: (event.coordinatorContact.role || "").trim(),
            phone: (event.coordinatorContact.phone || "").trim(),
          }
        : undefined,
    whatToExpect: Array.isArray(event.whatToExpect)
      ? Array.from(
          new Set(
            event.whatToExpect
              .map((s) => (typeof s === "string" ? s.trim() : s))
              .filter((s) => s !== undefined && s !== null && s !== "")
          )
        )
      : [],
    rules: Array.isArray(event.rules)
      ? Array.from(
          new Set(
            event.rules
              .map((s) => (typeof s === "string" ? s.trim() : s))
              .filter((s) => s !== undefined && s !== null && s !== "")
          )
        )
      : [],
    hasSchedule: event.isParentFest
      ? false
      : (Array.isArray(event.schedule) && event.schedule.some((item) => item && Boolean(item.title?.trim() || item.time?.trim())))
      ? true
      : event.hasSchedule !== undefined
      ? Boolean(event.hasSchedule)
      : false,
    hasPrizes: event.isParentFest
      ? false
      : (Array.isArray(event.prizes) && event.prizes.some((p) => p && Boolean(p.position?.trim() || p.amount?.trim())))
      ? true
      : event.hasPrizes !== undefined
      ? Boolean(event.hasPrizes)
      : false,
    schedule: event.isParentFest
      ? []
      : Array.isArray(event.schedule)
      ? event.schedule
          .filter((item) => item && typeof item === "object" && Boolean(item.title?.trim() || item.time?.trim()))
          .map((item) => ({
            time: (item.time || "").trim(),
            title: (item.title || "").trim(),
            venue: (item.venue || "").trim(),
            description: (item.description || "").trim(),
          }))
      : [],
    prizes: event.isParentFest
      ? []
      : Array.isArray(event.prizes)
      ? event.prizes
          .filter((p) => p && typeof p === "object" && Boolean(p.position?.trim() || p.amount?.trim()))
          .map((p) => ({
            position: (p.position || "").trim(),
            amount: (p.amount || "").trim(),
            perks: Array.isArray(p.perks)
              ? Array.from(new Set(p.perks.map((k) => (typeof k === "string" ? k.trim() : "")).filter(Boolean)))
              : [],
            tierType: p.tierType || (p.position && !/^(1st|2nd|3rd|winner|runner|first|second|third)/i.test(p.position.trim()) ? "title" : "podium"),
            customLabel: (p.customLabel || "").trim(),
          }))
      : [],
    isFeatured:
      event.status === "Completed" ||
      event.slug === "code-and-craft" ||
      event.id === "evt-code-and-craft" ||
      event.slug === "jamming-session" ||
      event.id === "evt-jamming-session"
        ? false
        : Boolean(event.isFeatured),
    gateCheckInBtIds: Array.isArray(event.gateCheckInBtIds)
      ? Array.from(
          new Set(
            event.gateCheckInBtIds
              .map((id) => (typeof id === "string" ? id.trim().toUpperCase() : ""))
              .filter(Boolean)
          )
        )
      : [],
    eventAccessBtIds: Array.isArray(event.eventAccessBtIds)
      ? Array.from(
          new Set(
            event.eventAccessBtIds
              .map((id) => (typeof id === "string" ? id.trim().toUpperCase() : ""))
              .filter(Boolean)
          )
        )
      : [],
    eligibleDepartments: Array.isArray(event.eligibleDepartments)
      ? Array.from(
          new Set(
            event.eligibleDepartments
              .map((d) => (typeof d === "string" ? d.trim() : ""))
              .filter(Boolean)
          )
        )
      : undefined,
    eligibleYears: Array.isArray(event.eligibleYears)
      ? Array.from(
          new Set(
            event.eligibleYears
              .map((y) => (typeof y === "string" ? y.trim() : ""))
              .filter(Boolean)
          )
        )
      : undefined,
  };
}

const MONTH_MAP: Record<string, number> = {
  january: 0, jan: 0,
  february: 1, feb: 1,
  march: 2, mar: 2,
  april: 3, apr: 3,
  may: 4,  may_: 4,
  june: 5, jun: 5,
  july: 6, jul: 6,
  august: 7, aug: 7,
  september: 8, sep: 8, sept: 8,
  october: 9, oct: 9,
  november: 10, nov: 10,
  december: 11, dec: 11,
};

export function parseTimeString(timeStr?: string): number {
  if (!timeStr || typeof timeStr !== "string") return 0;
  const match = timeStr.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!match) return 0;
  let hours = parseInt(match[1], 10);
  const minutes = match[2] ? parseInt(match[2], 10) : 0;
  const meridiem = match[3] ? match[3].toLowerCase() : null;

  if (meridiem === "pm" && hours < 12) hours += 12;
  if (meridiem === "am" && hours === 12) hours = 0;

  return (hours * 3600 + minutes * 60) * 1000;
}

/**
 * Universal date parser that extracts a Unix timestamp.
 * If defaultToEndOfDay is true, sets time to 23:59:59.999 (unless time is explicitly specified).
 */
export function parseDateStringToTimestamp(dateStr?: string, defaultToEndOfDay: boolean = false): number | null {
  if (!dateStr || typeof dateStr !== "string") return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;

  // 1. ISO YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    const d = parseInt(isoMatch[3], 10);
    const hasTime = isoMatch[4] !== undefined;
    const hours = hasTime ? parseInt(isoMatch[4], 10) : (defaultToEndOfDay ? 23 : 0);
    const minutes = hasTime && isoMatch[5] !== undefined ? parseInt(isoMatch[5], 10) : (defaultToEndOfDay ? 59 : 0);
    const seconds = hasTime && isoMatch[6] !== undefined ? parseInt(isoMatch[6], 10) : (defaultToEndOfDay ? 59 : 0);
    const ms = defaultToEndOfDay && !hasTime ? 999 : 0;
    return new Date(y, m, d, hours, minutes, seconds, ms).getTime();
  }

  // 2. Day Month Year (e.g. "24 September 2026", "22 to 24 September 2026", "24th Sep 2026")
  // Captures the LAST day in ranges so multi-day events calculate the completion on the final day
  const dmyMatch = trimmed.match(/(?:(?:\d{1,2}(?:st|nd|rd|th)?\s*(?:[-–—to]+|to)\s*)?(\d{1,2}))(?:st|nd|rd|th)?[\s\-_]+([A-Za-z]+)[\s\-_,]+(\d{4})/i);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const mStr = dmyMatch[2].toLowerCase();
    const year = parseInt(dmyMatch[3], 10);
    if (MONTH_MAP[mStr] !== undefined) {
      const hours = defaultToEndOfDay ? 23 : 0;
      const minutes = defaultToEndOfDay ? 59 : 0;
      const seconds = defaultToEndOfDay ? 59 : 0;
      const ms = defaultToEndOfDay ? 999 : 0;
      return new Date(year, MONTH_MAP[mStr], day, hours, minutes, seconds, ms).getTime();
    }
  }

  // 3. Month Day Year (e.g. "September 24, 2026", "September 22 - 24, 2026")
  const mdyMatch = trimmed.match(/([A-Za-z]+)[\s\-_]+(?:(?:\d{1,2}(?:st|nd|rd|th)?\s*(?:[-–—to]+|to)\s*)?(\d{1,2}))(?:st|nd|rd|th)?[\s\-_,]+(\d{4})/i);
  if (mdyMatch) {
    const mStr = mdyMatch[1].toLowerCase();
    const day = parseInt(mdyMatch[2], 10);
    const year = parseInt(mdyMatch[3], 10);
    if (MONTH_MAP[mStr] !== undefined) {
      const hours = defaultToEndOfDay ? 23 : 0;
      const minutes = defaultToEndOfDay ? 59 : 0;
      const seconds = defaultToEndOfDay ? 59 : 0;
      const ms = defaultToEndOfDay ? 999 : 0;
      return new Date(year, MONTH_MAP[mStr], day, hours, minutes, seconds, ms).getTime();
    }
  }

  // 4. Standard Date.parse
  const direct = Date.parse(trimmed);
  if (!isNaN(direct)) {
    const d = new Date(direct);
    if (defaultToEndOfDay && !trimmed.includes(":") && !trimmed.includes("T")) {
      d.setHours(23, 59, 59, 999);
    }
    return d.getTime();
  }

  return null;
}

/**
 * Helper to convert any valid date string or timestamp into HTML input YYYY-MM-DD format
 */
export function formatDateToInput(dateStr?: string): string {
  if (!dateStr || typeof dateStr !== "string") return "";
  const trimmed = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const ts = parseDateStringToTimestamp(trimmed, false);
  if (!ts) return "";
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Converts 24-hour "HH:mm" time string to readable 12-hour format (e.g. "18:30" -> "6:30 PM").
 */
export function formatCloseTimeTo12h(timeStr?: string): string {
  if (!timeStr || typeof timeStr !== "string") return "";
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return "";
  let hours = parseInt(match[1], 10);
  const minutes = match[2];
  if (isNaN(hours) || hours < 0 || hours > 23) return "";
  const meridiem = hours >= 12 ? "PM" : "AM";
  if (hours === 0) hours = 12;
  else if (hours > 12) hours -= 12;
  return `${hours}:${minutes} ${meridiem}`;
}

/**
 * Formats an ISO YYYY-MM-DD date string into human-readable event display format (e.g. "8 December 2026").
 * Returns already-readable strings untouched.
 */
export function formatEventDateDisplay(dateStr?: string): string {
  if (!dateStr || typeof dateStr !== "string") return "";
  const trimmed = dateStr.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!isoMatch) return trimmed;
  const year = Number(isoMatch[1]);
  const month = Number(isoMatch[2]);
  const day = Number(isoMatch[3]);
  if (!year || !month || !day) return trimmed;
  const dateObj = new Date(year, month - 1, day);
  return dateObj.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/**
 * Computes the exact Unix timestamp when registration closes, factoring in optional registrationCloseTime (HH:mm).
 */
export function getRegistrationDeadlineTimestamp(event: Partial<EventItem> | null | undefined): number | null {
  if (!event || !event.registrationDeadline || event.registrationDeadline === "Not Required") return null;
  const baseTs = parseDateStringToTimestamp(event.registrationDeadline, true);
  if (!baseTs) return null;

  if (event.registrationCloseTime && /^\d{1,2}:\d{2}$/.test(event.registrationCloseTime.trim())) {
    const [hh, mm] = event.registrationCloseTime.trim().split(":").map(Number);
    if (!isNaN(hh) && !isNaN(mm) && hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      const d = new Date(baseTs);
      d.setHours(hh, mm, 0, 0);
      return d.getTime();
    }
  }
  return baseTs;
}

/**
 * Automatically determine if registrations have closed based on registrationDeadline and optional registrationCloseTime.
 * Registration closes at the specified close time (or end of registrationDeadline day 23:59:59.999).
 */
export function isRegistrationDeadlinePassed(event: Partial<EventItem> | null | undefined): boolean {
  if (!event) return false;
  if (event.noRegistrationRequired) return false;
  const deadlineTs = getRegistrationDeadlineTimestamp(event);
  if (!deadlineTs) return false;

  return Date.now() > deadlineTs;
}

/**
 * Automatically shift event status to "Completed" on the next day of the event date (or end date).
 * Once the event day finishes (after 23:59:59.999), on the next day, it resolves to completed.
 * CRITICAL INVARIANT: If the event date is today or in the future, it is NEVER completed by date!
 */
export function isEventCompletedByDate(event: Partial<EventItem> | null | undefined): boolean {
  if (!event) return false;
  if (event.status === "Cancelled" || event.isCancelled) return false;
  if (event.status === "draft") return false;
  if (event.status === "Coming Soon" || event.status === "Dates Coming Soon (Open)") return false;

  const targetDateStr = event.rawEndDate || event.rawDate || event.endDate || event.date;
  if (targetDateStr) {
    if (/\b(coming soon|tba|to be announced|tbd)\b/i.test(targetDateStr)) return false;

    const endOfDayTs = parseDateStringToTimestamp(targetDateStr, true);
    if (endOfDayTs) {
      // If the event date is today or in the future, it is strictly NOT completed
      if (Date.now() <= endOfDayTs) {
        return false;
      }
      // If the event date has passed (it is strictly after the end of the event day), it is completed
      return true;
    }
  }

  // Only if no date could be parsed, check if explicitly marked Completed
  if (event.status === "Completed" || event.status?.toLowerCase() === "completed") return true;

  return false;
}

/**
 * Returns true when an event has a maxRegistrations cap and active responses have reached or exceeded it.
 */
export function isEventRegistrationFull(
  event: Partial<EventItem> | null | undefined,
  activeCount?: number
): boolean {
  if (!event || event.noRegistrationRequired || event.isParentFest) return false;
  if (typeof event.maxRegistrations !== "number" || event.maxRegistrations <= 0) return false;
  if (typeof activeCount === "number") {
    return activeCount >= event.maxRegistrations;
  }
  return false;
}

/**
 * Returns true when an event has a future registrationStartDate (i.e. registrations have not opened yet).
 */
export function isRegistrationStartPending(
  event: Partial<EventItem> | null | undefined
): boolean {
  if (!event || event.noRegistrationRequired || event.isParentFest) return false;
  if (
    event.isCancelled ||
    event.status === "Cancelled" ||
    event.status === "draft" ||
    event.status === "Completed" ||
    event.status === "Registration Closed" ||
    event.status === "Coming Soon"
  ) {
    return false;
  }
  if (!event.registrationStartDate) return false;
  const startTs = parseDateStringToTimestamp(event.registrationStartDate, false);
  if (!startTs) return false;
  return Date.now() < startTs;
}

/**
 * Resolves the effective status of an event taking into account automatic completion, response caps, registration start dates, and future rescheduling.
 */
export function getEventEffectiveStatus(
  event: Partial<EventItem> | null | undefined,
  activeRegistrationCount?: number
): EventItem["status"] {
  if (!event) return "Upcoming";
  if (event.isCancelled || event.status === "Cancelled") return "Cancelled";
  if (event.status === "draft") return "draft";
  if (event.status === "Coming Soon") return "Coming Soon";
  if (event.status === "Dates Coming Soon (Open)") {
    if (isRegistrationStartPending(event)) return "Upcoming";
    if (isEventRegistrationFull(event, activeRegistrationCount)) return "Registration Closed";
    return "Dates Coming Soon (Open)";
  }
  if (event.status === "Registration Closed") {
    const isCompleted = isEventCompletedByDate(event);
    if (isCompleted) return "Completed";
    return "Registration Closed";
  }

  const targetDateStr = event.rawEndDate || event.rawDate || event.endDate || event.date;
  const isCompleted = isEventCompletedByDate(event);
  if (isCompleted) return "Completed";

  if (isEventRegistrationFull(event, activeRegistrationCount)) {
    return "Registration Closed";
  }

  // If status is marked "Completed" in raw data, but the event date is today or in the future:
  // Admin rescheduled the event to a future date! Auto-shift status back to active.
  if (event.status === "Completed" || event.status?.toLowerCase() === "completed") {
    if (targetDateStr) {
      const endOfDayTs = parseDateStringToTimestamp(targetDateStr, true);
      if (endOfDayTs && Date.now() <= endOfDayTs) {
        if (event.noRegistrationRequired) return "Upcoming";
        return isRegistrationStartPending(event) ? "Upcoming" : "Registration Open";
      }
    }
  }

  // Auto-gate Registration Open before registrationStartDate, and auto-open Upcoming once registrationStartDate arrives
  if (event.status === "Registration Open" && isRegistrationStartPending(event)) {
    return "Upcoming";
  }
  if (
    event.status === "Upcoming" &&
    !event.noRegistrationRequired &&
    !event.isParentFest &&
    event.registrationStartDate &&
    !isRegistrationStartPending(event)
  ) {
    return isRegistrationDeadlinePassed(event) ? "Registration Closed" : "Registration Open";
  }

  return event.status || "Upcoming";
}

/**
 * Calculates the exact timestamp when gate check-in access expires for an event.
 * Access strictly ends 1 day (24 hours) after event completion.
 */
export function getEventGateAccessExpiry(event: Partial<EventItem> | null | undefined): number | null {
  if (!event) return null;
  const targetDateStr = event.rawEndDate || event.rawDate || event.endDate || event.date;
  if (!targetDateStr || /\b(coming soon|tba|to be announced|tbd)\b/i.test(targetDateStr)) {
    return null;
  }
  const endOfDayTs = parseDateStringToTimestamp(targetDateStr, true);
  if (!endOfDayTs) return null;
  // 1 day (24 hours) after the end of event date
  return endOfDayTs + 24 * 60 * 60 * 1000;
}

/**
 * Returns structured gate check-in access status for a student BT ID on an event.
 */
export function getGateCheckInAccessStatus(
  event: Partial<EventItem> | null | undefined,
  userBtId?: string | null,
  isAdmin?: boolean
): { hasAccess: boolean; isAssigned: boolean; isExpired: boolean; expiresAt?: Date | null } {
  if (isAdmin) {
    return { hasAccess: true, isAssigned: true, isExpired: false };
  }
  if (!event || !userBtId) {
    return { hasAccess: false, isAssigned: false, isExpired: false };
  }

  const normalizedUserBtId = userBtId.trim().toUpperCase();
  const allowed = Array.isArray(event.gateCheckInBtIds)
    ? event.gateCheckInBtIds.map((id) => (typeof id === "string" ? id.trim().toUpperCase() : ""))
    : [];

  const isAssigned = allowed.includes(normalizedUserBtId);
  if (!isAssigned) {
    return { hasAccess: false, isAssigned: false, isExpired: false };
  }

  const expiryTs = getEventGateAccessExpiry(event);
  if (expiryTs) {
    const isExpired = Date.now() > expiryTs;
    return {
      hasAccess: !isExpired,
      isAssigned: true,
      isExpired,
      expiresAt: new Date(expiryTs),
    };
  }

  return { hasAccess: true, isAssigned: true, isExpired: false };
}

/**
 * Checks if a user has active gate check-in permissions for an event.
 */
export function hasEventGateCheckInAccess(
  event: Partial<EventItem> | null | undefined,
  userBtId?: string | null,
  isAdmin?: boolean
): boolean {
  return getGateCheckInAccessStatus(event, userBtId, isAdmin).hasAccess;
}

/**
 * Checks if a user's BT ID is granted Event Coordinator console access for a specific event
 * (or its parent umbrella festival).
 */
export function hasEventCoordinatorAccess(
  event: Partial<EventItem> | null | undefined,
  userBtId?: string | null,
  allEvents?: EventItem[]
): boolean {
  if (!event || !userBtId) return false;
  const normalizedUserBtId = userBtId.trim().toUpperCase();
  if (!normalizedUserBtId) return false;

  const directAllowed = Array.isArray(event.eventAccessBtIds)
    ? event.eventAccessBtIds.map((id) => (typeof id === "string" ? id.trim().toUpperCase() : ""))
    : [];
  if (directAllowed.includes(normalizedUserBtId)) {
    return true;
  }

  // If this is a sub-event of an umbrella festival, check if the parent festival grants coordinator access
  if (Array.isArray(allEvents) && allEvents.length > 0 && (event.parentEventId || event.parentEventSlug || event.parentEventName)) {
    const pId = (event.parentEventId || "").toLowerCase().trim();
    const pSlug = (event.parentEventSlug || "").toLowerCase().trim();
    const pName = (event.parentEventName || "").toLowerCase().trim();
    const parentEvt = allEvents.find(
      (e) =>
        (pId && ((e.id || "").toLowerCase() === pId || (e.slug || "").toLowerCase() === pId)) ||
        (pSlug && ((e.slug || "").toLowerCase() === pSlug || (e.id || "").toLowerCase() === pSlug)) ||
        (pName && (e.name || "").toLowerCase().trim() === pName)
    );
    if (parentEvt && Array.isArray(parentEvt.eventAccessBtIds)) {
      const parentAllowed = parentEvt.eventAccessBtIds.map((id) => (typeof id === "string" ? id.trim().toUpperCase() : ""));
      if (parentAllowed.includes(normalizedUserBtId)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Checks if a user's BT ID has Event Coordinator access to at least one event in the catalog.
 */
export function hasAnyEventCoordinatorAccess(
  userBtId?: string | null,
  eventsList?: EventItem[]
): boolean {
  if (!userBtId) return false;
  const normalizedUserBtId = userBtId.trim().toUpperCase();
  if (!normalizedUserBtId) return false;
  const catalog = Array.isArray(eventsList) ? eventsList : getStoredEvents();
  return catalog.some((evt) => hasEventCoordinatorAccess(evt, normalizedUserBtId, catalog));
}

/**
 * Unified authorization helper for scoped managers (Club Owners & Event Coordinators).
 * Returns true if:
 * 1. The event is owned or collaborated by the user's assigned club(s).
 * 2. If it is a sub-event under an umbrella fest, returns true if the parent umbrella fest is owned/collaborated by the club.
 * 3. If the user's BT ID is granted Event Coordinator access on the event or parent fest.
 */
export function canUserManageEvent(
  event: Partial<EventItem> | null | undefined,
  adminAccess?: Partial<AdminAccessAssignment> | null,
  userBtId?: string | null,
  allEvents?: EventItem[]
): boolean {
  if (!event) return false;
  if (adminAccess?.role === "OWNER" && adminAccess.active !== false) return true;

  if (adminAccess?.role === "CLUB_OWNER" && adminAccess.active !== false) {
    // 1. Direct ownership or collaboration on the event itself (standalone, sub-event, or umbrella fest)
    if (isEntityOwnedByClub(event, adminAccess)) {
      return true;
    }

    const catalog = Array.isArray(allEvents) && allEvents.length > 0 ? allEvents : getStoredEvents();

    // 2. Sub-event under an umbrella fest: if parent umbrella fest is owned or collaborated by this club, grant access
    if (event.parentEventId || event.parentEventSlug || event.parentEventName) {
      const pId = (event.parentEventId || "").toLowerCase().trim();
      const pSlug = (event.parentEventSlug || "").toLowerCase().trim();
      const pName = (event.parentEventName || "").toLowerCase().trim();
      const parentEvt = catalog.find(
        (e) =>
          (pId && ((e.id || "").toLowerCase() === pId || (e.slug || "").toLowerCase() === pId)) ||
          (pSlug && ((e.slug || "").toLowerCase() === pSlug || (e.id || "").toLowerCase() === pSlug)) ||
          (pName && (e.name || "").toLowerCase().trim() === pName)
      );
      if (parentEvt && isEntityOwnedByClub(parentEvt, adminAccess)) {
        return true;
      }
    }
  }

  if (userBtId && hasEventCoordinatorAccess(event, userBtId, allEvents)) {
    return true;
  }
  return false;
}

/**
 * Extract a comparable Unix timestamp (earliest first) from an event's date, time, and fallback fields.
 */
export function getEventDateTimestamp(event: Partial<EventItem> | null | undefined): number {
  if (!event) return Number.MAX_SAFE_INTEGER;
  if (event.status === "Coming Soon" || event.status === "Dates Coming Soon (Open)") return Number.MAX_SAFE_INTEGER;
  const dateStr = (event.date || "").trim();
  const timeOffset = parseTimeString(event.time);

  // If date contains placeholder or TBA
  if (!dateStr || /\b(tbd|to be decided|coming soon|announced soon|tba|to be announced)\b/i.test(dateStr)) {
    if (event.registrationStartDate) {
      const regStart = Date.parse(event.registrationStartDate);
      if (!isNaN(regStart)) return regStart + timeOffset;
    }
    return Number.MAX_SAFE_INTEGER;
  }

  // 0. Try event.rawDate if specified in YYYY-MM-DD format
  if (event.rawDate) {
    const rawMatch = event.rawDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (rawMatch) {
      const y = parseInt(rawMatch[1], 10);
      const m = parseInt(rawMatch[2], 10) - 1;
      const d = parseInt(rawMatch[3], 10);
      return new Date(y, m, d).getTime() + timeOffset;
    }
  }

  // 1. Try ISO date (YYYY-MM-DD)
  const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    const d = parseInt(isoMatch[3], 10);
    return new Date(y, m, d).getTime() + timeOffset;
  }

  // 2. Try day month year pattern e.g. "8 October 2025", "8th Oct 2025", "8 - 10 October 2025"
  const dmyMatch = dateStr.match(/(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-–—to]+\s*\d{1,2}(?:st|nd|rd|th)?)?[\s\-_]+([A-Za-z]+)[\s\-_,]+(\d{4})/i);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const mStr = dmyMatch[2].toLowerCase();
    const year = parseInt(dmyMatch[3], 10);
    if (MONTH_MAP[mStr] !== undefined) {
      return new Date(year, MONTH_MAP[mStr], day).getTime() + timeOffset;
    }
  }

  // 3. Try month day year pattern e.g. "October 8, 2025", "Oct 8 - 10, 2025"
  const mdyMatch = dateStr.match(/([A-Za-z]+)[\s\-_]+(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-–—to]+\s*\d{1,2}(?:st|nd|rd|th)?)?[\s\-_,]+(\d{4})/i);
  if (mdyMatch) {
    const mStr = mdyMatch[1].toLowerCase();
    const day = parseInt(mdyMatch[2], 10);
    const year = parseInt(mdyMatch[3], 10);
    if (MONTH_MAP[mStr] !== undefined) {
      return new Date(year, MONTH_MAP[mStr], day).getTime() + timeOffset;
    }
  }

  // 4. Try standard Date.parse
  const direct = Date.parse(dateStr);
  if (!isNaN(direct)) return direct + timeOffset;

  // 5. Fallback to registration dates
  if (event.registrationStartDate) {
    const regStart = Date.parse(event.registrationStartDate);
    if (!isNaN(regStart)) return regStart + timeOffset;
  }
  if (event.registrationDeadline) {
    const regDead = Date.parse(event.registrationDeadline);
    if (!isNaN(regDead)) return regDead + timeOffset;
  }

  return Number.MAX_SAFE_INTEGER;
}

/**
 * Sort events so that the nearest upcoming event is on top, and oldest on bottom:
 * 1. Upcoming events (happening today or in the future, not completed) sorted chronologically (nearest first).
 * 2. Past / Completed events placed after upcoming, sorted so the oldest event is at the very bottom.
 */
export function sortEventsByDate<T extends Partial<EventItem>>(events: T[], referenceDate: Date = new Date()): T[] {
  if (!Array.isArray(events)) return [];
  const startOfToday = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();

  const isPast = (e: Partial<EventItem>) => {
    if (getEventEffectiveStatus(e) === "Completed") return true;
    const ts = getEventDateTimestamp(e);
    if (ts === Number.MAX_SAFE_INTEGER) return false;
    return ts < startOfToday;
  };

  const upcoming: T[] = [];
  const past: T[] = [];

  for (const e of events) {
    if (isPast(e)) {
      past.push(e);
    } else {
      upcoming.push(e);
    }
  }

  // Upcoming: nearest first (ascending)
  upcoming.sort((a, b) => {
    const tA = getEventDateTimestamp(a);
    const tB = getEventDateTimestamp(b);
    if (tA !== tB) return tA - tB;
    return (a.name || "").localeCompare(b.name || "");
  });

  // Past: most recent past first, oldest on bottom (descending)
  past.sort((a, b) => {
    const tA = getEventDateTimestamp(a);
    const tB = getEventDateTimestamp(b);
    if (tA !== tB) return tB - tA;
    return (a.name || "").localeCompare(b.name || "");
  });

  return [...upcoming, ...past];
}

export function sanitizeEventsList(events: EventItem[]): EventItem[] {
  if (!Array.isArray(events)) return [];
  // Strict Event Invariant: Must be a valid object with a non-empty name and at least an id or slug.
  // Never admit ghost, blank, or placeholder items lacking a title into the events catalog.
  const valid = events.filter((e) => (
    e && 
    typeof e === "object" && 
    typeof e.name === "string" && 
    e.name.trim().length > 0 && 
    Boolean(e.id || e.slug)
  ));
  const sanitized = valid.map(sanitizeEventItem);
  return sortEventsByDate(sanitized);
}

/**
 * Resolves which tenure an event belongs to based primarily on TENURE ACTIVE DATE.
 * 
 * Invariant: Tenure Active Date is the authoritative factor for event segregation.
 * 1. Event Date Timestamp: extracted from event.rawDate or event.date.
 * 2. Compares against each tenure's [startDate, endDate] active window.
 * 3. Fallback to event.tenureId / event.tenureLabel only if event date is TBA/absent.
 */
export function resolveTenureForEvent(
  event?: Partial<EventItem> | { date?: string; rawDate?: string; tenureId?: string; tenureLabel?: string; [key: string]: any } | null,
  tenuresList?: CouncilTenure[]
): CouncilTenure | null {
  if (!event || !Array.isArray(tenuresList) || tenuresList.length === 0) return null;

  // Helper to extract timestamp from tenure date or label
  const getTenureStartTs = (t: CouncilTenure): number => {
    if (t.startDate) {
      const ts = parseDateStringToTimestamp(t.startDate);
      if (ts) return ts;
    }
    const match = (t.label || t.academicYear || "").match(/(\d{4})/);
    if (match) {
      const year = parseInt(match[1], 10);
      return new Date(year, 5, 1).getTime(); // June 1 of year
    }
    return 0;
  };

  // Sort all tenures chronologically by their start date / academic year
  const sortedTenures = [...tenuresList].sort((a, b) => getTenureStartTs(a) - getTenureStartTs(b));

  const getTenureEndTs = (t: CouncilTenure, idx: number): number => {
    // If a subsequent tenure exists, this tenure ends strictly before the next tenure begins
    if (idx < sortedTenures.length - 1) {
      const nextStart = getTenureStartTs(sortedTenures[idx + 1]);
      if (nextStart > getTenureStartTs(t)) {
        return nextStart - 1;
      }
    }
    if (t.endDate) {
      const ts = parseDateStringToTimestamp(t.endDate, true);
      if (ts) return ts;
    }
    const match = (t.label || t.academicYear || "").match(/\d{4}\s*[-–/]\s*(\d{2,4})/);
    if (match) {
      let year = parseInt(match[1], 10);
      if (year < 100) year += 2000;
      return new Date(year, 5, 30, 23, 59, 59, 999).getTime(); // June 30 of ending year
    }
    return Number.MAX_SAFE_INTEGER;
  };

  // 1. Primary: Resolve by Event Date vs Tenure Active Window
  const targetDateStr = event.rawDate || event.date;
  if (targetDateStr && !/\b(coming soon|tba|to be announced|tbd)\b/i.test(targetDateStr)) {
    const eventTs = parseDateStringToTimestamp(targetDateStr);
    if (eventTs) {
      // Find the specific tenure whose active window [startTs, endTs] encompasses eventTs
      for (let i = 0; i < sortedTenures.length; i++) {
        const t = sortedTenures[i];
        const s = getTenureStartTs(t);
        const e = getTenureEndTs(t, i);
        if (eventTs >= s && eventTs <= e) {
          return t;
        }
      }

      // If event happened before the earliest tenure, assign to earliest tenure
      if (eventTs < getTenureStartTs(sortedTenures[0])) {
        return sortedTenures[0];
      }

      // If event happened on or after the latest tenure's start, assign to latest tenure
      if (eventTs >= getTenureStartTs(sortedTenures[sortedTenures.length - 1])) {
        return sortedTenures[sortedTenures.length - 1];
      }
    }
  }

  // 2. Secondary Fallback: Use explicit tags only if event has no parseable date
  if (event.tenureId) {
    const byId = tenuresList.find((t) => t.id === event.tenureId);
    if (byId) return byId;
  }
  if (event.tenureLabel) {
    const byLabel = tenuresList.find((t) => t.label === event.tenureLabel);
    if (byLabel) return byLabel;
  }

  const currentTenure = tenuresList.find((t) => t.isCurrent) || sortedTenures[sortedTenures.length - 1];
  return currentTenure;
}

/**
 * Resolves events to show on the main public calendar (/events).
 * Uses Tenure Active Date as the authoritative factor to segregate current vs older tenure events.
 * Past tenure events are strictly isolated to /events/past as per user directives.
 */
/**
 * Authoritatively determines whether an event is a sub-event / sub-competition
 * under an umbrella festival (e.g. Robo Rage under Vibrance 2026).
 * Sub-events must never appear as standalone cards on the main calendar or past archives.
 */
export function isSubEvent(
  event?: Partial<EventItem> | null,
  allEvents?: EventItem[]
): boolean {
  if (!event) return false;
  // If explicitly designated as an umbrella festival, it is an umbrella parent, not a sub-event
  if (event.isParentFest) return false;

  // 1. Direct parent fields on the event itself
  const pId = (event.parentEventId || "").trim();
  const pSlug = (event.parentEventSlug || "").trim();
  const pName = (event.parentEventName || "").trim();

  if (pId.length > 0 && pId.toLowerCase() !== "none") return true;
  if (pSlug.length > 0 && pSlug.toLowerCase() !== "none") return true;
  if (pName.length > 0 && pName.toLowerCase() !== "none") return true;

  // 2. Dynamic association with any umbrella festival in allEvents
  if (Array.isArray(allEvents) && allEvents.length > 0) {
    const eId = (event.id || "").toLowerCase().trim();
    const eSlug = (event.slug || "").toLowerCase().trim();
    const eName = (event.name || "").toLowerCase().trim();

    for (const parent of allEvents) {
      if (!parent.isParentFest || parent.id === event.id || parent.slug === event.slug) continue;
      const parentId = (parent.id || "").toLowerCase().trim();
      const parentSlug = (parent.slug || "").toLowerCase().trim();
      const parentName = (parent.name || "").toLowerCase().trim();

      // Check if event refers to this umbrella event
      if (
        (pId && (pId.toLowerCase() === parentId || pId.toLowerCase() === parentSlug)) ||
        (pSlug && (pSlug.toLowerCase() === parentSlug || pSlug.toLowerCase() === parentId)) ||
        (pName && pName.toLowerCase() === parentName)
      ) {
        return true;
      }

      // Check if umbrella parent event has subEvents or competitions referencing this event
      const subList = (parent as any).subEvents || (parent as any).competitions || (parent as any).subEventIds;
      if (Array.isArray(subList)) {
        const found = subList.some((sub: any) => {
          if (typeof sub === "string") {
            const clean = sub.toLowerCase().trim();
            return clean === eId || clean === eSlug || (eName && clean === eName);
          }
          if (sub && typeof sub === "object") {
            const sId = (sub.id || "").toLowerCase().trim();
            const sSlug = (sub.slug || "").toLowerCase().trim();
            const sName = (sub.name || "").toLowerCase().trim();
            return (sId && sId === eId) || (sSlug && sSlug === eSlug) || (sName && sName === eName);
          }
          return false;
        });
        if (found) return true;
      }
    }
  }

  return false;
}

export function getMainCalendarEvents(
  eventsList: EventItem[],
  tenuresList: CouncilTenure[]
): {
  events: EventItem[];
  isShowingOlderEvents: boolean;
  currentTenureCompletedCount: number;
  currentTenurePublishedCount: number;
} {
  const validEvents = sanitizeEventsList(Array.isArray(eventsList) ? eventsList : []);
  const validTenures = Array.isArray(tenuresList) ? tenuresList.filter((t) => !t.isDraft) : [];

  if (validTenures.length === 0) {
    const standaloneEvents = validEvents.filter(
      (e) =>
        Boolean(e?.name && typeof e.name === "string" && e.name.trim().length > 0) &&
        e.isLive !== false &&
        e.status !== "draft" &&
        !isSubEvent(e, validEvents)
    );
    const currentCompleted = standaloneEvents.filter(
      (e) => getEventEffectiveStatus(e) === "Completed"
    );
    return {
      events: standaloneEvents,
      isShowingOlderEvents: false,
      currentTenureCompletedCount: currentCompleted.length,
      currentTenurePublishedCount: standaloneEvents.length,
    };
  }

  const currentTenure = validTenures.find((t) => t.isCurrent) || validTenures[0];
  const archivedTenures = validTenures.filter((t) => !t.isCurrent && (t.status === "archived" || !t.isDraft));

  // Determine which events belong to current tenure vs older tenures based on TENURE ACTIVE DATE
  // Standalone and umbrella events only: Sub-events are strictly excluded from top-level calendar!
  const currentTenureEvents: EventItem[] = [];
  const olderEventsFromStore: EventItem[] = [];

  for (const evt of validEvents) {
    // If it is a sub-event of an umbrella festival, it must NEVER appear on the main calendar
    if (isSubEvent(evt, validEvents)) {
      continue;
    }

    const resolvedTenure = resolveTenureForEvent(evt, validTenures);
    const isForCurrent = resolvedTenure ? resolvedTenure.id === currentTenure.id : true;

    if (isForCurrent) {
      currentTenureEvents.push({
        ...evt,
        tenureId: currentTenure.id,
        tenureLabel: currentTenure.label,
      });
    } else {
      olderEventsFromStore.push({
        ...evt,
        tenureId: resolvedTenure ? resolvedTenure.id : evt.tenureId,
        tenureLabel: resolvedTenure ? resolvedTenure.label : evt.tenureLabel,
      });
    }
  }

  // Count published (top-level, live, non-cancelled) events in current tenure
  const currentTenurePublished = currentTenureEvents.filter(
    (e) =>
      Boolean(e?.name && typeof e.name === "string" && e.name.trim().length > 0) &&
      e.isLive !== false &&
      e.status !== "draft" &&
      !e.isCancelled &&
      e.status !== "Cancelled" &&
      !isSubEvent(e, validEvents)
  );
  const currentTenurePublishedCount = currentTenurePublished.length;

  // Count completed events in current tenure (top-level, live, non-cancelled)
  const currentTenureCompleted = currentTenurePublished.filter(
    (e) => getEventEffectiveStatus(e) === "Completed"
  );
  const currentTenureCompletedCount = currentTenureCompleted.length;

  // Invariant: If current tenure has published at least 3 events (upcoming, active, or completed),
  // strictly exclude older tenure events from the main calendar.
  // Only include older events if the current tenure has fewer than 3 published events so that
  // a newly activated council does not look completely empty.
  const shouldIncludeOlderEvents = currentTenurePublishedCount < 3;

  if (!shouldIncludeOlderEvents) {
    return {
      events: sortEventsByDate(currentTenureEvents),
      isShowingOlderEvents: false,
      currentTenureCompletedCount,
      currentTenurePublishedCount,
    };
  }

  // Gather older events: LIVE store events ALWAYS take precedence over frozen archive snapshots!
  const olderEventsMap = new Map<string, EventItem>();

  // 1. From live events store / validEvents (Authoritative)
  for (const evt of olderEventsFromStore) {
    if (!isSubEvent(evt, validEvents)) {
      const key = evt.id || evt.slug;
      if (key) {
        olderEventsMap.set(key, evt);
      }
    }
  }

  // 2. From archived tenures snapshots (fallback only for events not already in live store)
  for (const at of archivedTenures) {
    if (Array.isArray(at.events)) {
      for (const rawEvt of at.events) {
        if (rawEvt && (rawEvt.id || rawEvt.slug)) {
          const sanitized = sanitizeEventItem(rawEvt);
          const key = sanitized.id || sanitized.slug;
          // Check if live store has updated this event
          const liveVersion = validEvents.find((e) => (e.id && e.id === sanitized.id) || (e.slug && e.slug === sanitized.slug));
          const effectiveEvent = liveVersion || sanitized;
          if (!isSubEvent(effectiveEvent, validEvents)) {
            if (key && !olderEventsMap.has(key)) {
              olderEventsMap.set(key, {
                ...sanitized,
                tenureLabel: sanitized.tenureLabel || at.label,
                tenureId: sanitized.tenureId || at.id,
              });
            }
          }
        }
      }
    }
  }

  // 3. Fallback: Also check stored events if olderEventsMap is still empty
  if (olderEventsMap.size === 0 && typeof window !== "undefined") {
    try {
      const stored = getStoredEvents();
      for (const evt of stored) {
        if (!isSubEvent(evt, stored)) {
          const resolved = resolveTenureForEvent(evt, validTenures);
          if (resolved && resolved.id !== currentTenure.id) {
            const key = evt.id || evt.slug;
            if (key && !olderEventsMap.has(key)) {
              olderEventsMap.set(key, {
                ...evt,
                tenureLabel: resolved.label,
                tenureId: resolved.id,
              });
            }
          }
        }
      }
    } catch {}
  }

  // Deduplicate: current tenure events always take priority over older events
  const currentKeys = new Set(currentTenureEvents.map((e) => e.id || e.slug));
  const olderEventsToInclude = Array.from(olderEventsMap.values()).filter(
    (e) => !currentKeys.has(e.id || e.slug) && !isSubEvent(e, validEvents)
  );

  const combined = [...currentTenureEvents, ...olderEventsToInclude];
  return {
    events: sortEventsByDate(combined),
    isShowingOlderEvents: olderEventsToInclude.length > 0,
    currentTenureCompletedCount,
    currentTenurePublishedCount,
  };
}

let inMemoryEvents: EventItem[] | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === EVENTS_STORAGE_KEY && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        if (Array.isArray(parsed)) {
          inMemoryEvents = sanitizeEventsList(parsed);
        }
      } catch {}
    }
  });

  window.addEventListener("src_events_updated", (e: any) => {
    if (e?.detail && Array.isArray(e.detail)) {
      inMemoryEvents = e.detail;
    }
  });
}

function safeWriteEventsToLocalStorage(events: EventItem[]): void {
  if (typeof window === "undefined") return;
  try {
    safeStorageSet(EVENTS_STORAGE_KEY, events);
  } catch (quotaErr) {
    console.warn("localStorage quota exceeded for events, reclaiming cache space:", quotaErr);
    try {
      // Reclaim space by pruning stale/obsolete temporary and backup items from localStorage
      const pruneKeys = ["src_events_backup", "src_events_draft", "src_temp_uploads", "src_debug_logs"];
      pruneKeys.forEach((k) => {
        try { localStorage.removeItem(k); } catch {}
      });
      // Attempt write again with full event fidelity
      safeStorageSet(EVENTS_STORAGE_KEY, events);
    } catch (secondErr) {
      // Directive #4 (No Silent Data Stripping): NEVER overwrite images with empty strings ("").
      // In-memory events and individual Firestore documents (/events/{id}) remain the authoritative source of truth.
      console.warn("Could not save full events to localStorage; in-memory store remains fully hydrated with all images:", secondErr);
    }
  }
}

/**
 * Retrieve current events list from in-memory cache or local storage
 */
export function getStoredEvents(): EventItem[] {
  if (typeof window === "undefined") return [];
  if (inMemoryEvents !== null && inMemoryEvents.length > 0) {
    return inMemoryEvents;
  }
  try {
    const stored = localStorage.getItem(EVENTS_STORAGE_KEY);
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        const sanitized = sanitizeEventsList(parsed);
        // If stale or ghost entries were stripped, write back the cleaned list
        if (sanitized.length !== parsed.length) {
          safeWriteEventsToLocalStorage(sanitized);
        }
        inMemoryEvents = sanitized;
        return sanitized;
      }
    }
  } catch (e) {
    console.warn("Could not read events from storage", e);
  }
  return inMemoryEvents || [];
}

/**
 * Save an individual event directly to its own document (1 Event = 1 Document)
 */
export async function saveStoredEvent(event: EventItem): Promise<void> {
  if (typeof window === "undefined") return;
  const docId = getEventDocId(event);
  const sanitized = sanitizeEventItem(event);
  markLocalWrite(docId);
  markLocalWrite("events");

  const current = getStoredEvents();
  const idx = current.findIndex((e) => e.id === sanitized.id || e.slug === sanitized.slug);
  const updated = idx >= 0 ? current.map((e, i) => (i === idx ? sanitized : e)) : [sanitized, ...current];
  const sorted = sanitizeEventsList(updated);
  inMemoryEvents = sorted;
  safeWriteEventsToLocalStorage(sorted);
  window.dispatchEvent(new CustomEvent("src_events_updated", { detail: sorted }));

  let cloudWriteError: any = null;
  try {
    await saveEventToFirestore(sanitized);
    if (sanitized.tenureId) {
      await upsertDocInDeltaBucket(`events:tenure:${sanitized.tenureId}`, { ...sanitized, id: docId });
    }
    await invalidatePublicCatalogOnServer("events");
  } catch (err) {
    console.warn(`Firestore direct write failed for event [${docId}], enqueuing:`, err);
    cloudWriteError = err;
    enqueueCloudWrite(`event_${docId}`, sanitized, `Event: ${sanitized.name}`);
  }

  if (cloudWriteError) {
    const errMsg = cloudWriteError?.message || String(cloudWriteError);
    if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
      throw new Error("Admin session expired. Please refresh the page and sign in again.");
    }
    throw cloudWriteError;
  }
}

/**
 * Persist events list where each event is stored in its own Firestore document (1 Event = 1 Document)
 */
export async function saveStoredEvents(events: EventItem[]): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const sanitized = cleanUndefined(sanitizeEventsList(events));
    const previous = getStoredEvents();
    inMemoryEvents = sanitized;
    markLocalWrite("events");

    // LocalStorage stores the fully hydrated events with full resolution images for 0ms reads
    safeWriteEventsToLocalStorage(sanitized);
    window.dispatchEvent(new CustomEvent("src_events_updated", { detail: sanitized }));

    // Detect deleted events: present in previous but missing in current
    const currentDocIds = new Set(sanitized.map((e) => getEventDocId(e)));
    const deletedEvents = previous.filter((p) => !currentDocIds.has(getEventDocId(p)));

    // Detect changed vs unchanged events for ultra-fast delta writes (<300ms save time)
    const previousMap = new Map(previous.map((p) => [getEventDocId(p), p]));
    const changedEvents = sanitized.filter((curr) => {
      const prev = previousMap.get(getEventDocId(curr));
      if (!prev) return true; // new event
      return JSON.stringify(curr) !== JSON.stringify(prev);
    });

    // 1 Event = 1 Document: Parallel writes ONLY to documents that actually changed or are new
    const writePromises = changedEvents.map(async (e) => {
      const docId = getEventDocId(e);
      markLocalWrite(docId);
      try {
        await saveEventToFirestore(e);
        if (e.tenureId) {
          await upsertDocInDeltaBucket(`events:tenure:${e.tenureId}`, { ...e, id: docId });
        }
      } catch (err) {
        console.warn(`Firestore write for event [${docId}] failed, enqueuing:`, err);
        enqueueCloudWrite(`event_${docId}`, e, `Event: ${e.name}`);
        throw err;
      }
    });

    // Parallel deletes for removed events
    const deletePromises = deletedEvents.map(async (d) => {
      const docId = getEventDocId(d);
      await deleteEventFromFirestore(docId);
      if (d.tenureId) {
        await upsertDocInDeltaBucket(`events:tenure:${d.tenureId}`, { ...d, id: docId }, { remove: true });
      }
    });

    const writeResults = await Promise.allSettled(writePromises);
    await Promise.allSettled(deletePromises);

    if (changedEvents.length > 0 || deletedEvents.length > 0) {
      await invalidatePublicCatalogOnServer("events");
    }

    const firstRejected = writeResults.find((r) => r.status === "rejected");
    if (firstRejected && firstRejected.status === "rejected") {
      const err = firstRejected.reason;
      const errMsg = err?.message || String(err);
      if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
        throw new Error("Admin session expired. Please refresh the page and sign in again.");
      }
      throw err;
    }
  } catch (e) {
    console.error("Could not save events to storage", e);
    throw e;
  }
}

let lastSyncEventsTime = 0;
let inFlightSyncEventsPromise: Promise<EventItem[]> | null = null;

/**
 * Fetch and sync all individual event documents from Firestore (1 Event = 1 Document).
 * Deduplicates in-flight parallel calls and throttles redundant back-to-back network fetches.
 */
export async function syncEventsFromFirestore(): Promise<EventItem[]> {
  try {
    const requestTime = Date.now();
    if (hasPendingWritesFor("events") || getLastLocalWriteTime("events") >= requestTime) {
      return getStoredEvents();
    }

    // Reuse in-flight promise if multiple components trigger sync simultaneously
    if (inFlightSyncEventsPromise) {
      return inFlightSyncEventsPromise;
    }

    // Throttle: If synced within the last 60 seconds in this session and we have stored events, return cached data
    if (Date.now() - lastSyncEventsTime < 60000 || isSessionSyncFresh("events", 60_000)) {
      const stored = getStoredEvents();
      if (stored.length > 0) return stored;
    }

    inFlightSyncEventsPromise = (async () => {
      try {
        const remote = await getAllEventsFromFirestore();
        lastSyncEventsTime = Date.now();
        markSessionSynced("events");

        // Verify no local writes occurred while waiting for network response
        if (hasPendingWritesFor("events") || getLastLocalWriteTime("events") >= requestTime) {
          return getStoredEvents();
        }
        if (remote !== null && Array.isArray(remote)) {
          const current = getStoredEvents();
          // If remote is empty but local has items, only preserve local data if a write was recent.
          if (remote.length === 0 && current.length > 0) {
            const hasRecentLocalWrite = getLastLocalWriteTime("events") > 0 &&
              (Date.now() - getLastLocalWriteTime("events") < 30000);
            if (hasRecentLocalWrite) {
              return current;
            }
          }
          // Remote Firestore state is strictly authoritative for items & deletions (Directive #9)
          const rawMerged = reconcileArrayDatasets(current, remote);
          const sanitized = sanitizeEventsList(rawMerged);
          inMemoryEvents = sanitized;
          if (typeof window !== "undefined") {
            safeWriteEventsToLocalStorage(sanitized);
            window.dispatchEvent(new CustomEvent("src_events_updated", { detail: sanitized }));
          }
          return sanitized;
        }
      } catch (e) {
        console.warn("Could not sync events from Firestore", e);
      } finally {
        inFlightSyncEventsPromise = null;
      }
      return getStoredEvents();
    })();

    return inFlightSyncEventsPromise;
  } catch (e) {
    console.warn("Could not sync events from Firestore", e);
  }
  return getStoredEvents();
}

/**
 * Subscribe to real-time events changes from Firestore across all devices.
 * The subscription is tombstone-aware: if an event is deleted (tombstoned in Firestore),
 * the remote list is authoritative and the deletion is immediately reflected on all tabs.
 */
export function subscribeToEvents(callback: (events: EventItem[]) => void): () => void {
  return subscribeToEventsFromFirestore((remote) => {
    if (remote !== null && Array.isArray(remote)) {
      // Only skip if an admin save is actively in-flight (pending queue not yet flushed to Firestore).
      // Do NOT use isLocalWriteRecent here — that 15s window blocks the public /events page from
      // updating after any admin change, causing stale-data on first load (visible → refresh required).
      if (hasPendingWritesFor("events")) return;

      const current = getStoredEvents();

      // Guard: If remote is empty [] but local has items, do not destructively wipe local items
      // on initial snapshot transitions (e.g. Firestore offline, cache-first snapshot).
      // EXCEPTION: If the last local write timestamp has been cleared by markLocalDelete,
      // it means the admin intentionally deleted all events — let the empty remote state apply.
      if (remote.length === 0 && current.length > 0) {
        const hasRecentLocalWrite = getLastLocalWriteTime("events") > 0 &&
          (Date.now() - getLastLocalWriteTime("events") < 30000);
        if (hasRecentLocalWrite) return;
        // No recent local write timestamp means the delete path cleared it — allow the empty state.
        // Fall through to apply the authoritative empty remote list.
      }

      // Remote Firestore state is strictly authoritative (Directive #9)
      const rawMerged = reconcileArrayDatasets(current, remote);
      const sanitized = sanitizeEventsList(rawMerged);
      inMemoryEvents = sanitized;
      if (typeof window !== "undefined") {
        safeWriteEventsToLocalStorage(sanitized);
        window.dispatchEvent(new CustomEvent("src_events_updated", { detail: sanitized }));
      }
      callback(sanitized);
    }
  });
}

function isCurrentActiveTenureId(tenureId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = localStorage.getItem("src_council_tenures");
    if (!raw) return true;
    const tenures = JSON.parse(raw);
    if (!Array.isArray(tenures) || tenures.length === 0) return true;
    const current = tenures.find((t: any) => t?.isCurrent) || tenures.find((t: any) => t?.status === "active") || tenures[0];
    return !current?.id || current.id === tenureId;
  } catch {
    return true;
  }
}

export function subscribeToTenureEvents(
  tenureId: string,
  callback: (events: EventItem[]) => void
): () => void {
  if (!tenureId || tenureId === "all") {
    return subscribeToEvents(callback);
  }
  return subscribeToTenureEventsFromFirestore(tenureId, (remote) => {
    if (remote !== null && Array.isArray(remote)) {
      const sanitized = sanitizeEventsList(remote);
      if (isCurrentActiveTenureId(tenureId)) {
        inMemoryEvents = sanitized;
        if (typeof window !== "undefined") {
          safeWriteEventsToLocalStorage(sanitized);
        }
      }
      callback(sanitized);
    }
  });
}

/**
 * Delete a specific event permanently — from localStorage, in-memory cache, pending queue,
 * and all Firestore locations — and record a tombstone so it can NEVER be resurrected.
 */
export function deleteStoredEvent(idOrSlug: string, slug?: string, name?: string): EventItem[] {
  const current = getStoredEvents();

  // Find the full event record so we have all three identifiers (id, slug, name)
  const target = current.find((e) => e.id === idOrSlug || e.slug === idOrSlug);
  const resolvedId = target?.id || idOrSlug;
  const resolvedSlug = slug || target?.slug || idOrSlug;
  const resolvedName = name || target?.name || "";

  // 1. Remove from in-memory cache and localStorage immediately
  const updated = current.filter(
    (e) => e.id !== resolvedId && e.id !== resolvedSlug && e.slug !== resolvedSlug && e.slug !== resolvedId
  );
  inMemoryEvents = updated;
  safeWriteEventsToLocalStorage(updated);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("src_events_updated", { detail: updated }));
  }

  // 2. Clear the local write timestamp so the real-time subscription is NOT blocked
  // by the "recent write" guard after a delete. This allows the Firestore subscription
  // to immediately accept the authoritative remote state (which won't have this event).
  markLocalDelete("events");

  // 3. Purge any pending queue writes for this event so they can never re-create it
  const purgeKeys = [
    resolvedId,
    resolvedSlug,
    `event_${resolvedId}`,
    `event_${resolvedSlug}`,
  ].filter(Boolean);
  purgePendingQueueFor(purgeKeys);

  // 3. Permanently delete from Firestore (all locations) and record tombstone
  deleteEventPermanentlyFromFirestore(resolvedId, resolvedSlug, resolvedName).catch((err) =>
    console.warn(`Permanent delete failed for event [${resolvedId}]:`, err)
  );

  return updated;
}

/**
 * Reset events storage to empty
 */
export function resetStoredEvents(): EventItem[] {
  const defaults: EventItem[] = [];
  saveStoredEvents(defaults);
  return defaults;
}
