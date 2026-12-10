import React from "react";

export default function DashboardLoading() {
  return (
    <div className="min-h-screen bg-[#F2F4F7] md:bg-[#F8FAFC] pb-12 md:pb-16 font-sans antialiased overflow-x-clip">
      {/* Mobile Skeleton (<768px — matches Swiggy-inspired Mobile Home) */}
      <div className="md:hidden space-y-3.5 pb-8">
        <div className="bg-gradient-to-br from-[#0B132B] via-[#132247] to-[#17458F] rounded-b-[28px] px-4 pt-4 pb-6 animate-pulse space-y-4">
          <div className="flex items-center justify-between">
            <div className="h-9 w-9 rounded-full bg-white/10" />
            <div className="flex items-center gap-2">
              <div className="h-9 w-16 rounded-full bg-white/15" />
              <div className="h-9 w-9 rounded-full bg-white/10" />
            </div>
          </div>
          <div className="space-y-1.5 px-1">
            <div className="h-7 w-44 rounded-lg bg-white/15" />
            <div className="h-3.5 w-56 rounded bg-white/10" />
            <div className="h-3.5 w-40 rounded bg-white/10" />
          </div>
        </div>

        <div className="px-4 space-y-3.5 animate-pulse">
          <div className="h-20 rounded-2xl bg-white border border-slate-200/80" />
          <div className="h-12 rounded-2xl bg-[#1A1025]/90" />
          <div className="grid grid-cols-4 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-[88px] rounded-2xl bg-white border border-slate-200/80" />
            ))}
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 divide-y divide-slate-100">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-[54px] px-4 flex items-center justify-between">
                <div className="h-4 w-40 rounded bg-slate-100" />
                <div className="h-4 w-4 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Desktop & Tablet Skeleton (>=768px) */}
      <div className="hidden md:block">
        <div className="bg-gradient-to-br from-[#0B132B] via-[#0F172A] to-[#17458F] pt-8 pb-16 px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-4 animate-pulse">
            <div className="h-6 w-28 rounded-full bg-white/10" />
            <div className="space-y-2 max-w-xl">
              <div className="h-3.5 w-28 rounded bg-white/10" />
              <div className="h-9 w-64 rounded-lg bg-white/15" />
              <div className="h-4 w-52 rounded bg-white/10" />
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-6 lg:px-8 -mt-7 space-y-6 animate-pulse">
          <div className="h-[74px] rounded-2xl bg-white border border-slate-200/90 shadow-md" />
          <div className="lg:flex lg:items-start lg:gap-7">
            <div className="hidden lg:block w-64 shrink-0 space-y-3">
              <div className="h-64 rounded-2xl bg-white border border-slate-200/90" />
              <div className="h-32 rounded-2xl bg-white border border-slate-200/90" />
            </div>
            <div className="flex-1 space-y-4">
              <div className="h-14 rounded-2xl bg-white border border-slate-200/80" />
              <div className="h-36 rounded-3xl bg-white border border-slate-200/80" />
              <div className="h-36 rounded-3xl bg-white border border-slate-200/80" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
