"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { getActiveSupportTicketsCount, getPendingPaymentsCount } from "@/lib/firebase/firestore";
import { 
  LayoutDashboard, 
  Calendar, 
  Users, 
  FileText, 
  Sparkles, 
  Image as ImageIcon, 
  Trophy, 
  Settings, 
  ArrowLeft, 
  ShieldCheck, 
  ChevronRight,
  Sliders,
  Building2,
  UserCheck,
  Vote,
  CreditCard,
  BellRing,
  Award,
  Inbox
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { adminRouteCapabilities, hasAdminCapability, ADMIN_ROLE_LABELS } from "@/types/rbac";

const ADMIN_NAV = [
  { name: "Dashboard", href: "/admin", icon: LayoutDashboard },
  { name: "Active Users", href: "/admin/users", icon: UserCheck },
  { name: "SRC Operations", href: "/admin/src-updates", icon: BellRing },
  { name: "Hero Settings", href: "/admin/hero", icon: Sliders },
  { name: "Events & Fests", href: "/admin/events", icon: Calendar },
  { name: "Engagement Hub", href: "/admin/listings", icon: Vote },
  { name: "Support Tickets", href: "/admin/tickets", icon: Inbox },
  { name: "Registrations", href: "/admin/registrations", icon: FileText },
  { name: "Payments", href: "/admin/payments", icon: CreditCard },
  { name: "Certificates", href: "/admin/certificates", icon: Award },
  { name: "Departments", href: "/admin/departments", icon: Building2 },
  { name: "Clubs", href: "/admin/clubs", icon: Sparkles },
  { name: "Team Members", href: "/admin/team", icon: Users },
  { name: "Gallery", href: "/admin/gallery", icon: ImageIcon },
  { name: "Tenures & Archive", href: "/admin/tenures", icon: Trophy },
  { name: "Roles", href: "/admin/roles", icon: ShieldCheck, ownerOnly: true },
];

export function AdminSidebar() {
  const pathname = usePathname();
  const { user, isOwner, adminAccess, isAuthReady, isFirebaseAuthenticated } = useAuth();
  const [activeTicketsCount, setActiveTicketsCount] = useState<number | null>(null);
  const [pendingPaymentsCount, setPendingPaymentsCount] = useState<number | null>(null);

  const canViewTickets =
    isOwner ||
    (Boolean(adminAccess?.active !== false && adminAccess?.role) &&
      adminRouteCapabilities("/admin/tickets").some((c) => hasAdminCapability(adminAccess, c)));

  const canViewPayments =
    isOwner ||
    (Boolean(adminAccess?.active !== false && adminAccess?.role) &&
      adminRouteCapabilities("/admin/payments").some((c) => hasAdminCapability(adminAccess, c)));

  useEffect(() => {
    if (!canViewTickets || !isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;

    let cancelled = false;
    const fetchActiveCount = (force = false) => {
      getActiveSupportTicketsCount(force)
        .then((count) => {
          if (!cancelled && typeof count === "number") {
            setActiveTicketsCount(count);
          }
        })
        .catch(() => {});
    };

    fetchActiveCount(false);

    const handleTicketsUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (typeof detail?.activeCount === "number") {
        setActiveTicketsCount(detail.activeCount);
      } else {
        fetchActiveCount(true);
      }
    };

    const handleOnline = () => fetchActiveCount(true);

    window.addEventListener("src_support_tickets_updated", handleTicketsUpdated);
    window.addEventListener("online", handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener("src_support_tickets_updated", handleTicketsUpdated);
      window.removeEventListener("online", handleOnline);
    };
  }, [canViewTickets, isAuthReady, isFirebaseAuthenticated, user?.uid]);

  useEffect(() => {
    if (!canViewPayments || !isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;

    let cancelled = false;
    const fetchPendingCount = (force = false) => {
      getPendingPaymentsCount(force)
        .then((count) => {
          if (!cancelled && typeof count === "number") {
            setPendingPaymentsCount(count);
          }
        })
        .catch(() => {});
    };

    fetchPendingCount(false);

    const handlePaymentsUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (typeof detail?.pendingCount === "number") {
        setPendingPaymentsCount(detail.pendingCount);
      } else {
        fetchPendingCount(true);
      }
    };

    const handleOnline = () => fetchPendingCount(true);

    window.addEventListener("src_pending_payments_updated", handlePaymentsUpdated);
    window.addEventListener("online", handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener("src_pending_payments_updated", handlePaymentsUpdated);
      window.removeEventListener("online", handleOnline);
    };
  }, [canViewPayments, isAuthReady, isFirebaseAuthenticated, user?.uid]);

  return (
    <aside className="fixed top-16 left-0 bottom-0 w-64 bg-white border-r border-slate-200 flex flex-col justify-between p-4 z-30 overflow-y-auto shadow-xs">
      <div className="space-y-6">
        
        {/* Brand Header */}
        <div className="flex items-center gap-3 px-2 py-3 border-b border-slate-100">
          <div className="relative h-9 w-9 shrink-0">
            <Image
              src="/assets/SRC Logo.png"
              alt="SRC Logo"
              fill
              className="object-contain"
            />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-sm text-[#17458F]">
                SRC ADMIN
              </span>
              <span className="text-[9px] font-bold text-emerald-700 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 uppercase tracking-wider flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                LIVE
              </span>
            </div>
            <p 
              title={adminAccess?.clubNames && adminAccess.clubNames.length > 0 ? adminAccess.clubNames.join(", ") : adminAccess?.clubName}
              className="text-[10px] text-[#E78023] font-bold truncate max-w-[140px]"
            >
              {isOwner ? "Owner • Full Access" : `${adminAccess ? ADMIN_ROLE_LABELS[adminAccess.role] : "Staff"}${
                (adminAccess?.clubNames && adminAccess.clubNames.length > 0 ? adminAccess.clubNames.join(", ") : adminAccess?.clubName)
                  ? ` • ${adminAccess?.clubNames && adminAccess.clubNames.length > 0 ? adminAccess.clubNames.join(", ") : adminAccess?.clubName}`
                  : ""
              }`}
            </p>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1">
          {ADMIN_NAV.filter((item) => {
            if (isOwner) return true;
            if (!adminAccess || adminAccess.active === false) return false;
            if (item.ownerOnly) return false;
            if (item.href === "/admin") {
              return adminAccess.role === "ADMIN" || adminAccess.accessLevel === "ADMIN";
            }
            return adminRouteCapabilities(item.href).some((capability) => hasAdminCapability(adminAccess, capability));
          }).map((item) => {
            const isActive = pathname === item.href || (item.href !== "/admin" && pathname.startsWith(item.href + "/"));
            const Icon = item.icon;

            return (
              <Link
                key={item.name}
                href={item.href}
                className={cn(
                  "flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all",
                  isActive
                    ? "bg-[#E78023] text-white shadow-xs"
                    : "text-slate-700 hover:bg-slate-50 hover:text-[#17458F]"
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.name}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {item.href === "/admin/tickets" && typeof activeTicketsCount === "number" && activeTicketsCount > 0 && (
                    <span
                      className={cn(
                        "px-1.5 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums leading-none",
                        isActive
                          ? "bg-white/25 text-white"
                          : "bg-[#E78023] text-white"
                      )}
                    >
                      {activeTicketsCount > 99 ? "99+" : activeTicketsCount}
                    </span>
                  )}
                  {item.href === "/admin/payments" && typeof pendingPaymentsCount === "number" && pendingPaymentsCount > 0 && (
                    <span
                      className={cn(
                        "px-1.5 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums leading-none",
                        isActive
                          ? "bg-white/25 text-white"
                          : "bg-[#E78023] text-white"
                      )}
                    >
                      {pendingPaymentsCount > 99 ? "99+" : pendingPaymentsCount}
                    </span>
                  )}
                  {isActive && <ChevronRight className="w-3.5 h-3.5" />}
                </div>
              </Link>
            );
          })}
        </nav>

      </div>

      {/* Footer Back to Public Site */}
      <div className="pt-4 border-t border-slate-100 space-y-2">
        <Link
          href="/"
          className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-slate-600 hover:text-[#17458F] hover:bg-slate-50 transition-colors font-bold"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Exit to Public Site</span>
        </Link>
      </div>
    </aside>
  );
}
