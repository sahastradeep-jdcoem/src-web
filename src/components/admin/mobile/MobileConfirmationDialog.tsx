"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Loader2, X } from "lucide-react";

interface MobileConfirmationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "success" | "danger";
  isLoading?: boolean;
  details?: Array<{ label: string; value: string }>;
}

export function MobileConfirmationDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "primary",
  isLoading = false,
  details,
}: MobileConfirmationDialogProps) {
  if (!isOpen) return null;

  const confirmClasses =
    tone === "danger"
      ? "bg-rose-600 hover:bg-rose-700 text-white"
      : tone === "success"
      ? "bg-emerald-600 hover:bg-emerald-700 text-white"
      : "bg-[#17458F] hover:bg-[#123670] text-white";

  const Icon = tone === "danger" ? AlertTriangle : CheckCircle2;
  const iconWrap =
    tone === "danger"
      ? "bg-rose-50 text-rose-600 border-rose-200"
      : tone === "success"
      ? "bg-emerald-50 text-emerald-600 border-emerald-200"
      : "bg-blue-50 text-[#17458F] border-blue-200";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={() => !isLoading && onClose()}
      role="alertdialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 animate-in slide-in-from-bottom-4 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`h-11 w-11 rounded-2xl border flex items-center justify-center shrink-0 ${iconWrap}`}>
              <Icon className="w-5 h-5" />
            </div>
            <h3 className="font-heading font-bold text-base text-slate-900 leading-snug">
              {title}
            </h3>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onClose}
            aria-label="Close confirmation"
            className="h-10 w-10 -mr-1 -mt-1 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed">{description}</p>

        {details && details.length > 0 && (
          <div className="rounded-2xl bg-slate-50 border border-slate-200 divide-y divide-slate-200/70">
            {details.map((d) => (
              <div key={d.label} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-500 font-medium">{d.label}</span>
                <span className="font-bold text-slate-900 text-right break-all">{d.value}</span>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={isLoading}
            onClick={onClose}
            className="min-h-[46px] px-4 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={onConfirm}
            className={`min-h-[46px] px-4 rounded-2xl text-sm font-bold transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer ${confirmClasses}`}
          >
            {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{isLoading ? "Processing..." : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
