/**
 * Authoritative Payment & Registration State Machine + Structured Audit Logger.
 * Prevents illegal state transitions (e.g. CANCELLED -> PAID, REFUNDED -> PAID)
 * and provides correlation-ID-backed diagnostic logging.
 */

export type PaymentLifecycleStatus = "FREE" | "PENDING" | "PAID" | "FAILED" | "REFUNDED";
export type RegistrationLifecycleStatus = "CONFIRMED" | "PENDING" | "WAITLISTED" | "CHECKED_IN" | "CANCELLED";

export interface TransitionCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Validates whether a Firestore document ID is safe (non-empty, no slashes or path traversal).
 */
export function isValidFirestoreId(id: unknown): id is string {
  if (typeof id !== "string") return false;
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 200) return false;
  if (trimmed.includes("/") || trimmed === "." || trimmed === "..") return false;
  return true;
}

/**
 * Checks whether a registration is in a terminal/blocked state that must NOT
 * be automatically or manually flipped to PAID without explicit admin override.
 */
export function isTerminalBlockedForPayment(reg: {
  status?: string;
  paymentStatus?: string;
  refundStatus?: string;
  revertedByAdminAt?: string | null;
}, options?: { allowReverted?: boolean }): TransitionCheckResult {
  const status = String(reg?.status || "").toUpperCase();
  const paymentStatus = String(reg?.paymentStatus || "").toUpperCase();
  const refundStatus = String(reg?.refundStatus || "").toUpperCase();

  if (status === "CANCELLED") {
    return { allowed: false, reason: "Registration is CANCELLED" };
  }
  if (paymentStatus === "REFUNDED" || refundStatus === "PROCESSED") {
    return { allowed: false, reason: "Registration is already REFUNDED" };
  }
  if (paymentStatus === "FAILED") {
    return { allowed: false, reason: "Registration payment is marked FAILED/REJECTED" };
  }
  if (!options?.allowReverted && reg?.revertedByAdminAt) {
    return { allowed: false, reason: "Registration was explicitly reverted by Admin" };
  }
  return { allowed: true };
}

/**
 * Validates whether a registration can be checked in at the event gate.
 */
export function canCheckInRegistration(reg: {
  status?: string;
  paymentStatus?: string;
  refundStatus?: string;
}): TransitionCheckResult {
  const status = String(reg?.status || "").toUpperCase();
  const paymentStatus = String(reg?.paymentStatus || "").toUpperCase();
  const refundStatus = String(reg?.refundStatus || "").toUpperCase();

  if (status === "CANCELLED") {
    return { allowed: false, reason: "Cannot check in a CANCELLED registration" };
  }
  if (status === "CHECKED_IN") {
    return { allowed: false, reason: "Pass is already CHECKED_IN" };
  }
  if (paymentStatus === "PENDING") {
    return { allowed: false, reason: "Payment is still PENDING verification" };
  }
  if (paymentStatus === "FAILED") {
    return { allowed: false, reason: "Payment FAILED or was rejected" };
  }
  if (paymentStatus === "REFUNDED" || refundStatus === "PROCESSED") {
    return { allowed: false, reason: "Pass has been REFUNDED" };
  }
  return { allowed: true };
}

/**
 * Validates payment status transitions.
 */
export function canTransitionPaymentStatus(
  fromStatus: string | undefined,
  toStatus: PaymentLifecycleStatus
): TransitionCheckResult {
  const from = String(fromStatus || "PENDING").toUpperCase();
  if (from === toStatus) return { allowed: true };

  const allowedMap: Record<string, PaymentLifecycleStatus[]> = {
    FREE: ["FREE", "REFUNDED"],
    PENDING: ["PAID", "FAILED", "PENDING"],
    PAID: ["PENDING", "REFUNDED"],
    FAILED: ["PENDING"],
    REFUNDED: ["REFUNDED"],
  };

  const allowedTargets = allowedMap[from] || [];
  if (!allowedTargets.includes(toStatus)) {
    return { allowed: false, reason: `Illegal payment transition: ${from} -> ${toStatus}` };
  }
  return { allowed: true };
}

export interface PaymentAuditEvent {
  operation: string;
  outcome: "SUCCESS" | "REJECTED" | "ERROR" | "SKIPPED";
  correlationId?: string;
  registrationId?: string | null;
  orderId?: string | null;
  utr?: string | null;
  eventId?: string | null;
  reason?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Emits structured, secret-free diagnostic logs for payment & registration lifecycle events.
 */
export function logPaymentAuditEvent(event: PaymentAuditEvent): void {
  const entry = {
    ts: new Date().toISOString(),
    correlationId: event.correlationId || `cor_${Date.now().toString(36)}`,
    operation: event.operation,
    outcome: event.outcome,
    registrationId: event.registrationId || null,
    orderId: event.orderId || null,
    utr: event.utr || null,
    eventId: event.eventId || null,
    reason: event.reason || null,
    ...(event.metadata ? { metadata: event.metadata } : {}),
  };
  if (event.outcome === "ERROR") {
    console.error("[PAYMENT_AUDIT]", JSON.stringify(entry));
  } else if (event.outcome === "REJECTED") {
    console.warn("[PAYMENT_AUDIT]", JSON.stringify(entry));
  } else {
    console.info("[PAYMENT_AUDIT]", JSON.stringify(entry));
  }
}
