import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  extractUtrFromText,
  extractAmountFromText,
  extractTimestampFromNotificationContent,
  isPromotionalOrMarketingNotification,
  isNameCompatible,
} from "../src/lib/payments/textParser";
import {
  evaluateCandidateAgainstRegistration,
  findBestMultiDimensionalMatch,
  findAutoApprovableMatch,
} from "../src/lib/payments/multiDimensionalEngine";
import { generateDeterministicSyntheticUtr } from "../src/lib/payments/syntheticUtr";
import {
  isValidFirestoreId,
  isTerminalBlockedForPayment,
  canCheckInRegistration,
  canTransitionPaymentStatus,
} from "../src/lib/payments/stateMachine";

describe("Text Parser (Bank SMS & Paytm Notifications)", () => {
  it("extracts 12-digit UTR from Canara Bank SMS and ignores balance", () => {
    const sms =
      "JD-CANBNK-S: Dear Customer, Acct XXX885 credited with INR 20.01 on 30/11/26 from NANDINI MAHA; UPI:581971083833; Bal INR 37,627.16-CanaraBank";
    assert.equal(extractUtrFromText(sms), "581971083833");
    assert.equal(extractAmountFromText(sms), 20.01);
  });

  it("does not mistake Total Bal for transaction amount", () => {
    const sms = "Total Bal: INR 50000.00. Credited with INR 40.01 via UPI Ref: 670031044117";
    assert.equal(extractAmountFromText(sms), 40.01);
    assert.equal(extractUtrFromText(sms), "670031044117");
  });

  it("excludes 91-prefixed 10-digit Indian mobile numbers from UTR extraction", () => {
    const sms = "Payment alert from Ref: 919876543210. Actual UPI: 186046392733 for INR 20.01";
    assert.equal(extractUtrFromText(sms), "186046392733");
  });

  it("rejects debit alerts and promotional SMS while accepting genuine credit alerts", () => {
    assert.equal(
      isPromotionalOrMarketingNotification("HDFC", "Acct XX123 has been debited by INR 500.00").isPromotional,
      true
    );
    assert.equal(
      isPromotionalOrMarketingNotification("LOAN", "Pre-approved personal loan up to Rs 5,00,000!").isPromotional,
      true
    );
    assert.equal(
      isPromotionalOrMarketingNotification("Paytm", "₹20.01 Paid by Unnati Pawde").isPromotional,
      false
    );
  });

  it("parses IST timestamp consistently without timezone drift", () => {
    const d = extractTimestampFromNotificationContent("Credited on 30/11/26 at 10:33:46 PM");
    assert.equal(d.toISOString(), "2026-11-30T17:03:46.000Z");
  });
});

