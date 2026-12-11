import { NextRequest, NextResponse } from "next/server";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  db,
  serverTimestamp,
} from "@/lib/firebase/serverDb";
import { verifyCallerAuth } from "@/lib/firebase/authServer";
import { isValidFirestoreId, logPaymentAuditEvent } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/upi/unlink-signal
 *
 * Admin-only endpoint to unlink a doubtful/mismatched PayHook signal:
 * 1. Marks `verified_upi_payments/{utr}` as UNCLAIMED (clearing claimedByRegistrationId / matchedRegistrationId).
 * 2. Resets matching `upi_webhook_logs` entries back to UNCLAIMED.
 * 3. Reverts any linked PAID registration back to PENDING (preserving manual submittedUtr if present).
 * 4. Appends an immutable `payment_audit_trail` record.
 */
export async function POST(req: NextRequest) {
  const caller = await verifyCallerAuth(req);
  if (!caller.authenticated) {
    return NextResponse.json({ error: caller.error || "Unauthorized" }, { status: 401 });
  }
  if (!caller.isAdmin) {
    return NextResponse.json({ error: "Forbidden: Administrator privileges required." }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawUtr = String(body?.utr || "").trim();
    const rawLogId = String(body?.logId || "").trim();
    const rawRegId = String(body?.registrationId || "").trim();

    if (!rawUtr && !rawLogId) {
      return NextResponse.json({ error: "Missing utr or logId." }, { status: 400 });
    }
    if ((rawUtr && !isValidFirestoreId(rawUtr)) || (rawLogId && !isValidFirestoreId(rawLogId)) || (rawRegId && !isValidFirestoreId(rawRegId))) {
      return NextResponse.json({ error: "Invalid identifier format." }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    let targetUtr = rawUtr;
    let targetRegId = rawRegId;

    // 1. Resolve UTR / registrationId from logId if needed
    if (rawLogId) {
      const logSnap = await getDoc(doc(db, "upi_webhook_logs", rawLogId));
      if (logSnap.exists()) {
        const lData = logSnap.data();
        if (!targetUtr && lData?.extractedUtr) targetUtr = String(lData.extractedUtr).trim();
        if (!targetRegId && lData?.matchedRegistrationId) targetRegId = String(lData.matchedRegistrationId).trim();
      }
    }

    // 2. Unlock verified_upi_payments/{targetUtr}
    if (targetUtr && isValidFirestoreId(targetUtr)) {
      const ledgerRef = doc(db, "verified_upi_payments", targetUtr);
      const ledgerSnap = await getDoc(ledgerRef);
      if (ledgerSnap.exists()) {
        const lData = ledgerSnap.data();
        if (!targetRegId) {
          targetRegId = String(lData?.claimedByRegistrationId || lData?.matchedRegistrationId || "").trim();
        }
        await setDoc(
          ledgerRef,
          {
            status: "UNCLAIMED",
            claimedByRegistrationId: null,
            claimedByOrderId: null,
            matchedRegistrationId: null,
            matchedOrderId: null,
            matchedStudentName: null,
            matchedEventName: null,
            matchedAt: null,
          },
          { merge: true }
        );
      }

      // 3. Reset all matching upi_webhook_logs for this UTR
      const logsSnap = await getDocs(
        query(collection(db, "upi_webhook_logs"), where("extractedUtr", "==", targetUtr), limit(20))
      );
      if (!logsSnap.empty) {
        const batch = writeBatch(db);
        logsSnap.docs.forEach((lDoc) => {
          (batch as any).update(lDoc.ref, {
            status: "UNCLAIMED",
            matchedRegistrationId: null,
            matchedOrderId: null,
            matchedStudentName: null,
            matchedEventName: null,
          });
        });
        await batch.commit().catch(() => {});
      }
    }

    if (rawLogId && isValidFirestoreId(rawLogId)) {
      await updateDoc(doc(db, "upi_webhook_logs", rawLogId), {
        status: "UNCLAIMED",
        matchedRegistrationId: null,
        matchedOrderId: null,
        matchedStudentName: null,
        matchedEventName: null,
      }).catch(() => {});
    }

    // 4. Find & revert any linked registration(s) to PENDING
    const regDocsToRevert = new Map<string, any>();
    if (targetRegId && isValidFirestoreId(targetRegId)) {
      const rSnap = await getDoc(doc(db, "registrations", targetRegId));
      if (rSnap.exists()) {
        regDocsToRevert.set(rSnap.id, rSnap.data());
      }
    }
    if (targetUtr) {
      const byPayId = await getDocs(
        query(collection(db, "registrations"), where("paymentId", "==", targetUtr), limit(5))
      );
      for (const d of byPayId.docs) {
        regDocsToRevert.set(d.id, d.data());
      }
    }

    const revertedNames: string[] = [];
    const revertedIds: string[] = [];

    for (const [rId, rData] of regDocsToRevert.entries()) {
      if (rData?.status === "CANCELLED" || rData?.paymentStatus === "REFUNDED" || rData?.refundStatus === "PROCESSED") {
        continue;
      }

      const keptManualUtr = String(rData?.submittedUtr || "").trim();
      const hasValidManual = /^\d{12}$/.test(keptManualUtr) && keptManualUtr !== targetUtr;

      await updateDoc(doc(db, "registrations", rId), {
        paymentStatus: "PENDING",
        status: "PENDING",
        paymentId: hasValidManual ? keptManualUtr : null,
        verifiedBy: null,
        verifiedAt: null,
        paidAt: null,
        revertedByAdminAt: nowIso,
        revertedFromUtr: targetUtr || null,
        revertedReason: `Signal ${targetUtr || rawLogId} unlinked by ${caller.email || "Admin"}`,
        deltaServerAt: serverTimestamp(),
        "paymentDetails.paymentStatus": "PENDING",
        "paymentDetails.boundSignal": null,
      });

      if (rData?.orderId && isValidFirestoreId(String(rData.orderId))) {
        await setDoc(
          doc(db, "active_checkout_sessions", String(rData.orderId)),
          { status: "EXPIRED", registrationId: null },
          { merge: true }
        ).catch(() => {});
      }

      revertedIds.push(rId);
      revertedNames.push(String(rData?.participantName || rData?.leaderName || rId));
    }

    const auditId = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    await setDoc(doc(db, "payment_audit_trail", auditId), {
      auditId,
      operation: "SIGNAL_UNLINKED",
      utr: targetUtr || null,
      logId: rawLogId || null,
      revertedRegistrationIds: revertedIds,
      initiatedBy: caller.email || caller.uid || "Admin",
      timestamp: nowIso,
    }).catch(() => {});

    logPaymentAuditEvent({
      operation: "unlink_signal",
      outcome: "SUCCESS",
      utr: targetUtr || null,
      registrationId: revertedIds[0] || null,
      reason: `Unlinked by ${caller.email || "Admin"}`,
    });

    return NextResponse.json({
      success: true,
      utr: targetUtr || null,
      revertedIds,
      revertedNames,
    });
  } catch (err: any) {
    console.error("Unlink signal error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to unlink signal" },
      { status: 500 }
    );
  }
}
