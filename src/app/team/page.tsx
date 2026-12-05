"use client";

import React, { useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { 
  Users, 
  ShieldCheck, 
  Sparkles, 
  Award, 
  Layers, 
  Mic2,
  Megaphone,
  ArrowRight,
  Filter
} from "lucide-react";
import { 
  getStoredCouncilMembers, 
  getStoredHostingCommittee, 
  getStoredSpokespersons, 
  getStoredClubs,
  syncCouncilMembersFromFirestore,
  subscribeToCouncilMembers,
  syncHostingCommitteeFromFirestore,
  subscribeToHostingCommittee,
  syncSpokespersonsFromFirestore,
  subscribeToSpokespersons,
  syncClubsFromFirestore,
  subscribeToClubs,
  getClubLeaders,
  isCharteredClub
} from "@/lib/councilStore";
import { getCurrentTenure, syncTenuresFromFirestore, subscribeToTenures, CouncilTenure } from "@/lib/tenureStore";
import { reconcileArrayDatasets } from "@/lib/dataSyncEngine";
import { TeamMember, ClubItem } from "@/types";
import { CouncilMemberCard } from "@/components/team/CouncilMemberCard";
import { Badge } from "@/components/ui/Badge";
import { cn, formatLinkedinUrl } from "@/lib/utils";
import { StaggerGrid, StaggerItem } from "@/components/ui/StaggerContainer";
import { MemberCardSkeleton } from "@/components/ui/SkeletonCard";

export default function TeamPage() {
  const [councilMembers, setCouncilMembers] = useState<TeamMember[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = getStoredCouncilMembers();
        if (cached && cached.length > 0) return cached;
      } catch {}
    }
    return [];
  });
  const [hostingMembers, setHostingMembers] = useState<TeamMember[]>(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredHostingCommittee();
      } catch {}
    }
    return [];
  });
  const [spokespersons, setSpokespersons] = useState<TeamMember[]>(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredSpokespersons();
      } catch {}
    }
    return [];
  });
  const [clubs, setClubs] = useState<ClubItem[]>(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredClubs();
      } catch {}
    }
    return [];
  });
  const [activeFilter, setActiveFilter] = useState<string>("All");
  const [currentTenure, setCurrentTenure] = useState<CouncilTenure | null>(() => {
    if (typeof window !== "undefined") {
      try {
        return getCurrentTenure();
      } catch {}
    }
    return null;
  });
  const [isLoading, setIsLoading] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredCouncilMembers().length === 0 && getStoredClubs().length === 0;
      } catch {}
    }
    return true;
  });

  useEffect(() => {
    const initialTenure = getCurrentTenure();
    setCurrentTenure(initialTenure);
    const cachedCouncil = getStoredCouncilMembers();
    const cachedHosting = getStoredHostingCommittee();
    const cachedSpokes = getStoredSpokespersons();
    const cachedClubs = getStoredClubs();

    setCouncilMembers(cachedCouncil);
    setHostingMembers(cachedHosting);
    setSpokespersons(cachedSpokes);
    setClubs(cachedClubs);

    if (cachedCouncil.length > 0 || cachedClubs.length > 0) {
      setIsLoading(false);
    }

    Promise.allSettled([
      syncCouncilMembersFromFirestore().then((res) => { if (res) setCouncilMembers(res); }),
      syncHostingCommitteeFromFirestore().then((res) => { if (res) setHostingMembers(res); }),
      syncSpokespersonsFromFirestore().then((res) => { if (res) setSpokespersons(res); }),
      syncClubsFromFirestore().then((res) => { if (res && res.length > 0) setClubs(res); }),
      syncTenuresFromFirestore().then((tenures) => {
        const active = tenures.find((t) => t.isCurrent);
        if (active) setCurrentTenure(active);
      }),
    ]).finally(() => {
      setIsLoading(false);
    });

    const unsubCouncil = subscribeToCouncilMembers((remote) => {
      setCouncilMembers(remote);
      setIsLoading(false);
    });
    const unsubHosting = subscribeToHostingCommittee((remote) => {
      setHostingMembers(remote);
      setIsLoading(false);
    });
    const unsubSpokes = subscribeToSpokespersons((remote) => setSpokespersons(remote));
    const unsubClubs = subscribeToClubs((remote) => {
      if (remote && remote.length > 0) setClubs(remote);
      setIsLoading(false);
    });
    const unsubTenures = subscribeToTenures((tenures) => {
      const active = tenures.find((t) => t.isCurrent);
      if (active) setCurrentTenure(active);
    });

    const handleUpdate = () => {
      const cur = getCurrentTenure();
      setCurrentTenure(cur);
      setCouncilMembers(getStoredCouncilMembers());
      setHostingMembers(getStoredHostingCommittee());
      setSpokespersons(getStoredSpokespersons());
      setClubs(getStoredClubs());
      setIsLoading(false);
    };

    window.addEventListener("src_tenures_updated", handleUpdate);
    window.addEventListener("src_tenure_changed", handleUpdate);
    window.addEventListener("src_council_team_updated", handleUpdate);
    window.addEventListener("src_hosting_updated", handleUpdate);
    window.addEventListener("src_founding_members_updated", handleUpdate);
    window.addEventListener("src_clubs_updated", handleUpdate);

    return () => {
      unsubCouncil();
      unsubHosting();
      unsubSpokes();
      unsubClubs();
      unsubTenures();
      window.removeEventListener("src_tenures_updated", handleUpdate);
      window.removeEventListener("src_tenure_changed", handleUpdate);
      window.removeEventListener("src_council_team_updated", handleUpdate);
      window.removeEventListener("src_hosting_updated", handleUpdate);
      window.removeEventListener("src_founding_members_updated", handleUpdate);
      window.removeEventListener("src_clubs_updated", handleUpdate);
    };
  }, []);

  // Unified Hosting Committee (spokespersons as a group is called Hosting Committee)
  const unifiedHostingMembers = React.useMemo(() => {
    const list: TeamMember[] = [];
    const seen = new Set<string>();
    [...hostingMembers, ...spokespersons].forEach((m) => {
      if (!m || !m.name || m.name.toLowerCase().includes("placeholder")) return;
      if (!seen.has(m.id)) {
        seen.add(m.id);
        list.push(m);
      }
    });
    return list.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  }, [hostingMembers, spokespersons]);

  const sortedHostingMembers = unifiedHostingMembers;

  const sortedCouncilMembers = React.useMemo(() => {
    return [...councilMembers].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  }, [councilMembers]);

  // Club Heads & Co-Heads converted to standard TeamMember cards (supporting multi-club heads)
  const clubLeadMembers = React.useMemo(() => {
    const leaderMap = new Map<string, TeamMember>();

    clubs.filter(isCharteredClub).forEach((club, clubIndex) => {
      const leaders = getClubLeaders(club);
      leaders.forEach((leader, leaderIndex) => {
        if (!leader || (!leader.name && !leader.role)) return;

        const isCoLead = leader.roleType === "coLead" || (leader.role && leader.role.toLowerCase().includes("co-head"));
        const cleanName = (leader.name || "").trim().toLowerCase();
        const cleanBt = (leader.btId || "").trim().toUpperCase();
        const isPlaceholder = !cleanName || cleanName.includes("placeholder") || cleanName === "tba" || cleanName === "club head" || cleanName === "club co-head" || cleanName === "name" || cleanName === "name placeholder";
        if (isPlaceholder) return;

        const groupKey = cleanBt 
          ? `bt-${cleanBt}` 
          : (leader.id && !leader.id.includes("-leader-") && !leader.id.startsWith("lead-") 
              ? `id-${leader.id}` 
              : (cleanName ? `name-${cleanName}` : `club-${club.id}-${leaderIndex}`));

        const existing = leaderMap.get(groupKey);
        const clubInfo = { id: club.id, name: club.name, slug: club.slug };

        if (existing) {
          // Merge clubs
          if (existing.clubSlugs && !existing.clubSlugs.includes(club.slug)) {
            existing.clubSlugs.push(club.slug);
            existing.clubNames?.push(club.name);
            existing.clubs?.push(clubInfo);
            existing.level = existing.clubNames?.join(" • ") || existing.level;
          }
          // If leader has custom role, preserve it
          if (leader.role && !["Club Head", "Club Co-Head"].includes(leader.role.trim())) {
            existing.role = leader.role;
          }
          // Preserve and prioritize real uploaded avatar over empty or placeholder
          if (leader.avatar && !leader.avatar.includes("images.unsplash.com")) {
            if (!existing.avatar || existing.avatar.includes("images.unsplash.com")) {
              existing.avatar = leader.avatar;
            }
          }
        } else {
          const clubIds = leader.clubIds && Array.isArray(leader.clubIds) && leader.clubIds.length > 0
            ? Array.from(new Set([club.id, ...leader.clubIds]))
            : [club.id];
          const clubSlugs = leader.clubSlugs && Array.isArray(leader.clubSlugs) && leader.clubSlugs.length > 0
            ? Array.from(new Set([club.slug, ...leader.clubSlugs]))
            : [club.slug];
          const clubNames = leader.clubNames && Array.isArray(leader.clubNames) && leader.clubNames.length > 0
            ? Array.from(new Set([club.name, ...leader.clubNames]))
            : [club.name];

          leaderMap.set(groupKey, {
            id: leader.id || `${club.id || club.slug}-leader-${leaderIndex}`,
            name: leader.name || (isCoLead ? `${club.name} Co-Head` : `${club.name} Head`),
            role: leader.role || (isCoLead ? `${club.name} Co-Head` : `${club.name} Head`),
            level: clubNames.length > 1 ? clubNames.join(" • ") : club.name,
            category: "Clubs Leadership",
            clubSlug: club.slug,
            clubSlugs,
            clubNames,
            clubId: club.id,
            clubIds,
            clubs: [clubInfo],
            department: leader.department || "JDCOEM Nagpur",
            year: leader.year || (isCoLead ? "3rd Year" : "4th Year"),
            avatar: leader.avatar || "",
            bio: leader.bio || "",
            email: leader.email?.trim() || "",
            linkedin: formatLinkedinUrl(leader.linkedin),
            order: clubIndex * 10 + leaderIndex + 1
          });
        }
      });
    });

    // Backfill missing club details for leaders that span multiple clubs
    leaderMap.forEach((entry) => {
      if (entry.clubSlugs && entry.clubSlugs.length > 1 && entry.clubs) {
        entry.clubSlugs.forEach((slug) => {
          const match = clubs.find((c) => c.slug === slug || c.id === slug);
          if (match && !entry.clubs?.some((c) => c.slug === match.slug)) {
            entry.clubs?.push({ id: match.id, name: match.name, slug: match.slug });
            if (!entry.clubNames?.includes(match.name)) entry.clubNames?.push(match.name);
          }
        });
        if (entry.clubNames && entry.clubNames.length > 1) {
          entry.level = entry.clubNames.join(" • ");
        }
      }
    });

    return Array.from(leaderMap.values());
  }, [clubs]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] py-12 px-4 sm:px-6 lg:px-8 space-y-20">
      <div className="max-w-7xl mx-auto space-y-20">
        
        {/* Page Header */}
        <div className="space-y-4 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            {currentTenure && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-[#17458F] text-white shadow-xs">
                <span>{currentTenure.tenureNumber ? `${currentTenure.tenureNumber} (${currentTenure.label})` : `Tenure ${currentTenure.label}`}</span>
                {currentTenure.isCurrent && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                )}
              </span>
            )}
            <Link
              href="/archive"
              className="text-xs font-bold text-[#E78023] hover:underline flex items-center gap-1 ml-2"
            >
              <span>Tenures Archive &rarr;</span>
            </Link>
          </div>
          <h1 className="font-extrabold text-4xl sm:text-6xl text-[#0F172A] tracking-tight uppercase leading-none font-heading">
            THE PEOPLE
            <br />
            <span className="text-[#E78023]">BEHIND SAHASTRADEEP.</span>
          </h1>
          <p className="text-base sm:text-lg text-slate-600 font-medium">
            Meet the {councilMembers.length} Admins, {clubLeadMembers.length} Heads &amp; Co-Heads, and {unifiedHostingMembers.length} Hosting Committee members steering JDCOEM Nagpur in Tenure {currentTenure?.label || "2025-26"}.
          </p>
        </div>

        {/* SECTION 1: SRC ADMIN POSITIONS */}
        <section className="space-y-8">
          <div className="border-b border-slate-200 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <span className="text-xs font-bold uppercase tracking-wider text-[#E78023] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                <span>Admins</span>
              </span>
              <h2 className="font-extrabold text-2xl sm:text-4xl text-[#17458F] uppercase">
                {councilMembers.length} ADMIN POSITIONS
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 font-medium">
                The central leadership body authorized under JDCOEM student bylaws.
              </p>
            </div>
          </div>

          {/* Cards Grid */}
          {isLoading && councilMembers.length === 0 ? (
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-6">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <MemberCardSkeleton key={i} />
              ))}
            </div>
          ) : sortedCouncilMembers.length > 0 ? (
            <StaggerGrid className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-6" staggerDelay={0.04}>
              {sortedCouncilMembers.map((member) => (
                <StaggerItem key={member.id}>
                  <CouncilMemberCard member={member} categoryLabel="ADMIN" />
                </StaggerItem>
              ))}
            </StaggerGrid>
          ) : (
            <div className="p-8 text-center bg-white rounded-3xl border border-slate-200 text-slate-500 text-xs">
              No admins listed yet.
            </div>
          )}
        </section>

        {/* SECTION 2: HOSTING COMMITTEE (COUNCIL SPOKESPERSONS & STAGE ANCHORS) */}
        {sortedHostingMembers.length > 0 && (
          <section className="space-y-8 pt-8 border-t border-slate-200">
            <div className="border-b border-slate-200 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-[#E78023] flex items-center gap-1.5">
                  <Megaphone className="w-4 h-4" />
                  <span>Stage Convocations & Student Representation</span>
                </span>
                <h2 className="font-extrabold text-2xl sm:text-4xl text-[#17458F] uppercase">
                  HOSTING COMMITTEE ({sortedHostingMembers.length})
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 font-medium">
                  Official council spokespersons, stage anchors, and emcees representing student voices and live event moderation.
                </p>
              </div>
            </div>

            <StaggerGrid className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-6" staggerDelay={0.04}>
              {sortedHostingMembers.map((member) => (
                <StaggerItem key={member.id}>
                  <CouncilMemberCard member={member} categoryLabel="HOSTING" />
                </StaggerItem>
              ))}
            </StaggerGrid>
          </section>
        )}

        {/* SECTION 3: CHARTERED CLUBS HEADS & CO-HEADS */}
        {clubLeadMembers.length > 0 && (
          <section className="space-y-8 pt-8 border-t border-slate-200">
            <div className="border-b border-slate-200 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-[#E78023] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  <span>Club Leadership</span>
                </span>
                <h2 className="font-extrabold text-2xl sm:text-4xl text-[#17458F] uppercase">
                  HEADS &amp; CO-HEADS ({clubLeadMembers.length})
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 font-medium">
                  Club Heads and Co-Heads orchestrating workshops, hackathons, productions, and competitions across all 12 chartered societies.
                </p>
              </div>

              <Link
                href="/clubs"
                className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#17458F] hover:text-[#E78023] transition-colors"
              >
                <span>Explore All {clubs.filter((c) => c.isLive !== false && isCharteredClub(c)).length || 12} Clubs</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            <StaggerGrid className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-6" staggerDelay={0.04}>
              {clubLeadMembers.map((member) => (
                <StaggerItem key={member.id}>
                  <CouncilMemberCard member={member} />
                </StaggerItem>
              ))}
            </StaggerGrid>
          </section>
        )}

      </div>
    </div>
  );
}