describe("Multi-Dimensional Matching Engine", () => {
  const baseReg = {
    id: "SRC-KAL-26-ABC123",
    registrationId: "SRC-KAL-26-ABC123",
    orderId: "SRC-PTM-125659-291",
    participantName: "Nandini Nikas",
    amountPaid: 20.01,
    phone: "7057115397",
    registeredAt: "2026-11-30T16:12:00.000Z",
  };

  it("prioritizes exact 12-digit manual UTR match even when payer is a 3rd party", () => {
    const regWithManual = { ...baseReg, submittedUtr: "581971083833", paymentId: "581971083833" };
    const cand = {
      utr: "581971083833",
      amount: 20.01,
      payerName: "NANDINI MAHA",
      timestamp: "2026-11-30T16:13:04.082Z",
      source: "Google Messages (SMS)",
    };
    const match = findAutoApprovableMatch(regWithManual, [cand]);
    assert.ok(match);
    assert.equal(match.isEligibleForAutoApproval, true);
    assert.ok(match.matchedDimensions.includes("100% Bank UTR Match"));
  });

  it("rejects mismatched 12-digit manual UTR even if amount and name match", () => {
    const regWithManual = { ...baseReg, submittedUtr: "581971083833", paymentId: "581971083833" };
    const wrongCand = {
      utr: "999988887777",
      amount: 20.01,
      payerName: "Nandini Nikas",
      orderId: "SRC-PTM-125659-291",
      timestamp: "2026-11-30T16:13:04.082Z",
      source: "Google Messages (SMS)",
    };
    const match = evaluateCandidateAgainstRegistration(wrongCand, regWithManual);
    assert.equal(match, null);
  });

  it("disqualifies conflicting micro-paisa offsets (20.01 vs 20.02) and mixed round vs micro-paisa (50.00 vs 50.01)", () => {
    const wrongMicro = {
      utr: "670085949451",
      amount: 20.02,
      payerName: "Nandini Nikas",
      timestamp: "2026-11-30T16:13:00.000Z",
      source: "Google Messages (SMS)",
    };
    const evalWrong = evaluateCandidateAgainstRegistration(wrongMicro, baseReg);
    assert.ok(evalWrong);
    assert.equal(evalWrong.matchedDimensions.includes("Fee Match (±₹1)"), false);

    const mixedRound = {
      utr: "111122223333",
      amount: 50.01,
      payerName: "Nandini Nikas",
      timestamp: "2026-11-30T16:13:00.000Z",
      source: "Google Messages (SMS)",
    };
    const evalMixed = evaluateCandidateAgainstRegistration(mixedRound, { ...baseReg, amountPaid: 50.0 });
    assert.ok(evalMixed);
    assert.equal(evalMixed.matchedDimensions.includes("Fee Match (±₹1)"), false);
  });

  it("disqualifies MERGED signals and signals claimed by another registration", () => {
    const mergedCand = {
      utr: "AUTO-PTM-123456",
      amount: 20.01,
      orderId: "SRC-PTM-125659-291",
      status: "MERGED",
      source: "Paytm for Business",
    };
    assert.equal(evaluateCandidateAgainstRegistration(mergedCand, baseReg), null);

    const claimedCand = {
      utr: "581971083833",
      amount: 20.01,
      claimedByRegistrationId: "SRC-OTHER-999",
      source: "Google Messages (SMS)",
    };
    assert.equal(evaluateCandidateAgainstRegistration(claimedCand, baseReg), null);
  });

  it("never auto-approves ambiguous amount-only signal without identity anchor", () => {
    const ambiguousCand = {
      utr: "123456789012",
      amount: 20.01,
      timestamp: "2026-11-30T16:13:00.000Z",
      source: "Google Messages (SMS)",
    };
    const best = findBestMultiDimensionalMatch(baseReg, [ambiguousCand]);
    assert.ok(best);
    assert.equal(best.isEligibleForAutoApproval, false);
  });
});

