import React from "react";
import Link from "next/link";
import { 
  Sparkles, 
  Music, 
  Theater, 
  Gamepad2, 
  Code2, 
  Bot, 
  Camera, 
  Palette, 
  Network, 
  Dumbbell, 
  CalendarDays, 
  Megaphone, 
  Mic2,
  ArrowRight, 
  Users 
} from "lucide-react";
import { ClubItem } from "@/types";
import { getClubLeaders, getStoredHostingCommittee } from "@/lib/councilStore";
import { Badge } from "@/components/ui/Badge";
import { ResilientImage } from "@/components/ui/ResilientImage";

interface ClubCardProps {
  club: ClubItem;
}

const ICON_MAP: Record<string, React.ReactNode> = {
  Sparkles: <Sparkles className="w-5 h-5 text-[#E78023]" />,
  Music: <Music className="w-5 h-5 text-[#E78023]" />,
  Theater: <Theater className="w-5 h-5 text-[#E78023]" />,
  Gamepad2: <Gamepad2 className="w-5 h-5 text-[#E78023]" />,
  Code2: <Code2 className="w-5 h-5 text-[#E78023]" />,
  Bot: <Bot className="w-5 h-5 text-[#E78023]" />,
  Camera: <Camera className="w-5 h-5 text-[#E78023]" />,
  Palette: <Palette className="w-5 h-5 text-[#E78023]" />,
  Network: <Network className="w-5 h-5 text-[#E78023]" />,
  Dumbbell: <Dumbbell className="w-5 h-5 text-[#E78023]" />,
  CalendarDays: <CalendarDays className="w-5 h-5 text-[#E78023]" />,
  Megaphone: <Megaphone className="w-5 h-5 text-[#E78023]" />,
  Mic2: <Mic2 className="w-5 h-5 text-[#E78023]" />,
};

export function ClubCard({ club }: ClubCardProps) {
  return (
    <div className="group rounded-2xl bg-white border border-slate-200 hover:border-[#17458F]/30 hover:shadow-lg transition-all duration-300 overflow-hidden flex flex-col justify-between shadow-xs font-sans">
      
      {/* Background Image Preview */}
      <div className="relative h-44 w-full overflow-hidden bg-slate-900">
        {club.cardImage || club.heroImage ? (
          <ResilientImage
            src={club.cardImage}
            backupUrl={club.heroImage}
            alt={`${club.name} cover`}
            fill
            className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
            initials={club.name.slice(0, 2).toUpperCase()}
            fallbackClassName="bg-gradient-to-br from-[#17458F] via-[#0E2F66] to-slate-900 text-white"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#17458F] via-[#0E2F66] to-slate-900" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />

        <div className="absolute top-3.5 left-3.5 flex items-center gap-2.5">
          {club.logoImage ? (
            <div className="relative h-9 w-9 rounded-full overflow-hidden shrink-0 shadow-xs">
              <ResilientImage
                src={club.logoImage} 
                alt={`${club.name} emblem`} 
                fill
                className="object-cover w-full h-full rounded-full" 
                initials={club.name.slice(0, 2).toUpperCase()}
                fallbackClassName="bg-white/90 text-[#E78023]"
              />
            </div>
          ) : (
            <div className="h-9 w-9 rounded-full bg-white/90 backdrop-blur-xs flex items-center justify-center shadow-xs shrink-0">
              {ICON_MAP[club.iconName] || <Sparkles className="w-4 h-4 text-[#E78023]" />}
            </div>
          )}
          <span className="text-[10px] font-sans font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/90 text-slate-800 border border-white/40 shadow-xs">
            {club.category}
          </span>
        </div>

        <div className="absolute top-3.5 right-3.5">
          <span className="text-[10px] font-sans font-semibold text-slate-800 px-2.5 py-0.5 rounded-full bg-white/90 border border-white/40 flex items-center gap-1 shadow-xs">
            <Users className="w-3 h-3 text-[#E78023]" />
            <span>
              {(club.isCommittee || club.slug === "hosting-committee")
                ? (getStoredHostingCommittee().length || club.memberCount)
                : club.memberCount}
            </span>
          </span>
        </div>
      </div>

      {/* Content */}
      <div className="p-6 flex-grow flex flex-col justify-between space-y-4 bg-white">
        <div className="space-y-1.5">
          <span className="text-[11px] font-sans font-semibold uppercase tracking-wider text-[#E78023] block">
            {club.tagline}
          </span>
          {/* Club Heading — Sora Bold */}
          <h3 className="font-heading font-bold text-xl text-[#0F172A] group-hover:text-[#17458F] transition-colors">
            {club.name}
          </h3>
          <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed font-sans font-normal">
            {club.description}
          </p>
        </div>

        {/* Lead snippet */}
        {(() => {
          const isCommittee = Boolean(club.isCommittee || club.slug === "hosting-committee");
          const hostingRoster = isCommittee ? getStoredHostingCommittee() : [];
          const leaders = getClubLeaders(club);
          const primaryLead = leaders.find((l) => l.roleType === "lead") || leaders[0] || (club.lead?.name ? club.lead : undefined);
          return (
            <div className="pt-3.5 border-t border-slate-100 flex items-center justify-between font-sans">
              {isCommittee ? (
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative h-7 w-7 rounded-full overflow-hidden border border-slate-200 shrink-0 bg-blue-50 flex items-center justify-center">
                    <Mic2 className="w-3.5 h-3.5 text-[#17458F]" />
                  </div>
                  <div className="text-xs min-w-0">
                    <p className="text-slate-800 font-semibold leading-tight truncate">
                      {hostingRoster.length || club.memberCount} Spokespersons
                    </p>
                    <p className="text-slate-500 text-[10px] font-medium truncate">
                      Official SRC Hosting Wing
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative h-7 w-7 rounded-full overflow-hidden border border-slate-200 shrink-0 bg-slate-100 flex items-center justify-center">
                    {primaryLead?.avatar ? (
                      <ResilientImage
                        src={primaryLead.avatar}
                        alt={primaryLead.name || club.name}
                        fill
                        className="object-cover"
                        initials={(primaryLead.name || club.name).slice(0, 2).toUpperCase()}
                        fallbackClassName="bg-slate-100 text-slate-600 text-[10px] font-bold"
                      />
                    ) : (
                      <span className="text-[10px] font-bold text-slate-600">
                        {(primaryLead?.name || club.name).slice(0, 2).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="text-xs min-w-0">
                    <p className="text-slate-800 font-semibold leading-tight truncate">{primaryLead?.name || "Student Society"}</p>
                    <p className="text-slate-500 text-[10px] font-medium truncate">{primaryLead?.role || `${club.category} Club`}</p>
                  </div>
                </div>
              )}

              <Link
                href={`/clubs/${club.slug}`}
                className="inline-flex items-center gap-1 text-xs font-sans font-semibold uppercase tracking-wider text-[#17458F] group-hover:text-[#E78023] group-hover:translate-x-0.5 transition-all cursor-pointer shrink-0 ml-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#17458F] rounded-md px-1 py-0.5"
              >
                <span>Explore</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          );
        })()}
      </div>

    </div>
  );
}
