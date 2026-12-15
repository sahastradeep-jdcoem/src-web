"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { SectionCardSkeleton } from "@/components/ui/LoadingPrimitives";
import { 
  ArrowLeft, 
  AlertCircle, 
  Layers, 
  Calendar, 
  Trophy, 
  Users, 
  ArrowRight, 
  Sparkles,
  Lock,
  GraduationCap,
  Globe,
  LogIn,
  CheckCircle2,
  Clock,
  ShieldCheck,
  HelpCircle
} from "lucide-react";
import { getStoredEvents, isRegistrationDeadlinePassed, isEventCompletedByDate, getEventEffectiveStatus, formatCloseTimeTo12h, formatEventDateDisplay } from "@/lib/eventsStore";
import { fetchPublicCatalog } from "@/lib/publicCatalog";
import { EventItem } from "@/types";
import { RegistrationWizard } from "@/components/registration/RegistrationWizard";
import { Badge } from "@/components/ui/Badge";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { isExternalUser } from "@/lib/usersStore";
import { validateStudentBtId } from "@/lib/departmentsStore";
import { checkExistingStudentRegistration, StudentRegistrationRecord } from "@/lib/firebase/firestore";

export default function EventRegisterPage() {
  const router = useRouter();
  const params = useParams();
  const slug = params?.slug as string;
  const { user, openAuthModal } = useAuth();
  const isExternal = isExternalUser(user);

  const [event, setEvent] = useState<EventItem | null>(null);
  const [subEvents, setSubEvents] = useState<EventItem[]>([]);
  const [selectedSubEvent, setSelectedSubEvent] = useState<EventItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [existingRegistration, setExistingRegistration] = useState<StudentRegistrationRecord | null>(null);
  const [activeRegCount, setActiveRegCount] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!event?.maxRegistrations || event.maxRegistrations <= 0) {
      setActiveRegCount(undefined);
      return;
    }
    const targetEvent = selectedSubEvent || event;
    let isMounted = true;
    fetch(`/api/events/capacity?slug=${encodeURIComponent(targetEvent.slug || "")}&id=${encodeURIComponent(targetEvent.id || "")}`)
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
  }, [event, selectedSubEvent]);

  // If user has a flagged BT ID, ensure notification is prominently shown when entering registration
  useEffect(() => {
    if (user && !isExternal && user.role !== "FACULTY" && user.userType !== "FACULTY" && !user.employeeId) {
      const validation = validateStudentBtId(user.btId, user.department);
      if (validation.isFlagged && typeof window !== "undefined") {
        try {
          sessionStorage.removeItem(`src_dismiss_flagged_bt_id_${user.uid}`);
        } catch {}
        window.dispatchEvent(new CustomEvent("src_show_flagged_bt_id_notification"));
      }
    }
  }, [user, isExternal]);

  useEffect(() => {
    if (!user || !event) return;
    let isMounted = true;
    const targetEvent = selectedSubEvent || event;
    checkExistingStudentRegistration(
      targetEvent.id,
      targetEvent.slug,
      user.email,
      user.btId,
      targetEvent.name
    ).then((found) => {
      if (isMounted && found) {
        setExistingRegistration(found);
      }
    });
    return () => { isMounted = false; };
  }, [user, event, selectedSubEvent]);

  useEffect(() => {
    if (event && (event.isParentFest || subEvents.length > 0)) {
      router.replace(`/events/${event.slug}#competitions`);
    }
  }, [event, subEvents, router]);

  const findEvent = (allEvents: EventItem[], targetSlug: string): EventItem | null => {
    if (!targetSlug) return null;
    const cleanSlug = targetSlug.toLowerCase().trim();
    return (
      allEvents.filter(e => e.isLive !== false && e.status !== 'draft').find(
        (e) =>
          e.slug === cleanSlug ||
          e.id === cleanSlug ||
          e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") === cleanSlug ||
          e.name.toLowerCase() === decodeURIComponent(cleanSlug).toLowerCase()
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
    const match = findEvent(stored, slug);

    if (match) {
      setEvent(match);
      setSubEvents(findSubEvents(stored, match));
      setIsLoading(false);
    }

    let active = true;
    // 2. Fetch server-cached public catalog
    fetchPublicCatalog("events")
      .then((cat) => {
        if (!active) return;
        const remote = Array.isArray(cat?.events) ? cat.events : [];
        const remoteMatch = findEvent(remote, slug);
        if (remoteMatch) {
          setEvent(remoteMatch);
          setSubEvents(findSubEvents(remote, remoteMatch));
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug]);

  if (isLoading && !event) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] pt-6 sm:pt-10 pb-16 px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto space-y-6">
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
            Could not initialize registration portal for <code className="font-mono text-[#17458F] font-bold">/{slug}</code>.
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

  if (event.isCancelled || event.status === "Cancelled") {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-rose-50 border border-rose-200 text-rose-600">
          <AlertCircle className="w-10 h-10 mx-auto" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="rose" size="md">Registration Closed • Event Cancelled</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-rose-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-rose-600 uppercase tracking-widest block font-sans">
              Cancellation Notice:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              &quot;{event.cancellationNotice || "This event has been cancelled by the SRC JDCOEM administration. Registrations are closed."}&quot;
            </p>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed font-sans">
            New registrations cannot be accepted for cancelled events.
          </p>
        </div>
        <Link
          href="/events"
          className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
        >
          &larr; Browse Available Events
        </Link>
      </div>
    );
  }

  if (event.isParentFest || subEvents.length > 0) {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-blue-50 border border-blue-200 text-[#17458F]">
          <Layers className="w-10 h-10 mx-auto text-[#17458F]" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="navy" size="md">Umbrella Event Lineup</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-blue-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-[#17458F] uppercase tracking-widest block font-sans">
              Registration Notice:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              <strong>{event.name}</strong> is an umbrella event hosting {subEvents.length} specialized event{subEvents.length === 1 ? "" : "s"} &amp; competition{subEvents.length === 1 ? "" : "s"}. Registrations are completed under each specific event rather than the umbrella festival itself.
            </p>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed font-sans">
            Please choose a competition or event from the festival lineup to register.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href={`/events/${event.slug}#competitions`}
            className="px-6 py-3.5 rounded-2xl bg-gradient-to-r from-[#E78023] to-[#D26E17] text-white text-xs font-bold uppercase tracking-wider transition-all hover:brightness-105 shadow-md shadow-[#E78023]/20 flex items-center gap-2"
          >
            <span>Choose Event / Competition to Register</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href={`/events/${event.slug}`}
            className="px-6 py-3.5 rounded-2xl bg-slate-100 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all hover:bg-slate-200 border border-slate-200"
          >
            Back to Event Overview
          </Link>
        </div>
      </div>
    );
  }

  const isDateComingSoon = Boolean(
    event.status === "Coming Soon" ||
    event.status === "Dates Coming Soon (Open)" ||
    !event.date ||
    /\b(coming soon|to be announced|tba|to be decided|tbd)\b/i.test(event.date)
  );

  if (event.noRegistrationRequired) {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-emerald-50 border border-emerald-200 text-emerald-600">
          <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-600" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="success" size="md">Open Walk-in • No Registration Required</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-emerald-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-widest block font-sans">
              Admission Notice:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              This event does not require online portal registration or passes. All students and delegates are welcome to attend directly at <strong>{event.venue || "JDCOEM Campus"}</strong> on <strong>{isDateComingSoon ? "Dates Coming Soon" : event.date}</strong>{isDateComingSoon ? "" : <> at <strong>{event.time || "10:00 AM IST"}</strong></>}!
            </p>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed font-sans">
            No registration fee or ticketing is required.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href={`/events/${event.slug}`}
            className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
          >
            View Event Details
          </Link>
          <Link
            href="/events"
            className="px-6 py-3 rounded-2xl bg-slate-100 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all hover:bg-slate-200 border border-slate-200"
          >
            Browse All Events
          </Link>
        </div>
      </div>
    );
  }

  if (event.status === "Coming Soon") {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-amber-50 border border-amber-200 text-amber-600">
          <Sparkles className="w-10 h-10 mx-auto text-amber-600" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="warning" size="md">Coming Soon • Registrations Not Open</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-amber-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-amber-700 uppercase tracking-widest block font-sans">
              Registration Notice:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              Dates, schedules, and registrations for this event are coming soon. Please stay tuned and check back soon!
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href={`/events/${event.slug}`}
            className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
          >
            View Event Details
          </Link>
          <Link
            href="/events"
            className="px-6 py-3 rounded-2xl bg-slate-100 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all hover:bg-slate-200 border border-slate-200"
          >
            Browse All Events
          </Link>
        </div>
      </div>
    );
  }

  if (getEventEffectiveStatus(event, activeRegCount) === "Upcoming") {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-amber-50 border border-amber-200 text-amber-600">
          <Clock className="w-10 h-10 mx-auto text-amber-600" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="warning" size="md">Registrations Yet to Start • Event Upcoming</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-amber-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-amber-700 uppercase tracking-widest block font-sans">
              Registration Notice:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              Official registrations for this event have not opened yet. {event.registrationStartDate ? `Registrations are scheduled to open on ${formatEventDateDisplay(event.registrationStartDate)}. ` : ""}Please stay tuned and check back soon!
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href={`/events/${event.slug}`}
            className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
          >
            View Event Overview
          </Link>
          <Link
            href="/events"
            className="px-6 py-3 rounded-2xl bg-slate-100 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all hover:bg-slate-200 border border-slate-200"
          >
            Browse All Events
          </Link>
        </div>
      </div>
    );
  }

  const isEventCompleted = getEventEffectiveStatus(event) === "Completed";
  if (isEventCompleted) {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-slate-100 border border-slate-200 text-slate-600">
          <CheckCircle2 className="w-10 h-10 mx-auto text-slate-500" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="slate" size="md">Registration Closed • Event Completed</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-slate-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-sans">
              Event Status:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              This event has officially concluded and is marked as <strong>Completed</strong>. Public registrations are closed.
            </p>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed font-sans">
            Delegates who previously registered can access their verified event passes and credentials on their Student Dashboard.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/events"
            className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
          >
            &larr; Browse Upcoming Events
          </Link>
          <Link
            href="/dashboard"
            className="px-6 py-3 rounded-2xl bg-white border border-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all hover:bg-slate-50 shadow-2xs"
          >
            Go to Student Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isEventRegistrationClosed = getEventEffectiveStatus(event, activeRegCount) === "Registration Closed";
  if (isEventRegistrationClosed) {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-slate-100 border border-slate-200 text-slate-600">
          <AlertCircle className="w-10 h-10 mx-auto text-slate-500" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="slate" size="md">Registration Closed • Entries Closed by Organizer</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-slate-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-sans">
              Registration Notice:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              Official registrations for this event have been closed by the event organizers. New registrations are no longer being accepted.
            </p>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed font-sans">
            Already registered? View your verified event pass and details on your Student Dashboard.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/events"
            className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
          >
            &larr; Browse Available Events
          </Link>
          <Link
            href="/dashboard"
            className="px-6 py-3 rounded-2xl bg-white border border-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all hover:bg-slate-50 shadow-2xs"
          >
            Go to Student Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isDeadlinePassed = isRegistrationDeadlinePassed(event);
  if (isDeadlinePassed) {
    return (
      <div className="min-h-[70vh] bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-6">
        <div className="p-4 rounded-3xl bg-slate-100 border border-slate-200 text-slate-600">
          <AlertCircle className="w-10 h-10 mx-auto text-slate-500" />
        </div>
        <div className="space-y-3 max-w-lg">
          <Badge variant="slate" size="md">Registration Closed • Deadline Passed</Badge>
          <h1 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h1>
          <div className="p-4 rounded-2xl bg-white border border-slate-200 text-left space-y-1.5 shadow-xs">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-sans">
              Registration Period Ended:
            </span>
            <p className="text-xs text-slate-700 leading-relaxed font-medium">
              The official registration deadline for this event was <strong>{event.registrationDeadline}{event.registrationCloseTime ? ` at ${formatCloseTimeTo12h(event.registrationCloseTime)}` : ""}</strong>. Registrations have been automatically closed.
            </p>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed font-sans">
            Already registered? View your verified event pass and details on your Student Dashboard.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/events"
            className="px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider transition-all hover:bg-[#123670] shadow-sm"
          >
            &larr; Browse Available Events
          </Link>
          <Link
            href="/dashboard"
            className="px-6 py-3 rounded-2xl bg-white border border-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all hover:bg-slate-50 shadow-2xs"
          >
            Go to Student Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isUmbrella = Boolean(event.isParentFest || subEvents.length > 0);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] py-12 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="max-w-4xl mx-auto space-y-8">
        
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between">
          <Link
            href={`/events/${event.slug}`}
            className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 hover:text-[#E78023] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to {event.name} Details</span>
          </Link>

          <div className="flex items-center gap-2">
            <Badge variant="orange" size="sm">
              LIVE REGISTRATION
            </Badge>
          </div>
        </div>

        {!user ? (
          /* Prominent Authentication Barrier */
          <div className="p-8 sm:p-12 rounded-3xl bg-white border border-slate-200 text-center space-y-6 max-w-xl mx-auto shadow-sm animate-in fade-in duration-300">
            <div className="w-16 h-16 rounded-3xl bg-[#17458F] text-white flex items-center justify-center mx-auto shadow-lg shadow-[#17458F]/20">
              <Lock className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-blue-50 text-[#17458F] border border-blue-200">
                Official Event Registration
              </span>
              <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#0F172A] uppercase">
                Student Sign-In Required
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed max-w-md mx-auto">
                Official event accreditation, eligibility verification, and entry pass generation require an authenticated student account. Please sign in with your Google account to proceed with registering for <strong>{event.name}</strong>.
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={openAuthModal}
                className="w-full sm:w-auto px-8 py-3.5 rounded-2xl bg-[#17458F] hover:bg-[#123670] text-white text-xs font-bold uppercase tracking-wider transition-all shadow-md hover:shadow-lg flex items-center justify-center gap-2.5 mx-auto cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign In with Student Account</span>
              </button>
            </div>
            <div className="pt-4 border-t border-slate-100">
              <Link
                href={`/events/${event.slug}`}
                className="text-xs font-bold text-slate-500 hover:text-[#17458F] transition-colors"
              >
                &larr; Return to Event Overview
              </Link>
            </div>
          </div>
        ) : existingRegistration ? (
          /* Prominent Already-Registered Screen */
          <div className="p-8 sm:p-12 rounded-3xl bg-white border border-emerald-200 text-center space-y-6 max-w-2xl mx-auto shadow-sm animate-in fade-in duration-300">
            <div className="w-16 h-16 rounded-3xl bg-emerald-600 text-white flex items-center justify-center mx-auto shadow-lg shadow-emerald-600/20">
              <ShieldCheck className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Official Delegate Pass Confirmed
              </span>
              <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#0F172A] uppercase">
                You Are Already Registered
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed max-w-md mx-auto">
                An active delegate accreditation pass already exists for your student profile for <strong>{selectedSubEvent?.name || event.name}</strong>. Duplicate registrations for the same event are restricted.
              </p>
            </div>

            <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-3 text-left text-xs">
              <div>
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Pass ID</span>
                <span className="font-mono font-bold text-[#17458F] truncate block">{existingRegistration.id}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Ticket Code</span>
                <span className="font-mono font-bold text-slate-900 truncate block">{(existingRegistration as any).ticketCode || `${existingRegistration.id}-TK`}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Status</span>
                <span className="font-bold text-emerald-700">{existingRegistration.status || "CONFIRMED"}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Participant</span>
                <span className="font-bold text-slate-900 truncate block">{existingRegistration.participantName || existingRegistration.leaderName || user?.displayName}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] uppercase font-bold block">College BT ID</span>
                <span className="font-mono font-bold text-slate-900 truncate block">{existingRegistration.btId || user.btId || "Accredited"}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Format</span>
                <span className="font-semibold text-slate-800">
                  {(existingRegistration.teamSize && existingRegistration.teamSize > 1) || existingRegistration.teamName ? `Team: ${existingRegistration.teamName || "Squad"}` : "Solo Entry"}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <Link
                href="/dashboard"
                className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-[#17458F] hover:bg-[#123670] text-white text-xs font-bold uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4" />
                <span>Go to Student Dashboard &amp; View Pass</span>
              </Link>
              <Link
                href={`/verify/${encodeURIComponent(existingRegistration.id)}`}
                target="_blank"
                className="w-full sm:w-auto px-5 py-3.5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2"
              >
                <span>Verify Ticket</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="pt-4 border-t border-slate-100">
              <Link
                href={`/events/${event.slug}`}
                className="text-xs font-bold text-slate-500 hover:text-[#17458F] transition-colors"
              >
                &larr; Return to Event Overview
              </Link>
            </div>
          </div>
        ) : isUmbrella && !selectedSubEvent ? (
          <div className="space-y-8 animate-in fade-in duration-300">
            
            {/* Umbrella Header Banner */}
            <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-[#17458F] via-[#123670] to-slate-900 text-white space-y-3 shadow-md">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-xs font-bold uppercase tracking-wider text-amber-300">
                <Layers className="w-3.5 h-3.5" />
                <span>Umbrella Event Registration</span>
              </div>
              <h1 className="font-heading font-extrabold text-2xl sm:text-4xl uppercase tracking-tight text-white">
                {event.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-200 font-medium max-w-2xl leading-relaxed">
                {event.name} is the central umbrella event hosting {subEvents.length} specialized competition{subEvents.length === 1 ? "" : "s"} and segments. 
                Please choose which specific competition you wish to register for below.
              </p>
            </div>

            {/* Sub-Events Selection Grid */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#0F172A] uppercase flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#E78023]" />
                  <span>Choose Your Competition ({subEvents.length} Segments Available)</span>
                </h2>
                <span className="text-xs text-slate-500 font-medium">
                  Step 1 of 2: Select Segment
                </span>
              </div>

              {subEvents.length === 0 ? (
                <div className="p-12 rounded-3xl bg-white border border-slate-200 text-center space-y-3 shadow-xs">
                  <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-200 mx-auto flex items-center justify-center text-slate-400">
                    <Layers className="w-6 h-6" />
                  </div>
                  <h3 className="font-heading font-bold text-base text-slate-800">
                    No Sub-Competitions Listed Yet
                  </h3>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Competitions and segments under {event.name} are currently being published by the organizing council. Check back shortly!
                  </p>
                  <Link
                    href={`/events/${event.slug}`}
                    className="inline-block text-xs font-bold text-[#17458F] hover:underline pt-2"
                  >
                    &larr; Return to {event.name} Details
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {subEvents.map((sub) => {
                    const topPrize = sub.hasPrizes !== false && sub.prizes && sub.prizes[0] ? sub.prizes[0].amount : null;
                    const subIsJdcoemOnly = sub.targetAudience === "jdcoem_only" || sub.isInterCollege === false;
                    const subIsRestricted = subIsJdcoemOnly && isExternal;

                    return (
                      <div
                        key={sub.id}
                        className="rounded-3xl bg-white border border-slate-200 hover:border-[#17458F] p-6 flex flex-col justify-between space-y-5 hover:shadow-xl transition-all group"
                      >
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#E78023] text-white">
                                {sub.category}
                              </span>
                              {sub.subEventBadge && (
                                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-slate-900 text-white">
                                  {sub.subEventBadge}
                                </span>
                              )}
                            </div>
                            <span className={cn(
                              "text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border",
                              subIsJdcoemOnly
                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                : "bg-emerald-50 text-emerald-800 border-emerald-200"
                            )}>
                              {subIsJdcoemOnly ? "🎓 JDCOEM Only" : "🌐 Inter-College"}
                            </span>
                          </div>

                          <h3 className="font-heading font-extrabold text-xl text-[#0F172A] uppercase group-hover:text-[#17458F] transition-colors">
                            {sub.name}
                          </h3>

                          {sub.tagline && (
                            <p className="text-xs text-slate-500 font-medium line-clamp-2">
                              {sub.tagline}
                            </p>
                          )}

                          <div className="space-y-1.5 pt-3 border-t border-slate-100 text-xs text-slate-600 font-medium">
                            <div className="flex items-center gap-2">
                              <Calendar className="w-3.5 h-3.5 text-[#E78023]" />
                              <span>{sub.date}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Users className="w-3.5 h-3.5 text-[#17458F]" />
                              <span>
                                Format: {sub.teamType || "Individual"} {
                                  sub.teamType === "Team" && sub.minTeamSize && sub.maxTeamSize
                                    ? sub.minTeamSize === sub.maxTeamSize
                                      ? `(${sub.maxTeamSize} ${sub.maxTeamSize === 1 ? "Member" : "Members"})`
                                      : `(${sub.minTeamSize} – ${sub.maxTeamSize} Members)`
                                    : sub.maxTeamSize
                                    ? `(Max ${sub.maxTeamSize})`
                                    : ""
                                }
                              </span>
                            </div>
                            {topPrize && (
                              <div className="flex items-center gap-2 text-[#17458F] font-bold">
                                <Trophy className="w-3.5 h-3.5 text-[#E78023]" />
                                <span>Prize Pool: {topPrize}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                          <div>
                            <span className="text-[10px] text-slate-400 font-bold uppercase block">Entry Fee</span>
                            <span className="text-xs font-extrabold text-emerald-600">
                              {sub.isPaid && sub.feeAmount ? `₹${sub.feeAmount}` : "Free Entry"}
                            </span>
                          </div>

                          {sub.status === "Completed" || sub.status?.toLowerCase() === "completed" ? (
                            <div className="px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />
                              <span>Event Completed</span>
                            </div>
                          ) : subIsRestricted ? (
                            <div className="px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 text-amber-700" />
                              <span>JDCOEM Only</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (!user) {
                                  openAuthModal();
                                  return;
                                }
                                setSelectedSubEvent(sub);
                              }}
                              className="px-5 py-2.5 rounded-xl bg-[#17458F] hover:bg-[#123670] text-white text-xs font-bold uppercase tracking-wider transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
                            >
                              <span>Select &amp; Register</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* SCENARIO B: ACTIVE REGISTRATION FORM (EITHER DIRECT SUB-EVENT OR SELECTED SUB-EVENT OR STANDALONE EVENT) */
          <div className="space-y-6 animate-in fade-in duration-300">
            
            {/* If selected under an umbrella, show informative switcher banner */}
            {selectedSubEvent && (
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                <div className="flex items-center gap-2.5 text-xs">
                  <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>
                    Registering for: <strong className="font-bold text-[#17458F] text-sm">{selectedSubEvent.name}</strong> • Competition under <strong>{event.name}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSubEvent(null)}
                  className="text-xs font-bold text-[#E78023] hover:underline self-start sm:self-center cursor-pointer"
                >
                  &larr; Change Competition
                </button>
              </div>
            )}

            {/* Header Title */}
            <div className="text-center space-y-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#E78023]">
                SRC Official Event Accreditation
              </span>
              <h1 className="font-heading font-extrabold text-3xl sm:text-5xl text-[#0F172A] tracking-tight uppercase">
                {selectedSubEvent ? selectedSubEvent.name : event.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 font-medium">
                {selectedSubEvent 
                  ? `${(selectedSubEvent.status === "Coming Soon" || selectedSubEvent.status === "Dates Coming Soon (Open)" || !selectedSubEvent.date || /\b(coming soon|to be announced|tba|to be decided|tbd)\b/i.test(selectedSubEvent.date)) ? "Dates Coming Soon" : selectedSubEvent.date} • Part of ${event.name}` 
                  : `${isDateComingSoon ? "Dates Coming Soon" : event.date} • ${event.venue}`}
              </p>
              <div className="pt-1">
                <Link
                  href="/how-to-register"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#17458F] text-xs font-bold transition-all shadow-2xs group"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-[#E78023]" />
                  <span>First time registering? View Account &amp; Registration Guidelines &rarr;</span>
                </Link>
              </div>
            </div>

            {/* Multi-Step Registration Wizard Form */}
            <RegistrationWizard 
              event={
                selectedSubEvent 
                  ? {
                      ...selectedSubEvent,
                      parentEventName: event.name,
                      parentEventId: event.id,
                      parentEventSlug: event.slug,
                    }
                  : event
              } 
            />
          </div>
        )}

      </div>
    </div>
  );
}
