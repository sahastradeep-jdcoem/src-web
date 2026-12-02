import { NextRequest, NextResponse } from "next/server";
import { getRegistrationById, checkInStudentPass, getEventFromFirestore } from "@/lib/firebase/firestore";
import { hasEventGateCheckInAccess } from "@/lib/eventsStore";
import { getAdminDb } from "@/lib/firebase/admin";
import { verifyCallerSession } from "@/lib/rbac/authorization";
import { isEntityOwnedByClub } from "@/lib/rbac/scopeValidation";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const cleanId = decodeURIComponent(id || "").trim();

    if (!cleanId) {
      return NextResponse.json(
        { success: false, error: "Missing pass ID" },
        { status: 400 }
      );
    }

    const record = await getRegistrationById(cleanId);
    if (!record) {
      return NextResponse.json(
        { success: false, error: "Delegate pass not found or invalid" },
        { status: 404 }
      );
    }

    // Mask sensitive PII for public gate verification display
    const rawPhone = String(record.phone || "").replace(/\D/g, "");
    const maskedPhone = rawPhone.length >= 4 
      ? `+91 ••••• ••${rawPhone.slice(-4)}` 
      : "Contact on file";

    const rawEmail = String(record.email || "");
    let maskedEmail = "Verified Student";
    if (rawEmail.includes("@")) {
      const [local, domain] = rawEmail.split("@");
      const maskedLocal = local.length > 2 ? `${local.slice(0, 2)}••••` : "••••";
      maskedEmail = `${maskedLocal}@${domain}`;
    }

    const rawPaymentId = String(record.paymentId || "");
    const maskedPaymentId = rawPaymentId && rawPaymentId !== "N/A"
      ? (rawPaymentId.length > 6 ? `••••••••${rawPaymentId.slice(-4)}` : rawPaymentId)
      : null;

    const reg = record as any;
    const sanitizedRecord = {
      id: record.id,
      registrationId: reg.registrationId || record.id,
      ticketCode: record.ticketCode,
      status: record.status,
      paymentStatus: record.paymentStatus,
      amountPaid: record.amountPaid || 0,
      participantName: record.participantName || record.leaderName || "Delegate",
      leaderName: record.leaderName || record.participantName || "Delegate",
      department: record.department,
      year: record.year,
      collegeName: reg.collegeName || "JDCOEM Nagpur",
      college: reg.college,
      city: reg.city,
      btId: record.btId,
      customBranch: reg.customBranch,
      teamType: record.teamType || "Individual",
      teamSize: record.teamSize || 1,
      teamName: record.teamName,
      teamMembers: record.teamMembers,
      eventId: record.eventId,
      eventName: record.eventName || record.eventTitle || "Official Event",
      eventTitle: record.eventTitle || record.eventName || "Official Event",
      eventSlug: record.eventSlug,
      registeredAt: record.registeredAt,
      paidAt: record.paidAt,
      cancellationReason: record.cancellationReason,
      cancelledAt: record.cancelledAt,
      refundStatus: record.refundStatus,
      refundAmount: record.refundAmount,
      refundId: record.refundId,
      qrPayload: record.qrPayload,
      phone: maskedPhone,
      email: maskedEmail,
      paymentId: maskedPaymentId,
    };

    return NextResponse.json({
      success: true,
      record: sanitizedRecord,
    });
  } catch (error: any) {
    console.error("Pass verification API error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to verify delegate pass" },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await verifyCallerSession(req);
    if (!session.ok) {
      return NextResponse.json(
        { success: false, error: session.error || "Authentication required for gate check-in." },
        { status: session.status }
      );
    }
    const { caller } = session;

    const { id } = await context.params;
    const cleanId = decodeURIComponent(id || "").trim();

    if (!cleanId) {
      return NextResponse.json(
        { success: false, error: "Missing pass ID" },
        { status: 400 }
      );
    }

    const adminDb = getAdminDb();

    // Fetch registration using Admin SDK when available (falls back to client reader)
    let record: any = null;
    if (adminDb) {
      const snap = await adminDb.collection("registrations").doc(cleanId).get();
      if (snap.exists) {
        record = { id: snap.id, ...snap.data() };
      } else {
        const sSnap = await adminDb.collection("student_registrations").doc(cleanId).get();
        if (sSnap.exists) record = { id: sSnap.id, ...sSnap.data() };
      }
    }
    if (!record) {
      record = await getRegistrationById(cleanId);
    }

    if (!record) {
      return NextResponse.json(
        { success: false, error: "Delegate pass not found or invalid" },
        { status: 404 }
      );
    }

    if (record.status === "CHECKED_IN") {
      return NextResponse.json({
        success: true,
        alreadyCheckedIn: true,
        message: "Attendance was already recorded for this delegate pass.",
      });
    }

    if (record.status === "CANCELLED") {
      return NextResponse.json(
        { success: false, error: "Accreditation denied: This pass was cancelled." },
        { status: 400 }
      );
    }

    if (
      record.paymentStatus === "PENDING" ||
      record.paymentStatus === "FAILED" ||
      record.paymentStatus === "REFUNDED" ||
      record.refundStatus === "PROCESSED"
    ) {
      return NextResponse.json(
        { success: false, error: `Accreditation denied: Pass payment status is ${record.refundStatus === "PROCESSED" ? "REFUNDED" : record.paymentStatus}.` },
        { status: 400 }
      );
    }

    // Resolve target event for scope & gatekeeper validation
    const eventIdOrSlug = record.eventId || record.eventSlug || "";
    let event: any = null;
    if (adminDb && eventIdOrSlug) {
      const evtSnap = await adminDb.collection("events").doc(eventIdOrSlug).get();
      if (evtSnap.exists) {
        event = { id: evtSnap.id, ...evtSnap.data() };
      }
    }
    if (!event && eventIdOrSlug) {
      event = await getEventFromFirestore(eventIdOrSlug);
    }

    // Resolve caller's verified BT ID from /users/{uid} (never trust client-supplied btId)
    let verifiedBtId = "";
    if (adminDb) {
      const uSnap = await adminDb.collection("users").doc(caller.uid).get();
      if (uSnap.exists) {
        verifiedBtId = String(uSnap.data()?.btId || "").trim().toUpperCase();
      }
    }

    let isAuthorized = caller.isAdmin;

    // Scoped RBAC check (Club Owner / Event Coordinator / Treasurer)
    if (!isAuthorized && caller.resolved.active) {
      if (caller.resolved.capabilities.has("all")) {
        isAuthorized = true;
      } else if (
        caller.resolved.capabilities.has("club_registrations") ||
        caller.resolved.capabilities.has("events_manage")
      ) {
        if (caller.resolved.accessLevel !== "CLUB_OWNER") {
          isAuthorized = true;
        } else if (
          event &&
          isEntityOwnedByClub(event, {
            uid: caller.uid,
            clubs: caller.resolved.clubs,
            clubIds: caller.resolved.clubIds,
            clubSlugs: caller.resolved.clubSlugs,
            clubNames: caller.resolved.clubNames,
            assignments: caller.resolved.assignments,
          })
        ) {
          isAuthorized = true;
        }
      }
    }

    // Gatekeeper check via /events/{eventId}.gateCheckInBtIds + 1-day auto-expiry
    if (!isAuthorized) {
      if (!verifiedBtId) {
        return NextResponse.json(
          { success: false, error: "Unauthorized: Verified BT ID on your profile is required for gatekeeper validation." },
          { status: 403 }
        );
      }
      if (!event) {
        return NextResponse.json(
          { success: false, error: "Could not verify event configuration for gate access." },
          { status: 403 }
        );
      }
      if (!hasEventGateCheckInAccess(event, verifiedBtId, false)) {
        return NextResponse.json(
          {
            success: false,
            error: `Unauthorized: BT ID ${verifiedBtId} is not assigned as gatekeeper for this event or temporary access ended 1 day after event completion.`,
          },
          { status: 403 }
        );
      }
      isAuthorized = true;
    }

    const nowIso = new Date().toISOString();
    let checkInDone = false;

    if (adminDb) {
      const updatePayload = {
        status: "CHECKED_IN",
        checkInTimestamp: nowIso,
        checkedInByUid: caller.uid,
        checkedInByEmail: caller.email || null,
        checkedInByBtId: verifiedBtId || null,
      };
      const regRef = adminDb.collection("registrations").doc(record.id);
      const regSnap = await regRef.get();
      if (regSnap.exists) {
        await regRef.update(updatePayload);
        checkInDone = true;
      }
      const sRef = adminDb.collection("student_registrations").doc(record.id);
      const sSnap = await sRef.get();
      if (sSnap.exists) {
        await sRef.update(updatePayload);
        checkInDone = true;
      }
    } else {
      checkInDone = await checkInStudentPass(record.id);
    }

    if (!checkInDone) {
      return NextResponse.json(
        { success: false, error: "Failed to update attendance state in database." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Delegate attendance successfully recorded at gate.",
      record: {
        ...record,
        status: "CHECKED_IN",
        checkInTimestamp: nowIso,
      },
    });
  } catch (error: any) {
    console.error("Pass check-in API error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error recording gate check-in" },
      { status: 500 }
    );
  }
}
