import { getAdminDb } from "@/lib/firebase/admin";
import { db as clientDb } from "@/lib/firebase/config";
import { doc as clientDoc, runTransaction as clientRunTransaction } from "firebase/firestore";
import {
  isTerminalBlockedForPayment,
  isValidFirestoreId,
  logPaymentAuditEvent,
} from "./stateMachine";
import { buildBoundSignal } from "./boundSignal";

export interface AtomicFinalizeInput {
  utr: string;
  registrationId: string;
  orderId?: string | null;
  amount: number;
  verifiedBy: string;
  payerName?: string | null;
  isFriendPayment?: boolean;
  isManualUtr?: boolean;
  sourceAppName?: string;
  correlationId?: string;
  registrationPayloadExtras?: Record<string, any>;
}

export interface AtomicFinalizeResult {
  ok: boolean;
  alreadyPaid?: boolean;
  error?: string;
  statusCode?: number;
}

/**
 * Atomically locks `verified_upi_payments/{utr}`, updates `active_checkout_sessions/{orderId}` (if present),
 * activates `registrations/{registrationId}` as PAID + CONFIRMED, and appends an immutable
 * `payment_audit_trail` entry inside a SINGLE Firestore transaction.
 *
 * Prevents split-brain states where a ledger UTR is marked MATCHED while registration remains PENDING.
 */
