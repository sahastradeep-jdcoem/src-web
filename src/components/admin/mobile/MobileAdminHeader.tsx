"use client";

import React from "react";
import Image from "next/image";
import { WifiOff, RefreshCw } from "lucide-react";
import { useMobileAdmin } from "./MobileAdminContext";

interface MobileAdminHeaderProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
}

export function MobileAdminHeader({
  title,
  subtitle,
  rightSlot,
}: MobileAdminHeaderProps) {
  const { isOffline, isSyncing } = useMobileAdmin();

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 py-2.5">
      <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative h-9 w-9 rounded-xl bg-slate-50 border border-slate-200/80 p-1 shrink-0">
            <Image
              src="/assets/SRC Logo.png"
              alt="SRC Logo"
              fill
              className="object-contain p-0.5"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="font-heading font-bold text-base text-[#0F172A] truncate leading-tight">
                {title}
              </h1>
              {isOffline ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold shrink-0">
                  <WifiOff className="w-2.5 h-2.5" />
                  Offline
                </span>
              ) : isSyncing ? (
                <RefreshCw className="w-3 h-3 text-[#17458F] animate-spin shrink-0" />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" title="Live sync active" />
              )}
            </div>
            {subtitle && (
              <p className="text-[11px] text-slate-500 font-medium truncate">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>
    </header>
  );
}
