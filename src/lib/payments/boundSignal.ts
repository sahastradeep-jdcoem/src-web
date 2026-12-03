export interface BoundSignalProof {
  utr: string;
  bankUtr?: string | null;
  syntheticUtr?: string | null;
  source: string;
  amount: number;
  payerName?: string | null;
  matchedAt: string;
  sessionId?: string | null;
  sessionAmount?: number | null;
}

/**
 * Builds a compact, self-contained payment proof object stored directly on
 * `registrations/{id}.paymentDetails.boundSignal` so admin audit, badge display,
 * and amount reconciliation never depend on a bounded rolling listener window.
 */
export function buildBoundSignal(params: {
  utr: string;
  bankUtr?: string | null;
  syntheticUtr?: string | null;
  source?: string | null;
  amount: number;
  payerName?: string | null;
  matchedAt?: string;
  sessionId?: string | null;
  sessionAmount?: number | null;
  existing?: Partial<BoundSignalProof> | null;
}): BoundSignalProof {
  const existing = params.existing || {};
  const cleanUtr = String(params.utr || existing.utr || "").trim();
  const mergedBankUtr =
    params.bankUtr ||
    existing.bankUtr ||
    (/^\d{12}$/.test(cleanUtr) ? cleanUtr : null);
  const mergedSynthUtr =
    params.syntheticUtr ||
    existing.syntheticUtr ||
    (cleanUtr.startsWith("AUTO-PTM-") ? cleanUtr : null);

  let source = String(params.source || existing.source || "SRC PayHook").trim();
  const srcLower = source.toLowerCase();
  const existingLower = String(existing.source || "").toLowerCase();

  // Preserve dual-signal provenance when both Bank SMS (12-digit) and Paytm (AUTO-PTM-) exist
  if (
    (mergedBankUtr && mergedSynthUtr) ||
    (srcLower.includes("sms") && existingLower.includes("paytm")) ||
    (srcLower.includes("paytm") && existingLower.includes("sms"))
  ) {
    source = "SMS & Paytm";
  }

  const resolvedSessionId = params.sessionId || existing.sessionId || null;
  const resolvedSessionAmt = Number(params.sessionAmount || existing.sessionAmount || 0);

  return {
    utr: cleanUtr,
    ...(mergedBankUtr ? { bankUtr: mergedBankUtr } : {}),
    ...(mergedSynthUtr ? { syntheticUtr: mergedSynthUtr } : {}),
    source,
    amount: Number(params.amount || existing.amount || 0),
    payerName: params.payerName ?? existing.payerName ?? null,
    matchedAt: params.matchedAt || existing.matchedAt || new Date().toISOString(),
    ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
    ...(resolvedSessionAmt > 0 ? { sessionAmount: resolvedSessionAmt } : {}),
  };
}
