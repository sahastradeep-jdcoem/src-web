"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { useParams } from "next/navigation";
import { SectionCardSkeleton } from "@/components/ui/LoadingPrimitives";
import { 
  Calendar, 
  Clock, 
  MapPin, 
  Users, 
  ArrowRight, 
  ArrowLeft, 
  ShieldCheck, 
  CheckCircle2, 
  Phone, 
  Sparkles, 
  Trophy,
  AlertCircle,
  Layers,
  ArrowDown,
  Lock,
  GraduationCap,
  Globe,
  Share2,
  Check,
  HelpCircle
} from "lucide-react";
import { 
  getStoredEvents, 
  syncEventsFromFirestore, 
  subscribeToEvents, 
  sanitizeEventItem,
  isRegistrationDeadlinePassed,
  isEventCompletedByDate,
  getEventEffectiveStatus,
  formatCloseTimeTo12h,
  formatEventDateDisplay
} from "@/lib/eventsStore";
import { getPublicTenures } from "@/lib/tenureStore";
import { EventItem } from "@/types";
import { Badge } from "@/components/ui/Badge";
import { ScheduleTimeline } from "@/components/events/ScheduleTimeline";
import { PrizeCard } from "@/components/events/PrizeCard";
import { EventRulesSection } from "@/components/events/EventRulesSection";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { isExternalUser } from "@/lib/usersStore";
import { toast } from "@/lib/toastStore";
import { useSocialShare } from "@/context/SocialShareContext";
import { checkExistingStudentRegistration, StudentRegistrationRecord } from "@/lib/firebase/firestore";
import { validateStudentBtId } from "@/lib/departmentsStore";

