export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerSession } from "@/lib/rbac/authorization";
import { buildPassConfirmedEmail, sendGmailNotification } from "@/lib/email/gmailSender";
import { checkRateLimit } from "@/lib/firebase/authServer";
import { isEntityOwnedByClub, normalizeBtId } from "@/lib/rbac/scopeValidation";
import {
  isValidFirestoreId,
  isTerminalBlockedForPayment,
  logPaymentAuditEvent,
} from "@/lib/payments";
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  setDoc,
  where,
} from "@/lib/firebase/serverDb";

function getShortPositionLabelFromRole(role?: string | null, designation?: string | null): string {
  const raw = String(designation || "").trim();
  const lower = raw.toLowerCase();
  const r = String(role || "").trim().toUpperCase();

  if (lower.includes("technical affairs secretary") || lower === "tas") return "TAS";
  if (lower.includes("public relations officer") || lower === "pro") return "PRO";
  if (lower.includes("deputy protocol officer") || lower === "dpo") return "DPO";
  if (lower.includes("protocol officer") || lower === "po") return "PO";
  if (lower.includes("chief editor") || lower === "ce") return "CE";
  if ((lower.includes("cultural") && lower.includes("coordinator")) || lower === "cec") return "CEC";
  if ((lower.includes("discipline") && lower.includes("coordinator")) || lower === "dec") return "DEC";
  if (lower.includes("treasurer")) return "Treasurer";
  if (lower.includes("vice president") || lower === "vp") return "VP";
  if (lower.includes("president")) return "President";
  if (lower.includes("mentor")) return "Mentor";
  if (lower.includes("general secretary")) return "GS";
  if (lower.includes("secretary")) return "Secretary";

  if (r === "TREASURER") return "Treasurer";
  if (r === "PROTOCOL_OFFICER") return "PO";
  if (r === "PUBLIC_RELATIONS_OFFICER") return "PRO";
  if (r === "CHIEF_EDITOR") return "CE";
  return "Admin";
}

