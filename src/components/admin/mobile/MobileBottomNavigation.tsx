"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Home,
  FileText,
  CreditCard,
  Calendar,
  MoreHorizontal,
  Vote,
  Inbox,
  User,
  LogOut,
  ExternalLink,
  ShieldCheck,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { ADMIN_ROLE_LABELS, hasAdminCapability } from "@/types/rbac";
import { useMobileAdmin } from "./MobileAdminContext";
import { MobileDetailSheet } from "./MobileDetailSheet";

export function MobileBottomNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isOwner, adminAccess, logout } = useAuth();
  const {
    pendingRegistrationsCount,
    pendingPaymentsCount,
    newInquiriesCount,
  } = useMobileAdmin();
  const [isMoreOpen, setIsMoreOpen] = useState(false);

  const canRegistrations =
    isOwner ||
    hasAdminCapability(adminAccess, "club_registrations") ||
    hasAdminCapability(adminAccess, "events_manage");
  const canPayments = isOwner || hasAdminCapability(adminAccess, "payments");
  const canEvents = isOwner || hasAdminCapability(adminAccess, "events_manage");
  const canEngagement = isOwner || hasAdminCapability(adminAccess, "engagement_manage");
  const canInquiries = isOwner || hasAdminCapability(adminAccess, "inquiries_manage");

  const isMoreActive =
    pathname.startsWith("/admin/mobile/engagement") ||
    pathname.startsWith("/admin/mobile/tickets") ||
    pathname.startsWith("/admin/mobile/inquiries");

  const navItems = [
    {
      label: "Home",
      href: "/admin/mobile",
      icon: Home,
      active: pathname === "/admin/mobile",
      allowed: true,
      badge: 0,
    },
    {
      label: "Registrations",
      href: "/admin/mobile/registrations",
      icon: FileText,
      active: pathname.startsWith("/admin/mobile/registrations"),
      allowed: canRegistrations,
      badge: pendingRegistrationsCount,
    },
    {
      label: "Payments",
      href: "/admin/mobile/payments",
      icon: CreditCard,
      active: pathname.startsWith("/admin/mobile/payments"),
      allowed: canPayments,
      badge: pendingPaymentsCount,
    },
    {
      label: "Events",
      href: "/admin/mobile/events",
      icon: Calendar,
      active: pathname.startsWith("/admin/mobile/events"),
      allowed: canEvents,
      badge: 0,
    },
  ];

  const handleSignOut = async () => {
    setIsMoreOpen(false);
    await logout();
    router.replace("/");
  };

  return (
    <>
      <nav
        aria-label="Mobile admin navigation"
        className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_-6px_rgba(15,23,42,0.08)]"
      >
        <div className="max-w-3xl mx-auto grid grid-cols-5 h-16">
          {navItems.map((item) => {
            const Icon = item.icon;
            if (!item.allowed) {
              return (
                <div
                  key={item.label}
                  className="flex flex-col items-center justify-center gap-0.5 text-slate-300 opacity-50 select-none"
                  aria-disabled="true"
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[10px] font-medium truncate max-w-[60px]">
                    {item.label}
                  </span>
                </div>
              );
            }

            return (
              <Link
                key={item.label}
                href={item.href}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors active:bg-slate-100/80",
                  item.active ? "text-[#17458F]" : "text-slate-500 hover:text-slate-800"
                )}
              >
                {item.active && (
                  <span className="absolute top-0 w-8 h-0.5 rounded-b-full bg-[#E78023]" />
                )}
                <div className="relative">
                  <Icon className={cn("w-5 h-5", item.active && "stroke-[2.3]")} />
                  {item.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#E78023] text-white text-[9px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}
                </div>
                <span
                  className={cn(
                    "text-[10px] truncate max-w-[64px]",
                    item.active ? "font-bold text-[#17458F]" : "font-medium"
                  )}
                >
                  {item.label}
                </span>
              </Link>
            );
          })}

          {/* More Button */}
          <button
            type="button"
            onClick={() => setIsMoreOpen(true)}
            className={cn(
              "relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors active:bg-slate-100/80 cursor-pointer",
              isMoreActive || isMoreOpen
                ? "text-[#17458F]"
                : "text-slate-500 hover:text-slate-800"
            )}
          >
            {isMoreActive && (
              <span className="absolute top-0 w-8 h-0.5 rounded-b-full bg-[#E78023]" />
            )}
            <div className="relative">
              <MoreHorizontal className="w-5 h-5" />
              {newInquiriesCount > 0 && canInquiries && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#E78023] text-white text-[9px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                  {newInquiriesCount > 99 ? "99+" : newInquiriesCount}
                </span>
              )}
            </div>
            <span
              className={cn(
                "text-[10px]",
                isMoreActive || isMoreOpen ? "font-bold text-[#17458F]" : "font-medium"
              )}
            >
              More
            </span>
          </button>
        </div>
      </nav>

      {/* More Drawer / Bottom Sheet */}
      <MobileDetailSheet
        isOpen={isMoreOpen}
        onClose={() => setIsMoreOpen(false)}
        title="More Operations"
        subtitle="SRC JDCOEM Mobile Console"
      >
        <div className="space-y-4">
          {/* Secondary Modules */}
          <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden bg-white">
            {canEngagement && (
              <Link
                href="/admin/mobile/engagement"
                onClick={() => setIsMoreOpen(false)}
                className="flex items-center justify-between gap-3 px-4 py-3.5 min-h-[52px] hover:bg-slate-50 active:bg-slate-100 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-blue-50 text-[#17458F] flex items-center justify-center shrink-0">
                    <Vote className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Engagement Hub</p>
                    <p className="text-xs text-slate-500">Poll &amp; listing response stats</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </Link>
            )}

            {canInquiries && (
              <Link
                href="/admin/mobile/tickets"
                onClick={() => setIsMoreOpen(false)}
                className="flex items-center justify-between gap-3 px-4 py-3.5 min-h-[52px] hover:bg-slate-50 active:bg-slate-100 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-amber-50 text-[#E78023] flex items-center justify-center shrink-0">
                    <Inbox className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900">Support Tickets</p>
                      {newInquiriesCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#E78023] text-white text-[10px] font-bold tabular-nums">
                          {newInquiriesCount} new
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">Public contact messages &amp; notes</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </Link>
            )}
          </div>

          {/* Account / Profile Card */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-[#17458F] text-white flex items-center justify-center font-bold text-sm shrink-0">
                {(user?.displayName || user?.email || "A").charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {user?.displayName || "SRC Administrator"}
                </p>
                <p className="text-xs text-slate-500 truncate">{user?.email}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-[#17458F]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#E78023]" />
                {isOwner
                  ? "Owner"
                  : adminAccess?.role
                  ? ADMIN_ROLE_LABELS[adminAccess.role]
                  : "Authorized Staff"}
              </span>
              {user?.btId && (
                <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-mono font-semibold text-slate-700">
                  {user.btId}
                </span>
              )}
              {(adminAccess?.clubNames?.length || adminAccess?.clubName) && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-900">
                  {adminAccess?.clubNames?.length
                    ? adminAccess.clubNames.join(", ")
                    : adminAccess?.clubName}
                </span>
              )}
            </div>
          </div>

          {/* Utility Links */}
          <div className="space-y-2">
            <Link
              href="/dashboard"
              onClick={() => setIsMoreOpen(false)}
              className="w-full min-h-[46px] px-4 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold flex items-center justify-between transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <User className="w-4 h-4 text-slate-500" />
                Student Portal
              </span>
              <ExternalLink className="w-4 h-4 text-slate-400" />
            </Link>

            <button
              type="button"
              onClick={handleSignOut}
              className="w-full min-h-[46px] px-4 rounded-2xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </MobileDetailSheet>
    </>
  );
}
