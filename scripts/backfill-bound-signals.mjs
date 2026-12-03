#!/usr/bin/env node
import admin from "firebase-admin";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const apply = process.argv.includes("--apply");

// Load GOOGLE_APPLICATION_CREDENTIALS from .env.local if not already set
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  try {
    const envRaw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
    const m = envRaw.match(/^GOOGLE_APPLICATION_CREDENTIALS=(.+)$/m);
    if (m) process.env.GOOGLE_APPLICATION_CREDENTIALS = m[1].trim().replace(/^["']|["']$/g, "");
  } catch {
    // ignore
  }
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
  });
}

const db = admin.firestore();

function buildBoundSignal({
  utr,
  bankUtr,
  syntheticUtr,
  source,
  amount,
  payerName,
  matchedAt,
  sessionId,
  sessionAmount,
}) {
  const cleanUtr = String(utr || "").trim();
  const mergedBankUtr = bankUtr || (/^\d{12}$/.test(cleanUtr) ? cleanUtr : null);
  const mergedSynthUtr = syntheticUtr || (cleanUtr.startsWith("AUTO-PTM-") ? cleanUtr : null);

  let resolvedSource = String(source || "SRC PayHook").trim();
  if (mergedBankUtr && mergedSynthUtr) {
    resolvedSource = "SMS & Paytm";
  }

  return {
    utr: cleanUtr,
    ...(mergedBankUtr ? { bankUtr: mergedBankUtr } : {}),
    ...(mergedSynthUtr ? { syntheticUtr: mergedSynthUtr } : {}),
    source: resolvedSource,
    amount: Number(amount || 0),
    payerName: payerName ?? null,
    matchedAt: matchedAt || new Date().toISOString(),
    ...(sessionId ? { sessionId } : {}),
    ...(sessionAmount > 0 ? { sessionAmount: Number(sessionAmount) } : {}),
  };
}

async function main() {
  console.log(`Running boundSignal backfill (${apply ? "APPLY" : "DRY-RUN"})...`);

  const [paidSnap, signalsSnap, sessionsSnap] = await Promise.all([
    db.collection("registrations").where("paymentStatus", "==", "PAID").get(),
    db.collection("verified_upi_payments").get(),
    db.collection("active_checkout_sessions").where("status", "==", "COMPLETED").get(),
  ]);

  const signalsByUtr = new Map();
  const signalsByRegId = new Map();
  const signalsByOrderId = new Map();
  for (const d of signalsSnap.docs) {
    const data = d.data();
    const utr = String(data.utr || d.id).trim();
    const item = { id: d.id, utr, ...data };
    signalsByUtr.set(utr, item);
    const regId = data.claimedByRegistrationId || data.matchedRegistrationId;
    const ordId = data.claimedByOrderId || data.matchedOrderId;
    if (regId) signalsByRegId.set(String(regId).trim(), item);
    if (ordId) signalsByOrderId.set(String(ordId).trim(), item);
  }

  const sessionsByOrderId = new Map();
  for (const d of sessionsSnap.docs) {
    const data = d.data();
    const oid = String(data.orderId || d.id).trim();
    sessionsByOrderId.set(oid, data);
  }

  let alreadyBound = 0;
  let manualSkipped = 0;
  let updated = 0;
  let noProof = 0;

  let batch = db.batch();
  let batchCount = 0;

  for (const docSnap of paidSnap.docs) {
    const r = docSnap.data();
    if (r.paymentDetails?.boundSignal?.utr) {
      alreadyBound++;
      continue;
    }

    const payId = String(r.paymentId || "").trim();
    const bankUtr = String(r.paymentDetails?.bankUtr || "").trim();
    const synthUtr = String(r.paymentDetails?.syntheticUtr || r.paymentDetails?.gatewaySignalId || "").trim();
    const orderId = String(r.orderId || "").trim();
    const regId = String(r.registrationId || docSnap.id).trim();

    const sig =
      (bankUtr ? signalsByUtr.get(bankUtr) : null) ||
      (payId ? signalsByUtr.get(payId) : null) ||
      (synthUtr ? signalsByUtr.get(synthUtr) : null) ||
      signalsByRegId.get(docSnap.id) ||
      signalsByRegId.get(regId) ||
      (orderId ? signalsByOrderId.get(orderId) : null);

    const sess = orderId ? sessionsByOrderId.get(orderId) : null;

    if (!sig && !sess) {
      const vb = String(r.verifiedBy || "").toLowerCase();
      if (vb.includes("admin") || vb.includes("treasurer") || vb.includes("manual") || Number(r.amountPaid || 0) <= 0) {
        manualSkipped++;
      } else {
        noProof++;
      }
      continue;
    }

    const resolvedUtr = String(sig?.utr || sess?.utr || payId || bankUtr || synthUtr).trim();
    if (!resolvedUtr) {
      noProof++;
      continue;
    }

    const boundSignal = buildBoundSignal({
      utr: resolvedUtr,
      bankUtr: bankUtr || (/^\d{12}$/.test(resolvedUtr) ? resolvedUtr : null),
      syntheticUtr: synthUtr || (resolvedUtr.startsWith("AUTO-PTM-") ? resolvedUtr : null),
      source: sig?.source || sig?.sender || (resolvedUtr.startsWith("AUTO-PTM-") ? "Paytm Notification" : "Google Messages (SMS)"),
      amount: Number(sess?.receivedAmount || sess?.amount || sig?.amount || r.amountPaid || 0),
      payerName: sig?.payerName || sess?.payerName || r.payerName || null,
      matchedAt: sig?.matchedAt || sess?.completedAt || sess?.paidAt || r.verifiedAt || r.paidAt || new Date().toISOString(),
      sessionId: orderId || null,
      sessionAmount: Number(sess?.receivedAmount || sess?.amount || 0) || null,
    });

    if (updated < 5) {
      console.log(`Sample [${docSnap.id}] (${r.participantName || r.leaderName || "Student"}):`, boundSignal);
    }

    if (apply) {
      batch.update(docSnap.ref, {
        "paymentDetails.boundSignal": boundSignal,
      });
      batchCount++;
      if (batchCount >= 400) {
        await batch.commit();
        batch = db.batch();
        batchCount = 0;
      }
    }
    updated++;
  }

  if (apply && batchCount > 0) {
    await batch.commit();
  }

  console.log({
    totalPaid: paidSnap.size,
    alreadyBound,
    newlyBound: updated,
    manualOrFreeSkipped: manualSkipped,
    noProofFound: noProof,
    mode: apply ? "APPLIED" : "DRY-RUN",
  });
}

main().catch((err) => {
  console.error("Backfill error:", err);
  process.exit(1);
});