type ReviewAction = "APPROVE" | "REJECT" | "MARK_REVIEW";

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rate = checkRateLimit(`mobile_payment_review:${clientIp}`, 30, 60_000);
  if (!rate.allowed) {
    return NextResponse.json({ success: false, error: "Too many requests. Please wait." }, { status: 429 });
  }

  const session = await verifyCallerSession(req);
  if (!session.ok) {
    return NextResponse.json({ success: false, error: session.error }, { status: session.status });
  }

  const { caller } = session;
  const hasPaymentCap =
    caller.isAdmin ||
    (caller.resolved.active &&
      (caller.resolved.capabilities.has("all") || caller.resolved.capabilities.has("payments")));

  if (!hasPaymentCap) {
    return NextResponse.json(
      { success: false, error: "Insufficient permissions to review payments." },
      { status: 403 }
    );
  }

  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return NextResponse.json({ success: false, error: "Database unavailable." }, { status: 503 });
  }
  const firestoreDb = db;

  try {
    const body = await req.json();
    const regId = String(body?.registrationId || "").trim();
    const action = String(body?.action || "").toUpperCase() as ReviewAction;
    const inputUtr = String(body?.utr || "").trim();
    const reason = String(body?.reason || "").trim();

    if (!regId || !isValidFirestoreId(regId)) {
      return NextResponse.json({ success: false, error: "Invalid registrationId." }, { status: 400 });
    }
    if (!["APPROVE", "REJECT", "MARK_REVIEW"].includes(action)) {
      return NextResponse.json({ success: false, error: "Invalid review action." }, { status: 400 });
    }

    // Resolve registration document
    let regRef = doc(firestoreDb, "registrations", regId);
    let regSnap = await getDoc(regRef);
    if (!regSnap.exists()) {
      const qSnap = await getDocs(
        query(collection(firestoreDb, "registrations"), where("registrationId", "==", regId), limit(1))
      );
      if (!qSnap.empty) {
        regSnap = qSnap.docs[0];
        regRef = regSnap.ref;
      }
    }

    if (!regSnap.exists()) {
      return NextResponse.json({ success: false, error: "Registration record not found." }, { status: 404 });
    }

    const regData = regSnap.data() as Record<string, any>;

    // Enforce club/event scope for non-global admins
    if (!caller.isAdmin) {
      const evId = String(regData.eventId || "").trim();
      const evSlug = String(regData.eventSlug || "").trim();
      let eventData: Record<string, any> | null = null;

      if (evId) {
        const evSnap = await getDoc(doc(firestoreDb, "events", evId)).catch(() => null);
        if (evSnap?.exists()) eventData = evSnap.data();
      }
      if (!eventData && evSlug) {
        const evQuery = await getDocs(
          query(collection(firestoreDb, "events"), where("slug", "==", evSlug), limit(1))
        ).catch(() => null);
        if (evQuery && !evQuery.empty) eventData = evQuery.docs[0].data();
      }

      const callerBt = normalizeBtId(caller.accessControl?.btId || "");
      const isClubMatch =
        eventData &&
        caller.resolved.primaryRole === "CLUB_OWNER" &&
        isEntityOwnedByClub(eventData as any, {
          ...caller.accessControl,
          clubIds: caller.accessControl?.clubIds,
          clubSlugs: caller.accessControl?.clubSlugs,
          clubNames: caller.accessControl?.clubNames,
        });
      const isCoordMatch =
        eventData &&
        callerBt &&
        Array.isArray(eventData.eventAccessBtIds) &&
        eventData.eventAccessBtIds.some((id: string) => normalizeBtId(id) === callerBt);

      if (!isClubMatch && !isCoordMatch) {
        return NextResponse.json(
          { success: false, error: "You are not authorized to review payments for this event." },
          { status: 403 }
        );
      }
    }

    // Resolve caller's designationBadge from /users/{uid} to match desktop verifiedBy format: "<Position> (Admin Manual)"
    const userSnap = await getDoc(doc(firestoreDb, "users", caller.uid)).catch(() => null);
    const userDesignation = userSnap?.exists() ? (userSnap.data() as any)?.designationBadge : null;
    const positionLabel = getShortPositionLabelFromRole(caller.resolved.primaryRole, userDesignation);
    const adminLabel = `${positionLabel} (Admin Manual)`;
    const nowIso = new Date().toISOString();

    if (action === "APPROVE") {
      const termCheck = isTerminalBlockedForPayment(regData);
      if (!termCheck.allowed) {
        return NextResponse.json(
          { success: false, error: termCheck.reason || "Registration is not eligible for payment approval." },
          { status: 409 }
        );
      }

      if (regData.paymentStatus === "PAID") {
        return NextResponse.json(
          { success: false, error: "Payment is already approved (double approval prevented)." },
          { status: 409 }
        );
      }

      const candidateUtr = inputUtr || String(regData.submittedUtr || regData.paymentId || "").trim();
      if (!candidateUtr) {
        return NextResponse.json(
          { success: false, error: "A UTR / transaction reference is required to approve payment." },
          { status: 400 }
        );
      }

      // Duplicate UTR check across PAID registrations
      if (/^\d{12}$/.test(candidateUtr) || candidateUtr.length >= 6) {
        const [dupPaySnap, dupBankSnap] = await Promise.all([
          getDocs(
            query(collection(firestoreDb, "registrations"), where("paymentId", "==", candidateUtr), limit(3))
          ),
          getDocs(
            query(
              collection(firestoreDb, "registrations"),
              where("paymentDetails.bankUtr", "==", candidateUtr),
              limit(3)
            )
          ),
        ]);
        const conflictDoc = [...dupPaySnap.docs, ...dupBankSnap.docs].find(
          (d) => d.id !== regSnap.id && d.data()?.paymentStatus === "PAID"
        );
        if (conflictDoc) {
          return NextResponse.json(
            {
              success: false,
              error: `Duplicate UTR detected: ${candidateUtr} is already used by registration ${conflictDoc.id}.`,
            },
            { status: 409 }
          );
        }
      }

      await runTransaction(firestoreDb, async (tx) => {
        const freshSnap = await tx.get(regRef);
        if (!freshSnap.exists()) throw new Error("NOT_FOUND");
        const fresh = freshSnap.data() as Record<string, any>;
        if (fresh.paymentStatus === "PAID") throw new Error("ALREADY_PAID");

        tx.update(regRef, {
          paymentStatus: "PAID",
          status: "CONFIRMED",
          paymentId: candidateUtr,
          paidAt: nowIso,
          verifiedBy: adminLabel,
          verifiedAt: nowIso,
          reviewFlagged: false,
          "paymentDetails.paymentStatus": "PAID",
          "paymentDetails.utr": candidateUtr,
          "paymentDetails.bankUtr": candidateUtr,
          "paymentDetails.verifiedBy": adminLabel,
          "paymentDetails.verifiedAt": nowIso,
          "paymentDetails.isManualAdminApproval": true,
        });
      });

      const auditId = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await setDoc(doc(firestoreDb, "payment_audit_trail", auditId), {
        auditId,
        operation: "MOBILE_ADMIN_PAYMENT_APPROVAL",
        registrationId: regSnap.id,
        orderId: regData.orderId || "",
        utr: candidateUtr,
        amount: Number(regData.amountPaid || 0),
        verifiedBy: adminLabel,
        verifiedByUid: caller.uid,
        previousPaymentStatus: regData.paymentStatus || "PENDING",
        newPaymentStatus: "PAID",
        timestamp: nowIso,
      }).catch(() => {});

      logPaymentAuditEvent({
        operation: "mobile_payment_approve",
        outcome: "SUCCESS",
        registrationId: regSnap.id,
        utr: candidateUtr,
        reason: `Approved by ${caller.email}`,
      });

      // Notify student via srcjdcoem@gmail.com when a pending/manual-UTR pass is approved
      const wasPendingOrManual = Boolean(
        regData.isManualUtr ||
          regData.paymentStatus === "PENDING_VERIFICATION" ||
          regData.paymentStatus === "PENDING"
      );
      const studentEmail = String(regData.email || "").trim();
      if (wasPendingOrManual && studentEmail && studentEmail.includes("@")) {
        const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "srcjdcoem.in";
        const proto = req.headers.get("x-forwarded-proto") || "https";
        const emailPayload = buildPassConfirmedEmail({
          studentName: String(regData.leaderName || regData.participantName || "Participant"),
          eventName: String(regData.eventTitle || regData.eventName || "SRC Event"),
          registrationId: regSnap.id,
          ticketCode: String(regData.ticketCode || ""),
          origin: `${proto}://${host}`,
        });
        sendGmailNotification({ to: studentEmail, ...emailPayload }).catch(() => {});
      }

      return NextResponse.json({
        success: true,
        paymentStatus: "PAID",
        status: "CONFIRMED",
        utr: candidateUtr,
        verifiedBy: adminLabel,
        verifiedAt: nowIso,
      });
    }

    if (action === "REJECT") {
      if (regData.paymentStatus === "PAID" || regData.paymentStatus === "REFUNDED") {
        return NextResponse.json(
          { success: false, error: "Cannot reject an already paid or refunded registration." },
          { status: 409 }
        );
      }

      await runTransaction(firestoreDb, async (tx) => {
        const freshSnap = await tx.get(regRef);
        if (!freshSnap.exists()) throw new Error("NOT_FOUND");
        const fresh = freshSnap.data() as Record<string, any>;
        if (fresh.paymentStatus === "PAID") throw new Error("ALREADY_PAID");

        tx.update(regRef, {
          paymentStatus: "FAILED",
          status: "CANCELLED",
          cancellationReason: reason || "Payment not received or rejected by admin",
          rejectionReason: reason || "Payment could not be verified by administrator.",
          cancelledAt: nowIso,
          cancelledBy: adminLabel,
          verifiedBy: adminLabel,
          verifiedAt: nowIso,
          reviewFlagged: false,
          "paymentDetails.paymentStatus": "FAILED",
          "paymentDetails.verifiedBy": adminLabel,
          "paymentDetails.verifiedAt": nowIso,
        });
      });

      const auditId = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await setDoc(doc(firestoreDb, "payment_audit_trail", auditId), {
        auditId,
        operation: "MOBILE_ADMIN_PAYMENT_REJECTION",
        registrationId: regSnap.id,
        orderId: regData.orderId || "",
        utr: regData.paymentId || regData.submittedUtr || "",
        amount: Number(regData.amountPaid || 0),
        verifiedBy: adminLabel,
        verifiedByUid: caller.uid,
        reason: reason || "Rejected by administrator",
        previousPaymentStatus: regData.paymentStatus || "PENDING",
        newPaymentStatus: "FAILED",
        timestamp: nowIso,
      }).catch(() => {});

      return NextResponse.json({
        success: true,
        paymentStatus: "FAILED",
        status: "CANCELLED",
        verifiedBy: adminLabel,
        verifiedAt: nowIso,
      });
    }

    // MARK_REVIEW
    await runTransaction(firestoreDb, async (tx) => {
      tx.update(regRef, {
        reviewFlagged: true,
        reviewNote: reason || "Flagged for further verification.",
        reviewedBy: adminLabel,
        reviewedAt: nowIso,
      });
    });

    const auditId = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    await setDoc(doc(firestoreDb, "payment_audit_trail", auditId), {
      auditId,
      operation: "MOBILE_ADMIN_PAYMENT_MARK_REVIEW",
      registrationId: regSnap.id,
      orderId: regData.orderId || "",
      utr: regData.paymentId || regData.submittedUtr || "",
      amount: Number(regData.amountPaid || 0),
      verifiedBy: adminLabel,
      verifiedByUid: caller.uid,
      reason: reason || "Marked for further review",
      timestamp: nowIso,
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      reviewFlagged: true,
      reviewedBy: adminLabel,
      reviewedAt: nowIso,
    });
  } catch (err: any) {
    if (err?.message === "ALREADY_PAID") {
      return NextResponse.json(
        { success: false, error: "Payment was already approved." },
        { status: 409 }
      );
    }
    console.error("Mobile payment review error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to process payment review." },
      { status: 500 }
    );
  }
}
