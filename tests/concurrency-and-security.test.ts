import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkRateLimit } from "../src/lib/firebase/authServer";
import {
  isTerminalBlockedForPayment,
  canCheckInRegistration,
  canTransitionPaymentStatus,
} from "../src/lib/payments/stateMachine";
import { findAutoApprovableMatch } from "../src/lib/payments/multiDimensionalEngine";

/**
 * In-memory transactional simulator to verify concurrency invariants:
 * - 1:1 UTR claim exclusivity
 * - Atomic rollback on registration write failure
 * - Concurrent Bank SMS + Paytm handling
 * - Revert & cancellation race protection
 */
class InMemoryTransactionalLedger {
  ledger = new Map<string, any>();
  registrations = new Map<string, any>();
  sessions = new Map<string, any>();
  auditTrail: any[] = [];
  private lock = false;

  async runAtomicClaim(params: {
    utr: string;
    registrationId: string;
    orderId?: string;
    amount: number;
    simulateRegWriteFailure?: boolean;
  }): Promise<{ ok: boolean; status: number; error?: string; alreadyPaid?: boolean }> {
    while (this.lock) {
      await new Promise((r) => setTimeout(r, 1));
    }
    this.lock = true;
    const ledgerSnapshot = new Map(this.ledger);
    const regSnapshot = new Map(this.registrations);
    const sessSnapshot = new Map(this.sessions);

    try {
      const reg = this.registrations.get(params.registrationId);
      if (!reg) return { ok: false, status: 404, error: "Registration not found" };

      const term = isTerminalBlockedForPayment(reg);
      if (!term.allowed) return { ok: false, status: 409, error: term.reason };

      if (reg.paymentStatus === "PAID" && reg.paymentId === params.utr) {
        return { ok: true, status: 200, alreadyPaid: true };
      }

      const existingLedger = this.ledger.get(params.utr);
      if (
        existingLedger?.claimedByRegistrationId &&
        existingLedger.claimedByRegistrationId !== params.registrationId &&
        existingLedger.status === "MATCHED"
      ) {
        return { ok: false, status: 409, error: "UTR already claimed by another registration" };
      }

      // Mutate ledger + session + registration atomically
      this.ledger.set(params.utr, {
        utr: params.utr,
        amount: params.amount,
        status: "MATCHED",
        claimedByRegistrationId: params.registrationId,
        claimedByOrderId: params.orderId || null,
      });

      if (params.orderId) {
        this.sessions.set(params.orderId, {
          ...(this.sessions.get(params.orderId) || {}),
          status: "COMPLETED",
          registrationId: params.registrationId,
          utr: params.utr,
        });
      }

      if (params.simulateRegWriteFailure) {
        throw new Error("Simulated Firestore write failure on registrations");
      }

      this.registrations.set(params.registrationId, {
        ...reg,
        status: "CONFIRMED",
        paymentStatus: "PAID",
        paymentId: params.utr,
      });

      this.auditTrail.push({
        operation: "PAYMENT_FINALIZED",
        utr: params.utr,
        registrationId: params.registrationId,
      });

      return { ok: true, status: 200 };
    } catch (err: any) {
      // Atomic rollback
      this.ledger = ledgerSnapshot;
      this.registrations = regSnapshot;
      this.sessions = sessSnapshot;
      return { ok: false, status: 500, error: err?.message };
    } finally {
      this.lock = false;
    }
  }
}

