"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Vote, ArrowUpDown, ChevronRight } from "lucide-react";
import { MobileAdminShell } from "@/components/admin/mobile/MobileAdminShell";
import { MobileDetailSheet } from "@/components/admin/mobile/MobileDetailSheet";
import {
  MobileEmptyState,
  MobileLoadingSkeleton,
  MobileSearchBar,
} from "@/components/admin/mobile/MobilePrimitives";
import { SyncingPill } from "@/components/ui/LoadingPrimitives";
import {
  getStoredListings,
  subscribeToListings,
  getStoredListingResponses,
  subscribeToSingleListingResponses,
  getPollStats,
} from "@/lib/listingsStore";
import { ListingItem, ListingPillar, ListingResponseRecord } from "@/types/listings";
import { useAuth } from "@/context/AuthContext";
import { isEntityOwnedByClub } from "@/types/rbac";

type SortMode = "newest" | "highest_responses";

export default function MobileEngagementPage() {
  const { isOwner, adminAccess } = useAuth();
  const isClubOwner = adminAccess?.role === "CLUB_OWNER" && adminAccess.active !== false;

  const [listings, setListings] = useState<ListingItem[]>(() => getStoredListings());
  const [responses, setResponses] = useState<ListingResponseRecord[]>(() =>
    getStoredListingResponses()
  );
  const [isLoading, setIsLoading] = useState(true);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pillarFilter, setPillarFilter] = useState<ListingPillar | "all">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "closed">("all");
  const [sortBy, setSortBy] = useState<SortMode>("newest");
  const [selectedListing, setSelectedListing] = useState<ListingItem | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const unsubListings = subscribeToListings((data) => {
      if (Array.isArray(data)) setListings(data);
      setIsLoading(false);
    });

    return () => {
      unsubListings();
    };
  }, []);

  // Scoped real-time /hub_responses listener (0 reads until a listing is tapped)
  useEffect(() => {
    if (!selectedListing) {
      setResponses([]);
      return;
    }
    const unsub = subscribeToSingleListingResponses(
      selectedListing.id,
      selectedListing.slug,
      (data) => {
        if (Array.isArray(data)) setResponses(data);
      }
    );
    return () => unsub();
  }, [selectedListing?.id, selectedListing?.slug]);

  const getListingResponses = (item: ListingItem) =>
    responses.filter(
      (r) =>
        (Boolean(r.listingId && item.id) && r.listingId === item.id) ||
        (Boolean(r.listingSlug && item.slug) && r.listingSlug === item.slug)
    );

  const getCountForListing = (item: ListingItem) => {
    if (item.type === "poll") {
      return getPollStats(item, responses).totalVotes;
    }
    return getListingResponses(item).length;
  };

  const filteredListings = useMemo(() => {
    return listings
      .filter((item) => {
        if (!isOwner && isClubOwner && !isEntityOwnedByClub(item, adminAccess)) return false;
        if (pillarFilter !== "all") {
          if (pillarFilter === "forms" || pillarFilter === "applications") {
            const isForm =
              item.pillar === "forms" ||
              item.pillar === "applications" ||
              item.type === "forms" ||
              item.type === "application";
            if (!isForm) return false;
          } else if (item.pillar !== pillarFilter) {
            return false;
          }
        }
        const isActive = item.status !== "closed" && item.isAcceptingResponses !== false;
        if (statusFilter === "active" && !isActive) return false;
        if (statusFilter === "closed" && isActive) return false;

        if (debouncedSearch) {
          return (
            item.title.toLowerCase().includes(debouncedSearch) ||
            item.organizer.toLowerCase().includes(debouncedSearch) ||
            item.type.toLowerCase().includes(debouncedSearch)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "highest_responses") {
          return getCountForListing(b) - getCountForListing(a);
        }
        const tB = new Date(b.publishedAt || 0).getTime() || 0;
        const tA = new Date(a.publishedAt || 0).getTime() || 0;
        return tB - tA;
      });
  }, [
    listings,
    responses,
    isOwner,
    isClubOwner,
    adminAccess,
    pillarFilter,
    statusFilter,
    debouncedSearch,
    sortBy,
  ]);

  const selectedPollStats = useMemo(() => {
    if (!selectedListing || selectedListing.type !== "poll") return null;
    return getPollStats(selectedListing, responses);
  }, [selectedListing, responses]);

  return (
    <MobileAdminShell
      title="Engagement Hub"
      subtitle="Read-only response & vote statistics"
    >
      <div className="space-y-4">
        <MobileSearchBar
          value={searchInput}
          onChange={setSearchInput}
          placeholder="Search listings, polls, or organizers..."
        />

        {/* Pillar Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {[
            { id: "all", label: "All" },
            { id: "voice", label: "Polls" },
            { id: "opportunities", label: "Opportunities" },
            { id: "forms", label: "Forms" },
            { id: "submissions", label: "Contests" },
            { id: "community", label: "Grievances" },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPillarFilter(p.id as any)}
              className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer ${
                pillarFilter === p.id
                  ? "bg-[#17458F] text-white"
                  : "bg-white border border-slate-200 text-slate-600"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Status & Sort Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(["all", "active", "closed"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold capitalize cursor-pointer ${
                  statusFilter === s
                    ? "bg-slate-900 text-white"
                    : "bg-white border border-slate-200 text-slate-600"
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              setSortBy((prev) =>
                prev === "newest" ? "highest_responses" : "newest"
              )
            }
            className="min-h-[34px] px-3 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-[#17458F]" />
            <span>{sortBy === "newest" ? "Newest" : "Top Responses"}</span>
          </button>
        </div>

        {/* Listings Cards */}
        {isLoading && listings.length > 0 && (
          <div className="flex justify-end">
            <SyncingPill isSyncing={true} label="Syncing hub..." />
          </div>
        )}
        {isLoading && listings.length === 0 ? (
          <MobileLoadingSkeleton count={4} />
        ) : filteredListings.length === 0 ? (
          <MobileEmptyState
            title="No Listings Found"
            description="No Engagement Hub listings match the selected filters."
            icon={Vote}
          />
        ) : (
          <div className="space-y-2.5">
            {filteredListings.map((item) => {
              const isActive =
                item.status !== "closed" && item.isAcceptingResponses !== false;
              const isPoll = item.type === "poll";

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedListing(item)}
                  className="w-full text-left rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-2 active:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-heading font-bold text-sm text-slate-900 truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {item.organizer} • {item.pillar}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                        item.status === "draft" || item.isLive === false
                          ? "bg-amber-50 text-amber-800"
                          : isActive
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {item.status === "draft" || item.isLive === false
                        ? "Draft"
                        : isActive
                        ? "Active"
                        : "Closed"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs pt-1.5 border-t border-slate-100">
                    <span className="font-bold text-[#17458F]">
                      {isPoll ? "View Poll Results" : "Inspect Submissions"}
                    </span>
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      {item.publishedAt
                        ? new Date(item.publishedAt).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                          })
                        : "Live"}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Read-Only Detail Sheet */}
      <MobileDetailSheet
        isOpen={Boolean(selectedListing)}
        onClose={() => setSelectedListing(null)}
        title={selectedListing?.title || "Listing Details"}
        subtitle={selectedListing?.organizer}
      >
        {selectedListing && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  {selectedListing.type === "poll" ? "Total Votes" : "Total Responses"}
                </span>
                <span className="font-heading font-extrabold text-2xl text-[#17458F] tabular-nums">
                  {getCountForListing(selectedListing)}
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Status
                </span>
                <span className="text-sm font-bold text-slate-900 capitalize">
                  {selectedListing.status}
                </span>
              </div>
            </div>

            {selectedListing.description && (
              <div className="p-3.5 rounded-2xl bg-white border border-slate-200 text-xs text-slate-700 leading-relaxed">
                {selectedListing.description}
              </div>
            )}

            {selectedPollStats && selectedPollStats.sortedOptions.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Vote Breakdown
                </h3>
                <div className="space-y-2">
                  {selectedPollStats.sortedOptions.map((opt) => {
                    const pct =
                      selectedPollStats.totalVotes > 0
                        ? Math.round((opt.votes / selectedPollStats.totalVotes) * 100)
                        : 0;
                    return (
                      <div
                        key={opt.id}
                        className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900">{opt.text}</span>
                          <span className="font-bold text-[#17458F] tabular-nums">
                            {opt.votes} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full bg-[#17458F] rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </MobileDetailSheet>
    </MobileAdminShell>
  );
}
