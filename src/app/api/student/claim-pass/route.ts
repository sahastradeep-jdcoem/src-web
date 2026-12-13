export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerAuth, checkRateLimit } from "@/lib/firebase/authServer";
import { isValidFirestoreId } from "@/lib/payments";
import { buildBoundSignal } from "@/lib/payments/boundSignal";
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from "@/lib/firebase/serverDb";

/**
 * POST /api/student/claim-pass
 * Self-service pass recovery for students whose checkout session expired or tab closed.
 * Strictly validates 12-digit UTR against verified_upi_payments (0 emails sent).
 */
export async function POST(req: NextRequest) {
  try {
    const authRes = await verifyCallerAuth(req);
    if (!authRes.authenticated || !authRes.email) {
      return NextResponse.json({ error: "Please sign in to claim your pass." }, { status: 401 });
    }

    const rateKey = `student_claim_pass:${authRes.uid || authRes.email}`;
    const rate = checkRateLimit(rateKey, 10, 60_000);
    if (!rate.allowed) {
      return NextResponse.json({ error: "Too many claim attempts. Please wait a minute." }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const orderId = String(body?.orderId || "").trim();
    const utr = String(body?.utr || "").replace(/\D/g, "").trim();

    if (!orderId || !isValidFirestoreId(orderId)) {
      return NextResponse.json({ error: "Invalid checkout session reference." }, { status: 400 });
    }
    if (!/^\d{12}$/.test(utr)) {
      return NextResponse.json(
        { error: "Please enter a valid 12-digit numeric UTR from your UPI payment receipt." },
        { status: 400 }
      );
    }

    if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      return NextResponse.json({ error: "Database service unavailable." }, { status: 503 });
    }

    const callerEmailLower = authRes.email.trim().toLowerCase();
    const sessionRef = doc(db, "active_checkout_sessions", orderId);
    const sessionSnap = await getDoc(sessionRef);

    if (!sessionSnap.exists()) {
      return NextResponse.json(
        { error: "This checkout session could not be found. Please contact support with your UTR." },
        { status: 404 }
      );
    }

    const sessionData = sessionSnap.data() as Record<string, any>;
    const sessionEmailLower = String(sessionData.email || sessionData.registrationData?.email || "")
      .trim()
      .toLowerCase();

    if (!sessionEmailLower || sessionEmailLower !== callerEmailLower) {
      return NextResponse.json(
        { error: "This checkout session does not belong to your signed-in account." },
        { status: 403 }
      );
    }

    const regDraft = sessionData.registrationData;
    if (!regDraft || typeof regDraft !== "object") {
      return NextResponse.json(
        { error: "Registration form details were not saved for this session. Please submit a support ticket with your UTR." },
        { status: 400 }
      );
    }

    const eventId = String(sessionData.eventId || regDraft.eventId || "").trim();
    const eventSlug = String(sessionData.eventSlug || regDraft.eventSlug || "").trim();
    const expectedAmount = Number(sessionData.amount || regDraft.amountPaid || 0);

    // 1. Prevent duplicate registrations for the same student + event, and prevent UTR reuse
    const [existingByEmailSnap, duplicateUtrSnap] = await Promise.all([
      getDocs(query(collection(db, "registrations"), where("email", "==", sessionEmailLower), limit(10))),
      getDocs(query(collection(db, "registrations"), where("paymentId", "==", utr), limit(1))),
    ]);

    const existingEventReg = existingByEmailSnap.docs.find((d) => {
      const r = d.data();
      if (r.status === "CANCELLED" || r.paymentStatus === "FAILED" || r.paymentStatus === "REFUNDED") return false;
      const rEvId = String(r.eventId || "").trim();
      const rEvSlug = String(r.eventSlug || "").trim();
      return (eventId && rEvId === eventId) || (eventSlug && rEvSlug === eventSlug);
    });

    if (existingEventReg) {
      const existingData = existingEventReg.data();
      return NextResponse.json(
        {
          error:
            existingData.paymentStatus === "PAID"
              ? "You already have a confirmed pass for this event."
              : "You already have a pending registration for this event awaiting verification.",
        },
        { status: 409 }
      );
    }

    if (!duplicateUtrSnap.empty) {
      const dupDoc = duplicateUtrSnap.docs[0];
      if (dupDoc.data()?.orderId !== orderId) {
        return NextResponse.json(
          { error: `UTR ${utr} has already been used for another registration.` },
          { status: 409 }
        );
      }
    }

    const slugPrefix = (eventSlug || "SRC").slice(0, 3).toUpperCase() || "SRC";
    const regId = String(
      sessionData.registrationId ||
        regDraft.registrationId ||
        regDraft.id ||
        `SRC-${slugPrefix}-26-${orderId.slice(-6).toUpperCase()}`
    ).trim();

    // 2. Atomic check & lock against verified_upi_payments/{utr}
    const paymentDocRef = doc(db, "verified_upi_payments", utr);
    const nowIso = new Date().toISOString();

    const txResult = await runTransaction(db, async (tx) => {
      const paySnap = await tx.get(paymentDocRef);
      if (!paySnap.exists()) {
        return { kind: "NOT_YET_RECEIVED" as const };
      }

      const payData = paySnap.data() as Record<string, any>;
      const payAmt = Number(payData.amount || 0);

      // Micro-paisa conflict check when both have fractional paise
      const expectedPaise = Math.round(expectedAmount * 100) % 100;
      const payPaise = Math.round(payAmt * 100) % 100;
      const hasMicroConflict =
        expectedPaise > 0 &&
        payPaise > 0 &&
        Math.floor(payAmt) === Math.floor(expectedAmount) &&
        expectedPaise !== payPaise;

      const diff = Math.abs(payAmt - expectedAmount);
      const isAmountValid = !hasMicroConflict && (diff <= 1.0 || payAmt >= expectedAmount);

      const isEligible =
        !payData.status ||
        payData.status === "UNCLAIMED" ||
        payData.claimedByOrderId === orderId ||
        payData.matchedOrderId === orderId;

      if (!isEligible) {
        return { kind: "ALREADY_CLAIMED" as const };
      }
      if (!isAmountValid) {
        return { kind: "AMOUNT_MISMATCH" as const, payAmt };
      }

      tx.set(
        paymentDocRef,
        {
          status: "MATCHED",
          claimedByOrderId: orderId,
          matchedOrderId: orderId,
          claimedByRegistrationId: regId,
          matchedRegistrationId: regId,
          matchedStudentName: sessionData.participantName || regDraft.participantName || "Student",
          matchedAt: payData.matchedAt || nowIso,
        },
        { merge: true }
      );

      return {
        kind: "MATCHED" as const,
        payAmt,
        paidAt: String(payData.receivedAt || nowIso),
        payerName: payData.payerName ? String(payData.payerName) : null,
        source: payData.source ? String(payData.source) : "Google Messages (SMS)",
      };
    });

    if (txResult.kind === "ALREADY_CLAIMED") {
      return NextResponse.json(
        { error: `UTR ${utr} has already been claimed by another order.` },
        { status: 409 }
      );
    }

    if (txResult.kind === "AMOUNT_MISMATCH") {
      return NextResponse.json(
        {
          error: `Payment amount mismatch: UTR ${utr} is for ₹${txResult.payAmt.toFixed(2)}, but this pass requires ₹${expectedAmount.toFixed(2)}.`,
        },
        { status: 400 }
      );
    }

    const isPaidNow = txResult.kind === "MATCHED";
    const finalAmount = txResult.kind === "MATCHED" ? txResult.payAmt : expectedAmount;

    const cleanRegistration = JSON.parse(
      JSON.stringify({
        ...regDraft,
        id: regId,
        registrationId: regId,
        orderId,
        userId: authRes.uid || regDraft.userId || null,
        email: sessionEmailLower,
        status: isPaidNow ? "CONFIRMED" : "PENDING",
        paymentStatus: isPaidNow ? "PAID" : "PENDING",
        paymentId: utr,
        submittedUtr: utr,
        amountPaid: finalAmount,
        paidAt: txResult.kind === "MATCHED" ? txResult.paidAt : null,
        verifiedBy: txResult.kind === "MATCHED" ? "Auto-Gateway (Self-Service UTR Claim)" : null,
        verifiedAt: txResult.kind === "MATCHED" ? nowIso : null,
        payerName: txResult.kind === "MATCHED" ? txResult.payerName : null,
        recoveredFromSession: true,
        registeredAt: regDraft.registeredAt || sessionData.createdAt || nowIso,
        paymentDetails: {
          ...(regDraft.paymentDetails || {}),
          paymentStatus: txResult.kind === "MATCHED" ? "PAID" : "PENDING",
          utr,
          bankUtr: utr,
          amount: finalAmount,
          ...(txResult.kind === "MATCHED"
            ? {
                verifiedAt: nowIso,
                verifiedBy: "Auto-Gateway (Self-Service UTR Claim)",
                boundSignal: buildBoundSignal({
                  utr,
                  bankUtr: utr,
                  syntheticUtr: null,
                  source: txResult.source,
                  amount: finalAmount,
                  payerName: txResult.payerName,
                  matchedAt: nowIso,
                  sessionId: orderId,
                  sessionAmount: finalAmount,
                }),
              }
            : {}),
        },
      })
    );

    await setDoc(doc(db, "registrations", regId), { ...cleanRegistration, deltaServerAt: serverTimestamp() }, { merge: true });

    if (isPaidNow) {
      await setDoc(
        sessionRef,
        {
          status: "COMPLETED",
          utr,
          submittedUtr: utr,
          receivedAmount: finalAmount,
          paidAt: txResult.paidAt,
          completedAt: nowIso,
          registrationId: regId,
        },
        { merge: true }
      ).catch(() => {});
    } else {
      await setDoc(
        sessionRef,
        {
          submittedUtr: utr,
          registrationId: regId,
        },
        { merge: true }
      ).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      status: isPaidNow ? "PAID" : "PENDING",
      registration: cleanRegistration,
      message: isPaidNow
        ? "Payment verified via Bank UTR! Your official pass is now active."
        : "UTR submitted! Your pass is in Pending Verification and will auto-activate as soon as the bank alert arrives.",
    });
  } catch (err: any) {
    console.error("[/api/student/claim-pass POST] Error:", err);
    return NextResponse.json(
      { error: err?.message || "Could not verify your UTR right now. Please try again." },
      { status: 500 }
    );
  }
}
