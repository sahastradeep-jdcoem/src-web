"use client";

import React, { useState, useEffect } from "react";
import { 
  Check, 
  AlertCircle,
  Server,
  CheckCircle2,
  SlidersHorizontal,
  QrCode,
  Building2,
  Sparkles,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { 
  PaymentConfig, 
  getStoredPaymentConfig, 
  updatePaymentConfig, 
  subscribeToPaymentConfig 
} from "@/lib/paymentConfigStore";

interface PaymentConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PaymentConfigModal({ isOpen, onClose }: PaymentConfigModalProps) {
  const [config, setConfig] = useState<PaymentConfig>(getStoredPaymentConfig());
  const [isSaving, setIsSaving] = useState(false);
  const [showSavedToast, setShowSavedToast] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setConfig(getStoredPaymentConfig());
    const unsub = subscribeToPaymentConfig((updated) => {
      setConfig(updated);
    });
    return unsub;
  }, [isOpen]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await updatePaymentConfig({
        gateway: "paytm_business",
        isGatewayActive: config.isGatewayActive,
        instructions: config.instructions,
        paytmMid: config.paytmMid?.trim() || "YICGYk78325672706387",
        paytmMerchantName: config.paytmMerchantName?.trim() || "SRC JDCOEM",
        paytmQrImageUrl: config.paytmQrImageUrl?.trim() || "",
        paytmUpiId: config.paytmUpiId?.trim() || "paytm.s3tuv70@pty",
      }, "Admin / Treasurer");
      setShowSavedToast(true);
      setTimeout(() => setShowSavedToast(false), 3000);
      setTimeout(() => onClose(), 600);
    } catch (err) {
      alert("Failed to save payment configuration. Please check your connection.");
    } finally {
      setIsSaving(false);
    }
  };

  const isPaytm = true;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Payment Gateway & Checkout Provider Settings"
      subtitle="Configure institutional Paytm for Business / UPI checkout parameters."
      maxWidth="3xl"
    >
      <div className="space-y-5 p-1 sm:p-2">
        {/* ACTIVE PROVIDER CARD */}
        <div className="space-y-2">
          <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
            Active Checkout Provider
          </label>
          <div className="grid grid-cols-1 gap-3">
            {/* Paytm for Business Option */}
            <div
              className="p-4 rounded-2xl border text-left relative flex flex-col justify-between bg-gradient-to-br from-indigo-50/90 to-sky-50/60 border-[#002970] ring-2 ring-indigo-200/80 shadow-2xs"
            >
              <div>
                <div className="flex items-center justify-between w-full">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-xs shadow-xs bg-[#002970] text-white">
                      <QrCode className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="font-heading font-extrabold text-sm text-slate-900 tracking-tight">
                        Paytm for Business
                      </div>
                      <div className="text-[11px] text-slate-500 font-medium">Direct Dynamic UPI QR</div>
                    </div>
                  </div>
                  <span className="w-5 h-5 rounded-full bg-[#002970] text-white flex items-center justify-center text-[10px] shadow-xs">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-2.5 leading-relaxed font-medium">
                  Direct Institutional P2M UPI QR with 0% gateway commission, no bank intent block, &amp; zero downtime.
                </p>
              </div>

              <div className="flex items-center gap-1.5 mt-3 flex-wrap">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                  0% Commission
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-100 text-sky-800">
                  Paytm Merchant P2M
                </span>
              </div>
            </div>
          </div>
        </div>


        {/* ----------------- PAYTM FOR BUSINESS PROVIDER VIEW ----------------- */}
        {isPaytm && (
          <div className="space-y-4 pt-1 animate-in fade-in-50 duration-200">
            {/* Header Status Bar */}
            <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-indigo-50/90 via-sky-50/80 to-slate-50 border border-indigo-200/70 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-[#002970] text-white flex items-center justify-center font-extrabold text-sm shadow-md shrink-0">
                  <QrCode className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-heading font-extrabold text-base text-slate-900 tracking-tight">
                      Paytm for Business — Merchant Direct UPI
                    </h4>
                    <Badge variant={config.isGatewayActive ? "success" : "slate"} size="sm">
                      {config.isGatewayActive ? "UPI LIVE" : "PAUSED"}
                    </Badge>
                    <Badge variant="navy" size="sm">
                      {config.paytmMid ? "CONFIGURED" : "CONFIG REQUIRED"}
                    </Badge>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white/90 text-emerald-800 border border-emerald-200/90 shadow-2xs">
                      <Sparkles className="w-3 h-3 text-emerald-600" />
                      0% Commission Direct Settlement
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium mt-1">
                    Direct P2M payments into the SRC JDCOEM institutional merchant account without third-party holds
                  </p>
                </div>
              </div>
            </div>

            {/* Direct Dynamic UPI QR Info Callout */}
            <div className="p-4 rounded-2xl bg-sky-50/60 border border-sky-200/80 space-y-2 text-xs text-sky-950">
              <div className="flex items-center gap-2 font-bold text-sky-900">
                <Building2 className="w-4 h-4 text-sky-700" />
                <span>How Paytm for Business Direct Dynamic UPI Works:</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-slate-700 font-medium text-[11.5px] leading-relaxed">
                <li>
                  <strong className="text-slate-900">0% Bank &amp; Gateway Fees:</strong> Because Paytm for Business is an institutional merchant account (P2M), payments are directly routed to the college council account with zero deductions.
                </li>
                <li>
                  <strong className="text-slate-900">No Browser Intent Blocking:</strong> Institutional merchant accounts are exempt from personal P2P limits and allow 1-tap app launch in GPay, PhonePe, Paytm, and BHIM.
                </li>
                <li>
                  <strong className="text-slate-900">Dynamic Payment Encapsulation:</strong> When a student checks out, the system automatically builds an NPCI UPI specification QR containing the exact registration fee and tracking ID.
                </li>
              </ul>
            </div>

            {/* Paytm Merchant Configuration Fields */}
            <div className="p-5 rounded-2xl bg-white border border-slate-200 space-y-4 shadow-2xs">
              <div className="border-b border-slate-100 pb-2">
                <h5 className="font-heading font-extrabold text-sm text-slate-900 tracking-tight">
                  Merchant Account Parameters
                </h5>
                <p className="text-[11px] text-slate-500 font-medium">
                  Verified credentials from your official Paytm for Business dashboard.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Paytm Merchant ID (MID) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Paytm Merchant ID (MID) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required={isPaytm}
                    value={config.paytmMid ?? ""}
                    onChange={(e) => setConfig({ ...config, paytmMid: e.target.value })}
                    placeholder="e.g. YICGYk78325672706387"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-mono font-medium focus:outline-none focus:ring-2 focus:ring-[#002970] focus:border-transparent transition-all shadow-2xs"
                  />
                  <p className="text-[11px] text-slate-400 font-medium">
                    Found in dashboard.paytm.com → API Keys.
                  </p>
                </div>

                {/* Paytm Merchant UPI ID (VPA) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Merchant UPI ID (VPA) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required={isPaytm}
                    value={config.paytmUpiId ?? ""}
                    onChange={(e) => setConfig({ ...config, paytmUpiId: e.target.value })}
                    placeholder="e.g. paytm.s3tuv70@pty"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-mono font-medium focus:outline-none focus:ring-2 focus:ring-[#002970] focus:border-transparent transition-all shadow-2xs"
                  />
                  <p className="text-[11px] text-slate-400 font-medium">
                    Paytm Business UPI ID receiving funds.
                  </p>
                </div>

                {/* Merchant Display Name */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Merchant / Payee Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required={isPaytm}
                    value={config.paytmMerchantName ?? ""}
                    onChange={(e) => setConfig({ ...config, paytmMerchantName: e.target.value })}
                    placeholder="e.g. SRC JDCOEM"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#002970] focus:border-transparent transition-all shadow-2xs"
                  />
                  <p className="text-[11px] text-slate-400 font-medium">
                    Name displayed on student screens in GPay &amp; PhonePe.
                  </p>
                </div>
              </div>

              {/* SRC PayHook Native Android App Setup */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2.5 mt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-[#002970]" />
                    SRC PayHook Native App Listener
                  </span>
                  <div className="flex items-center gap-2">
                    <a
                      href="/admin/payments"
                      className="text-[10px] font-bold text-[#002970] hover:underline bg-[#002970]/10 px-2 py-0.5 rounded-md"
                    >
                      Payments Studio &rarr;
                    </a>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100/70 px-2 py-0.5 rounded-md">
                      Live Endpoint Ready
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed font-medium">
                  When payments arrive in Paytm for Business, PhonePe, or Bank SMS, the dedicated <strong>SRC PayHook</strong> Android app forwards notification alerts to this endpoint to auto-issue passes in real time.
                </p>
                <div className="p-2.5 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-700 select-all break-all shadow-2xs">
                  {typeof window !== "undefined" ? `${window.location.origin}/api/upi/webhook?secret=SRC_UPI_2026_GATEWAY` : "https://www.srcjdcoem.in/api/upi/webhook?secret=SRC_UPI_2026_GATEWAY"}
                </div>
                <div className="flex items-center gap-2 text-[10px] text-slate-500">
                  <span>Secret Key: <code className="bg-slate-200/80 px-1.5 py-0.5 rounded text-slate-800 font-bold">SRC_UPI_2026_GATEWAY</code></span>
                  <span>•</span>
                  <span>Header / Query: <code className="bg-slate-200/80 px-1.5 py-0.5 rounded text-slate-800">x-src-webhook-key</code></span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ---------------- COMMON OPERATIONAL SETTINGS FORM ---------------- */}
        <form onSubmit={handleSave} className="space-y-4 pt-2 border-t border-slate-200/80">
          {/* Public Checkout Status Toggle */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                Public Checkout Operational State
              </label>
              <span className="text-[11px] text-slate-400 font-medium">Controls student checkout access</span>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setConfig({ ...config, isGatewayActive: true })}
                className={`py-3 px-4 rounded-2xl border text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  config.isGatewayActive
                    ? "bg-emerald-50 border-emerald-400 text-emerald-950 ring-2 ring-emerald-200 shadow-2xs"
                    : "bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <CheckCircle2 className={`w-4 h-4 ${config.isGatewayActive ? "text-emerald-600" : "text-slate-400"}`} />
                <span>Active — Accepting Registrations &amp; Payments</span>
              </button>

              <button
                type="button"
                onClick={() => setConfig({ ...config, isGatewayActive: false })}
                className={`py-3 px-4 rounded-2xl border text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  !config.isGatewayActive
                    ? "bg-rose-50 border-rose-400 text-rose-950 ring-2 ring-rose-200 shadow-2xs"
                    : "bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <AlertCircle className={`w-4 h-4 ${!config.isGatewayActive ? "text-rose-600" : "text-slate-400"}`} />
                <span>Paused — Checkout Under Maintenance</span>
              </button>
            </div>
          </div>

          {/* Checkout Instructions Notice */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
              Student Checkout Banner Subtitle
            </label>
            <input
              type="text"
              value={config.instructions || ""}
              onChange={(e) => setConfig({ ...config, instructions: e.target.value })}
              placeholder="e.g. Direct instant UPI payment via Paytm for Business. Scan the dynamic QR code using any UPI app."
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#17458F] focus:border-transparent transition-all shadow-2xs"
            />
            <p className="text-[11px] text-slate-400 font-medium">
              Displayed to students directly in the checkout payment modal.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="pt-3 flex items-center justify-between border-t border-slate-100">
            <span className="text-[11px] text-slate-400 font-medium">
              {config.updatedAt ? `Last saved: ${new Date(config.updatedAt).toLocaleTimeString("en-IN")}` : ""}
            </span>
            <div className="flex items-center gap-2.5">
              <Button type="button" variant="outline" size="sm" onClick={onClose} className="text-xs font-semibold px-4">
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={isSaving}
                className="bg-[#17458F] hover:bg-[#11336c] text-xs font-bold px-5 shadow-xs"
              >
                {isSaving ? "Saving..." : "Save Settings"}
              </Button>
            </div>
          </div>
        </form>

        {/* Saved Success Toast */}
        {showSavedToast && (
          <div className="p-3.5 bg-emerald-50 text-emerald-800 rounded-xl text-xs font-bold text-center border border-emerald-200 animate-in fade-in duration-200 shadow-2xs">
            ✓ Settings saved successfully and broadcast across all visitor checkout screens!
          </div>
        )}
      </div>
    </Modal>
  );
}