describe("Payment & Registration State Machine", () => {
  it("validates Firestore IDs safely", () => {
    assert.equal(isValidFirestoreId("SRC-KAL-26-ABC123"), true);
    assert.equal(isValidFirestoreId("bad/id"), false);
    assert.equal(isValidFirestoreId(".."), false);
    assert.equal(isValidFirestoreId(""), false);
  });

  it("blocks terminal states from payment activation", () => {
    assert.equal(isTerminalBlockedForPayment({ status: "CANCELLED", paymentStatus: "PENDING" }).allowed, false);
    assert.equal(isTerminalBlockedForPayment({ status: "CONFIRMED", paymentStatus: "REFUNDED" }).allowed, false);
    assert.equal(isTerminalBlockedForPayment({ status: "CONFIRMED", refundStatus: "PROCESSED" }).allowed, false);
    assert.equal(isTerminalBlockedForPayment({ status: "CONFIRMED", paymentStatus: "FAILED" }).allowed, false);
    assert.equal(
      isTerminalBlockedForPayment({ status: "PENDING", paymentStatus: "PENDING", revertedByAdminAt: "2026-11-30T00:00:00Z" }).allowed,
      false
    );
    assert.equal(
      isTerminalBlockedForPayment(
        { status: "PENDING", paymentStatus: "PENDING", revertedByAdminAt: "2026-11-30T00:00:00Z" },
        { allowReverted: true }
      ).allowed,
      true
    );
  });

  it("enforces gate check-in guards", () => {
    assert.equal(canCheckInRegistration({ status: "CONFIRMED", paymentStatus: "PAID" }).allowed, true);
    assert.equal(canCheckInRegistration({ status: "CONFIRMED", paymentStatus: "FREE" }).allowed, true);
    assert.equal(canCheckInRegistration({ status: "CANCELLED", paymentStatus: "PAID" }).allowed, false);
    assert.equal(canCheckInRegistration({ status: "CONFIRMED", paymentStatus: "PENDING" }).allowed, false);
    assert.equal(canCheckInRegistration({ status: "CONFIRMED", paymentStatus: "FAILED" }).allowed, false);
    assert.equal(canCheckInRegistration({ status: "CONFIRMED", paymentStatus: "REFUNDED" }).allowed, false);
    assert.equal(canCheckInRegistration({ status: "CONFIRMED", paymentStatus: "PAID", refundStatus: "PROCESSED" }).allowed, false);
    assert.equal(canCheckInRegistration({ status: "CHECKED_IN", paymentStatus: "PAID" }).allowed, false);
  });

  it("enforces valid payment status transitions", () => {
    assert.equal(canTransitionPaymentStatus("PENDING", "PAID").allowed, true);
    assert.equal(canTransitionPaymentStatus("PAID", "REFUNDED").allowed, true);
    assert.equal(canTransitionPaymentStatus("REFUNDED", "PAID").allowed, false);
    assert.equal(canTransitionPaymentStatus("FAILED", "PAID").allowed, false);
    assert.equal(canTransitionPaymentStatus("FREE", "PAID").allowed, false);
  });

  it("generates deterministic synthetic UTRs for identical payloads in the same bucket", () => {
    const ts = new Date("2026-11-30T16:10:15.000Z").getTime();
    const u1 = generateDeterministicSyntheticUtr("Unnati Pawde", 20.01, "₹20.01 Received from Unnati Pawde", ts);
    const u2 = generateDeterministicSyntheticUtr("Unnati Pawde", 20.01, "₹20.01 Received from Unnati Pawde", ts + 5000);
    assert.equal(u1, u2);
    assert.ok(u1.startsWith("AUTO-PTM-"));
  });

  it("checks name compatibility accurately", () => {
    assert.equal(isNameCompatible("UNNATI PAWDE", "Unnati Pawde"), true);
    assert.equal(isNameCompatible("NANDINI MAHA", "Ashish Bagde"), false);
  });

  it("rejects stale (>24h) name-only signals and fake UTRs without Order/Pass/Amount match", () => {
    const fakeReg = {
      id: "SRC-PTM-648668-610",
      orderId: "SRC-PTM-648668-610",
      paymentId: "000000033333",
      participantName: "Harsh Shende",
      amountPaid: 10.01,
      createdAt: "2026-12-05T17:00:00.000Z",
    };

    // 43.8-day-old unclaimed signal with matching name only
    const staleCand = {
      utr: "AUTO-PTM-OLD1234",
      amount: 1.01,
      payerName: "Harsh Shende",
      timestamp: "2026-10-22T22:03:00.000Z",
      source: "verified_upi_payments",
    };
    assert.equal(evaluateCandidateAgainstRegistration(staleCand, fakeReg), null);
    assert.equal(findBestMultiDimensionalMatch(fakeReg, [staleCand]), null);
    assert.equal(findAutoApprovableMatch(fakeReg, [staleCand]), null);

    // Same-day (<24h) synthetic signal with wrong amount & no Order/Pass ID when student entered 12-digit UTR
    const recentWrongAmountCand = {
      utr: "AUTO-PTM-REC1234",
      amount: 50.0,
      payerName: "Harsh Shende",
      timestamp: "2026-12-05T16:00:00.000Z",
      source: "verified_upi_payments",
    };
    assert.equal(evaluateCandidateAgainstRegistration(recentWrongAmountCand, fakeReg), null);
  });
});
