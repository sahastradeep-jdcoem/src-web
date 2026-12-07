"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import {
  FileText,
  CreditCard,
  Calendar,
  Inbox,
  ChevronRight,
  Clock,
  CheckCircle2,
  AlertCircle,
  Vote,
} from "lucide-react";
import { MobileAdminShell } from "@/components/admin/mobile/MobileAdminShell";
import { useMobileAdmin } from "@/components/admin/mobile/MobileAdminContext";
import { MobileLoadingSkeleton, MobileEmptyState } from "@/components/admin/mobile/MobilePrimitives";
import { MetricValueLoader, SyncingPill } from "@/components/ui/LoadingPrimitives";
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
    events,
    inquiries,
    totalRegistrationsCount,
    totalInquiriesCount,
    pendingPaymentsCount,
    newInquiriesCount,
    isSyncing,
    isCountsLoading,
    isEventsLoading,
    isInquiriesLoading,
    lastUpdated,
  } = useMobileAdmin();

  const canRegistrations =
    isOwner ||
    hasAdminCapability(adminAccess, "club_registrations") ||
    hasAdminCapability(adminAccess, "events_manage");
  const canPayments = isOwner || hasAdminCapability(adminAccess, "payments");
  const canEvents = isOwner || hasAdminCapability(adminAccess, "events_manage");
  const canInquiries = isOwner || hasAdminCapability(adminAccess, "inquiries_manage");
  const canEngagement = isOwner || hasAdminCapability(adminAccess, "engagement_manage");

  const activeEventsCount = useMemo(
    () =>
      events.filter(
        (e) =>
          e.isLive !== false &&
          e.status !== "draft" &&
          e.status !== "Completed" &&
          e.status !== "Cancelled" &&
          !e.isCancelled
      ).length,
    [events]
  );

  const pendingPaymentsList = useMemo(
    () =>
      registrations
        .filter((r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED")
        .slice(0, 3),
    [registrations]
  );

  const recentRegistrations = useMemo(() => {
    return [...registrations]
      .sort(
        (a, b) =>
          new Date(b.registeredAt || 0).getTime() -
          new Date(a.registeredAt || 0).getTime()
      )
      .slice(0, 3);
  }, [registrations]);

  const newInquiriesList = useMemo(
    () => inquiries.filter((i) => (i.status || "new") === "new").slice(0, 3),
    [inquiries]
  );

  const recentActivity = useMemo(() => {
    type ActivityItem = {
      id: string;
      title: string;
      meta: string;
      time: string;
      ts: number;
      tone: "blue" | "orange" | "emerald";
      href: string;
    };
    const items: ActivityItem[] = [];

    if (canRegistrations || canPayments) {
      registrations.slice(0, 10).forEach((r) => {
        const ts = new Date(r.verifiedAt || r.paidAt || r.registeredAt || 0).getTime() || 0;
        if (r.paymentStatus === "PAID" && r.verifiedAt && canPayments) {
          items.push({
            id: `pay-${r.id}`,
            title: `Payment verified for ${r.participantName}`,
            meta: `${r.eventName} • ₹${r.amountPaid || 0}`,
            time: formatRelativeTime(r.verifiedAt),
            ts,
            tone: "emerald",
            href: "/admin/mobile/payments",
          });
        } else if (canRegistrations) {
          items.push({
            id: `reg-${r.id}`,
            title: `${r.participantName} registered`,
            meta: `${r.eventName} • ${r.paymentStatus || r.status}`,
            time: formatRelativeTime(r.registeredAt),
            ts,
            tone: r.paymentStatus === "PENDING" ? "orange" : "blue",
            href: "/admin/mobile/registrations",
          });
        }
      });
    }

    if (canInquiries) {
      inquiries.slice(0, 5).forEach((inq) => {
        const ts = new Date(inq.submittedAt || 0).getTime() || 0;
        items.push({
          id: `inq-${inq.id}`,
          title: `Inquiry: ${inq.subject}`,
          meta: `${inq.name} • ${(inq.status || "new").replace("_", " ")}`,
          time: formatRelativeTime(inq.submittedAt),
          ts,
          tone: (inq.status || "new") === "new" ? "orange" : "blue",
          href: "/admin/mobile/inquiries",
        });
      });
    }

    return items.sort((a, b) => b.ts - a.ts).slice(0, 6);
  }, [registrations, inquiries, canRegistrations, canPayments, canInquiries]);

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
    canEvents && {
      label: "Active Events",
      value: activeEventsCount,
      isLoading: isEventsLoading,
      hasCache: events.length > 0,
      sub: `${events.length} total`,
      icon: Calendar,
      href: "/admin/mobile/events",
      accent: "text-[#17458F] bg-blue-50",
    },
    canInquiries && {
      label: "New Inquiries",
      value: newInquiriesCount,
      isLoading: isInquiriesLoading,
      hasCache: inquiries.length > 0 || !isInquiriesLoading,
      sub: `${totalInquiriesCount} total`,
      icon: Inbox,
      href: "/admin/mobile/inquiries",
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
            {summaryCards.map((card) => {
              const Icon = card.icon;
              return (
                <Link
                  key={card.label}
                  href={card.href}
                  className="rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-2.5 active:scale-[0.98] transition-transform"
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

        {/* 2. Pending Actions */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-bold text-sm uppercase tracking-wider text-slate-700">
              Pending Actions
            </h2>
            <span className="text-[11px] font-semibold text-slate-400">
              Live Queue
            </span>
          </div>

          {canPayments && pendingPaymentsList.length > 0 && (
            <div className="rounded-2xl bg-white border border-slate-200/90 overflow-hidden">
              <div className="px-4 py-2.5 bg-amber-50/70 border-b border-amber-200/60 flex items-center justify-between">
                <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-[#E78023]" />
                  Payments Awaiting Approval ({pendingPaymentsCount})
                </span>
                <Link
                  href="/admin/mobile/payments"
                  className="text-xs font-bold text-[#17458F]"
                >
                  Review All
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {pendingPaymentsList.map((p) => (
                  <Link
                    key={p.id}
                    href={`/admin/mobile/payments?focus=${encodeURIComponent(p.id)}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 min-h-[52px] active:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {p.participantName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {p.eventName} • UTR: {p.paymentId || "Pending"}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-[#17458F] tabular-nums shrink-0">
                      ₹{p.amountPaid || 0}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {canInquiries && newInquiriesList.length > 0 && (
            <div className="rounded-2xl bg-white border border-slate-200/90 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Inbox className="w-3.5 h-3.5 text-[#17458F]" />
                  New Inquiries ({newInquiriesCount})
                </span>
                <Link
                  href="/admin/mobile/inquiries"
                  className="text-xs font-bold text-[#17458F]"
                >
                  Open Inbox
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {newInquiriesList.map((inq) => (
                  <Link
                    key={inq.id}
                    href={`/admin/mobile/inquiries?focus=${encodeURIComponent(inq.id)}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 min-h-[52px] active:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {inq.subject}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {inq.name} • {inq.email}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </Link>
                ))}
              </div>
            </div>
          )}

          {canRegistrations && recentRegistrations.length > 0 && (
            <div className="rounded-2xl bg-white border border-slate-200/90 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[#17458F]" />
                  Recent Registrations
                </span>
                <Link
                  href="/admin/mobile/registrations"
                  className="text-xs font-bold text-[#17458F]"
                >
                  View All
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {recentRegistrations.map((reg) => (
                  <Link
                    key={reg.id}
                    href={`/admin/mobile/registrations?focus=${encodeURIComponent(reg.id)}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 min-h-[52px] active:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {reg.participantName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {reg.eventName}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                      {formatRelativeTime(reg.registeredAt)}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {pendingPaymentsList.length === 0 &&
            newInquiriesList.length === 0 &&
            recentRegistrations.length === 0 &&
            !isSyncing && (
              <MobileEmptyState
                title="No Pending Actions"
                description="All payment approvals, inquiries, and recent registrations are up to date."
                icon={CheckCircle2}
              />
            )}
        </section>

        {/* 3. Recent Activity */}
        <section className="space-y-3">
          <h2 className="font-heading font-bold text-sm uppercase tracking-wider text-slate-700">
            Recent Activity
          </h2>
          {recentActivity.length === 0 ? (
            <MobileEmptyState
              title="No Recent Activity"
              description="Live administrative activity will appear here as registrations and payments arrive."
              icon={Clock}
            />
          ) : (
            <div className="rounded-2xl bg-white border border-slate-200/90 divide-y divide-slate-100 overflow-hidden">
              {recentActivity.map((act) => (
                <Link
                  key={act.id}
                  href={act.href}
                  className="flex items-center justify-between gap-3 px-4 py-3 min-h-[52px] active:bg-slate-50"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                        act.tone === "emerald"
                          ? "bg-emerald-500"
                          : act.tone === "orange"
                          ? "bg-[#E78023]"
                          : "bg-[#17458F]"
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {act.title}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {act.meta}
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-400 font-medium shrink-0">
                    {act.time}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </MobileAdminShell>
  );
}