export async function atomicFinalizePayment(
  input: AtomicFinalizeInput
): Promise<AtomicFinalizeResult> {
  const {
    utr,
    registrationId,
    orderId,
    amount,
    verifiedBy,
    payerName = null,
    isFriendPayment = false,
    isManualUtr = false,
    sourceAppName = "SRC PayHook",
    correlationId,
    registrationPayloadExtras = {},
  } = input;

  if (!isValidFirestoreId(utr) || !isValidFirestoreId(registrationId)) {
    return { ok: false, error: "Invalid UTR or registrationId format.", statusCode: 400 };
  }
  if (orderId && !isValidFirestoreId(orderId)) {
    return { ok: false, error: "Invalid orderId format.", statusCode: 400 };
  }

  const nowIso = new Date().toISOString();
  const isSynth = utr.startsWith("AUTO-PTM-");
  const auditId = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  const runCore = async (
    getDocFn: (ref: any) => Promise<{ exists: boolean; data: () => any }>,
    setDocFn: (ref: any, data: Record<string, any>, merge?: boolean) => void,
    refs: { ledgerRef: any; regRef: any; sessionRef: any | null; auditRef: any }
  ): Promise<AtomicFinalizeResult> => {
    const [ledgerSnap, regSnap, sessSnap] = await Promise.all([
      getDocFn(refs.ledgerRef),
      getDocFn(refs.regRef),
      refs.sessionRef ? getDocFn(refs.sessionRef) : Promise.resolve(null),
    ]);

    const ledgerData = ledgerSnap.exists ? ledgerSnap.data() : null;
    const regData = regSnap.exists ? regSnap.data() : null;

    if (!regData && !registrationPayloadExtras?.email) {
      return { ok: false, error: "Target registration not found.", statusCode: 404 };
    }

    if (regData) {
      const termCheck = isTerminalBlockedForPayment(regData, { allowReverted: false });
      if (!termCheck.allowed) {
        return { ok: false, error: termCheck.reason, statusCode: 409 };
      }

      const existingManual = String(
        regData.submittedUtr ||
        regData.paymentDetails?.bankUtr ||
        regData.customAnswers?.upiUtr ||
        ""
      ).trim();
      if (
        /^\d{12}$/.test(existingManual) &&
        /^\d{12}$/.test(utr) &&
        existingManual !== utr
      ) {
        return {
          ok: false,
          error: `Manual 12-digit UTR (${existingManual}) does not match signal UTR (${utr}).`,
          statusCode: 409,
        };
      }

      if (regData.paymentStatus === "PAID" && regData.status === "CONFIRMED" && regData.paymentId === utr) {
        return { ok: true, alreadyPaid: true };
      }
    }

    if (ledgerData) {
      const claimedOwner = String(
        ledgerData.claimedByRegistrationId || ledgerData.matchedRegistrationId || ""
      ).trim();
      if (claimedOwner && claimedOwner !== registrationId && ledgerData.status === "MATCHED") {
        return {
          ok: false,
          error: `UTR ${utr} is already claimed by registration ${claimedOwner}.`,
          statusCode: 409,
        };
      }
    }

    const studentName = String(
      regData?.participantName ||
      regData?.leaderName ||
      registrationPayloadExtras?.participantName ||
      "Student"
    ).trim();
    const eventName =
      regData?.eventTitle ||
      regData?.eventName ||
      registrationPayloadExtras?.eventTitle ||
      registrationPayloadExtras?.eventName ||
      null;
    const finalAmount = Number(
      amount || ledgerData?.amount || regData?.amountPaid || registrationPayloadExtras?.amountPaid || 0
    );

    // 1. Lock ledger
    setDocFn(
      refs.ledgerRef,
      {
        utr,
        amount: finalAmount,
        status: "MATCHED",
        isSyntheticUtr: isSynth,
        source: ledgerData?.source || sourceAppName,
        claimedByRegistrationId: registrationId,
        claimedByOrderId: orderId || null,
        matchedRegistrationId: registrationId,
        matchedOrderId: orderId || null,
        matchedStudentName: studentName,
        matchedEventName: eventName,
        payerName: payerName || ledgerData?.payerName || null,
        isFriendPayment: Boolean(isFriendPayment),
        receivedAt: ledgerData?.receivedAt || nowIso,
        matchedAt: ledgerData?.matchedAt || nowIso,
      },
      true
    );

    // 2. Complete session if provided
    if (refs.sessionRef) {
      const sessData = sessSnap?.exists ? sessSnap.data() : null;
      setDocFn(
        refs.sessionRef,
        {
          status: "COMPLETED",
          registrationId,
          utr,
          receivedAmount: finalAmount,
          completedAt: sessData?.completedAt || nowIso,
        },
        true
      );
    }

    // 3. Activate registration
    const regUpdate: Record<string, any> = {
      ...(regData ? {} : registrationPayloadExtras),
      id: registrationId,
      registrationId,
      ...(orderId ? { orderId } : {}),
      status: "CONFIRMED",
      paymentStatus: "PAID",
      paymentId: utr,
      paidAt: regData?.paidAt || nowIso,
      amountPaid: finalAmount,
      verifiedBy,
      verifiedAt: nowIso,
      payerName: payerName || regData?.payerName || null,
      isFriendPayment: Boolean(isFriendPayment),
      ...(isManualUtr ? { isManualUtr: true, submittedUtr: utr } : {}),
      paymentDetails: {
        ...(regData?.paymentDetails || registrationPayloadExtras?.paymentDetails || {}),
        paymentStatus: "PAID",
        utr,
        amount: finalAmount,
        payerName: payerName || null,
        isFriendPayment: Boolean(isFriendPayment),
        verifiedAt: nowIso,
        ...(isSynth ? { syntheticUtr: utr, gatewaySignalId: utr } : { bankUtr: utr }),
        boundSignal: buildBoundSignal({
          utr,
          source: ledgerData?.source || sourceAppName,
          amount: finalAmount,
          payerName: payerName || ledgerData?.payerName || null,
          matchedAt: ledgerData?.matchedAt || nowIso,
          sessionId: orderId || null,
          sessionAmount: sessSnap?.exists ? Number(sessSnap.data()?.receivedAmount || sessSnap.data()?.amount || 0) : null,
          existing: regData?.paymentDetails?.boundSignal || null,
        }),
      },
    };
    setDocFn(refs.regRef, regUpdate, true);

    // 4. Append immutable audit trail
    setDocFn(
      refs.auditRef,
      {
        auditId,
        correlationId: correlationId || auditId,
        operation: "PAYMENT_FINALIZED",
        registrationId,
        orderId: orderId || null,
        utr,
        amount: finalAmount,
        verifiedBy,
        previousPaymentStatus: regData?.paymentStatus || "NEW",
        newPaymentStatus: "PAID",
        timestamp: nowIso,
      },
      false
    );

    return { ok: true };
  };

  try {
    const adminDb = getAdminDb();
    let res: AtomicFinalizeResult;

    if (adminDb) {
      res = await adminDb.runTransaction(async (tx) => {
        const refs = {
          ledgerRef: adminDb.collection("verified_upi_payments").doc(utr),
          regRef: adminDb.collection("registrations").doc(registrationId),
          sessionRef: orderId ? adminDb.collection("active_checkout_sessions").doc(orderId) : null,
          auditRef: adminDb.collection("payment_audit_trail").doc(auditId),
        };
        return runCore(
          async (ref: any) => {
            const snap: any = await tx.get(ref);
            return { exists: Boolean(snap?.exists), data: () => snap?.data?.() };
          },
          (ref, data, merge) => {
            if (merge) tx.set(ref, data, { merge: true });
            else tx.set(ref, data);
          },
          refs
        );
      });
    } else if (clientDb) {
      const cDb = clientDb;
      res = await clientRunTransaction(cDb, async (tx) => {
        const refs = {
          ledgerRef: clientDoc(cDb, "verified_upi_payments", utr),
          regRef: clientDoc(cDb, "registrations", registrationId),
          sessionRef: orderId ? clientDoc(cDb, "active_checkout_sessions", orderId) : null,
          auditRef: clientDoc(cDb, "payment_audit_trail", auditId),
        };
        return runCore(
          async (ref) => {
            const snap = await tx.get(ref);
            return { exists: snap.exists(), data: () => snap.data() };
          },
          (ref, data, merge) => {
            if (merge) tx.set(ref, data, { merge: true });
            else tx.set(ref, data);
          },
          refs
        );
      });
    } else {
      return { ok: false, error: "Database unavailable.", statusCode: 503 };
    }

    logPaymentAuditEvent({
      operation: "atomic_finalize_payment",
      outcome: res.ok ? "SUCCESS" : "REJECTED",
      correlationId: correlationId || auditId,
      registrationId,
      orderId,
      utr,
      reason: res.error,
    });
    return res;
  } catch (err: any) {
    logPaymentAuditEvent({
      operation: "atomic_finalize_payment",
      outcome: "ERROR",
      correlationId,
      registrationId,
      orderId,
      utr,
      reason: err?.message || "Transaction failed",
    });
    return { ok: false, error: err?.message || "Atomic finalization failed.", statusCode: 500 };
  }
}
