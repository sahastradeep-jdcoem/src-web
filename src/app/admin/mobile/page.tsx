"use client";

import React from "react";
import Link from "next/link";
import {
  FileText,
  CreditCard,
  Inbox,
  ChevronRight,
  AlertCircle,
  Vote,
} from "lucide-react";
import { MobileAdminShell } from "@/components/admin/mobile/MobileAdminShell";
import { useMobileAdmin } from "@/components/admin/mobile/MobileAdminContext";
import { MetricValueLoader } from "@/components/ui/LoadingPrimitives";
import { useAuth } from "@/context/AuthContext";
import { hasAdminCapability } from "@/types/rbac";

function formatRelativeTime(isoOrDate?: string | Date | any): string {
  if (!isoOrDate) return "Just now";
  let ms = 0;
  if (isoOrDate instanceof Date) {
    ms = isoOrDate.getTime();
  } else if (typeof isoOrDate?.toDate === "function") {
    ms = isoOrDate.toDate().getTime();
  } else if (typeof isoOrDate?.seconds === "number") {
    ms = isoOrDate.seconds * 1000;
  } else {
    ms = new Date(isoOrDate).getTime();
  }
  if (!ms || Number.isNaN(ms)) return "Recently";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export default function MobileAdminDashboardPage() {
  const { isOwner, adminAccess } = useAuth();
  const {
    registrations,
    inquiries,
    totalRegistrationsCount,
    totalInquiriesCount,
    pendingPaymentsCount,
    newInquiriesCount,
    isCountsLoading,
    isInquiriesLoading,
    lastUpdated,
  } = useMobileAdmin();

  const canRegistrations =
    isOwner ||
    hasAdminCapability(adminAccess, "club_registrations") ||
    hasAdminCapability(adminAccess, "events_manage");
  const canPayments = isOwner || hasAdminCapability(adminAccess, "payments");
  const canInquiries = isOwner || hasAdminCapability(adminAccess, "inquiries_manage");
  const canEngagement = isOwner || hasAdminCapability(adminAccess, "engagement_manage");

  const summaryCards = [
    canRegistrations && {
      label: "Total Registrations",
      value: totalRegistrationsCount,
      isLoading: isCountsLoading,
      hasCache: registrations.length > 0 || !isCountsLoading,
      sub: "Live roster",
      icon: FileText,
      href: "/admin/mobile/registrations",
      accent: "text-[#17458F] bg-blue-50",
    },
    canPayments && {
      label: "Pending Payments",
      value: pendingPaymentsCount,
      isLoading: isCountsLoading,
      hasCache: registrations.length > 0 || !isCountsLoading,
      sub: pendingPaymentsCount > 0 ? "Needs review" : "All clear",
      icon: CreditCard,
      href: "/admin/mobile/payments",
      accent:
        pendingPaymentsCount > 0
          ? "text-[#E78023] bg-amber-50"
          : "text-emerald-700 bg-emerald-50",
    },
    canInquiries && {
      label: "New Tickets",
      value: newInquiriesCount,
      isLoading: isInquiriesLoading,
      hasCache: inquiries.length > 0 || !isInquiriesLoading,
      sub: `${totalInquiriesCount} total`,
      icon: Inbox,
      href: "/admin/mobile/tickets",
      accent:
        newInquiriesCount > 0
          ? "text-[#E78023] bg-amber-50"
          : "text-slate-700 bg-slate-100",
    },
  ].filter(Boolean) as Array<{
    label: string;
    value: number;
    isLoading: boolean;
    hasCache: boolean;
    sub: string;
    icon: React.ComponentType<{ className?: string }>;
    href: string;
    accent: string;
  }>;

  return (
    <MobileAdminShell
      title="Admin Console"
      subtitle={
        lastUpdated
          ? `Updated ${formatRelativeTime(lastUpdated)}`
          : "SRC JDCOEM Operations"
      }
    >
      <div className="space-y-6">
        {/* 1. Operational Summary Grid (renders immediately with per-card loading indicators) */}
        <section aria-label="Operational Summary" className="grid grid-cols-2 gap-3">
            {summaryCards.map((card, idx) => {
              const Icon = card.icon;
              const isTrailingOdd = summaryCards.length % 2 === 1 && idx === summaryCards.length - 1;
              return (
                <Link
                  key={card.label}
                  href={card.href}
                  className={`rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-2.5 active:scale-[0.98] transition-transform ${
                    isTrailingOdd ? "col-span-2" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className={`h-8 w-8 rounded-xl flex items-center justify-center ${card.accent}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>
                  <div>
                    <p className="font-heading font-extrabold text-2xl text-slate-900 tabular-nums leading-none">
                      <MetricValueLoader
                        isLoading={card.isLoading}
                        value={card.value}
                        hasCachedValue={card.hasCache}
                      />
                    </p>
                    <p className="text-xs font-semibold text-slate-700 mt-1 truncate">
                      {card.label}
                    </p>
                    <p className="text-[11px] text-slate-400 font-medium">
                      {card.sub}
                    </p>
                  </div>
                </Link>
              );
            })}
        </section>

        {/* Quick Link to Engagement Hub when visible */}
        {canEngagement && (
          <Link
            href="/admin/mobile/engagement"
            className="flex items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200/90 px-4 py-3 active:bg-slate-50 transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-9 w-9 rounded-xl bg-blue-50 text-[#17458F] flex items-center justify-center shrink-0">
                <Vote className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  Engagement Hub Stats
                </p>
                <p className="text-xs text-slate-500 truncate">
                  Monitor live polls, forms &amp; submissions
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </Link>
        )}

        {/* 2. Quick Operations (0 preview document reads; tap to open scoped console) */}
        <section className="space-y-2.5">
          <h2 className="font-heading font-bold text-sm uppercase tracking-wider text-slate-700">
            Quick Actions
          </h2>

          {canPayments && (
            <Link
              href="/admin/mobile/payments"
              className="flex items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200/90 p-3.5 active:scale-[0.98] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-amber-50 text-[#E78023] flex items-center justify-center shrink-0">
                  <AlertCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    Review Pending Payments ({pendingPaymentsCount})
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    Approve UTRs or inspect event payment ledgers
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </Link>
          )}

          {canRegistrations && (
            <Link
              href="/admin/mobile/registrations"
              className="flex items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200/90 p-3.5 active:scale-[0.98] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-blue-50 text-[#17458F] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    Event Registrations &amp; Check-In
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    Select an event to scan passes &amp; view delegates
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </Link>
          )}

          {canInquiries && (
            <Link
              href="/admin/mobile/tickets"
              className="flex items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200/90 p-3.5 active:scale-[0.98] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                  <Inbox className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    Support Tickets ({newInquiriesCount} new)
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    Reply to student queries &amp; resolve passes
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </Link>
          )}
        </section>
      </div>
    </MobileAdminShell>
  );
}
