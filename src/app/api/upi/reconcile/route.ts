import { NextRequest, NextResponse } from "next/server";
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  updateDoc,
  where,
  writeBatch,
  serverTimestamp,
} from "@/lib/firebase/serverDb";
import {
  findAutoApprovableMatch,
  isValidFirestoreId,
  isTerminalBlockedForPayment,
  logPaymentAuditEvent,
  type PaymentCandidateSignal,
  type RegistrationForMatching,
} from "@/lib/payments";
import { atomicFinalizePayment } from "@/lib/payments/atomicFinalizer";
import { buildBoundSignal } from "@/lib/payments/boundSignal";
import { verifyCallerAuth, checkRateLimit } from "@/lib/firebase/authServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extract12DigitManualUtr(reg: any): string {
  const candidates = [
    reg.submittedUtr,
    reg.paymentDetails?.bankUtr,
    reg.customAnswers?.upiUtr,
    reg.isManualUtr ? reg.paymentId : "",
    reg.paymentStatus === "PENDING" ? reg.paymentId : "",
  ];
  for (const c of candidates) {
    const clean = String(c || "").trim();
    if (/^\d{12}$/.test(clean)) return clean;
  }
  return "";
}

async function syncWebhookLogsForMatch(
  utr: string,
  regId: string,
  orderId: string | null,
  studentName: string,
  eventName: string | null
) {
  if (!db || !utr) return;
  try {
    const logsSnap = await getDocs(
      query(collection(db, "upi_webhook_logs"), where("extractedUtr", "==", utr), limit(10))
    );
    const batch = writeBatch(db);
    let batchCount = 0;
    for (const logDoc of logsSnap.docs) {
      const logData = logDoc.data();
      if (logData?.status === "MERGED") continue;
      (batch as any).update(logDoc.ref, {
        status: "MATCHED",
        matchedRegistrationId: regId,
        matchedOrderId: orderId,
        matchedStudentName: studentName,
        matchedEventName: eventName,
      });
      batchCount++;
    }
    if (batchCount > 0) {
      await batch.commit().catch(() => {});
    }
  } catch (err) {
    console.warn("Notice: upi_webhook_logs sync warning during reconcile:", err);
  }
}

