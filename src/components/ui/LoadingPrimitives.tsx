"use client";

import React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface SyncingPillProps {
  isSyncing: boolean;
  label?: string;
  className?: string;
  variant?: "light" | "dark";
}

/**
 * Non-blocking inline cloud-sync indicator rendered while a page displays cached
 * localStorage data and waits for the live Firestore snapshot to resolve.
 */
export function SyncingPill({
  isSyncing,
  label = "Syncing live cloud...",
  className,
  variant = "light",
}: SyncingPillProps) {
  if (!isSyncing) return null;
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-tight transition-opacity",
        variant === "dark"
          ? "bg-white/15 text-white border border-white/25"
          : "bg-blue-50 text-[#17458F] border border-blue-200",
        className
      )}
    >
      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
      <span>{label}</span>
    </span>
  );
}

interface MetricValueLoaderProps {
  isLoading: boolean;
  value: React.ReactNode;
  hasCachedValue?: boolean;
  className?: string;
  spinnerClassName?: string;
}

/**
 * Independent KPI value loader: shows a shimmer if no cached value exists, or
 * displays the cached number alongside a subtle spinning indicator until live
 * cloud data arrives.
 */
export function MetricValueLoader({
  isLoading,
  value,
  hasCachedValue = true,
  className,
  spinnerClassName,
}: MetricValueLoaderProps) {
  if (isLoading && !hasCachedValue) {
    return (
      <span
        aria-busy="true"
        className={cn(
          "inline-block h-7 w-14 rounded-lg bg-slate-200/80 animate-pulse align-middle",
          className
        )}
      />
    );
  }

  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <span>{value}</span>
      {isLoading && (
        <Loader2
          aria-label="Syncing metric"
          className={cn("w-3.5 h-3.5 animate-spin text-[#17458F]/70 shrink-0", spinnerClassName)}
        />
      )}
    </span>
  );
}

interface SectionCardSkeletonProps {
  count?: number;
  variant?: "card" | "row" | "detail";
  className?: string;
}

/**
 * Granular section-level skeleton so pages render their header/chrome immediately
 * while individual lists, tables, or detail cards resolve from Firestore.
 */
export function SectionCardSkeleton({
  count = 4,
  variant = "card",
  className,
}: SectionCardSkeletonProps) {
  if (variant === "detail") {
    return (
      <div className={cn("space-y-6 animate-pulse", className)} aria-busy="true">
        <div className="h-56 sm:h-72 w-full rounded-3xl bg-slate-200/80" />
        <div className="space-y-3">
          <div className="h-8 w-2/3 rounded-xl bg-slate-200/80" />
          <div className="h-4 w-1/2 rounded-lg bg-slate-100" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-slate-100 border border-slate-200/60" />
          ))}
        </div>
      </div>
    );
  }

  if (variant === "row") {
    return (
      <div className={cn("space-y-2.5", className)} aria-busy="true">
        {Array.from({ length: count }).map((_, i) => (
          <div
            key={i}
            className="h-16 w-full rounded-2xl bg-white border border-slate-200/80 px-5 flex items-center justify-between animate-pulse"
          >
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-full bg-slate-200" />
              <div className="space-y-1.5">
                <div className="h-3.5 w-36 rounded bg-slate-200" />
                <div className="h-2.5 w-24 rounded bg-slate-100" />
              </div>
            </div>
            <div className="h-6 w-20 rounded-full bg-slate-100" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={cn("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6", className)} aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="h-64 rounded-3xl bg-white border border-slate-200/80 p-5 flex flex-col justify-between animate-pulse"
        >
          <div className="space-y-3">
            <div className="h-28 w-full rounded-2xl bg-slate-100" />
            <div className="h-4 w-3/4 rounded bg-slate-200" />
            <div className="h-3 w-1/2 rounded bg-slate-100" />
          </div>
          <div className="h-9 w-full rounded-xl bg-slate-100" />
        </div>
      ))}
    </div>
  );
}
