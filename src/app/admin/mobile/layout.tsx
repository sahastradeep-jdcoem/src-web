"use client";

import React from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { Shield, Lock, LogIn, Home, ShieldAlert, UserCheck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  adminRouteCapabilities,
  hasAdminCapability,
  ADMIN_ROLE_LABELS,
} from "@/types/rbac";
import { MobileAdminProvider } from "@/components/admin/mobile/MobileAdminContext";

const MOBILE_CAPABILITY_ROUTES: Array<{ href: string; capabilities: string[] }> = [
  { href: "/admin/mobile/registrations", capabilities: ["club_registrations", "events_manage"] },
  { href: "/admin/mobile/payments", capabilities: ["payments"] },
  { href: "/admin/mobile/events", capabilities: ["events_manage"] },
  { href: "/admin/mobile/engagement", capabilities: ["engagement_manage"] },
  { href: "/admin/mobile/inquiries", capabilities: ["inquiries_manage"] },
];

export default function MobileAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, isLoading, isAdmin, isOwner, adminAccess, openAuthModal } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const routeCapabilities = adminRouteCapabilities(pathname);
  const hasRouteAccess =
    isOwner ||
    (Boolean(adminAccess?.active !== false && adminAccess?.role) &&
      routeCapabilities.some((cap) => hasAdminCapability(adminAccess, cap)));

  const firstAllowedMobileRoute = React.useMemo(() => {
    if (isOwner) return "/admin/mobile";
    for (const r of MOBILE_CAPABILITY_ROUTES) {
      if (r.capabilities.some((c) => hasAdminCapability(adminAccess, c as any))) {
        return r.href;
      }
    }
    return null;
  }, [isOwner, adminAccess]);

  React.useEffect(() => {
    if (!isLoading && user && isAdmin && !hasRouteAccess && firstAllowedMobileRoute && pathname !== firstAllowedMobileRoute) {
      router.replace(firstAllowedMobileRoute);
    }
  }, [isLoading, user, isAdmin, hasRouteAccess, firstAllowedMobileRoute, pathname, router]);

  // Wrap in -mt-16 to reclaim top padding from RootLayout (Navbar is hidden on /admin/mobile)
  if (isLoading) {
    return (
      <div className="-mt-16 min-h-[100dvh] bg-[#F8FAFC] text-[#0F172A] flex flex-col items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="h-12 w-12 rounded-2xl bg-[#17458F]/10 border border-[#17458F]/20 flex items-center justify-center animate-pulse">
            <Shield className="w-6 h-6 text-[#17458F]" />
          </div>
          <p className="font-heading font-bold text-base text-slate-900">
            Verifying Admin Access
          </p>
          <p className="text-xs text-slate-500">
            Checking your SRC credentials...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="-mt-16 min-h-[100dvh] bg-[#0F172A] text-white flex flex-col justify-between p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="relative h-8 w-8">
              <Image src="/assets/SRC Logo.png" alt="SRC Logo" fill className="object-contain" />
            </div>
            <div>
              <h2 className="font-heading font-bold text-sm text-white">SAHASTRADEEP</h2>
              <p className="text-[10px] text-slate-400">SRC • JDCOEM Nagpur</p>
            </div>
          </div>
          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20">
            Locked
          </span>
        </div>

        <div className="my-auto py-8 text-center space-y-5 max-w-sm mx-auto">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-slate-900 border border-slate-700 flex items-center justify-center">
            <Lock className="w-8 h-8 text-[#E78023]" />
          </div>
          <div className="space-y-2">
            <Badge variant="orange" size="sm">AUTHENTICATION REQUIRED</Badge>
            <h1 className="font-heading font-bold text-xl text-white">
              Mobile Admin Console
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              Sign in with an authorized SRC Administrator account to continue.
            </p>
          </div>
          <div className="space-y-2.5">
            <Button
              onClick={openAuthModal}
              variant="primary"
              size="lg"
              className="w-full min-h-[48px] justify-center gap-2 font-bold cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign In to Admin</span>
            </Button>
            <Link
              href="/"
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700"
            >
              <Home className="w-4 h-4" />
              <span>Back to Home</span>
            </Link>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-800 text-center text-[10px] text-slate-500">
          SRC Central Administration • JDCOEM
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="-mt-16 min-h-[100dvh] bg-[#0F172A] text-white flex flex-col justify-between p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <span className="font-heading font-bold text-sm">SAHASTRADEEP</span>
          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20">
            Unauthorized
          </span>
        </div>

        <div className="my-auto py-8 text-center space-y-5 max-w-sm mx-auto">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-slate-900 border border-rose-500/30 flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-rose-400" />
          </div>
          <div className="space-y-2">
            <h1 className="font-heading font-bold text-xl text-white">Access Restricted</h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              Signed in as <strong className="text-white">{user.displayName || user.email}</strong>. This account does not have Mobile Admin Console authorization.
            </p>
          </div>
          <div className="space-y-2.5">
            <Link
              href="/dashboard"
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-2xl bg-[#E78023] text-white text-xs font-bold uppercase tracking-wider"
            >
              <UserCheck className="w-4 h-4" />
              <span>Go to Student Portal</span>
            </Link>
            <Link
              href="/"
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-2xl bg-slate-800 text-slate-200 text-xs font-semibold border border-slate-700"
            >
              <Home className="w-4 h-4" />
              <span>Back to Home</span>
            </Link>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-800 text-center text-[10px] text-slate-500">
          SRC Central Administration • JDCOEM
        </div>
      </div>
    );
  }

  if (!hasRouteAccess) {
    return (
      <div className="-mt-16 min-h-[100dvh] bg-[#F8FAFC] text-[#0F172A] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-3xl border border-slate-200 bg-white p-6 text-center space-y-4 shadow-sm">
          <ShieldAlert className="mx-auto h-10 w-10 text-rose-500" />
          <div className="space-y-1">
            <h1 className="font-heading text-lg font-bold text-slate-900">Access Restricted</h1>
            <p className="text-xs text-slate-500">
              Your role ({adminAccess?.role ? ADMIN_ROLE_LABELS[adminAccess.role] : "Staff"}) does not include access to this module.
            </p>
          </div>
          <Link
            href={firstAllowedMobileRoute || "/dashboard"}
            className="inline-flex min-h-[44px] items-center justify-center rounded-2xl bg-[#17458F] px-5 text-xs font-bold text-white"
          >
            {firstAllowedMobileRoute ? "Go to Allowed Module" : "Return to Student Portal"}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="-mt-16">
      <MobileAdminProvider>{children}</MobileAdminProvider>
    </div>
  );
}
