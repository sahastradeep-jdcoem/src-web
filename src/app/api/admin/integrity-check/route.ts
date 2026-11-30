import { NextRequest, NextResponse } from "next/server";
import { verifyAdminRequest } from "@/lib/serverAuth";
import { getAdminDb } from "@/lib/firebase/admin";
import { db as clientDb } from "@/lib/firebase/config";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/integrity-check
 *
 * Read-only diagnostic monitor that audits consistency across:
 * - active_checkout_sessions
 * - verified_upi_payments
 * - registrations
 *
 * Never mutates any production documents.
 */
export async function GET(req: NextRequest) {
  const adminCheck = await verifyAdminRequest(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { error: adminCheck.error || "Unauthorized: Administrator privileges required." },
      { status: 401 }
    );
  }

  try {
    let regs: any[] = [];
    let sessions: any[] = [];
    let ledger: any[] = [];

    const adminDb = getAdminDb();
    if (adminDb) {
      const [regSnap, sessSnap, ledSnap] = await Promise.all([
        adminDb.collection("registrations").limit(1000).get(),
        adminDb.collection("active_checkout_sessions").orderBy("createdAt", "desc").limit(500).get(),
        adminDb.collection("verified_upi_payments").orderBy("receivedAt", "desc").limit(500).get(),
      ]);
      regs = regSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      sessions = sessSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      ledger = ledSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } else if (clientDb) {
      const [regSnap, sessSnap, ledSnap] = await Promise.all([
        getDocs(query(collection(clientDb, "registrations"), limit(1000))),
        getDocs(query(collection(clientDb, "active_checkout_sessions"), orderBy("createdAt", "desc"), limit(500))),
        getDocs(query(collection(clientDb, "verified_upi_payments"), orderBy("receivedAt", "desc"), limit(500))),
      ]);
      regs = regSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      sessions = sessSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      ledger = ledSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } else {
      return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
    }

    const regById = new Map<string, any>();
    const regByOrderId = new Map<string, any>();
    const utrUsage = new Map<string, string[]>();

    for (const r of regs) {
      if (r.id?.startsWith("hub_") || r.customAnswers?.isHubSubmission || r.customAnswers?.isHubBallot) continue;
      regById.set(r.id, r);
      if (r.registrationId) regById.set(r.registrationId, r);
      if (r.orderId) regByOrderId.set(String(r.orderId), r);
      if (r.paymentStatus === "PAID" && r.status !== "CANCELLED" && r.refundStatus !== "PROCESSED") {
        const u = String(r.paymentId || r.paymentDetails?.bankUtr || "").trim();
        if (/^\d{12}$/.test(u)) {
          const list = utrUsage.get(u) || [];
          list.push(r.id);
          utrUsage.set(u, list);
        }
      }
    }

    const ledgerByUtr = new Map<string, any>();
    for (const l of ledger) {
      const u = String(l.utr || l.id).trim();
      if (u) ledgerByUtr.set(u, l);
    }

    const paidSessionsMissingRegistration = sessions
      .filter((s) => s.status === "COMPLETED" && !regByOrderId.has(s.orderId || s.id) && !(s.registrationId && regById.has(s.registrationId)))
      .map((s) => ({
        orderId: s.orderId || s.id,
        participantName: s.participantName || s.registrationData?.participantName || "Unknown",
        eventName: s.eventName || s.registrationData?.eventName || "Unknown",
        amount: s.receivedAmount || s.amount || 0,
        utr: s.utr || null,
      }));

    const matchedLedgerInvalidClaim = ledger
      .filter((l) => {
        if (l.status !== "MATCHED") return false;
        const cid = String(l.claimedByRegistrationId || l.matchedRegistrationId || "").trim();
        if (!cid) return true;
        const reg = regById.get(cid);
        return !reg || reg.status === "CANCELLED" || reg.paymentStatus === "PENDING";
      })
      .map((l) => ({
        utr: l.utr || l.id,
        amount: l.amount,
        claimedByRegistrationId: l.claimedByRegistrationId || l.matchedRegistrationId || null,
      }));

    const duplicateUtrClaims = Array.from(utrUsage.entries())
      .filter(([, ids]) => ids.length > 1)
      .map(([utr, registrationIds]) => ({ utr, registrationIds }));

    const pendingRegsWithUnclaimedSignal = regs
      .filter((r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED")
      .map((r) => {
        const u = String(r.submittedUtr || r.paymentDetails?.bankUtr || r.paymentId || "").trim();
        const l = /^\d{12}$/.test(u) ? ledgerByUtr.get(u) : undefined;
        return l && l.status === "UNCLAIMED"
          ? { registrationId: r.id, participantName: r.participantName, utr: u, amount: l.amount }
          : null;
      })
      .filter(Boolean);

    const cancelledOrRefundedWithActiveState = regs
      .filter(
        (r) =>
          (r.status === "CANCELLED" && (r.paymentStatus === "PAID" || r.status === "CHECKED_IN")) ||
          ((r.paymentStatus === "REFUNDED" || r.refundStatus === "PROCESSED") && r.status === "CHECKED_IN")
      )
      .map((r) => ({
        registrationId: r.id,
        status: r.status,
        paymentStatus: r.paymentStatus,
        refundStatus: r.refundStatus || null,
      }));

    const missingEventIds = regs
      .filter((r) => !r.id?.startsWith("hub_") && !r.eventId && !r.eventSlug)
      .map((r) => ({ registrationId: r.id, eventName: r.eventName || r.eventTitle || null }));

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      checkedBy: adminCheck.email,
      counts: {
        registrationsScanned: regs.length,
        sessionsScanned: sessions.length,
        ledgerEntriesScanned: ledger.length,
      },
      findings: {
        paidSessionsMissingRegistration,
        matchedLedgerInvalidClaim,
        duplicateUtrClaims,
        pendingRegsWithUnclaimedSignal,
        cancelledOrRefundedWithActiveState,
        missingEventIds,
      },
    });
  } catch (err: any) {
    console.error("Integrity check error:", err);
    return NextResponse.json(
      { error: err?.message || "Integrity check failed" },
      { status: 500 }
    );
  }
}