describe("Concurrency, Atomic Finalization & Security Scenarios", () => {
  it("prevents two simultaneous registrations from claiming the same UTR", async () => {
    const store = new InMemoryTransactionalLedger();
    store.registrations.set("REG-1", { id: "REG-1", status: "PENDING", paymentStatus: "PENDING" });
    store.registrations.set("REG-2", { id: "REG-2", status: "PENDING", paymentStatus: "PENDING" });
    store.ledger.set("581971083833", { utr: "581971083833", amount: 20.01, status: "UNCLAIMED" });

    const [r1, r2] = await Promise.all([
      store.runAtomicClaim({ utr: "581971083833", registrationId: "REG-1", amount: 20.01 }),
      store.runAtomicClaim({ utr: "581971083833", registrationId: "REG-2", amount: 20.01 }),
    ]);

    const successes = [r1, r2].filter((r) => r.ok);
    const conflicts = [r1, r2].filter((r) => r.status === 409);
    assert.equal(successes.length, 1);
    assert.equal(conflicts.length, 1);
    assert.equal(store.ledger.get("581971083833").claimedByRegistrationId, "REG-1");
  });

  it("rolls back ledger claim atomically if registration write fails", async () => {
    const store = new InMemoryTransactionalLedger();
    store.registrations.set("REG-1", { id: "REG-1", status: "PENDING", paymentStatus: "PENDING" });
    store.ledger.set("186046392733", { utr: "186046392733", amount: 20.01, status: "UNCLAIMED" });

    const res = await store.runAtomicClaim({
      utr: "186046392733",
      registrationId: "REG-1",
      amount: 20.01,
      simulateRegWriteFailure: true,
    });

    assert.equal(res.ok, false);
    assert.equal(store.ledger.get("186046392733").status, "UNCLAIMED");
    assert.equal(store.registrations.get("REG-1").paymentStatus, "PENDING");
  });

  it("blocks payment confirmation on CANCELLED or reverted passes", async () => {
    const store = new InMemoryTransactionalLedger();
    store.registrations.set("REG-CANCEL", { id: "REG-CANCEL", status: "CANCELLED", paymentStatus: "PENDING" });
    store.registrations.set("REG-REVERT", {
      id: "REG-REVERT",
      status: "PENDING",
      paymentStatus: "PENDING",
      revertedByAdminAt: "2026-12-01T00:00:00Z",
    });

    const cancelRes = await store.runAtomicClaim({ utr: "111122223333", registrationId: "REG-CANCEL", amount: 20.01 });
    const revertRes = await store.runAtomicClaim({ utr: "444455556666", registrationId: "REG-REVERT", amount: 20.01 });

    assert.equal(cancelRes.ok, false);
    assert.equal(cancelRes.status, 409);
    assert.equal(revertRes.ok, false);
    assert.equal(revertRes.status, 409);
  });

  it("handles duplicate webhook delivery idempotently without creating duplicate audit entries", async () => {
    const store = new InMemoryTransactionalLedger();
    store.registrations.set("REG-1", { id: "REG-1", status: "PENDING", paymentStatus: "PENDING" });

    const first = await store.runAtomicClaim({ utr: "670031044117", registrationId: "REG-1", amount: 21.01 });
    const second = await store.runAtomicClaim({ utr: "670031044117", registrationId: "REG-1", amount: 21.01 });

    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(second.alreadyPaid, true);
    assert.equal(store.auditTrail.length, 1);
  });

  it("prioritizes Bank SMS 12-digit UTR over synthetic Paytm signal when both arrive together", () => {
    const reg = {
      id: "REG-1",
      registrationId: "REG-1",
      orderId: "SRC-PTM-100",
      participantName: "Harsh Shende",
      amountPaid: 3.01,
      registeredAt: "2026-12-01T00:00:00.000Z",
    };
    const paytmCand = {
      utr: "AUTO-PTM-ABCD1234",
      amount: 3.01,
      payerName: "Harsh Shende",
      orderId: "SRC-PTM-100",
      timestamp: "2026-12-01T00:01:00.000Z",
      source: "Paytm for Business",
    };
    const smsCand = {
      utr: "633271390699",
      amount: 3.01,
      payerName: "Harsh Shende",
      timestamp: "2026-12-01T00:01:05.000Z",
      source: "Google Messages (SMS)",
    };

    const best = findAutoApprovableMatch(reg, [paytmCand, smsCand]);
    assert.ok(best);
    assert.equal(best.utr, "633271390699");
  });

  it("enforces sliding-window rate limiting", () => {
    const key = `test-rl-${Date.now()}`;
    for (let i = 0; i < 3; i++) {
      assert.equal(checkRateLimit(key, 3, 60_000).allowed, true);
    }
    assert.equal(checkRateLimit(key, 3, 60_000).allowed, false);
  });

  it("enforces state transitions & gate check-in invariants", () => {
    assert.equal(canTransitionPaymentStatus("REFUNDED", "PAID").allowed, false);
    assert.equal(canCheckInRegistration({ status: "CANCELLED", paymentStatus: "PAID" }).allowed, false);
    assert.equal(canCheckInRegistration({ status: "CONFIRMED", paymentStatus: "REFUNDED" }).allowed, false);
  });
});