export async function POST(req: NextRequest) {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
  }
  const firestoreDb = db;

  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rate = checkRateLimit(`reconcile:${clientIp}`, 30, 60_000);
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many reconcile requests. Please wait a minute." }, { status: 429 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawTargetRegId = String(body?.targetRegistrationId || "").trim();
    const rawTargetUtr = String(body?.targetUtr || "").trim();
    const targetRegistrationId = rawTargetRegId && isValidFirestoreId(rawTargetRegId) ? rawTargetRegId : "";
    const targetUtr = rawTargetUtr && isValidFirestoreId(rawTargetUtr) ? rawTargetUtr : "";

    // Enforce Authentication & Authorization:
    // Allow either valid webhook secret OR authenticated Admin (full scan) OR authenticated Student (scoped to own registration)
    const envSecret = process.env.UPI_WEBHOOK_SECRET;
    const providedSecret =
      req.headers.get("x-src-webhook-key") ||
      req.nextUrl.searchParams.get("secret") ||
      (typeof body?.secret === "string" ? body.secret : "");
    const hasWebhookSecret = Boolean(envSecret && providedSecret === envSecret);

    const caller = hasWebhookSecret ? { authenticated: true, isAdmin: true, email: "webhook" } : await verifyCallerAuth(req);
    if (!caller.authenticated) {
      return NextResponse.json({ error: caller.error || "Unauthorized" }, { status: 401 });
    }
    if (!caller.isAdmin && (!targetRegistrationId || !targetUtr)) {
      return NextResponse.json(
        { error: "Forbidden: Full reconciliation requires administrator privileges." },
        { status: 403 }
      );
    }

    // 1. Fetch PENDING registrations (plus optional specific registration)
    const pendingSnap = await getDocs(
      query(collection(db, "registrations"), where("paymentStatus", "==", "PENDING"), limit(150))
    );
    const pendingRegsMap = new Map<string, any>();
    for (const d of pendingSnap.docs) {
      pendingRegsMap.set(d.id, { id: d.id, ...d.data() });
    }
    if (targetRegistrationId && !pendingRegsMap.has(targetRegistrationId)) {
      const tSnap = await getDoc(doc(db, "registrations", targetRegistrationId));
      if (tSnap.exists() && tSnap.data()?.paymentStatus === "PENDING") {
        pendingRegsMap.set(tSnap.id, { id: tSnap.id, ...tSnap.data() });
      }
    }

    const pendingRegs = Array.from(pendingRegsMap.values()).filter((r) => {
      if (caller.isAdmin) return true;
      return String(r.email || "").toLowerCase().trim() === String(caller.email || "").toLowerCase().trim();
    });
    if (pendingRegs.length === 0) {
      return NextResponse.json({ success: true, reconciledCount: 0, matches: [] });
    }

    // 2. Fetch recent verified_upi_payments (plus optional specific UTR)
    const ledgerSnap = await getDocs(
      query(collection(db, "verified_upi_payments"), orderBy("receivedAt", "desc"), limit(150))
    );
    const ledgerMap = new Map<string, any>();
    for (const d of ledgerSnap.docs) {
      const data = d.data();
      const utr = String(data?.utr || d.id).trim();
      if (utr) ledgerMap.set(utr, { utr, ...data });
    }
    if (targetUtr && !ledgerMap.has(targetUtr)) {
      const uSnap = await getDoc(doc(db, "verified_upi_payments", targetUtr));
      if (uSnap.exists()) {
        ledgerMap.set(targetUtr, { utr: targetUtr, ...uSnap.data() });
      }
    }

    // Helper: determines if a ledger entry is available (UNCLAIMED or stale-claimed by a reverted/cancelled/missing reg)
    const isLedgerEntryClaimable = async (ledger: any, forRegId: string): Promise<boolean> => {
      if (!ledger || Number(ledger.amount || 0) <= 0) return false;
      const status = String(ledger.status || "UNCLAIMED");
      const claimedId = String(ledger.claimedByRegistrationId || ledger.matchedRegistrationId || "").trim();

      if (status === "UNCLAIMED" && !claimedId) return true;
      if (claimedId === forRegId) return true;
      if (!claimedId) return status === "UNCLAIMED";

      // Heal stale claim: if claimedId is in pendingRegsMap, it was reverted to PENDING!
      if (pendingRegsMap.has(claimedId)) return true;

      // Otherwise check Firestore if claimedId is cancelled/refunded/missing
      try {
        const ownerSnap = await getDoc(doc(firestoreDb, "registrations", claimedId));
        if (!ownerSnap.exists()) return true;
        const owner = ownerSnap.data();
        if (
          owner?.status === "CANCELLED" ||
          owner?.paymentStatus === "PENDING" ||
          owner?.paymentStatus === "FAILED" ||
          owner?.paymentStatus === "REFUNDED" ||
          owner?.refundStatus === "PROCESSED"
        ) {
          return true;
        }
      } catch {
        return false;
      }
      return false;
    };

    const nowIso = new Date().toISOString();
    const reconciledMatches: Array<{ registrationId: string; studentName: string; utr: string; amount: number; mode: string }> = [];
    const claimedUtrsThisRun = new Set<string>();
    const reconciledRegIds = new Set<string>();

    // PASS 1: Exact 12-Digit Manual UTR Match (Highest Priority)
    for (const reg of pendingRegs) {
      if (!isTerminalBlockedForPayment(reg, { allowReverted: true }).allowed) continue;
      // Guard 4: Do not auto-reconcile a registration explicitly reverted by admin unless a new manual UTR was entered after revert
      if (reg.revertedByAdminAt) {
        const revTime = new Date(reg.revertedByAdminAt).getTime();
        const updTime = reg.updatedAt ? new Date(reg.updatedAt).getTime() : 0;
        if (!updTime || updTime <= revTime) continue;
      }

      const manualUtr = extract12DigitManualUtr(reg);
      if (!manualUtr || claimedUtrsThisRun.has(manualUtr)) continue;

      let ledger = ledgerMap.get(manualUtr);
      if (!ledger) {
        const directSnap = await getDoc(doc(db, "verified_upi_payments", manualUtr));
        if (directSnap.exists()) {
          ledger = { utr: manualUtr, ...directSnap.data() };
          ledgerMap.set(manualUtr, ledger);
        }
      }
      if (!ledger) continue;

      const claimable = await isLedgerEntryClaimable(ledger, reg.id);
      if (!claimable) continue;

      const payAmt = Number(ledger.amount || 0);
      const expectedAmt = Number(reg.amountPaid || 0);
      if (expectedAmt > 0) {
        const expHasMicro = Math.round(expectedAmt * 100) % 100 !== 0;
        const payHasMicro = Math.round(payAmt * 100) % 100 !== 0;
        const diff = Math.abs(payAmt - expectedAmt);
        const hasMicroConflict = expHasMicro && payHasMicro && diff >= 0.005;
        if (hasMicroConflict || (diff > 1.0 && payAmt < expectedAmt)) continue;
      }

      const studentName = String(reg.participantName || reg.leaderName || "Student").trim();
      const eventName = reg.eventTitle || reg.eventName || null;
      const orderId = reg.orderId || null;
      const sourceStr = String(ledger.source || ledger.sender || "");
      const isPaytm = sourceStr.toLowerCase().includes("paytm");
      const verifiedByStr = isPaytm
        ? "Auto-Reconciled (Student UTR • Paytm)"
        : "Auto-Reconciled (Student UTR • Bank SMS)";

      const finalAmt = payAmt > 0 ? payAmt : expectedAmt;
      const fin = await atomicFinalizePayment({
        utr: manualUtr,
        registrationId: reg.id,
        orderId,
        amount: finalAmt,
        verifiedBy: verifiedByStr,
        payerName: ledger.payerName || null,
        isManualUtr: true,
        sourceAppName: sourceStr || "SRC PayHook",
      });

      if (fin.ok) {
        await syncWebhookLogsForMatch(manualUtr, reg.id, orderId, studentName, eventName);
        claimedUtrsThisRun.add(manualUtr);
        reconciledRegIds.add(reg.id);
        reconciledMatches.push({
          registrationId: reg.id,
          studentName,
          utr: manualUtr,
          amount: finalAmt,
          mode: "EXACT_MANUAL_UTR",
        });
      }
    }

    // PASS 2: Multi-Dimensional Auto-Approval for Non-Manual PENDING Registrations
    const unclaimedCandidates: PaymentCandidateSignal[] = [];
    for (const v of ledgerMap.values()) {
      if (claimedUtrsThisRun.has(v.utr)) continue;
      if (String(v.status || "UNCLAIMED") === "UNCLAIMED" && !v.claimedByRegistrationId && !v.matchedRegistrationId) {
        unclaimedCandidates.push({
          utr: v.utr,
          amount: Number(v.amount || 0),
          payerName: v.payerName,
          timestamp: v.transactionTimestamp || v.receivedAt,
          source: v.source || v.sender || "verified_upi_payments",
          matchedOrderId: v.matchedOrderId,
          matchedRegistrationId: v.matchedRegistrationId,
        });
      }
    }

    if (unclaimedCandidates.length > 0) {
      for (const reg of pendingRegs) {
        if (reconciledRegIds.has(reg.id)) continue;
        if (reg.status === "CANCELLED" || reg.refundStatus === "PROCESSED") continue;
        // Guard 4: Skip admin-reverted passes
        if (reg.revertedByAdminAt) continue;
        // Guard 2: If student entered a 12-digit manual UTR, Pass 1 already handled exact matches; never fuzzy-match it
        if (extract12DigitManualUtr(reg)) continue;

        const available = unclaimedCandidates.filter((c) => c.utr && !claimedUtrsThisRun.has(c.utr));
        const regForMatch: RegistrationForMatching = {
          id: reg.id,
          registrationId: reg.registrationId || reg.id,
          orderId: reg.orderId,
          participantName: reg.participantName || reg.leaderName,
          amountPaid: Number(reg.amountPaid || 0),
          paymentId: reg.paymentId,
          registeredAt: reg.registeredAt || reg.createdAt,
        };

        const best = findAutoApprovableMatch(regForMatch, available);
        if (!best || !best.isEligibleForAutoApproval) continue;

        const ledger = ledgerMap.get(best.utr);
        if (!ledger) continue;
        const studentName = String(reg.participantName || reg.leaderName || "Student").trim();
        const eventName = reg.eventTitle || reg.eventName || null;
        const orderId = reg.orderId || null;
        const isSynth = best.utr.startsWith("AUTO-PTM-");
        const verifiedByStr = isSynth
          ? "Auto-Reconciled (SRC PayHook - Paytm)"
          : "Auto-Reconciled (SRC PayHook - Bank SMS)";

        const locked = await runTransaction(firestoreDb, async (tx) => {
          const pRef = doc(firestoreDb, "verified_upi_payments", best.utr);
          const pSnap = await tx.get(pRef);
          if (!pSnap.exists()) return false;
          const pData = pSnap.data();
          if (pData?.claimedByRegistrationId && pData.claimedByRegistrationId !== reg.id) {
            return false;
          }
          tx.set(
            pRef,
            {
              status: "MATCHED",
              claimedByRegistrationId: reg.id,
              claimedByOrderId: orderId,
              matchedRegistrationId: reg.id,
              matchedOrderId: orderId,
              matchedStudentName: studentName,
              matchedEventName: eventName,
              matchedAt: nowIso,
            },
            { merge: true }
          );
          return true;
        }).catch(() => false);

        if (locked) {
          const payAmt = Number(best.amount || reg.amountPaid || 0);
          await updateDoc(doc(db, "registrations", reg.id), {
            paymentStatus: "PAID",
            status: "CONFIRMED",
            paymentId: best.utr,
            paidAt: nowIso,
            amountPaid: payAmt,
            verifiedBy: verifiedByStr,
            verifiedAt: nowIso,
            deltaServerAt: serverTimestamp(),
            payerName: best.payerName || null,
            "paymentDetails.paymentStatus": "PAID",
            "paymentDetails.utr": best.utr,
            "paymentDetails.amount": payAmt,
            "paymentDetails.payerName": best.payerName || null,
            "paymentDetails.verifiedAt": nowIso,
            ...(isSynth
              ? { "paymentDetails.syntheticUtr": best.utr, "paymentDetails.gatewaySignalId": best.utr }
              : { "paymentDetails.bankUtr": best.utr }),
            "paymentDetails.boundSignal": buildBoundSignal({
              utr: best.utr,
              source: ledger.source || ledger.sender || (isSynth ? "Paytm Notification" : "Google Messages (SMS)"),
              amount: payAmt,
              payerName: best.payerName || null,
              matchedAt: nowIso,
              sessionId: orderId,
              existing: reg.paymentDetails?.boundSignal || null,
            }),
          });

          await syncWebhookLogsForMatch(best.utr, reg.id, orderId, studentName, eventName);
          claimedUtrsThisRun.add(best.utr);
          reconciledRegIds.add(reg.id);
          reconciledMatches.push({
            registrationId: reg.id,
            studentName,
            utr: best.utr,
            amount: payAmt,
            mode: "MULTI_DIMENSIONAL",
          });
        }
      }
    }

    return NextResponse.json({
      success: true,
      reconciledCount: reconciledMatches.length,
      matches: reconciledMatches,
    });
  } catch (err: any) {
    console.error("Reconcile API error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to reconcile signals" },
      { status: 500 }
    );
  }
}
