"use client";

import React, { useState } from "react";
import { Check, ClipboardPaste, KeyRound, Loader2, ShieldCheck, X } from "lucide-react";
import type { ClaimableCheckoutSessionDTO } from "@/app/api/student/pending-sessions/route";

interface ClaimExpiredPassBannerProps {
  sessions: ClaimableCheckoutSessionDTO[];
  onClaimSuccess: (result: {
    orderId: string;
    status: "PAID" | "PENDING";
    registration: any;
    message: string;
  }) => void;
  onDismissSession: (orderId: string) => void;
}

export function ClaimExpiredPassBanner({
  sessions,
  onClaimSuccess,
  onDismissSession,
}: ClaimExpiredPassBannerProps) {
  const [utrByOrder, setUtrByOrder] = useState<Record<string, string>>({});
  const [submittingOrderId, setSubmittingOrderId] = useState<string | null>(null);
  const [errorByOrder, setErrorByOrder] = useState<Record<string, string>>({});
  const [pastedOrderId, setPastedOrderId] = useState<string | null>(null);

  if (!sessions || sessions.length === 0) return null;

  const handlePaste = async (orderId: string) => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.readText) return;
      const raw = await navigator.clipboard.readText();
      const digits = (raw || "").replace(/\D/g, "").slice(0, 12);
      if (digits) {
        setUtrByOrder((prev) => ({ ...prev, [orderId]: digits }));
        setErrorByOrder((prev) => ({ ...prev, [orderId]: "" }));
        setPastedOrderId(orderId);
        setTimeout(() => setPastedOrderId(null), 2000);
      }
    } catch {
      // Clipboard permission denied; user can paste manually
    }
  };

  const handleSubmit = async (e: React.FormEvent, session: ClaimableCheckoutSessionDTO) => {
    e.preventDefault();
    const utr = (utrByOrder[session.orderId] || session.submittedUtr || "").replace(/\D/g, "").trim();

    if (!/^\d{12}$/.test(utr)) {
      setErrorByOrder((prev) => ({
        ...prev,
        [session.orderId]: "Enter the exact 12-digit numeric UTR from your UPI receipt.",
      }));
      return;
    }

    setSubmittingOrderId(session.orderId);
    setErrorByOrder((prev) => ({ ...prev, [session.orderId]: "" }));

    try {
      const { getCurrentIdToken } = await import("@/lib/firebase/auth");
      const token = await getCurrentIdToken(false).catch(() => null);
      if (!token) {
        setErrorByOrder((prev) => ({
          ...prev,
          [session.orderId]: "Session expired. Please sign in again to claim your pass.",
        }));
        return;
      }

      const res = await fetch("/api/student/claim-pass", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orderId: session.orderId,
          utr,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorByOrder((prev) => ({
          ...prev,
          [session.orderId]: data.error || "Could not verify UTR. Please check the digits and try again.",
        }));
        return;
      }

      onClaimSuccess({
        orderId: session.orderId,
        status: data.status,
        registration: data.registration,
        message: data.message,
      });
    } catch {
      setErrorByOrder((prev) => ({
        ...prev,
        [session.orderId]: "Network error while verifying UTR. Please try again.",
      }));
    } finally {
      setSubmittingOrderId(null);
    }
  };

  return (
    <div className="space-y-3" aria-label="Incomplete payment recovery">
      {sessions.map((session) => {
        const currentUtr = utrByOrder[session.orderId] ?? session.submittedUtr ?? "";
        const isSubmitting = submittingOrderId === session.orderId;
        const errorMsg = errorByOrder[session.orderId];
        const digitCount = currentUtr.length;

        return (
          <section
            key={session.orderId}
            className="rounded-2xl bg-white border border-slate-200/90 shadow-xs overflow-hidden transition-colors"
          >
            {/* Top slim utility strip */}
            <div className="px-4 py-2.5 bg-slate-50/90 border-b border-slate-200/75 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-[#E78023]/12 text-[#C25E08] flex items-center justify-center shrink-0">
                  <KeyRound className="w-3.5 h-3.5" />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 truncate">
                  Incomplete Payment Recovery
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="hidden sm:inline-block font-mono text-[10px] font-semibold text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-md tabular-nums">
                  {session.orderId}
                </span>
                <button
                  type="button"
                  onClick={() => onDismissSession(session.orderId)}
                  aria-label={`Dismiss recovery prompt for ${session.eventName}`}
                  title="Dismiss if you did not complete this payment"
                  className="min-w-[36px] min-h-[36px] sm:min-w-[28px] sm:min-h-[28px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Ticket-stub asymmetric workspace: Left context, Right UTR action */}
            <form
              onSubmit={(e) => handleSubmit(e, session)}
              className="p-4 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              {/* Left: Event & Amount */}
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <h3 className="font-heading font-bold text-base text-slate-900 truncate">
                    {session.eventName}
                  </h3>
                  <span className="font-mono font-bold text-sm text-[#17458F] bg-blue-50/80 border border-blue-200/80 px-2 py-0.5 rounded-md tabular-nums shrink-0">
                    ₹{Number(session.amount || 0).toFixed(2)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-xl">
                  Paid via UPI but closed the tab before your pass appeared? Enter your 12-digit UTR from GPay, PhonePe, or Paytm to unlock it.
                </p>
              </div>

              {/* Right: Focused 12-digit UTR Input + Unlock Action */}
              <div className="w-full lg:w-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                <div className="relative flex-1 sm:w-72">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={12}
                    value={currentUtr}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 12);
                      setUtrByOrder((prev) => ({ ...prev, [session.orderId]: digits }));
                      if (errorMsg) {
                        setErrorByOrder((prev) => ({ ...prev, [session.orderId]: "" }));
                      }
                    }}
                    placeholder="12-digit UTR (e.g. 634569197978)"
                    aria-label={`12-digit UTR for ${session.eventName}`}
                    className="w-full min-h-[44px] pl-3.5 pr-20 rounded-xl bg-slate-50 border border-slate-300 font-mono text-base sm:text-sm font-semibold tracking-wider text-slate-900 placeholder:text-slate-400 placeholder:font-sans placeholder:tracking-normal placeholder:text-xs focus:outline-none focus:bg-white focus:border-[#17458F] focus:ring-2 focus:ring-[#17458F]/15 transition-all tabular-nums"
                  />

                  <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded tabular-nums ${
                        digitCount === 12
                          ? "text-emerald-700 bg-emerald-50"
                          : "text-slate-400"
                      }`}
                    >
                      {digitCount}/12
                    </span>
                    <button
                      type="button"
                      onClick={() => handlePaste(session.orderId)}
                      title="Paste UTR from clipboard"
                      aria-label="Paste UTR from clipboard"
                      className="min-h-[34px] px-2 rounded-lg bg-white border border-slate-200 hover:border-slate-300 text-slate-600 hover:text-[#17458F] text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      {pastedOrderId === session.orderId ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <ClipboardPaste className="w-3 h-3" />
                      )}
                      <span>{pastedOrderId === session.orderId ? "Pasted" : "Paste"}</span>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || digitCount !== 12}
                  className="min-h-[44px] px-5 rounded-xl bg-[#17458F] hover:bg-[#123670] disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Unlock Pass</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {errorMsg && (
              <div
                role="alert"
                className="px-4 sm:px-5 pb-3.5 text-xs font-medium text-rose-700 flex items-center gap-1.5"
              >
                <span>{errorMsg}</span>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