export default function EventDetailPage() {
  const params = useParams();
  const slug = params?.slug as string;
  const { user, openAuthModal } = useAuth();

  const handleRegistrationClick = () => {
    if (
      user &&
      !user.isDeleted &&
      user.status !== "deleted" &&
      !isExternalUser(user) &&
      user.userType !== "EXTERNAL_STUDENT" &&
      user.role !== "FACULTY" &&
      user.userType !== "FACULTY" &&
      !user.employeeId
    ) {
      const val = validateStudentBtId(user.btId, user.department);
      if (val.isFlagged && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("src_show_flagged_bt_id_notification"));
      }
    }
  };

  const [event, setEvent] = useState<EventItem | null>(null);
  const [parentEvent, setParentEvent] = useState<EventItem | null>(null);
  const [subEvents, setSubEvents] = useState<EventItem[]>([]);
  const [activeRegCount, setActiveRegCount] = useState<number | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [existingRegistration, setExistingRegistration] = useState<StudentRegistrationRecord | null>(null);

  const { openShare } = useSocialShare();

  useEffect(() => {
    if (!event?.maxRegistrations || event.maxRegistrations <= 0) {
      setActiveRegCount(undefined);
      return;
    }
    let isMounted = true;
    fetch(`/api/events/capacity?slug=${encodeURIComponent(event.slug || "")}&id=${encodeURIComponent(event.id || "")}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (isMounted && data && typeof data.activeCount === "number") {
          setActiveRegCount(data.activeCount);
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [event?.slug, event?.id, event?.maxRegistrations]);

  useEffect(() => {
    if (!user || !event) return;
    let isMounted = true;
    checkExistingStudentRegistration(
      event.id,
      event.slug,
      user.email,
      user.btId,
      event.name
    ).then((found) => {
      if (isMounted && found) {
        setExistingRegistration(found);
      }
    });
    return () => { isMounted = false; };
  }, [user, event]);

  const handleShare = () => {
    if (!event) return;

    const canonicalUrl = `https://www.srcjdcoem.in/events/${event.slug || slug}`;
    const heroImage = event.cardImage;

    const shareIsDateComingSoon = Boolean(
      event.status === "Coming Soon" ||
      event.status === "Dates Coming Soon (Open)" ||
      !event.date ||
      /\b(coming soon|to be announced|tba|to be decided|tbd)\b/i.test(event.date)
    );

    openShare({
      type: "event",
      typeLabel: event.isParentFest ? "CAMPUS FESTIVAL" : event.category ? `${event.category.toUpperCase()} EVENT` : "CAMPUS EVENT",
      title: event.name,
      subtitle: event.description || event.tagline,
      description: event.description,
      imageUrl: heroImage,
      badge: event.targetAudience === "jdcoem_only" || event.isInterCollege === false ? "🎓 JDCOEM Only" : "🌐 Inter-College",
      date: shareIsDateComingSoon ? "Coming Soon" : event.date,
      time: shareIsDateComingSoon ? undefined : event.time,
      venue: event.venue,
      organizer: event.organizer,
      entryFee: event.noRegistrationRequired ? "Open Walk-in" : event.entryFee || "Free Entry",
      ctaText: "Tap to Explore & Register",
      url: canonicalUrl,
    });
  };

  const isExternalStudent = isExternalUser(user);

  const findEvent = (allEvents: EventItem[], targetSlug: string): EventItem | null => {
    if (!targetSlug) return null;
    const cleanSlug = targetSlug.toLowerCase().trim();
    return (
      allEvents.filter(e => e.isLive !== false && e.status !== 'draft').find(
        (e) =>
          e.slug === cleanSlug ||
          e.id === cleanSlug ||
          e.id.toLowerCase() === cleanSlug ||
          (e.slug && e.slug.toLowerCase() === cleanSlug) ||
          e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") === cleanSlug
      ) || null
    );
  };

  const findSubEvents = (allEvents: EventItem[], parent: EventItem): EventItem[] => {
    return allEvents
      .filter((e) => e.isLive !== false && e.status !== "draft" && !e.isCancelled && e.status !== "Cancelled")
      .filter(
        (e) =>
          e.id !== parent.id &&
          ((e.parentEventId && (e.parentEventId === parent.id || e.parentEventId === parent.slug)) ||
           (e.parentEventSlug && (e.parentEventSlug === parent.slug || e.parentEventSlug === parent.id)) ||
           (e.parentEventName && e.parentEventName.toLowerCase().trim() === parent.name.toLowerCase().trim()))
      );
  };

  useEffect(() => {
    if (!slug) return;

    // 1. Check local stored events
    const stored = getStoredEvents();
    let match = findEvent(stored, slug);

    // If not found in primary store, search archived tenures
    if (!match) {
      const publicTenures = getPublicTenures();
      for (const t of publicTenures) {
        if (Array.isArray(t.events)) {
          const tenureMatch = findEvent(t.events, slug);
          if (tenureMatch) {
            match = {
              ...tenureMatch,
              tenureLabel: tenureMatch.tenureLabel || t.label,
              tenureId: tenureMatch.tenureId || t.id,
            };
            break;
          }
        }
      }
    }

    if (match) {
      const cleanMatch = sanitizeEventItem(match);
      setEvent(cleanMatch);
      setSubEvents(findSubEvents(stored, cleanMatch));
      setIsLoading(false);
    }

    // 2. Fetch latest from Firestore in case event was just created on another device
    syncEventsFromFirestore().then((remote) => {
      if (remote) {
        let remoteMatch = findEvent(remote, slug);
        if (!remoteMatch) {
          const publicTenures = getPublicTenures();
          for (const t of publicTenures) {
            if (Array.isArray(t.events)) {
              const tenureMatch = findEvent(t.events, slug);
              if (tenureMatch) {
                remoteMatch = {
                  ...tenureMatch,
                  tenureLabel: tenureMatch.tenureLabel || t.label,
                  tenureId: tenureMatch.tenureId || t.id,
                };
                break;
              }
            }
          }
        }

        if (remoteMatch) {
          const cleanRemoteMatch = sanitizeEventItem(remoteMatch);
          setEvent(cleanRemoteMatch);
          setSubEvents(findSubEvents(remote, cleanRemoteMatch));
        }
      }
      setIsLoading(false);
    });

    const unsub = subscribeToEvents((remoteEvents) => {
      if (remoteEvents) {
        let streamMatch = findEvent(remoteEvents, slug);
        if (!streamMatch) {
          const publicTenures = getPublicTenures();
          for (const t of publicTenures) {
            if (Array.isArray(t.events)) {
              const tenureMatch = findEvent(t.events, slug);
              if (tenureMatch) {
                streamMatch = {
                  ...tenureMatch,
                  tenureLabel: tenureMatch.tenureLabel || t.label,
                  tenureId: tenureMatch.tenureId || t.id,
                };
                break;
              }
            }
          }
        }

        if (streamMatch) {
          const cleanStreamMatch = sanitizeEventItem(streamMatch);
          setEvent(cleanStreamMatch);
          setSubEvents(findSubEvents(remoteEvents, cleanStreamMatch));
          if (cleanStreamMatch.parentEventId || cleanStreamMatch.parentEventSlug) {
            const parent = remoteEvents.find(
              (e) =>
                (cleanStreamMatch.parentEventId && (e.id === cleanStreamMatch.parentEventId || e.slug === cleanStreamMatch.parentEventId)) ||
                (cleanStreamMatch.parentEventSlug && (e.slug === cleanStreamMatch.parentEventSlug || e.id === cleanStreamMatch.parentEventSlug))
            );
            setParentEvent(parent ? sanitizeEventItem(parent) : null);
          } else {
            setParentEvent(null);
          }
        }
      }
    });

    return () => {
      unsub();
    };
  }, [slug]);

  if (isLoading && !event) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] pt-6 sm:pt-10 pb-16 px-4 sm:px-6 lg:px-8 max-w-6xl mx-auto space-y-6">
        <Link
          href="/events"
          className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 hover:text-[#17458F] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Events</span>
        </Link>
        <SectionCardSkeleton variant="detail" />
      </div>
    );
  }

  if (!event) {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-amber-50 border border-amber-200 text-[#E78023]">
          <AlertCircle className="w-10 h-10 mx-auto" />
        </div>
        <div className="space-y-2 max-w-md">
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            Event Not Found
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed font-sans">
            The event <code className="font-mono text-[#17458F] font-bold">/{slug}</code> could not be found or may have been updated.
          </p>
        </div>
        <Link
          href="/events"
          className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
        >
          &larr; Browse All Events
        </Link>
      </div>
    );
  }

  const isCancelledEvent = Boolean(event.isCancelled || event.status === "Cancelled");

  const isParentDatesComingSoon = Boolean(
    parentEvent && (
      parentEvent.status === "Dates Coming Soon (Open)" ||
      parentEvent.status === "Coming Soon" ||
      !parentEvent.date ||
      /\b(coming soon|to be announced|tba|to be decided|tbd)\b/i.test(parentEvent.date)
    )
  );

  const effectiveStatus = getEventEffectiveStatus(event, activeRegCount);
  const isDatesComingSoonOpen = effectiveStatus === "Dates Coming Soon (Open)" || (isParentDatesComingSoon && effectiveStatus === "Registration Open");
  const isComingSoon = effectiveStatus === "Coming Soon" || (isParentDatesComingSoon && effectiveStatus === "Upcoming");
  const isUpcoming = effectiveStatus === "Upcoming" && !isComingSoon;
  const isCompleted = effectiveStatus === "Completed";
  const isRegistrationClosedStatus = effectiveStatus === "Registration Closed";
  const isDeadlinePassed = isRegistrationDeadlinePassed(event);
  const isRegistrationOpen = !isCancelledEvent && (effectiveStatus === "Registration Open" || isDatesComingSoonOpen) && !isDeadlinePassed && !isCompleted;
  const isDateComingSoon = isComingSoon || isDatesComingSoonOpen || isParentDatesComingSoon || Boolean(
    !event.date ||
    /\b(coming soon|to be announced|tba|to be decided|tbd)\b/i.test(event.date)
  );
  const isJdcoemOnly = event.targetAudience === "jdcoem_only" || event.isInterCollege === false;

  const displayRules = Array.from(
    new Set((event.rules || []).map((s) => (typeof s === "string" ? s.trim() : s)).filter(Boolean))
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] pb-28 md:pb-20 font-sans">
      
      {/* 1. CINEMATIC HERO BANNER */}
      <section className="relative min-h-[420px] h-auto pt-12 pb-8 sm:h-[60vh] sm:pt-0 sm:pb-12 flex items-end px-4 sm:px-6 lg:px-8 overflow-hidden bg-slate-900">
        {/* Cinematic Background Backdrop Banner */}
        <Image
          src={event.headerImage || event.cardImage || event.poster || "https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?q=80&w=1920&auto=format&fit=crop"}
          alt={event.name}
          fill
          priority
          unoptimized={true}
          className="object-cover opacity-60"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />

        <div className="max-w-7xl mx-auto w-full relative z-10 space-y-6">
          <div className="flex items-center justify-between gap-4">
            <Link
              href="/events"
              className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-200 hover:text-[#E78023] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to All Events</span>
            </Link>

            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-md border border-white/30 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-md cursor-pointer hover:scale-105 active:scale-95"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5 text-white" />}
              <span>{copiedLink ? "Link Copied" : "Share Event"}</span>
            </button>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {isCancelledEvent && (
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-rose-600 text-white border border-rose-400/50 shadow-md">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Event Cancelled</span>
                </span>
              )}
              {event.parentEventName && (
                  <Link
                    href={`/events/${event.parentEventSlug || event.parentEventId}`}
                    className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/20 hover:bg-white/30 text-white border border-white/30 backdrop-blur-xs transition-colors shadow-xs"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#E78023]" />
                    <span>Part of {event.parentEventName}</span>
                    <ArrowRight className="w-3 h-3 text-white/70" />
                  </Link>
                )}
                {event.subEventBadge && (
                  <span className="text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-slate-900/80 text-white border border-white/20 shadow-xs">
                    {event.subEventBadge}
                  </span>
                )}
                {event.tagline && (
                  <span className="text-xs font-extrabold uppercase tracking-widest text-[#E78023]">
                    • {event.tagline}
                  </span>
                )}
              </div>

            <h1 className="font-heading font-extrabold text-4xl sm:text-6xl text-white tracking-tight uppercase">
              {event.name}
            </h1>
          </div>

          {/* Quick Info Bar */}
          <div className="flex flex-wrap items-center gap-6 sm:gap-8 pt-4 border-t border-white/20 text-xs sm:text-sm text-slate-200">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#E78023] shrink-0" />
              {isDateComingSoon ? (
                <span className="font-bold text-amber-300">
                  Coming Soon
                </span>
              ) : (
                <>
                  <span className="font-bold text-white">
                    {event.date}
                  </span>
                  {event.isMultiDay && (
                    <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30">
                      Multi-Day
                    </span>
                  )}
                </>
              )}
            </div>
            {event.time && !isDateComingSoon && (
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-300 shrink-0" />
                <span>{event.time}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#E78023] shrink-0" />
              <span>{event.venue || "JDCOEM Campus"}</span>
            </div>
            {event.organizer && (
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-300 shrink-0" />
                <span>
                  Organized by: <strong className="text-white">{event.organizer}</strong>
                  {event.collaboratingClubs && event.collaboratingClubs.length > 0 && (
                    <span className="text-slate-300">
                      {" "}in collaboration with{" "}
                      {event.collaboratingClubs.map((club, idx) => (
                        <React.Fragment key={club.slug || club.name}>
                          <Link
                            href={`/clubs/${club.slug}`}
                            className="text-[#E78023] hover:underline font-bold"
                          >
                            {club.name}
                          </Link>
                          {idx < (event.collaboratingClubs?.length ?? 0) - 1 ? ", " : ""}
                        </React.Fragment>
                      ))}
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. MAIN CONTENT & STICKY REGISTRATION PANEL */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-12">
        {isCancelledEvent && (
          <div className="mb-10 p-5 sm:p-6 rounded-3xl bg-rose-50 border border-rose-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 mt-0.5">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="rose" size="sm">Event Officially Cancelled</Badge>
                  {event.cancelledAt && (
                    <span className="text-[11px] font-mono text-rose-700/80">
                      Notice date: {new Date(event.cancelledAt).toLocaleDateString("en-IN", { dateStyle: "long" })}
                    </span>
                  )}
                </div>
                <p className="text-sm font-bold text-rose-950">
                  {event.cancellationNotice || "This event has been cancelled by the SRC JDCOEM administration."}
                </p>
                <p className="text-xs text-rose-800/80 font-medium">
                  Registrations are closed. Registered delegates can check their pass status on their Student Dashboard.
                </p>
              </div>
            </div>
            <Link
              href="/dashboard"
              className="px-4 py-2.5 rounded-xl bg-white hover:bg-rose-100/60 border border-rose-200 text-rose-800 text-xs font-bold uppercase tracking-wider shrink-0 text-center transition-colors"
            >
              Student Passes
            </Link>
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 lg:gap-12 items-start">
          
          {/* Left 2 Columns: Detailed Sections */}
          <div className="lg:col-span-2 space-y-10 sm:space-y-16">
            
            {/* ABOUT */}
            <section className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#E78023]">
                <Sparkles className="w-4 h-4" />
                <span>Overview</span>
              </div>
              <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#17458F] uppercase">
                ABOUT THE EVENT
              </h2>
              <p className="text-slate-700 leading-relaxed text-sm sm:text-base font-medium font-sans">
                {event.about || event.description}
              </p>

              {/* COLLABORATING CLUBS SPOTLIGHT */}
              {event.collaboratingClubs && event.collaboratingClubs.length > 0 && (
                <div className="p-5 sm:p-6 rounded-3xl bg-blue-50/60 border border-blue-100 space-y-3 mt-6">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#17458F]">
                    <Users className="w-4 h-4 text-[#E78023]" />
                    <span>Joint Student Collaboration</span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed font-medium">
                    This official campus event is hosted jointly by <strong className="text-slate-900 font-semibold">{event.organizer}</strong> in strategic partnership and co-production with:
                  </p>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    {event.collaboratingClubs.map((club) => (
                      <Link
                        key={club.slug || club.name}
                        href={`/clubs/${club.slug}`}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#17458F] text-xs font-bold text-[#17458F] hover:shadow-xs transition-all cursor-pointer group"
                      >
                        <span className="w-2 h-2 rounded-full bg-[#E78023]" />
                        <span>{club.name}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#17458F] group-hover:translate-x-0.5 transition-transform" />
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* DYNAMIC FESTIVAL SUB-EVENTS & COMPETITIONS */}
            {subEvents.length > 0 && (
              <section id="competitions" className="space-y-6 pt-6 border-t border-slate-200 scroll-mt-24">
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#E78023] flex items-center gap-1.5">
                    <Layers className="w-4 h-4" />
                    <span>Festival Lineup &amp; Segments</span>
                  </span>
                  <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#17458F] uppercase">
                    Events Under {event.name}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 font-medium">
                    Explore specialized events, competitions, and segments happening under {event.name}. Each event features dedicated prizes and rules.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  {subEvents.map((sub) => {
                    const topPrize = sub.hasPrizes !== false && sub.prizes && sub.prizes[0] ? sub.prizes[0].amount : null;
                    return (
                      <div
                        key={sub.id}
                        className="group relative rounded-3xl bg-white border border-slate-200 p-5 flex flex-col justify-between hover:border-[#17458F] hover:shadow-lg transition-all"
                      >
                        <div className="space-y-4">
                          <div className="relative h-44 rounded-2xl overflow-hidden bg-slate-100">
                            <Image
                              src={sub.cardImage || sub.poster || "https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?q=80&w=800&auto=format&fit=crop"}
                              alt={sub.name}
                              fill
                              unoptimized={true}
                              className="object-cover group-hover:scale-105 transition-transform duration-500"
                            />
                            <div className="absolute top-3 left-3 flex items-center gap-1.5">
                              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#E78023] text-white shadow-xs">
                                {sub.category}
                              </span>
                              {sub.subEventBadge && (
                                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-slate-900/80 text-white backdrop-blur-xs shadow-xs">
                                  {sub.subEventBadge}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <h3 className="font-heading font-extrabold text-lg text-[#0F172A] uppercase group-hover:text-[#17458F] transition-colors">
                              {sub.name}
                            </h3>
                            {sub.tagline && (
                              <p className="text-xs text-slate-500 line-clamp-1 font-medium">
                                {sub.tagline}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 font-medium pt-2 border-t border-slate-100">
                            <div className="flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5 text-[#E78023]" />
                              {isDateComingSoon || sub.status === "Coming Soon" || sub.status === "Dates Coming Soon (Open)" || !sub.date || /\b(coming soon|to be announced|tba|to be decided|tbd)\b/i.test(sub.date) ? (
                                <span className="font-bold text-amber-600">Coming Soon</span>
                              ) : (
                                <span>{sub.date}</span>
                              )}
                            </div>
                            {topPrize && (
                              <div className="flex items-center gap-1 text-[#17458F] font-bold">
                                <Trophy className="w-3.5 h-3.5 text-[#E78023]" />
                                <span>Prize: {topPrize}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="pt-5 mt-4 border-t border-slate-100 flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-700">
                            {sub.isPaid && sub.feeAmount ? `₹${sub.feeAmount}` : "Free Entry"}
                          </span>
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/events/${sub.slug}`}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider transition-colors"
                            >
                              Details
                            </Link>
                            {getEventEffectiveStatus(sub) === "Completed" || effectiveStatus === "Completed" ? (
                              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold uppercase tracking-wider">
                                <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />
                                <span>Completed</span>
                              </span>
                            ) : sub.status === "Coming Soon" ? (
                              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold uppercase tracking-wider">
                                <span>Coming Soon</span>
                              </span>
                            ) : sub.status === "Upcoming" ? (
                              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold uppercase tracking-wider">
                                <Clock className="w-3.5 h-3.5 text-amber-600" />
                                <span>Opens Soon</span>
                              </span>
                            ) : isRegistrationDeadlinePassed(sub) ? (
                              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold uppercase tracking-wider">
                                <span>Closed</span>
                              </span>
                            ) : sub.noRegistrationRequired ? (
                              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold uppercase tracking-wider">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Open Walk-in</span>
                              </span>
                            ) : (
                              <Link
                                href={`/events/${sub.slug}/register`}
                                onClick={handleRegistrationClick}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E78023] hover:bg-[#D26E17] text-white text-xs font-bold uppercase tracking-wider transition-colors shadow-xs"
                              >
                                <span>Register</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </Link>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* WHAT TO EXPECT */}
            {(() => {
              if (event.isParentFest) return null;
              const displayExpect = Array.from(
                new Set((event.whatToExpect || []).map((s) => (typeof s === "string" ? s.trim() : s)).filter(Boolean))
              );
              if (displayExpect.length === 0) return null;
              return (
                <section className="space-y-6">
                  <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#17458F] uppercase">
                    WHAT TO EXPECT
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {displayExpect.map((item, index) => (
                      <div
                        key={index}
                        className="p-5 rounded-2xl bg-white border border-slate-200 flex items-start gap-3.5 shadow-xs"
                      >
                        <CheckCircle2 className="w-5 h-5 text-[#E78023] shrink-0 mt-0.5" />
                        <p className="text-xs sm:text-sm text-slate-700 leading-snug font-medium">{item}</p>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })()}

            {/* SCHEDULE TIMELINE */}
            {event.hasSchedule !== false && !event.isParentFest && event.schedule && event.schedule.length > 0 && (
              <section className="space-y-6">
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#E78023]">
                    Event Sequence
                  </span>
                  <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#17458F] uppercase">
                    SCHEDULE &amp; ITINERARY
                  </h2>
                </div>
                <ScheduleTimeline schedule={event.schedule} />
              </section>
            )}

            {/* PRIZES & RECOGNITION */}
            {event.hasPrizes !== false && !event.isParentFest && event.prizes && event.prizes.length > 0 && (
              <section className="space-y-6">
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#E78023] flex items-center gap-1.5">
                    <Trophy className="w-4 h-4" />
                    <span>Rewards &amp; Laurels</span>
                  </span>
                  <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#17458F] uppercase">
                    PRIZES &amp; RECOGNITION
                  </h2>
                </div>
                <div
                  className={cn(
                    "grid gap-4 sm:gap-5 items-stretch",
                    event.prizes.length === 1 && "grid-cols-1 max-w-md",
                    event.prizes.length >= 2 && "grid-cols-1 sm:grid-cols-2"
                  )}
                >
                  {event.prizes.map((prize, idx) => {
                    const isSpanFull = event.prizes.length === 3 && idx === 2;
                    return (
                      <div
                        key={idx}
                        className={cn(
                          "h-full",
                          isSpanFull && "sm:col-span-2"
                        )}
                      >
                        <PrizeCard
                          prize={prize}
                          index={idx}
                          totalCount={event.prizes.length}
                          isSpanFull={isSpanFull}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* RULES & GUIDELINES SECTION */}
            {displayRules && displayRules.length > 0 && !event.isParentFest && (
              <EventRulesSection rules={displayRules} />
            )}

          </div>

          {/* Right Column: Sticky Registration Card & Official Poster */}
          <div className="lg:sticky lg:top-24 space-y-6 self-start">
            
            {/* Official Event Notice Poster */}
            {(event.posterImage || event.poster) && (
              <div className="rounded-3xl bg-white border border-slate-200 p-4 shadow-sm space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                  <span className="flex items-center gap-1.5 text-[#17458F]">
                    <Sparkles className="w-3.5 h-3.5 text-[#E78023]" />
                    Official Event Poster
                  </span>
                </div>
                <div className="relative aspect-[4/5] w-full rounded-2xl overflow-hidden border border-slate-100 shadow-xs group">
                  <Image
                    src={event.posterImage || event.poster}
                    alt={`${event.name} Official Poster`}
                    fill
                    unoptimized={true}
                    className="object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
              </div>
            )}

            {event.isParentFest || subEvents.length > 0 ? (
              <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200/90 shadow-xl shadow-slate-200/50 space-y-6 relative overflow-hidden">
                {/* Brand top accent gradient stripe */}
                <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-[#17458F] via-[#E78023] to-[#17458F]" />

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-widest px-2.5 py-1 rounded-full bg-[#17458F]/10 text-[#17458F] border border-[#17458F]/20 inline-flex items-center gap-1.5">
                      <Layers className="w-3 h-3 text-[#E78023]" />
                      <span>UMBRELLA EVENT</span>
                    </span>
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200/80 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      Registrations Open
                    </span>
                  </div>

                  <h3 className="font-heading font-extrabold text-2xl text-[#0F172A] tracking-tight">
                    {event.name}
                  </h3>
                  <p className="text-xs text-slate-500 font-medium leading-relaxed">
                    {event.name} hosts <strong className="text-slate-800 font-semibold">{subEvents.length} specialized event/competition{subEvents.length === 1 ? "" : "s"}</strong>. Choose a event/competition to configure your category and official delegate entry.
                  </p>
                </div>

                {/* Specs Breakdown */}
                <div className="space-y-2.5 pt-4 border-t border-slate-100 text-xs">
                  <div className="flex justify-between items-center py-1 border-b border-slate-100/80">
                    <span className="text-slate-500 font-medium">Active Events / Competitions</span>
                    <span className="font-bold text-[#17458F] font-mono px-2 py-0.5 rounded-md bg-blue-50 border border-blue-100/80">
                      {subEvents.length} {subEvents.length === 1 ? "Segment" : "Segments"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-slate-100/80">
                    <span className="text-slate-500 font-medium">Festival Date</span>
                    <span className="font-bold text-slate-900">
                      {isDateComingSoon ? <span className="text-amber-600">Coming Soon</span> : event.date}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-slate-100/80">
                    <span className="text-slate-500 font-medium">Festival Venue</span>
                    <span className="font-bold text-slate-900 truncate max-w-[170px] text-right">{event.venue}</span>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-slate-100/80">
                    <span className="text-slate-500 font-medium">Audience Eligibility</span>
                    <span className={cn(
                      "font-bold text-xs flex items-center gap-1",
                      isJdcoemOnly ? "text-amber-700" : "text-emerald-700"
                    )}>
                      {isJdcoemOnly ? (
                        <>
                          <GraduationCap className="w-3.5 h-3.5" />
                          <span>JDCOEM Campus Only</span>
                        </>
                      ) : (
                        <>
                          <Globe className="w-3.5 h-3.5" />
                          <span>Open to All Colleges</span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-500 font-medium">Entry Authorization</span>
                    <span className="font-bold text-[#E78023] flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Official Delegate Pass
                    </span>
                  </div>
                </div>

                {/* Action Buttons: Enhanced Pro Max CTA Stack */}
                {isCompleted ? (
                  <div className="space-y-3 pt-1">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-slate-100 border border-slate-200 text-slate-600 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2 shadow-xs">
                      <CheckCircle2 className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>Festival Completed • Registrations Closed</span>
                    </div>
                    {subEvents.length > 0 && (
                      <a
                        href="#competitions"
                        className="w-full py-3 px-4 rounded-xl bg-slate-50 hover:bg-slate-100 active:bg-slate-200/80 border border-slate-200 text-[#17458F] text-xs font-bold uppercase tracking-wider text-center transition-all flex items-center justify-center gap-2 group cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5 text-[#17458F]" />
                        <span>Explore Lineup &amp; Highlights ({subEvents.length})</span>
                        <ArrowDown className="w-3.5 h-3.5 transition-transform group-hover:translate-y-0.5 text-[#E78023]" />
                      </a>
                    )}
                  </div>
                ) : isComingSoon ? (
                  <div className="space-y-3 pt-1">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2 shadow-xs">
                      <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Festival Coming Soon</span>
                    </div>
                    {subEvents.length > 0 && (
                      <a
                        href="#competitions"
                        className="w-full py-3 px-4 rounded-xl bg-slate-50 hover:bg-slate-100 active:bg-slate-200/80 border border-slate-200 text-[#17458F] text-xs font-bold uppercase tracking-wider text-center transition-all flex items-center justify-center gap-2 group cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5 text-[#17458F]" />
                        <span>Explore Lineup &amp; Details ({subEvents.length})</span>
                        <ArrowDown className="w-3.5 h-3.5 transition-transform group-hover:translate-y-0.5 text-[#E78023]" />
                      </a>
                    )}
                  </div>
                ) : isJdcoemOnly && isExternalStudent ? (
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-2 text-center">
                    <div className="flex items-center justify-center gap-1.5 font-bold text-xs text-amber-900 uppercase tracking-wider">
                      <Lock className="w-4 h-4 text-amber-700" />
                      <span>JDCOEM Campus Exclusive</span>
                    </div>
                    <p className="text-[11px] text-amber-800 font-medium leading-relaxed">
                      This festival is reserved exclusively for JDCOEM students. Non-JDCOEM / external delegates cannot register.
                    </p>
                  </div>
                ) : subEvents.length > 0 ? (
                  <div className="space-y-2.5 pt-1">
                    <a
                      href="#competitions"
                      className="w-full py-3.5 px-4 rounded-2xl bg-slate-50 hover:bg-slate-100 active:bg-slate-200/80 border border-slate-200 text-[#17458F] text-xs font-bold uppercase tracking-wider text-center transition-all flex items-center justify-center gap-2 group cursor-pointer shadow-xs"
                    >
                      <Layers className="w-3.5 h-3.5 text-[#17458F]" />
                      <span>Explore Lineup &amp; Prizes ({subEvents.length})</span>
                      <ArrowDown className="w-3.5 h-3.5 transition-transform group-hover:translate-y-0.5 text-[#E78023]" />
                    </a>
                  </div>
                ) : event.noRegistrationRequired && !event.isParentFest ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-2 text-center">
                    <div className="flex items-center justify-center gap-1.5 font-bold text-xs uppercase tracking-wider text-emerald-800">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>No Registration Required</span>
                    </div>
                    <p className="text-xs text-emerald-900/90 font-medium leading-relaxed">
                      This festival is open for walk-in attendance. Simply arrive on campus during event dates to attend!
                    </p>
                    <a
                      href="#competitions"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#17458F] hover:underline pt-1"
                    >
                      <span>View Schedule & Lineup</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ) : (
                  <div className="w-full py-4 rounded-2xl bg-slate-100 border border-slate-200 text-slate-400 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                    <Clock className="w-4 h-4 text-slate-400" />
                    <span>Competitions Announcing Soon</span>
                  </div>
                )}

                {/* Coordinator Contact(s) */}
                {(() => {
                  const contacts = (event.coordinatorContacts && event.coordinatorContacts.length > 0)
                    ? event.coordinatorContacts.filter((c) => Boolean(c.name?.trim()) || Boolean(c.phone?.trim()))
                    : event.coordinatorContact && (Boolean(event.coordinatorContact.name?.trim()) || Boolean(event.coordinatorContact.phone?.trim()))
                    ? [event.coordinatorContact]
                    : [];

                  if (contacts.length === 0) return null;

                  return (
                    <div className="pt-4 border-t border-slate-100 text-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 uppercase font-extrabold text-[10px] tracking-wider block">
                          Festival Secretariat
                        </span>
                        {contacts.length > 1 && (
                          <span className="text-[10px] font-mono text-slate-500 font-bold bg-slate-100 px-2 py-0.5 rounded-md">
                            {contacts.length} Contacts
                          </span>
                        )}
                      </div>
                      <div className="space-y-2.5">
                        {contacts.map((contact, idx) => (
                          <div key={contact.id || idx} className={contacts.length > 1 ? "pb-2 border-b border-slate-100 last:border-b-0 last:pb-0 space-y-1" : "space-y-1"}>
                            {contact.name?.trim() && (
                              <p className="font-semibold text-slate-800 leading-snug">
                                {contact.name.trim()}
                                {contact.role?.trim() && (
                                  <span className="text-slate-500 font-normal"> ({contact.role.trim()})</span>
                                )}
                              </p>
                            )}
                            {contact.phone?.trim() && (
                              <a
                                href={`tel:${contact.phone.trim().replace(/\s+/g, "")}`}
                                className="text-[#E78023] hover:text-[#c46816] font-bold flex items-center gap-1.5 transition-colors group w-fit"
                              >
                                <Phone className="w-3.5 h-3.5 transition-transform group-hover:scale-110" />
                                <span className="hover:underline">{contact.phone.trim()}</span>
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <div className="pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleShare}
                    className="w-full py-3 px-4 rounded-2xl border-2 border-slate-200 hover:border-[#17458F] hover:bg-slate-50 text-slate-700 hover:text-[#17458F] text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs hover:shadow-md active:scale-98"
                  >
                    {copiedLink ? <Check className="w-4 h-4 text-emerald-600" /> : <Share2 className="w-4 h-4 text-[#17458F]" />}
                    <span>{copiedLink ? "Festival Link Copied!" : "Share this Festival"}</span>
                  </button>
                </div>

                {/* Official Compliance & Delegate Trust Box */}
                <div className="pt-3 border-t border-slate-100">
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="p-1 rounded-md bg-[#17458F]/10 text-[#17458F]">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wider">
                        Official Delegate Assurance
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      All event passes &amp; entry receipts are officially issued by the Student Representative Council (SRC) under JDCOEM oversight.
                    </p>
                    <div className="pt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-semibold text-slate-600">
                      <Link href="/refund-policy" className="text-[#17458F] hover:text-[#E78023] underline decoration-slate-300 underline-offset-2 transition-colors">
                        Refund Policy
                      </Link>
                      <span className="text-slate-300">•</span>
                      <Link href="/terms" className="text-[#17458F] hover:text-[#E78023] underline decoration-slate-300 underline-offset-2 transition-colors">
                        Terms of Entry
                      </Link>
                      <span className="text-slate-300">•</span>
                      <Link href="/privacy" className="text-[#17458F] hover:text-[#E78023] underline decoration-slate-300 underline-offset-2 transition-colors">
                        Privacy Charter
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-6">
                <div className="space-y-2">
                  <Badge variant={isCancelledEvent ? "rose" : event.noRegistrationRequired ? "success" : isRegistrationOpen ? "orange" : isUpcoming ? "warning" : "slate"} size="md">
                    {isCancelledEvent
                      ? "Event Cancelled"
                      : event.noRegistrationRequired
                      ? "Open Attendance"
                      : isDatesComingSoonOpen
                      ? "Dates Coming Soon • Registrations Open"
                      : isUpcoming
                      ? "Upcoming • Opening Soon"
                      : event.status}
                  </Badge>
                  <h3 className="font-heading font-extrabold text-2xl text-[#0F172A]">
                    {event.noRegistrationRequired ? "Event Access & Entry" : "Registration Portal"}
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    {event.noRegistrationRequired
                      ? `Official entry and attendance details for ${event.name}.`
                      : `Secure your official entry pass for ${event.name}.`}
                  </p>
                </div>

                {/* Specs Breakdown */}
                <div className="space-y-3 pt-4 border-t border-slate-100 text-xs">
                  <div className="flex justify-between items-center py-1 border-b border-slate-100">
                    <span className="text-slate-500">Participation Format:</span>
                    <span className="font-bold text-slate-900">
                      {event.noRegistrationRequired ? "Open Walk-in" : (event.teamType || "Individual")}
                    </span>
                  </div>
                  {!event.noRegistrationRequired && event.teamType !== "Individual" && event.maxTeamSize && (
                    <div className="flex justify-between items-center py-1 border-b border-slate-100">
                      <span className="text-slate-500">Team Size:</span>
                      <span className="font-bold text-slate-900">
                        {(event.minTeamSize && event.minTeamSize === event.maxTeamSize) || (!event.minTeamSize && event.maxTeamSize === 1)
                          ? `${event.maxTeamSize} ${event.maxTeamSize === 1 ? "Member" : "Members"}`
                          : `${event.minTeamSize || 1} – ${event.maxTeamSize} Members`}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between items-center py-1 border-b border-slate-100">
                    <span className="text-slate-500">Registration:</span>
                    <span className={cn("font-bold", isCancelledEvent ? "text-rose-600" : "text-[#E78023]")}>
                      {isCancelledEvent
                        ? "Cancelled"
                        : event.noRegistrationRequired
                        ? "Not Required (Walk-in)"
                        : (isDatesComingSoonOpen || isDateComingSoon)
                        ? (isDeadlinePassed ? "Closed (Deadline Passed)" : "Open (Dates Coming Soon)")
                        : isComingSoon
                        ? "Coming Soon"
                        : isUpcoming
                        ? (event.registrationStartDate ? `Starts on ${formatEventDateDisplay(event.registrationStartDate)}` : "Opening Soon")
                        : isCompleted
                        ? "Concluded"
                        : isDeadlinePassed
                        ? "Closed (Deadline Passed)"
                        : (event.registrationDeadline && (event.registrationDeadline !== event.date || event.registrationCloseTime)
                          ? `Open until ${event.registrationDeadline}${event.registrationCloseTime ? ` • ${formatCloseTimeTo12h(event.registrationCloseTime)}` : ""}`
                          : "Open until slots filled")}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-slate-100">
                    <span className="text-slate-500">Audience Eligibility:</span>
                    <span className={cn(
                      "font-bold text-xs flex items-center gap-1",
                      isJdcoemOnly ? "text-amber-700" : "text-emerald-700"
                    )}>
                      {isJdcoemOnly ? (
                        <>
                          <GraduationCap className="w-3.5 h-3.5" />
                          <span>JDCOEM Students Only</span>
                        </>
                      ) : (
                        <>
                          <Globe className="w-3.5 h-3.5" />
                          <span>Open to All Colleges</span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-500">Entry / Fee:</span>
                    <span className="font-bold text-emerald-600">
                      {event.noRegistrationRequired ? "Free Walk-in Entry" : (event.entryFee || "Free Entry")}
                    </span>
                  </div>
                </div>

                {/* Action Button */}
                {isCancelledEvent ? (
                  <div className="space-y-2">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>Event Cancelled • Registration Closed</span>
                    </div>
                    <p className="text-[11px] text-slate-500 text-center font-medium leading-relaxed">
                      This event has been officially cancelled. New registrations are disabled.
                    </p>
                  </div>
                ) : event.noRegistrationRequired ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-2 text-center">
                    <div className="flex items-center justify-center gap-1.5 font-bold text-xs uppercase tracking-wider text-emerald-800">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>No Registration Required</span>
                    </div>
                    <p className="text-xs text-emerald-900/90 font-medium leading-relaxed">
                      This event is open for walk-in attendance. Simply arrive at <strong>{event.venue || "JDCOEM Campus"}</strong> on <strong>{isDateComingSoon ? "Dates Coming Soon" : event.date}</strong>{isDateComingSoon ? "" : <> at <strong>{event.time || "10:00 AM IST"}</strong></>}.
                    </p>
                  </div>
                ) : isComingSoon ? (
                  <div className="space-y-2">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Coming Soon</span>
                    </div>
                    <p className="text-[11px] text-slate-500 text-center font-medium leading-relaxed">
                      Dates, schedule, and registrations for this event are coming soon. Follow updates on this portal!
                    </p>
                  </div>
                ) : existingRegistration ? (
                  <div className="space-y-2">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Already Registered</span>
                    </div>
                    <p className="text-[11px] text-slate-500 text-center font-medium leading-relaxed">
                      You already hold confirmed pass <span className="font-mono font-bold text-slate-700">{existingRegistration.id}</span> for this event.
                    </p>
                    <Link
                      href="/dashboard"
                      className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold uppercase tracking-wider text-center transition-all shadow-md shadow-emerald-600/25 flex items-center justify-center gap-2 group cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>VIEW PASS ON DASHBOARD</span>
                      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                    </Link>
                  </div>
                ) : isRegistrationOpen ? (
                  isJdcoemOnly && isExternalStudent ? (
                    <div className="space-y-2">
                      <div className="w-full py-3.5 px-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                        <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>JDCOEM Students Only</span>
                      </div>
                      <p className="text-[11px] text-slate-500 text-center font-medium leading-relaxed">
                        Registration is strictly reserved for enrolled JDCOEM students. Non-JDCOEM visiting delegates cannot register for this specific listing.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Link
                        href={`/events/${event.slug}/register`}
                        onClick={handleRegistrationClick}
                        className="w-full py-3.5 rounded-2xl bg-[#E78023] hover:bg-[#D26E17] text-white text-xs sm:text-sm font-bold uppercase tracking-wider text-center transition-all shadow-md shadow-[#E78023]/25 flex items-center justify-center gap-2 group cursor-pointer"
                      >
                        <span>REGISTER NOW</span>
                        <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                      </Link>
                      <div className="text-center pt-0.5">
                        <Link
                          href="/how-to-register"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-semibold text-slate-500 hover:text-[#17458F] transition-colors inline-flex items-center gap-1"
                        >
                          <HelpCircle className="w-3.5 h-3.5 text-[#E78023]" />
                          <span>Registration &amp; Squad Guidelines</span>
                        </Link>
                      </div>
                    </div>
                  )
                ) : isUpcoming ? (
                  <div className="space-y-2">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Registration Opens Soon</span>
                    </div>
                    <p className="text-[11px] text-slate-500 text-center font-medium leading-relaxed">
                      {event.registrationStartDate
                        ? `Official registrations are scheduled to start on ${formatEventDateDisplay(event.registrationStartDate)}. Check back soon!`
                        : "Official registrations will open soon. Follow updates on this portal!"}
                    </p>
                  </div>
                ) : isCompleted ? (
                  <div className="w-full py-3.5 px-4 rounded-2xl bg-slate-100 border border-slate-200 text-slate-600 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Event Completed • Registration Closed</span>
                  </div>
                ) : isRegistrationClosedStatus ? (
                  <div className="space-y-2">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-slate-100 border border-slate-200 text-slate-600 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                      <AlertCircle className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>Registration Closed</span>
                    </div>
                    <p className="text-[11px] text-slate-500 text-center font-medium leading-relaxed">
                      Official registrations for this event have been closed by the event organizers.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="w-full py-3.5 px-4 rounded-2xl bg-slate-100 border border-slate-200 text-slate-600 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
                      <AlertCircle className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>Registration Closed</span>
                    </div>
                    {isDeadlinePassed && event.registrationDeadline && (
                      <p className="text-[11px] text-slate-500 text-center font-medium leading-relaxed">
                        Registration closed on {event.registrationDeadline}{event.registrationCloseTime ? ` at ${formatCloseTimeTo12h(event.registrationCloseTime)}` : ""}.
                      </p>
                    )}
                  </div>
                )}

                {/* Coordinator Contact(s) */}
                {(() => {
                  const contacts = (event.coordinatorContacts && event.coordinatorContacts.length > 0)
                    ? event.coordinatorContacts.filter((c) => Boolean(c.name?.trim()) || Boolean(c.phone?.trim()))
                    : event.coordinatorContact && (Boolean(event.coordinatorContact.name?.trim()) || Boolean(event.coordinatorContact.phone?.trim()))
                    ? [event.coordinatorContact]
                    : [];

                  if (contacts.length === 0) return null;

                  return (
                    <div className="pt-4 border-t border-slate-100 text-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 uppercase font-extrabold text-[10px] tracking-wider block">
                          Event Helpdesk &amp; Coordinators
                        </span>
                        {contacts.length > 1 && (
                          <span className="text-[10px] font-mono text-slate-500 font-bold bg-slate-100 px-2 py-0.5 rounded-md">
                            {contacts.length} Contacts
                          </span>
                        )}
                      </div>
                      <div className="space-y-2.5">
                        {contacts.map((contact, idx) => (
                          <div key={contact.id || idx} className={contacts.length > 1 ? "pb-2 border-b border-slate-100 last:border-b-0 last:pb-0 space-y-1" : "space-y-1"}>
                            {contact.name?.trim() && (
                              <p className="font-semibold text-slate-800 leading-snug">
                                {contact.name.trim()}
                                {contact.role?.trim() && (
                                  <span className="text-slate-500 font-normal"> ({contact.role.trim()})</span>
                                )}
                              </p>
                            )}
                            {contact.phone?.trim() && (
                              <a
                                href={`tel:${contact.phone.trim().replace(/\s+/g, "")}`}
                                className="text-[#E78023] hover:text-[#c46816] font-bold flex items-center gap-1.5 transition-colors group w-fit"
                              >
                                <Phone className="w-3.5 h-3.5 transition-transform group-hover:scale-110" />
                                <span className="hover:underline">{contact.phone.trim()}</span>
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <div className="pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleShare}
                    className="w-full py-3 px-4 rounded-2xl border-2 border-slate-200 hover:border-[#17458F] hover:bg-slate-50 text-slate-700 hover:text-[#17458F] text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs hover:shadow-md active:scale-98"
                  >
                    {copiedLink ? <Check className="w-4 h-4 text-emerald-600" /> : <Share2 className="w-4 h-4 text-[#17458F]" />}
                    <span>{copiedLink ? "Event Link Copied!" : "Share this Event"}</span>
                  </button>
                </div>

                {/* Official Compliance & Delegate Trust Box */}
                <div className="pt-3 border-t border-slate-100">
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="p-1 rounded-md bg-[#17458F]/10 text-[#17458F]">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wider">
                        Official Delegate Assurance
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      All event passes &amp; entry receipts are officially issued by the Student Representative Council (SRC) under JDCOEM oversight.
                    </p>
                    <div className="pt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-semibold text-slate-600">
                      <Link href="/refund-policy" className="text-[#17458F] hover:text-[#E78023] underline decoration-slate-300 underline-offset-2 transition-colors">
                        Refund Policy
                      </Link>
                      <span className="text-slate-300">•</span>
                      <Link href="/terms" className="text-[#17458F] hover:text-[#E78023] underline decoration-slate-300 underline-offset-2 transition-colors">
                        Terms of Entry
                      </Link>
                      <span className="text-slate-300">•</span>
                      <Link href="/privacy" className="text-[#17458F] hover:text-[#E78023] underline decoration-slate-300 underline-offset-2 transition-colors">
                        Privacy Charter
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

        </div>
      </div>

      {/* Mobile Sticky Action Bar */}
      <div className="md:hidden fixed bottom-0 inset-x-0 z-40 p-3 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-2xl flex items-center justify-between gap-3 animate-in slide-in-from-bottom-2 duration-200">
        {event.isParentFest || subEvents.length > 0 ? (
          <div className="w-full flex items-center gap-2">
            <a
              href="#competitions"
              className="flex-1 py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#17458F] text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2 border border-slate-200 min-h-[44px]"
            >
              <Layers className="w-4 h-4 text-[#17458F]" />
              <span>EXPLORE LINEUP &amp; EVENTS ({subEvents.length})</span>
              <ArrowDown className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={handleShare}
              className="p-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:text-[#17458F] text-xs font-bold flex items-center justify-center min-h-[44px] min-w-[44px] cursor-pointer shadow-2xs"
              aria-label="Share event"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        ) : existingRegistration ? (
          <div className="w-full flex items-center gap-2">
            <Link
              href="/dashboard"
              className="flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2 shadow-md shadow-emerald-600/25 min-h-[44px]"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-100" />
              <span>ALREADY REGISTERED • VIEW PASS</span>
            </Link>
            <button
              type="button"
              onClick={handleShare}
              className="p-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:text-[#17458F] text-xs font-bold flex items-center justify-center min-h-[44px] min-w-[44px] cursor-pointer shadow-2xs"
              aria-label="Share event"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        ) : !event.noRegistrationRequired && isRegistrationOpen && !(isJdcoemOnly && isExternalStudent) ? (
          <>
            <div className="pl-1">
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Registration Fee</span>
              <span className="text-xs font-bold text-emerald-600">{event.entryFee || "Free Entry"}</span>
            </div>
            <Link
              href={`/events/${event.slug}/register`}
              onClick={handleRegistrationClick}
              className="flex-1 py-3 px-4 rounded-xl bg-[#E78023] hover:bg-[#D26E17] text-white text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2 shadow-md shadow-[#E78023]/25 min-h-[44px]"
            >
              <span>REGISTER NOW</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </>
        ) : (
          <div className="w-full flex items-center gap-2">
            <div className="flex-1 py-3 px-3 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-1.5 min-h-[44px]">
              {isCancelledEvent ? (
                <>
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span className="text-rose-700">Event Cancelled</span>
                </>
              ) : isComingSoon ? (
                <>
                  <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="text-amber-800">Coming Soon</span>
                </>
              ) : isUpcoming ? (
                <>
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="text-amber-800">Registration Opens Soon</span>
                </>
              ) : isCompleted ? (
                <span>Event Completed</span>
              ) : (
                <span>Registration Closed</span>
              )}
            </div>
            <button
              type="button"
              onClick={handleShare}
              className="p-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:text-[#17458F] text-xs font-bold flex items-center justify-center min-h-[44px] min-w-[44px] cursor-pointer shadow-2xs"
              aria-label="Share event"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
