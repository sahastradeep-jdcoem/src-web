"use client";

import React from "react";
import { MobileAdminHeader } from "./MobileAdminHeader";
import { MobileBottomNavigation } from "./MobileBottomNavigation";

interface MobileAdminShellProps {
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

export function MobileAdminShell({
  title,
  subtitle,
  headerRight,
  children,
}: MobileAdminShellProps) {
  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] text-[#0F172A] flex flex-col overflow-x-hidden">
      <MobileAdminHeader title={title} subtitle={subtitle} rightSlot={headerRight} />
      <main className="flex-1 w-full max-w-3xl mx-auto px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
        {children}
      </main>
      <MobileBottomNavigation />
    </div>
  );
}
