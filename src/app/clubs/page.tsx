"use client";

import React, { useState, useEffect, useMemo, useDeferredValue } from "react";
import { Search, Filter, Sparkles, Users } from "lucide-react";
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
    <div className="min-h-screen bg-[#F8FAFC] py-12 px-4 sm:px-6 lg:px-8 space-y-12 text-[#0F172A]">
      <div className="max-w-7xl mx-auto space-y-10">
        
        {/* Page Header */}
        <div className="space-y-4 max-w-3xl">
          <h1 className="font-extrabold text-4xl sm:text-6xl text-[#0F172A] tracking-tight uppercase leading-none font-heading">
            {charteredClubsCount > 0 ? charteredClubsCount : 12} CLUBS.
            <br />
            <span className="text-[#E78023]">ONE COMMUNITY.</span>
          </h1>
          <p className="text-base sm:text-lg text-slate-600 font-medium font-sans">
            Find your space. Build your people. Create something that matters.
          </p>
        </div>

        {/* Search Toolbar */}
        <div className="p-4 sm:p-6 rounded-3xl bg-white border border-slate-200 shadow-xs">
          <div className="relative">
            <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by club name, category, or interests..."
              className="w-full pl-12 pr-4 py-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-slate-900 text-sm font-medium focus:outline-none focus:border-[#17458F] placeholder:text-slate-400 font-sans"
            />
          </div>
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
