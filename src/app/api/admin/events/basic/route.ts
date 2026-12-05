export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerSession } from "@/lib/rbac/authorization";
import { checkRateLimit } from "@/lib/firebase/authServer";
import { isEntityOwnedByClub, normalizeBtId } from "@/lib/rbac/scopeValidation";
import { isValidFirestoreId } from "@/lib/payments";
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  updateDoc,
  where,
} from "@/lib/firebase/serverDb";

const ALLOWED_EVENT_STATUSES = new Set([
  "Registration Open",
  "Registration Closed",
  "Upcoming",
  "Coming Soon",
  "Dates Coming Soon (Open)",
  "Completed",
  "Cancelled",
  "draft",
]);

function formatReadableDateIST(isoDate: string): string {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d, 6, 30, 0));
  return dt.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function format12HourTime(hhmm: string): string {
  if (!hhmm || !hhmm.includes(":")) return hhmm;
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export async function PATCH(req: NextRequest) {
  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rate = checkRateLimit(`mobile_event_basic:${clientIp}`, 30, 60_000);
  if (!rate.allowed) {
    return NextResponse.json({ success: false, error: "Too many requests." }, { status: 429 });
  }

  const session = await verifyCallerSession(req);
  if (!session.ok) {
    return NextResponse.json({ success: false, error: session.error }, { status: session.status });
  }

  const { caller } = session;
  const hasEventCap =
    caller.isAdmin ||
    (caller.resolved.active &&
      (caller.resolved.capabilities.has("all") || caller.resolved.capabilities.has("events_manage")));

  if (!hasEventCap) {
    return NextResponse.json(
      { success: false, error: "Insufficient permissions to edit events." },
      { status: 403 }
    );
  }

  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return NextResponse.json({ success: false, error: "Database unavailable." }, { status: 503 });
  }
  const firestoreDb = db;

  try {
    const body = await req.json();
    const eventId = String(body?.eventId || "").trim();
    const updates = body?.updates || {};

    if (!eventId || !isValidFirestoreId(eventId)) {
      return NextResponse.json({ success: false, error: "Invalid eventId." }, { status: 400 });
    }

    const eventRef = doc(firestoreDb, "events", eventId);
    const eventSnap = await getDoc(eventRef);
    if (!eventSnap.exists()) {
      return NextResponse.json({ success: false, error: "Event not found." }, { status: 404 });
    }

    const existing = eventSnap.data() as Record<string, any>;

    // Enforce club/event scope for non-global admins
    if (!caller.isAdmin) {
      const callerBt = normalizeBtId(caller.accessControl?.btId || "");
      const isClubMatch =
        caller.resolved.primaryRole === "CLUB_OWNER" &&
        isEntityOwnedByClub(existing as any, {
          ...caller.accessControl,
          clubIds: caller.accessControl?.clubIds,
          clubSlugs: caller.accessControl?.clubSlugs,
          clubNames: caller.accessControl?.clubNames,
        });
      const isCoordMatch =
        callerBt &&
        Array.isArray(existing.eventAccessBtIds) &&
        existing.eventAccessBtIds.some((id: string) => normalizeBtId(id) === callerBt);

      if (!isClubMatch && !isCoordMatch) {
        return NextResponse.json(
          { success: false, error: "You are not authorized to edit this event." },
          { status: 403 }
        );
      }
    }

    // Validate only the 10 allowed basic fields
    const rawDate = typeof updates.rawDate === "string" ? updates.rawDate.trim() : existing.rawDate || "";
    const startTime = typeof updates.startTime === "string" ? updates.startTime.trim() : "";
    const endTime = typeof updates.endTime === "string" ? updates.endTime.trim() : "";
    const venue = typeof updates.venue === "string" ? updates.venue.trim() : existing.venue || "";
    let nextStatus = typeof updates.status === "string" ? updates.status.trim() : existing.status;

    if (!venue) {
      return NextResponse.json({ success: false, error: "Venue cannot be empty." }, { status: 400 });
    }
    if (!ALLOWED_EVENT_STATUSES.has(nextStatus)) {
      return NextResponse.json({ success: false, error: "Invalid event status." }, { status: 400 });
    }

    // Registration open/close validation
    const regStartDate =
      typeof updates.registrationStartDate === "string"
        ? updates.registrationStartDate.trim()
        : existing.registrationStartDate || "";
    const regStartTime =
      typeof updates.registrationStartTime === "string"
        ? updates.registrationStartTime.trim()
        : existing.registrationStartTime || "00:00";
    const regDeadline =
      typeof updates.registrationDeadline === "string"
        ? updates.registrationDeadline.trim()
        : existing.registrationDeadline || "";
    const regCloseTime =
      typeof updates.registrationCloseTime === "string"
        ? updates.registrationCloseTime.trim()
        : existing.registrationCloseTime || "23:59";

    if (regStartDate && regDeadline && /^\d{4}-\d{2}-\d{2}$/.test(regStartDate) && /^\d{4}-\d{2}-\d{2}$/.test(regDeadline)) {
      const startIso = `${regStartDate}T${regStartTime || "00:00"}:00+05:30`;
      const endIso = `${regDeadline}T${regCloseTime || "23:59"}:00+05:30`;
      if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
        return NextResponse.json(
          { success: false, error: "Registration closing date/time must be after opening date/time." },
          { status: 400 }
        );
      }
    }

    // WhatsApp link validation & SRC Forms (customQuestions) sync
    const whatsappGroupUrl =
      typeof updates.whatsappGroupUrl === "string"
        ? updates.whatsappGroupUrl.trim()
        : undefined;
    if (whatsappGroupUrl) {
      try {
        const parsed = new URL(whatsappGroupUrl);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          throw new Error("Invalid protocol");
        }
      } catch {
        return NextResponse.json(
          { success: false, error: "WhatsApp Group Link must be a valid URL (https://...)." },
          { status: 400 }
        );
      }
    }

    const existingCustomQuestions: any[] = Array.isArray(existing.customQuestions)
      ? [...existing.customQuestions]
      : [];
    let nextCustomQuestions = existingCustomQuestions;

    if (whatsappGroupUrl !== undefined) {
      const waIdx = existingCustomQuestions.findIndex((q) => q?.type === "whatsapp_link");
      if (whatsappGroupUrl) {
        if (waIdx >= 0) {
          nextCustomQuestions = existingCustomQuestions.map((q, idx) =>
            idx === waIdx ? { ...q, waGroupUrl: whatsappGroupUrl } : q
          );
        } else {
          nextCustomQuestions = [
            ...existingCustomQuestions,
            {
              id: `wa-${Date.now()}`,
              type: "whatsapp_link",
              question: "Join Our WhatsApp Group",
              waGroupUrl: whatsappGroupUrl,
              waGroupName: existing.name || "",
            },
          ];
        }
      } else {
        // Remove whatsapp_link block from customQuestions when cleared
        nextCustomQuestions = existingCustomQuestions.filter((q) => q?.type !== "whatsapp_link");
      }
    }

    // Target audience validation
    const targetAudience =
      updates.targetAudience === "jdcoem_only" || updates.targetAudience === "inter_college"
        ? updates.targetAudience
        : existing.targetAudience || "inter_college";

    // Response limit (maxRegistrations) & server-side capacity check
    let maxRegistrations: number | null =
      updates.maxRegistrations === null || updates.maxRegistrations === "" || updates.maxRegistrations === 0
        ? null
        : Number(updates.maxRegistrations);

    if (maxRegistrations !== null && (Number.isNaN(maxRegistrations) || maxRegistrations < 1)) {
      return NextResponse.json(
        { success: false, error: "Response limit must be a positive number or disabled." },
        { status: 400 }
      );
    }
    if (maxRegistrations !== null) {
      maxRegistrations = Math.floor(maxRegistrations);
    }

    // Count active non-cancelled, non-test registrations
    const eventSlug = String(existing.slug || "").trim();
    const [bySlugSnap, byIdSnap] = await Promise.all([
      eventSlug
        ? getDocs(query(collection(firestoreDb, "registrations"), where("eventSlug", "==", eventSlug)))
        : Promise.resolve(null),
      getDocs(query(collection(firestoreDb, "registrations"), where("eventId", "==", eventId))),
    ]);

    const seen = new Set<string>();
    let activeCount = 0;
    for (const snap of [bySlugSnap, byIdSnap]) {
      if (!snap) continue;
      for (const d of snap.docs) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        const r = d.data();
        if (!r) continue;
        if (r.status === "CANCELLED" || r.paymentStatus === "FAILED") continue;
        const idStr = String(r.id || d.id).toLowerCase();
        if (idStr.startsWith("hub-") || r.isTestPass || idStr.includes("test-pass")) continue;
        activeCount += 1;
      }
    }

    if (maxRegistrations !== null && activeCount >= maxRegistrations) {
      if (existing.status === "Registration Closed" && nextStatus === "Registration Open") {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot reopen registration: active count (${activeCount}) already meets or exceeds limit (${maxRegistrations}).`,
          },
          { status: 409 }
        );
      }
      if (nextStatus === "Registration Open" || nextStatus === "Dates Coming Soon (Open)") {
        nextStatus = "Registration Closed";
      }
    }

    // Build formatted time string in IST
    let formattedTime = existing.time || "10:00 AM IST";
    if (startTime && endTime) {
      formattedTime = `${format12HourTime(startTime)} – ${format12HourTime(endTime)} IST`;
    } else if (startTime) {
      formattedTime = `${format12HourTime(startTime)} IST`;
    }

    const formattedDate = rawDate ? formatReadableDateIST(rawDate) : existing.date || "TBD";

    const isNoReg = Boolean(existing.noRegistrationRequired);

    const patchPayload: Record<string, any> = {
      rawDate: rawDate || existing.rawDate || "",
      date: formattedDate,
      time: formattedTime,
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
      venue,
      status: nextStatus,
      isLive: nextStatus === "draft" ? false : true,
      ...(isNoReg
        ? {}
        : {
            maxRegistrations: maxRegistrations ?? null,
            registrationStartDate: regStartDate || "",
            registrationStartTime: regStartTime || "",
            registrationDeadline:
              regDeadline && /^\d{4}-\d{2}-\d{2}$/.test(regDeadline)
                ? formatReadableDateIST(regDeadline)
                : regDeadline || "",
            rawRegistrationDeadline:
              regDeadline && /^\d{4}-\d{2}-\d{2}$/.test(regDeadline)
                ? regDeadline
                : existing.rawRegistrationDeadline || "",
            registrationCloseTime: regCloseTime || "",
          }),
      targetAudience,
      isInterCollege: targetAudience === "inter_college",
      ...(whatsappGroupUrl !== undefined
        ? {
            whatsappGroupUrl: whatsappGroupUrl || "",
            customQuestions: nextCustomQuestions,
          }
        : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: caller.email || caller.uid,
    };

    await updateDoc(eventRef, patchPayload);

    return NextResponse.json({
      success: true,
      event: { id: eventId, ...existing, ...patchPayload },
      activeCount,
    });
  } catch (err: any) {
    console.error("Mobile basic event update error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update event." },
      { status: 500 }
    );
  }
}
