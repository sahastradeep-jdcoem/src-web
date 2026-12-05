"use client";

import React, { useState, useEffect, useMemo, useDeferredValue } from "react";
import { Search, Filter, Sparkles, Users, X } from "lucide-react";
import { getStoredClubs, syncClubsFromFirestore, subscribeToClubs, withHostingCommitteeClub, isCharteredClub } from "@/lib/councilStore";
import { ClubItem } from "@/types";
import { ClubCard } from "@/components/clubs/ClubCard";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils";
import { StaggerGrid, StaggerItem } from "@/components/ui/StaggerContainer";
import { ClubCardSkeleton } from "@/components/ui/SkeletonCard";

export default function ClubsDirectoryPage() {
  const [clubs, setClubs] = useState<ClubItem[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = getStoredClubs();
        if (cached && cached.length > 0) return cached;
      } catch {}
    }
    return [];
  });
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const [isLoading, setIsLoading] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredClubs().length === 0;
      } catch {}
    }
    return true;
  });

  useEffect(() => {
    const cached = getStoredClubs();
    setClubs(cached);
    if (cached.length > 0) setIsLoading(false);

    syncClubsFromFirestore().then((res) => {
      if (res && res.length > 0) setClubs(res);
      setIsLoading(false);
    }).catch(() => {
      setIsLoading(false);
    });

    const unsubscribe = subscribeToClubs((remoteClubs) => {
      if (remoteClubs && remoteClubs.length > 0) setClubs(remoteClubs);
      setIsLoading(false);
    });

    const handleUpdate = () => {
      const stored = getStoredClubs();
      setClubs(stored);
      setIsLoading(false);
    };

    window.addEventListener("src_clubs_updated", handleUpdate);
    window.addEventListener("src_tenure_changed", handleUpdate);
    window.addEventListener("storage", handleUpdate);

    return () => {
      unsubscribe();
      window.removeEventListener("src_clubs_updated", handleUpdate);
      window.removeEventListener("src_tenure_changed", handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, []);

  const allVisibleClubs = useMemo(() => {
    return withHostingCommitteeClub(clubs).filter((c) => c.isLive !== false);
  }, [clubs]);

  const charteredClubsCount = useMemo(() => {
    return allVisibleClubs.filter(isCharteredClub).length;
  }, [allVisibleClubs]);

  const filteredClubs = useMemo(() => {
    return allVisibleClubs.filter((club) => {
      const q = deferredSearch.toLowerCase();
      const matchesSearch =
        club.name.toLowerCase().includes(q) ||
        club.description.toLowerCase().includes(q) ||
        club.tagline.toLowerCase().includes(q) ||
        club.category.toLowerCase().includes(q);

      return matchesSearch;
    });
  }, [allVisibleClubs, deferredSearch]);

  const filteredCharteredCount = useMemo(() => {
    return filteredClubs.filter(isCharteredClub).length;
  }, [filteredClubs]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] py-6 sm:py-12 px-4 sm:px-6 lg:px-8 text-[#0F172A]">
      <div className="max-w-7xl mx-auto space-y-5 sm:space-y-10">
        
        {/* Page Header */}
        <div className="space-y-3 sm:space-y-4 max-w-3xl">
          <h1 className="font-extrabold text-4xl sm:text-6xl text-[#0F172A] tracking-tight uppercase leading-none font-heading">
            {charteredClubsCount > 0 ? charteredClubsCount : 12} CLUBS.
            <br />
            <span className="text-[#E78023]">ONE COMMUNITY.</span>
          </h1>
          <p className="text-sm sm:text-lg text-slate-600 font-medium font-sans">
            Find your space. Build your people. Create something that matters.
          </p>
        </div>

        {/* Unified Search Bar (Compact & 16px on mobile, clean single-surface on desktop) */}
        <div className="relative">
          <Search className="absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 w-4 h-4 sm:w-5 sm:h-5 text-slate-400 pointer-events-none" />
          <input
            type="search"
            aria-label="Search clubs"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search clubs, categories, or interests..."
            className="w-full h-12 sm:h-[54px] pl-10 sm:pl-12 pr-12 sm:pr-20 rounded-2xl bg-white border border-slate-200 text-slate-900 placeholder:text-slate-400 text-base sm:text-sm font-medium shadow-xs hover:border-slate-300 focus:outline-none focus:border-[#17458F] focus:ring-4 focus:ring-[#17458F]/10 transition-all font-sans [&::-webkit-search-cancel-button]:hidden"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-1.5 sm:right-2.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:px-3 sm:py-1.5 rounded-xl flex items-center justify-center gap-1 text-xs font-bold uppercase text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
        </div>

        {/* Clubs Grid */}
        <div className="space-y-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <h3 className="font-extrabold text-xl text-[#17458F] uppercase font-heading">
              Chartered Clubs ({filteredCharteredCount})
            </h3>
          </div>

          {isLoading && filteredClubs.length === 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <ClubCardSkeleton key={i} />
              ))}
            </div>
          ) : filteredClubs.length > 0 ? (
            <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6" staggerDelay={0.05}>
              {filteredClubs.map((club) => (
                <StaggerItem key={club.id}>
                  <ClubCard club={club} />
                </StaggerItem>
              ))}
            </StaggerGrid>
          ) : (
            <div className="p-12 text-center rounded-3xl bg-white border border-slate-200 space-y-3">
              <Sparkles className="w-8 h-8 text-[#E78023] mx-auto opacity-70" />
              <h4 className="font-bold text-lg text-slate-800">No clubs found</h4>
              <p className="text-xs text-slate-500">
                Try adjusting your search criteria or resetting the domain filter.
              </p>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
