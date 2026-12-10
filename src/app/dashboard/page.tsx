"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import { 
  Calendar, 
  Clock, 
  MapPin, 
  QrCode, 
  CheckCircle2, 
  AlertCircle, 
  Download, 
  ExternalLink, 
  ShieldCheck, 
  UserCheck,
  Users, 
  ArrowRight, 
  Sparkles, 
  AlertTriangle,
  RotateCcw,
  Ticket,
  User,
  LogOut,
  Award,
  RefreshCw,
  Loader2,
  Check,
  Share2, 
  FileText,
  Pencil,
  Lock,
  Building,
  Target,
  BellRing,
  CreditCard,
  Copy,
  ChevronRight,
  ChevronLeft,
  Maximize2,
  CalendarPlus,
  ClipboardList,
  Send,
  Edit2,
  Power,
  MessageCircle,
  Search,
  X,
  LifeBuoy
} from "lucide-react";
import { WhatsAppJoinCard } from "@/components/forms/WhatsAppJoinCard";
import { 
  getFormSectionGroups, 
  getNextSectionTarget, 
  analyzeSectionResponses, 
  getVisitedSectionPath, 
  getWhatsAppLinkForPath,
  getActiveRouteInfo,
  pruneSkippedSectionAnswers,
  formatWhatsAppUrl
} from "@/lib/srcFormsHelper";
import { CancelRegistrationModal } from "@/components/registration/CancelRegistrationModal";
import { Badge } from "@/components/ui/Badge";
import { 
  getDepartmentShortName, 
  resolveCanonicalDepartmentName,
  validateStudentBtId 
} from "@/lib/departmentsStore";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { RegistrationRecord, EventItem } from "@/types";
import { ListingItem, ListingResponseRecord } from "@/types/listings";
import { 
  getStoredListingResponses,
  subscribeToUserHubResponses,
  getStoredListings,
  subscribeToListings
} from "@/lib/listingsStore";
import { formatDesignationBadge, isExternalUser } from "@/lib/usersStore";
import { useAuth } from "@/context/AuthContext";
import { ScannableQRCode } from "@/components/ui/ScannableQRCode";
import { TicketPass } from "@/components/registration/TicketPass";
import { 
  getStoredEvents, 
  hasEventGateCheckInAccess,
  getGateCheckInAccessStatus
} from "@/lib/eventsStore";
import { fetchPublicCatalog } from "@/lib/publicCatalog";
import { 
  getStudentRegistrationsFromFirestore,
  subscribeToStudentRegistrationsFromFirestore,
  isTestPassRecord,
  isHubRecord,
  StudentRegistrationRecord 
} from "@/lib/firebase/firestore";
import { cn } from "@/lib/utils";
import { downloadPassAsImage } from "@/lib/passExport";
import { verifySrcMemberByBtId } from "@/lib/srcMembership";
import { 
  SrcDispatch, 
  SrcDispatchCategory,
  SrcDispatchResponseRecord 
} from "@/types/srcDispatch";
import { SrcFormField } from "@/types";
import { 
  getStoredSrcDispatches, 
  subscribeToSrcDispatches,
  getStoredDispatchResponses,
  saveStoredDispatchResponse,
  subscribeToDispatchResponses
} from "@/lib/srcDispatchesStore";
import { CertificateRecord } from "@/types/certificates";
import { 
  subscribeToStudentCertificates,
  hydrateFullCertificate,
  resolveCertificateClubLogoSync,
  isCentralizedCertificate,
} from "@/lib/certificatesStore";
import { CertificateView } from "@/components/certificates/CertificateView";
import { downloadCertificateAsImage } from "@/lib/certificateExport";
import { MetricValueLoader, SectionCardSkeleton, SyncingPill } from "@/components/ui/LoadingPrimitives";

function findMatchingEvent(events: EventItem[], passOrTicket?: { eventSlug?: string; eventId?: string; eventName?: string } | null): EventItem | undefined {
  if (!passOrTicket || !events || events.length === 0) return undefined;
  const cleanPassSlug = (passOrTicket.eventSlug || "").trim().toLowerCase();
  const cleanPassEventId = (passOrTicket.eventId || "").trim().toLowerCase();
  const cleanPassName = (passOrTicket.eventName || "").trim().toLowerCase();
  const normPassName = cleanPassName.replace(/[^a-z0-9]/g, "");

  return events.find((e) => {
    const eSlug = (e.slug || "").trim().toLowerCase();
    const eId = (e.id || "").trim().toLowerCase();
    const eName = (e.name || "").trim().toLowerCase();
    const normEName = eName.replace(/[^a-z0-9]/g, "");

    return (
      (cleanPassSlug && (eSlug === cleanPassSlug || eId === cleanPassSlug)) ||
      (cleanPassEventId && (eId === cleanPassEventId || eSlug === cleanPassEventId)) ||
      (cleanPassName && eName === cleanPassName) ||
      (normPassName && normPassName.length > 2 && normEName === normPassName)
    );
  });
}

function resolveEventWhatsAppUrl(event?: EventItem | any, pass?: RegistrationRecord | any): string {
  if (!event && !pass) return "";

  // 1. Direct event / pass properties
  const directUrls = [
    event?.whatsappGroupUrl,
    event?.groupLink,
    event?.groupUrl,
    event?.whatsappLink,
    event?.waGroupUrl,
    (pass as any)?.whatsappGroupUrl,
    (pass as any)?.groupLink,
    (pass as any)?.groupUrl,
  ];
  for (const u of directUrls) {
    if (typeof u === "string" && u.trim()) {
      const formatted = formatWhatsAppUrl(u.trim());
      if (formatted) return formatted;
    }
  }

  // 2. Scan all custom questions or form fields on the event
  const questions: any[] = [
    ...(Array.isArray(event?.customQuestions) ? event.customQuestions : []),
    ...(Array.isArray(event?.formFields) ? event.formFields : []),
    ...(Array.isArray(event?.questions) ? event.questions : []),
  ];

  for (const q of questions) {
    if (!q || typeof q !== "object") continue;
    // Check known field property names
    const candidateUrls = [q.waGroupUrl, q.whatsappGroupUrl, q.url, q.link, q.groupUrl];
    for (const cu of candidateUrls) {
      if (typeof cu === "string" && cu.trim()) {
        const formatted = formatWhatsAppUrl(cu.trim());
        if (formatted) return formatted;
      }
    }
    // Also scan all string values inside the question object for a chat.whatsapp.com or wa.me URL
    for (const val of Object.values(q)) {
      if (typeof val === "string") {
        const match = val.match(/(https?:\/\/(?:chat\.whatsapp\.com|wa\.me)\/[^\s"']+)/i);
        if (match) {
          const formatted = formatWhatsAppUrl(match[1]);
          if (formatted) return formatted;
        }
      }
    }
  }

  // 3. Scan pass custom answers
  if (pass?.customAnswers && typeof pass.customAnswers === "object") {
    for (const val of Object.values(pass.customAnswers)) {
      if (typeof val === "string") {
        const match = val.match(/(https?:\/\/(?:chat\.whatsapp\.com|wa\.me)\/[^\s"']+)/i);
        if (match) {
          const formatted = formatWhatsAppUrl(match[1]);
          if (formatted) return formatted;
        }
      }
    }
  }

  return "";
}

export default function StudentDashboardPage() {
  const { user, isLoading: authLoading, openAuthModal, openProfileModal, logout, isAdmin, isOwner } = useAuth();
  const isUserAdmin = Boolean(
    isAdmin ||
    isOwner ||
    user?.role === "COUNCIL_ADMIN" ||
    user?.adminAccess?.role === "OWNER" ||
    (user?.adminAccess?.active !== false && Boolean(user?.adminAccess?.role))
  );
  const [registrations, setRegistrations] = useState<RegistrationRecord[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isHubLoading, setIsHubLoading] = useState(true);
  const [isDispatchesLoading, setIsDispatchesLoading] = useState(true);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [listings, setListings] = useState<ListingItem[]>([]);
  const [hubResponses, setHubResponses] = useState<ListingResponseRecord[]>([]);
  
  // Navigation & Sub-filters
  const [activeDashboardTab, setActiveDashboardTab] = useState<"passes" | "hub" | "tickets" | "src_portal" | "accreditation" | "certificates">("passes");
  const [mobileView, setMobileView] = useState<"home" | "detail">("home");
  const openMobileSection = (tab: "passes" | "hub" | "tickets" | "src_portal" | "accreditation" | "certificates") => {
    setActiveDashboardTab(tab);
    setMobileView("detail");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };
  const [studentTickets, setStudentTickets] = useState<Array<{
    id: string;
    subject: string;
    message: string;
    eventName?: string;
    utrNumber?: string;
    submittedAt: string;
    status: string;
    adminNotes?: string;
    updatedAt?: string;
  }>>([]);
  const [isTicketsLoading, setIsTicketsLoading] = useState(false);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [certificates, setCertificates] = useState<CertificateRecord[]>([]);
  const [isCertificatesLoading, setIsCertificatesLoading] = useState(true);
  const [downloadingCert, setDownloadingCert] = useState<CertificateRecord | null>(null);
  const [isDownloadingCertId, setIsDownloadingCertId] = useState<string | null>(null);

  const handleDownloadCertificate = async (cert: CertificateRecord) => {
    setIsDownloadingCertId(cert.id);
    try {
      // Pre-hydrate certificate with full uncompacted signatures and club logo before DOM mount
      const fullyHydratedCert = await hydrateFullCertificate(cert);
      setDownloadingCert(fullyHydratedCert);

      // Wait for offscreen certificate canvas to mount in DOM and images to be decoded
      await new Promise((r) => setTimeout(r, 450));
      const cleanEvent = (fullyHydratedCert.eventName || "Event").trim();
      const cleanRecipient = (fullyHydratedCert.recipientName || "Student").trim().replace(/\s+/g, "_");
      await downloadCertificateAsImage(
        `export-cert-${fullyHydratedCert.id}`,
        `SRC-${cleanEvent} Certificate-${cleanRecipient}`
      );
    } finally {
      setDownloadingCert(null);
      setIsDownloadingCertId(null);
    }
  };
  const [passFilter, setPassFilter] = useState<"ALL" | "UPCOMING" | "CHECKED_IN">("ALL");
  const [passSearch, setPassSearch] = useState("");
  const [srcFilter, setSrcFilter] = useState<"ALL" | "DIRECT" | "UPDATE" | "EVENT" | "PAYMENT" | "FORM">("ALL");

  // Interaction Modals
  const [selectedTicket, setSelectedTicket] = useState<RegistrationRecord | null>(null);
  const [cancellingTicket, setCancellingTicket] = useState<RegistrationRecord | null>(null);
  const [selectedHubSubmission, setSelectedHubSubmission] = useState<ListingResponseRecord | null>(null);
  const [selectedPaymentQrModal, setSelectedPaymentQrModal] = useState<SrcDispatch | null>(null);

  // States & Feedbacks
  const [isDownloadingTicket, setIsDownloadingTicket] = useState(false);
  const [ticketDownloadSuccess, setTicketDownloadSuccess] = useState(false);
  const [copiedUpiId, setCopiedUpiId] = useState<string | null>(null);

  // SRC Dispatches & Forms state
  const [srcDispatches, setSrcDispatches] = useState<SrcDispatch[]>([]);
  const [dispatchResponses, setDispatchResponses] = useState<SrcDispatchResponseRecord[]>([]);
  const [acknowledgedDues, setAcknowledgedDues] = useState<string[]>([]);
  const [formAnswers, setFormAnswers] = useState<Record<string, Record<string, any>>>({});
  const [submittingForms, setSubmittingForms] = useState<Record<string, boolean>>({});
  const [editingFormIds, setEditingFormIds] = useState<Record<string, boolean>>({});
  const [formFeedback, setFormFeedback] = useState<Record<string, { type: "success" | "error"; text: string }>>({});
  const [activeFormSectionIds, setActiveFormSectionIds] = useState<Record<string, string>>({});
  const [formSectionHistories, setFormSectionHistories] = useState<Record<string, string[]>>({});

  // 1. Authoritative SRC Membership Verification
  const srcVerification = useMemo(() => {
    return verifySrcMemberByBtId(user?.btId, user?.displayName);
  }, [user?.btId, user?.displayName]);

  const isVerifiedSrcMember = srcVerification.isSrcMember || Boolean(user?.isCouncilOfficer);

  // Load acknowledged dues from local storage
  useEffect(() => {
    if (typeof window !== "undefined" && user?.uid) {
      try {
        const stored = localStorage.getItem(`src_ack_dues_${user.uid}`);
        if (stored) {
          setAcknowledgedDues(JSON.parse(stored));
        }
      } catch {}
    }
  }, [user?.uid]);

  const toggleAcknowledgeDue = (dispatchId: string) => {
    if (!user?.uid) return;
    setAcknowledgedDues((prev) => {
      const updated = prev.includes(dispatchId)
        ? prev.filter((id) => id !== dispatchId)
        : [...prev, dispatchId];
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(`src_ack_dues_${user.uid}`, JSON.stringify(updated));
        } catch {}
      }
      return updated;
    });
  };

  const copyToClipboard = (text: string, isUpi = false) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      if (isUpi) {
        setCopiedUpiId(text);
        setTimeout(() => setCopiedUpiId(null), 2500);
      }
    }
  };

  const handleDownloadSelectedTicket = async () => {
    if (!selectedTicket || isDownloadingTicket) return;
    setIsDownloadingTicket(true);
    try {
      const res = await downloadPassAsImage(
        "src-delegate-pass-card",
        `${selectedTicket.registrationId}-${selectedTicket.eventName.replace(/\s+/g, "_")}_Pass.png`
      );
      if (res.success) {
        setTicketDownloadSuccess(true);
        setTimeout(() => setTicketDownloadSuccess(false), 3000);
      }
    } catch (e) {
      console.error("Pass download error", e);
    } finally {
      setIsDownloadingTicket(false);
    }
  };

  // Generate iCal ICS download for Council Events
  const downloadCalendarEvent = (event: NonNullable<SrcDispatch["eventDetails"]>, title: string) => {
    const startDate = event.date.replace(/-/g, "");
    const icsData = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//SRC JDCOEM//Council Conclave//EN",
      "BEGIN:VEVENT",
      `SUMMARY:${title}`,
      `DESCRIPTION:${event.agenda || "SRC JDCOEM Council Meeting"}`,
      `LOCATION:${event.venue}`,
      `DTSTART:${startDate}T090000Z`,
      `DTEND:${startDate}T110000Z`,
      "STATUS:CONFIRMED",
      "END:VEVENT",
      "END:VCALENDAR"
    ].join("\r\n");

    const blob = new Blob([icsData], { type: "text/calendar;charset=utf-8" });
    const link = document.createElement("a");
    link.href = window.URL.createObjectURL(blob);
    link.setAttribute("download", `${title.replace(/\s+/g, "_")}.ics`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Mount-only public catalog hydration (events & clubs via server-cached /api/public/catalog; zero public onSnapshot)
  useEffect(() => {
    let isCurrent = true;
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      const legacyPassId = urlParams.get("passId");
      if (legacyPassId) {
        window.location.replace(`/verify/${encodeURIComponent(legacyPassId)}`);
        return;
      }
    }

    setEvents(getStoredEvents());
    setListings(getStoredListings());

    fetchPublicCatalog("events")
      .then((cat) => {
        if (isCurrent && Array.isArray(cat.events)) setEvents(cat.events);
      })
      .catch(() => {});

    fetchPublicCatalog("clubs").catch(() => {});

    const onEventsUpdated = () => {
      if (isCurrent) setEvents(getStoredEvents());
    };
    window.addEventListener("src_events_updated", onEventsUpdated);

    return () => {
      isCurrent = false;
      window.removeEventListener("src_events_updated", onEventsUpdated);
    };
  }, []);

  // Gate SRC Dispatches & Responses listeners strictly to verified SRC Council members
  useEffect(() => {
    if (!isVerifiedSrcMember) {
      setIsDispatchesLoading(false);
      return;
    }
    let isCurrent = true;
    setSrcDispatches(getStoredSrcDispatches());
    setDispatchResponses(getStoredDispatchResponses());

    const unsubDispatches = subscribeToSrcDispatches((remote) => {
      if (remote && isCurrent) setSrcDispatches(remote);
      if (isCurrent) setIsDispatchesLoading(false);
    });
    const unsubDispatchResponses = subscribeToDispatchResponses((remoteResps) => {
      if (remoteResps && isCurrent) setDispatchResponses(remoteResps);
    });

    return () => {
      isCurrent = false;
      unsubDispatches();
      unsubDispatchResponses();
    };
  }, [isVerifiedSrcMember]);

  // Lazy-attach listings listener only when the user opens the Engagement Hub tab
  useEffect(() => {
    if (activeDashboardTab !== "hub") return;
    let isCurrent = true;
    setListings(getStoredListings());
    const unsubListings = subscribeToListings((remoteListings) => {
      if (remoteListings && isCurrent) setListings(remoteListings);
    });
    return () => {
      isCurrent = false;
      unsubListings();
    };
  }, [activeDashboardTab]);

  // Lazy-load student support/inquiry tickets ONLY when opening Tickets tab (60s sessionStorage cache, 0 onSnapshot)
  const loadStudentTickets = async (force = false) => {
    if (!user?.uid && !user?.email) return;
    const cacheKey = `src_student_tickets_cache_${user.uid || user.email}`;

    // Instant local hydration from contact_submissions backup + sessionStorage cache
    if (typeof window !== "undefined") {
      try {
        const sessRaw = sessionStorage.getItem(cacheKey);
        if (sessRaw) {
          const parsed = JSON.parse(sessRaw);
          if (Array.isArray(parsed?.tickets)) {
            setStudentTickets(parsed.tickets);
            if (!force && parsed.expiresAt > Date.now()) {
              return;
            }
          }
        } else {
          const localRaw = JSON.parse(localStorage.getItem("src_contact_submissions") || "[]");
          const cleanEmail = (user?.email || "").trim().toLowerCase();
          if (Array.isArray(localRaw) && cleanEmail) {
            const localMatched = localRaw.filter((t: any) => (t?.email || "").trim().toLowerCase() === cleanEmail);
            if (localMatched.length > 0) setStudentTickets(localMatched);
          }
        }
      } catch {}
    }

    setIsTicketsLoading(true);
    setTicketsError(null);
    try {
      const { getCurrentIdToken } = await import("@/lib/firebase/auth");
      const token = await getCurrentIdToken(false).catch(() => null);
      if (!token) {
        setIsTicketsLoading(false);
        return;
      }
      const res = await fetch("/api/student/tickets", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error("Could not fetch query tickets");
      }
      const json = await res.json();
      const tickets = Array.isArray(json.tickets) ? json.tickets : [];
      setStudentTickets(tickets);
      if (typeof window !== "undefined") {
        try {
          sessionStorage.setItem(cacheKey, JSON.stringify({ tickets, expiresAt: Date.now() + 60_000 }));
        } catch {}
      }
    } catch {
      setTicketsError("Could not refresh ticket status right now.");
    } finally {
      setIsTicketsLoading(false);
    }
  };

  useEffect(() => {
    if (activeDashboardTab !== "tickets") return;
    loadStudentTickets(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDashboardTab, user?.uid, user?.email]);

  useEffect(() => {
    let isCurrent = true;

    const getEffectiveUser = () => {
      if (user) return user;
      if (typeof window !== "undefined") {
        try {
          const c = localStorage.getItem("src_auth_user");
          if (c) return JSON.parse(c);
        } catch {}
      }
      return null;
    };

    const formatStudentRecords = (rawRecords: any[], activeStoredEvents: EventItem[]): RegistrationRecord[] => {
      const effUser = getEffectiveUser();
      if (!effUser) return [];

      const cleanEmail = (effUser.email || "").trim().toLowerCase();
      const cleanBtId = (effUser.btId || "").trim().toUpperCase();
      const cleanName = (effUser.displayName || "").trim().toLowerCase();
      const cleanUid = (effUser.uid || "").trim();

      const validRecords = rawRecords.filter((r: any) => {
        if (!r || !r.id) return false;
        if (isTestPassRecord(r)) return false;
        if (isHubRecord(r)) return false;
        if (typeof r.id === "string" && r.id.startsWith("hub_")) return false;
        if (r.customAnswers?.isHubBallot || r.customAnswers?.isHubSubmission) return false;
        if (r.isPass === false) return false;
        if (typeof r.eventTitle === "string" && (r.eventTitle.startsWith("[POLL BALLOT]") || r.eventTitle.startsWith("[HUB]"))) return false;
        if (typeof r.eventName === "string" && (r.eventName.startsWith("[POLL BALLOT]") || r.eventName.startsWith("[HUB]"))) return false;
        return true;
      });

      const userMatched = validRecords.filter((r: any) => {
        const rEmail = (r.email || "").trim().toLowerCase();
        const rBtId = (r.btId || "").trim().toUpperCase();
        const rLeader = (r.leaderName || r.participantName || "").trim().toLowerCase();
        const rUid = (r.userId || r.uid || r.userUid || "").trim();
        const rQr = (r.qrPayload || "").trim();

        if (cleanUid && rUid && rUid === cleanUid) return true;
        if (cleanEmail && rEmail && rEmail === cleanEmail) return true;
        if (cleanBtId && rBtId && rBtId === cleanBtId) return true;
        if (cleanName && rLeader && rLeader.length > 2 && (rLeader === cleanName || rLeader.includes(cleanName) || cleanName.includes(rLeader))) return true;
        if (cleanBtId && cleanBtId.length > 3 && rQr && rQr.toUpperCase().includes(cleanBtId)) return true;
        if (cleanUid && cleanUid.length > 5 && rQr && rQr.includes(cleanUid)) return true;
        if (cleanEmail && cleanEmail.length > 4 && rQr && rQr.toLowerCase().includes(cleanEmail)) return true;

        const membersList = Array.isArray(r.teamMembers) 
          ? r.teamMembers 
          : Array.isArray(r.members) 
          ? r.members 
          : [];

        if (membersList.length > 0) {
          const isMember = membersList.some((m: any) => {
            if (!m) return false;
            if (typeof m === "string") {
              const mUpper = m.toUpperCase().trim();
              const mLower = m.toLowerCase().trim();
              return (
                (cleanBtId && cleanBtId.length > 3 && mUpper.includes(cleanBtId)) ||
                (cleanEmail && cleanEmail.length > 4 && mLower.includes(cleanEmail)) ||
                (cleanName && mLower.length > 2 && (mLower.includes(cleanName) || cleanName.includes(mLower)))
              );
            }
            if (typeof m === "object") {
              const mBtId = (m.btId || "").toUpperCase().trim();
              const mEmail = (m.email || "").toLowerCase().trim();
              const mName = (m.name || m.displayName || "").toLowerCase().trim();
              const mUid = (m.userId || m.uid || "").trim();
              return (
                (cleanUid && mUid && cleanUid.length > 5 && mUid === cleanUid) ||
                (cleanBtId && mBtId && cleanBtId.length > 3 && (mBtId === cleanBtId || mBtId.includes(cleanBtId) || cleanBtId.includes(mBtId))) ||
                (cleanEmail && mEmail && cleanEmail.length > 4 && (mEmail === cleanEmail || mEmail.includes(cleanEmail))) ||
                (cleanName && mName && mName.length > 2 && (mName === cleanName || mName.includes(cleanName) || cleanName.includes(mName)))
              );
            }
            return false;
          });
          if (isMember) return true;
        }

        return false;
      });

      const passMap = new Map<string, any>();
      userMatched.forEach((r: any) => {
        const passId = (r.id || "").trim();
        if (!passId) return;
        const existing = passMap.get(passId);
        if (!existing || r.status === "CHECKED_IN") {
          passMap.set(passId, r);
        }
      });

      const sortedPasses = Array.from(passMap.values()).sort(
        (a: any, b: any) => new Date(b.paidAt || b.registeredAt || 0).getTime() - new Date(a.paidAt || a.registeredAt || 0).getTime()
      );

      return sortedPasses.map((r: any) => {
        const cleanBt = (r.btId || "").trim().toUpperCase();
        let rawDept = (r.department || "").trim();
        if (!rawDept || rawDept.toLowerCase().includes("b.tech") || rawDept.toLowerCase().includes("bachelor") || rawDept.toLowerCase().includes("data science") || rawDept.toLowerCase() === "ds") {
          if (cleanBt.endsWith("DS") || cleanBt.includes("DS") || rawDept.toLowerCase().includes("data science") || rawDept.toLowerCase() === "ds") {
            rawDept = "CSE(Data Science)";
          } else if (cleanBt.endsWith("CY") || cleanBt.includes("CY") || rawDept.toLowerCase().includes("cyber")) {
            rawDept = "CSE(Cyber Security)";
          } else if (cleanBt.endsWith("AI") || cleanBt.includes("AI") || rawDept.toLowerCase().includes("artificial intelligence")) {
            rawDept = "CSE(AI)";
          }
        }
        const canonicalDept = resolveCanonicalDepartmentName(rawDept);

        return {
          id: r.id,
          registrationId: r.id,
          eventSlug: r.eventId || r.eventSlug || "",
          eventName: r.eventTitle || r.eventName || "Event Delegate Pass",
          participantName: r.leaderName || r.participantName || "Delegate",
          email: r.email,
          phone: r.phone,
          department: canonicalDept,
          year: r.year,
          teamType: (r.teamSize && r.teamSize > 1) || r.teamType === "Team" ? "Team" : "Individual",
          teamName: r.teamName,
          teamMembers: r.teamMembers 
            ? r.teamMembers.map((m: any) => typeof m === "string" ? m : `${m.name}${m.btId ? ` (${m.btId})` : ""}`) 
            : r.members?.map((m: any) => typeof m === "string" ? m : m.name),
          registeredAt: r.registeredAt || (r.paidAt ? new Date(r.paidAt).toISOString().split("T")[0] : new Date().toISOString().split("T")[0]),
          status: r.status || "CONFIRMED",
          paymentStatus: r.paymentStatus || (r.amountPaid > 0 ? "PAID" : "FREE"),
          ticketCode: r.ticketCode || `${r.id.slice(0, 7)}-TK`,
          qrPayload: r.qrPayload || `SRC:PASS:${r.id}`,
          amountPaid: r.amountPaid || 0,
          customAnswers: r.customAnswers,
          cancellationReason: r.cancellationReason,
          cancelledAt: r.cancelledAt,
          cancelledBy: r.cancelledBy,
          paymentId: r.paymentId,
          orderId: r.orderId,
          refundId: r.refundId,
          refundStatus: r.refundStatus,
          refundAmount: r.refundAmount,
          refundArn: r.refundArn,
          refundNote: r.refundNote,
          refundMode: r.refundMode,
          refundedAt: r.refundedAt,
        };
      });
    };

    // Synchronous hydration from local cache
    try {
      const initialLocal = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      if (Array.isArray(initialLocal) && initialLocal.length > 0) {
        const cleanedLocal = initialLocal.filter(
          (r: any) => !isTestPassRecord(r) && !isHubRecord(r) && !r?.id?.startsWith("hub_") && !r?.customAnswers?.isHubBallot && !r?.customAnswers?.isHubSubmission && !r?.eventTitle?.startsWith("[HUB]")
        );
        const instantFormatted = formatStudentRecords(cleanedLocal, getStoredEvents());
        if (instantFormatted.length > 0) {
          setRegistrations(instantFormatted);
          setIsInitialLoading(false);
        }
      }
    } catch {}

    const syncAndLoadRegistrations = async (cloudList?: StudentRegistrationRecord[]) => {
      try {
        const storedEvents = getStoredEvents();
        let allRecords: any[] = [];
        let remoteRecords = cloudList;
        if (!remoteRecords) {
          remoteRecords = await getStudentRegistrationsFromFirestore(user?.email, user?.btId, user?.uid);
        }

        if (!isCurrent) return;

        if (remoteRecords && Array.isArray(remoteRecords)) {
          allRecords = remoteRecords.filter(
            (r: any) => !isTestPassRecord(r) && !isHubRecord(r)
          );
          try {
            localStorage.setItem("src_local_registrations", JSON.stringify(allRecords));
          } catch {}
        } else {
          let local: any[] = [];
          try {
            local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
          } catch {}
          allRecords = Array.isArray(local)
            ? local.filter((r: any) => !isTestPassRecord(r) && !isHubRecord(r))
            : [];
        }

        const formatted = formatStudentRecords(allRecords, storedEvents);
        if (isCurrent) {
          setRegistrations(formatted);
          setIsInitialLoading(false);

          // Zero-Touch Self-Healing: Check if any recently created (< 2 hours) pending registration has completed checkout session
          const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
          const pendingWithOrders = formatted
            .filter((r) => {
              if (r.paymentStatus !== "PENDING" || !r.orderId) return false;
              const regDate = r.registeredAt ? new Date(r.registeredAt).getTime() : 0;
              return !regDate || isNaN(regDate) || regDate > twoHoursAgo;
            })
            .slice(0, 3);
          for (const pending of pendingWithOrders) {
            (async () => {
              try {
                const res = await fetch(`/api/upi/check-status?orderId=${encodeURIComponent(pending.orderId!)}`);
                if (res.ok) {
                  const data = await res.json();
                  if (data.status === "PAID" && pending.id) {
                    const confirmRes = await fetch("/api/upi/confirm-pass", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        registrationId: pending.id,
                        orderId: pending.orderId,
                        utr: data.utr,
                      }),
                    });

                    if (confirmRes.ok) {
                      const confirmJson = await confirmRes.json().catch(() => ({}));
                      if (confirmJson.confirmed && isCurrent) {
                        const resolvedAmount = Number(confirmJson.amount || data.amount || pending.amountPaid || 0);
                        const finalPaymentId = confirmJson.paymentId || pending.paymentId;
                        setRegistrations((prev) =>
                          prev.map((item) =>
                            item.id === pending.id
                              ? {
                                  ...item,
                                  paymentStatus: "PAID",
                                  status: "CONFIRMED",
                                  paymentId: finalPaymentId,
                                  amountPaid: resolvedAmount > 0 ? resolvedAmount : item.amountPaid,
                                }
                              : item
                          )
                        );
                      }
                    }
                  }
                }
              } catch {}
            })();
          }
        }
      } catch (e) {
        console.warn("Registrations sync error on student dashboard", e);
        if (isCurrent) setIsInitialLoading(false);
      }
    };

    const effUser = getEffectiveUser();
    const effEmail = effUser?.email || user?.email;
    const effBtId = effUser?.btId || user?.btId;
    const effUid = effUser?.uid || user?.uid;

    if (!effEmail && !effBtId && !effUid) {
      setIsInitialLoading(false);
    }

    const unsubRegistrations = subscribeToStudentRegistrationsFromFirestore(
      effEmail,
      effBtId,
      effUid,
      (cloudRegs) => {
        if (isCurrent) syncAndLoadRegistrations(cloudRegs);
      }
    );

    const updateResponses = (overrideList?: ListingResponseRecord[]) => {
      const allResp = overrideList || getStoredListingResponses();
      const effU = getEffectiveUser();
      if (!effU) {
        if (isCurrent) setHubResponses([]);
        return;
      }
      const uEmail = (effU.email || "").toLowerCase().trim();
      const uId = effU.uid;
      const uBtId = (effU.btId || "").toUpperCase().trim();
      const uName = (effU.displayName || "").toLowerCase().trim();

      const matched = allResp.filter((r) => {
        if (r.listingType === "poll" || r.id?.startsWith("hub_poll_")) return false;
        const rEmail = (r.userEmail || "").toLowerCase().trim();
        const rId = r.userId;
        const rBtId = (r.btId || "").toUpperCase().trim();
        const rName = (r.userName || "").toLowerCase().trim();

        if (uEmail && rEmail === uEmail) return true;
        if (uId && rId === uId) return true;
        if (uBtId && rBtId === uBtId) return true;
        if (uName && (rName === uName || (uName.length > 3 && rName.includes(uName)))) return true;
        return false;
      });

      if (isCurrent) setHubResponses(matched);
    };

    updateResponses();
    const unsubHub = subscribeToUserHubResponses(effEmail, (remoteResponses) => {
      if (remoteResponses && isCurrent) updateResponses(remoteResponses);
      if (isCurrent) setIsHubLoading(false);
    });

    return () => {
      isCurrent = false;
      unsubRegistrations();
      unsubHub();
    };
  }, [user?.uid, user?.email, user?.btId]);

  const studentRegistrationIds = useMemo(
    () => Array.from(new Set(registrations.map((r) => r.id).filter(Boolean))).sort(),
    [registrations]
  );
  const soloRegistrationIds = useMemo(
    () =>
      registrations
        .filter((r) => r.id && r.teamType !== "Team" && !(r.teamMembers && r.teamMembers.length > 0))
        .map((r) => r.id),
    [registrations]
  );
  const studentRegistrationIdsKey = studentRegistrationIds.join("|");

  // Dedicated non-blocking Certificates subscription (re-subscribes when profile or registrations settle)
  useEffect(() => {
    if (!user) return;
    let isCurrent = true;
    const certEmail = user?.email;
    const certBtId = user?.btId;
    const certName = user?.displayName || user?.name;
    const soloRegIdSet = new Set(soloRegistrationIds);

    let hydratedFromCache = false;
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem("src_local_certificates_cache");
        if (cached) {
          const parsed: CertificateRecord[] = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const normEm = (certEmail || "").trim().toLowerCase();
            const normBt = (certBtId || "").trim().toUpperCase();
            const filtered = parsed.filter(
              (c) =>
                (normEm && c.recipientEmail?.trim().toLowerCase() === normEm) ||
                (normBt && c.recipientBtId?.trim().toUpperCase() === normBt) ||
                (c.registrationId && soloRegIdSet.has(c.registrationId))
            );
            if (filtered.length > 0 && isCurrent) {
              setCertificates(filtered);
              setIsCertificatesLoading(false);
              hydratedFromCache = true;
            }
          }
        }
      } catch {}
    }

    if (!hydratedFromCache) {
      setIsCertificatesLoading(true);
    }

    if (!certEmail && !certBtId && studentRegistrationIds.length === 0) {
      setIsCertificatesLoading(false);
      return;
    }

    const unsubCertificates = subscribeToStudentCertificates(
      certEmail,
      certBtId,
      (cloudCerts) => {
        if (!isCurrent) return;
        const hydrated = cloudCerts
          .filter((c) => c.id !== "preview-cert" && c.status === "PUBLISHED")
          .map((c) => {
            if (isCentralizedCertificate(c)) {
              return { ...c, clubLogoUrl: "" };
            }
            if (c.clubLogoUrl) return c;
            const logo = resolveCertificateClubLogoSync(c);
            return logo ? { ...c, clubLogoUrl: logo } : c;
          });
        setCertificates(hydrated);
        setIsCertificatesLoading(false);
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem("src_local_certificates_cache", JSON.stringify(hydrated.slice(0, 50)));
          } catch {}
        }
      },
      {
        registrationIds: studentRegistrationIds,
        soloRegistrationIds,
        displayName: certName,
        onSettled: () => {
          if (isCurrent) setIsCertificatesLoading(false);
        },
      }
    );

    return () => {
      isCurrent = false;
      unsubCertificates();
    };
  }, [user?.uid, user?.email, user?.btId, studentRegistrationIdsKey]);

  // Filtered SRC dispatches for this user
  const userSrcDispatches = useMemo(() => {
    if (!isVerifiedSrcMember) return [];
    const cleanBt = (user?.btId || "").trim().toUpperCase();
    return srcDispatches.filter((d) => {
      // Draft isolation invariant: drafts are never visible to students
      if (d.status === "draft" || d.isLive === false) return false;
      if (d.targetType === "all_members") return true;
      if (d.targetType === "single_member" && d.targetBtId && cleanBt) {
        return d.targetBtId.trim().toUpperCase() === cleanBt;
      }
      return false;
    });
  }, [srcDispatches, isVerifiedSrcMember, user?.btId]);

  // Dispatch responses matching this current user
  const userDispatchResponses = useMemo(() => {
    if (!user) return [];
    const uId = user.uid;
    const uEmail = (user.email || "").toLowerCase().trim();
    const uBt = (user.btId || "").toUpperCase().trim();
    const uName = (user.displayName || user.name || "").toLowerCase().trim();

    return dispatchResponses.filter((r) => {
      if (uId && r.userId === uId) return true;
      if (uEmail && (r.userEmail || "").toLowerCase().trim() === uEmail) return true;
      if (uBt && (r.btId || "").toUpperCase().trim() === uBt) return true;
      if (uName && (r.userName || "").toLowerCase().trim() === uName) return true;
      return false;
    });
  }, [dispatchResponses, user]);

  const directDispatchesCount = useMemo(() => {
    const cleanBt = (user?.btId || "").trim().toUpperCase();
    if (!cleanBt) return 0;
    return userSrcDispatches.filter(
      (d) => d.targetType === "single_member" && d.targetBtId?.trim().toUpperCase() === cleanBt
    ).length;
  }, [userSrcDispatches, user?.btId]);

  const formsCount = useMemo(() => {
    return userSrcDispatches.filter(
      (d) => d.category === "form" || (d.formFields && d.formFields.length > 0)
    ).length;
  }, [userSrcDispatches]);

  const filteredSrcDispatches = useMemo(() => {
    const cleanBt = (user?.btId || "").trim().toUpperCase();
    return userSrcDispatches.filter((d) => {
      if (srcFilter === "DIRECT") {
        return d.targetType === "single_member" && d.targetBtId?.trim().toUpperCase() === cleanBt;
      }
      if (srcFilter === "UPDATE") return d.category === "update" || d.category === "notice";
      if (srcFilter === "EVENT") return d.category === "event";
      if (srcFilter === "PAYMENT") return d.category === "payment_qr";
      if (srcFilter === "FORM") return d.category === "form" || (d.formFields && d.formFields.length > 0);
      return true;
    });
  }, [userSrcDispatches, srcFilter, user?.btId]);

  // Active Gatekeeper duties assigned to this user's BT ID
  const gatekeeperEvents = useMemo(() => {
    if (!user?.btId) return [];
    return events.filter((evt) => hasEventGateCheckInAccess(evt, user.btId, false));
  }, [events, user?.btId]);

  // Form answer mutation and submission
  const handleAnswerChange = (dispatchId: string, questionId: string, value: any) => {
    setFormAnswers((prev) => ({
      ...prev,
      [dispatchId]: {
        ...(prev[dispatchId] || {}),
        [questionId]: value,
      },
    }));
  };

  const handleFormNextSection = (dispatch: SrcDispatch) => {
    const sections = getFormSectionGroups(dispatch.formFields || []);
    const currentSectionId = activeFormSectionIds[dispatch.id] || sections[0]?.id || "section-1";
    const currentSection = sections.find((s) => s.id === currentSectionId) || sections[0];
    const answers = formAnswers[dispatch.id] || {};

    if (currentSection) {
      for (const field of currentSection.fields) {
        if (field.type === "note" || field.type === "section") continue;
        if (field.required) {
          const val = answers[field.id];
          if (
            val === undefined ||
            val === null ||
            val === "" ||
            (Array.isArray(val) && val.length === 0)
          ) {
            setFormFeedback((prev) => ({
              ...prev,
              [dispatch.id]: {
                type: "error",
                text: `Please answer required question: "${field.question}"`,
              },
            }));
            return;
          }
        }
      }
    }

    const history = formSectionHistories[dispatch.id] || [];
    const routeInfo = getActiveRouteInfo(sections, answers, currentSectionId, history);
    const target = routeInfo.nextTarget;
    if (target === "submit") {
      handleSubmitForm(dispatch);
    } else {
      setFormFeedback((prev) => {
        const next = { ...prev };
        delete next[dispatch.id];
        return next;
      });
      setFormSectionHistories((prev) => ({
        ...prev,
        [dispatch.id]: [...(prev[dispatch.id] || []), currentSection.id],
      }));
      setActiveFormSectionIds((prev) => ({
        ...prev,
        [dispatch.id]: target,
      }));
    }
  };

  const handleFormPrevSection = (dispatch: SrcDispatch) => {
    const history = formSectionHistories[dispatch.id] || [];
    if (history.length === 0) return;
    const prevSectionId = history[history.length - 1];
    setFormSectionHistories((prev) => ({
      ...prev,
      [dispatch.id]: history.slice(0, -1),
    }));
    setActiveFormSectionIds((prev) => ({
      ...prev,
      [dispatch.id]: prevSectionId,
    }));
    setFormFeedback((prev) => {
      const next = { ...prev };
      delete next[dispatch.id];
      return next;
    });
  };

  const handleSubmitForm = async (dispatch: SrcDispatch) => {
    if (!dispatch.formFields || dispatch.formFields.length === 0) return;
    const answers = formAnswers[dispatch.id] || {};
    const sections = getFormSectionGroups(dispatch.formFields || []);

    // Validate required questions along the traversed branching path
    if (sections.length > 1) {
      const visited = new Set<string>();
      let curSection: typeof sections[0] | undefined = sections[0];

      while (curSection && !visited.has(curSection.id)) {
        visited.add(curSection.id);
        for (const field of curSection.fields) {
          if (field.type === "note" || field.type === "section") continue;
          if (field.required) {
            const val = answers[field.id];
            if (
              val === undefined ||
              val === null ||
              val === "" ||
              (Array.isArray(val) && val.length === 0)
            ) {
              setActiveFormSectionIds((prev) => ({ ...prev, [dispatch.id]: curSection!.id }));
              setFormFeedback((prev) => ({
                ...prev,
                [dispatch.id]: {
                  type: "error",
                  text: `Please answer required question: "${field.question}"`,
                },
              }));
              return;
            }
          }
        }

        const nextTarget = getNextSectionTarget(curSection, sections, answers);
        if (nextTarget === "submit") break;
        curSection = sections.find((s) => s.id === nextTarget);
      }
    } else {
      for (const field of dispatch.formFields) {
        if (field.type === "note" || field.type === "section" || field.type === "whatsapp_link") continue;
        if (field.required) {
          const val = answers[field.id];
          if (
            val === undefined ||
            val === null ||
            val === "" ||
            (Array.isArray(val) && val.length === 0)
          ) {
            setFormFeedback((prev) => ({
              ...prev,
              [dispatch.id]: {
                type: "error",
                text: `Please answer required question: "${field.question}"`,
              },
            }));
            return;
          }
        }
      }
    }

    setSubmittingForms((prev) => ({ ...prev, [dispatch.id]: true }));
    try {
      const existing = userDispatchResponses.find((r) => r.dispatchId === dispatch.id);

      const history = formSectionHistories[dispatch.id] || [];
      const currentSectionId = activeFormSectionIds[dispatch.id] || sections[0]?.id || "section-1";
      const routeInfo = getActiveRouteInfo(sections, answers, currentSectionId, history);

      const sectionPath = routeInfo.visitedPath.length > 0
        ? routeInfo.visitedPath
        : (dispatch.formFields && dispatch.formFields.length > 0
            ? getVisitedSectionPath(getFormSectionGroups(dispatch.formFields), answers)
            : undefined);

      const prunedAnswers = pruneSkippedSectionAnswers(
        sections,
        sectionPath || [],
        answers
      );

      const record: SrcDispatchResponseRecord = {
        id: existing ? existing.id : `disp-resp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dispatchId: dispatch.id,
        dispatchTitle: dispatch.title,
        userId: user?.uid || `user-${Date.now()}`,
        userName: user?.displayName || user?.name || "Council Officer",
        userEmail: user?.email || "",
        btId: user?.btId?.toUpperCase() || "",
        department: user?.department || user?.facultyDepartment || "Engineering",
        year: user?.year || "Student",
        answers: Object.keys(prunedAnswers).length > 0 ? prunedAnswers : answers,
        sectionPath,
        submittedAt: existing ? existing.submittedAt : new Date().toISOString(),
        updatedAt: existing ? new Date().toISOString() : undefined,
        status: existing ? existing.status : (dispatch.requiresApproval ? "pending" : "approved"),
        adminNote: existing?.adminNote,
      };

      await saveStoredDispatchResponse(record);
      setDispatchResponses(getStoredDispatchResponses());
      setEditingFormIds((prev) => ({ ...prev, [dispatch.id]: false }));
      setActiveFormSectionIds((prev) => {
        const next = { ...prev };
        delete next[dispatch.id];
        return next;
      });
      setFormSectionHistories((prev) => {
        const next = { ...prev };
        delete next[dispatch.id];
        return next;
      });
      setFormFeedback((prev) => ({
        ...prev,
        [dispatch.id]: {
          type: "success",
          text: existing ? "Your response was updated successfully!" : "Form submitted successfully to the Council Secretariat!",
        },
      }));
      setTimeout(() => {
        setFormFeedback((prev) => {
          const next = { ...prev };
          delete next[dispatch.id];
          return next;
        });
      }, 5000);
    } catch (err) {
      console.error("Failed to submit dispatch form response:", err);
      setFormFeedback((prev) => ({
        ...prev,
        [dispatch.id]: {
          type: "error",
          text: "Failed to submit response. Please check your connection.",
        },
      }));
    } finally {
      setSubmittingForms((prev) => ({ ...prev, [dispatch.id]: false }));
    }
  };

  const handleStartEditResponse = (dispatch: SrcDispatch, existingResponse: SrcDispatchResponseRecord) => {
    setFormAnswers((prev) => ({
      ...prev,
      [dispatch.id]: { ...(existingResponse.answers || {}) },
    }));
    setEditingFormIds((prev) => ({ ...prev, [dispatch.id]: true }));
  };

  // Filtered Passes (pure client-side, zero Firestore reads)
  const filteredPasses = useMemo(() => {
    const q = passSearch.trim().toLowerCase();
    return registrations.filter((r) => {
      if (passFilter === "CHECKED_IN" && r.status !== "CHECKED_IN") return false;
      if (passFilter === "UPCOMING" && (r.status === "CHECKED_IN" || r.status === "CANCELLED")) return false;
      if (!q) return true;
      return (
        (r.eventName || "").toLowerCase().includes(q) ||
        (r.ticketCode || "").toLowerCase().includes(q) ||
        (r.registrationId || "").toLowerCase().includes(q)
      );
    });
  }, [registrations, passFilter, passSearch]);

  const upcomingPassesCount = useMemo(
    () => registrations.filter((r) => r.status !== "CHECKED_IN" && r.status !== "CANCELLED").length,
    [registrations]
  );
  const attendedPassesCount = useMemo(
    () => registrations.filter((r) => r.status === "CHECKED_IN").length,
    [registrations]
  );
  const nextUpcomingPass = useMemo(
    () => registrations.find((r) => r.status !== "CHECKED_IN" && r.status !== "CANCELLED") || null,
    [registrations]
  );

  // User details presentation
  const isFaculty = user?.userType === "FACULTY" || user?.role === "FACULTY";
  const isExternal = isExternalUser(user);
  const displayName = user?.displayName || user?.name || "Delegate";
  const firstName = displayName.split(" ")[0] || "Delegate";
  const displayBtId = user?.btId?.toUpperCase() || (isFaculty ? user?.employeeId || "STAFF" : isExternal ? "EXTERNAL" : "BT ID PENDING");
  const displayDepartment = user?.department || user?.facultyDepartment || (isExternal ? user?.collegeName || "Inter-College" : "Department Pending");
  const displayYear = user?.year || (isFaculty ? "Faculty Staff" : "Student");
  const isJdcoemStudent = Boolean(
    user &&
    !user.isDeleted &&
    user.status !== "deleted" &&
    !isExternal &&
    user.userType !== "EXTERNAL_STUDENT" &&
    !isFaculty &&
    !user.employeeId
  );
  const btIdValidation = isJdcoemStudent 
    ? validateStudentBtId(user?.btId, user?.department)
    : { isFlagged: false, reason: "", expectedExample: "" };

  // Dynamic time greeting
  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }, []);

  // -------------------------------------------------------------
  // RENDER: Auth Hydrating Skeleton (prevents unauthenticated flash)
  // -------------------------------------------------------------
  if (authLoading && !user) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] pb-24 overflow-x-clip">
        <div className="bg-gradient-to-br from-[#0B132B] via-[#0F172A] to-[#17458F] pt-6 sm:pt-10 pb-14 px-4 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-4 animate-pulse">
            <div className="h-6 w-36 rounded-full bg-white/10" />
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white/10 shrink-0" />
              <div className="space-y-2 flex-1 max-w-md">
                <div className="h-4 w-28 rounded bg-white/10" />
                <div className="h-8 w-64 rounded-lg bg-white/15" />
                <div className="h-4 w-48 rounded bg-white/10" />
              </div>
            </div>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-7 space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 rounded-2xl bg-white border border-slate-200/80 shadow-xs p-4 animate-pulse space-y-3">
                <div className="h-3 w-20 rounded bg-slate-200" />
                <div className="h-7 w-12 rounded bg-slate-200" />
              </div>
            ))}
          </div>
          <SectionCardSkeleton variant="row" count={3} />
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // RENDER: Unauthenticated State
  // -------------------------------------------------------------
  if (!user) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-md w-full rounded-3xl bg-gradient-to-b from-[#0F172A] via-[#162544] to-[#0B132B] text-white p-8 sm:p-10 shadow-2xl border border-slate-700/60 relative overflow-hidden text-center space-y-6">
          <div className="absolute -top-24 -right-24 w-60 h-60 bg-[#E78023]/25 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 w-60 h-60 bg-[#17458F]/40 rounded-full blur-3xl pointer-events-none" />

          <div className="relative mx-auto w-20 h-20 rounded-3xl bg-white/10 backdrop-blur-md border border-white/20 flex items-center justify-center shadow-xl">
            <Ticket className="w-10 h-10 text-[#E78023]" />
          </div>

          <div className="space-y-2">
            <span className="text-[10px] font-extrabold tracking-widest uppercase px-3 py-1 rounded-full bg-white/10 text-amber-300 border border-white/15">
              Portal Access Required
            </span>
            <h1 className="font-heading font-extrabold text-2xl text-white tracking-tight uppercase">
              Student Delegate Portal
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed font-sans">
              Sign in with your verified JDCOEM college account or registered visitor credentials to access your live event passes, hub submissions, and council accreditation.
            </p>
          </div>

          <div className="space-y-3 pt-2">
            <Button
              onClick={openAuthModal}
              variant="primary"
              size="lg"
              className="w-full justify-center gap-2 font-bold shadow-lg shadow-[#E78023]/30 cursor-pointer"
            >
              <User className="w-4 h-4" />
              <span>Sign In to Dashboard</span>
            </Button>

            <Link
              href="/events"
              className="w-full flex items-center justify-center gap-2 py-3 px-5 rounded-2xl bg-white/5 hover:bg-white/10 text-slate-200 text-xs font-semibold transition-all border border-white/10"
            >
              <span>Explore Public Events</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // RENDER: Authenticated Dashboard (Dedicated Mobile App Shell + Desktop/Tablet Workspace)
  // -------------------------------------------------------------
  return (
    <div className="min-h-screen bg-[#F2F4F7] md:bg-[#F8FAFC] pb-12 md:pb-16 font-sans antialiased overflow-x-clip">

      {/* ============================================================= */}
      {/* MOBILE-ONLY SWIGGY-INSPIRED ACCOUNT & WALLET HOME (<768px)    */}
      {/* ============================================================= */}
      {mobileView === "home" ? (
        <div className="md:hidden space-y-3.5 pb-8">
          {/* 1. Rounded-Bottom Colored Profile Header */}
          <header className="relative bg-gradient-to-br from-[#0B132B] via-[#132247] to-[#17458F] text-white rounded-b-[28px] px-4 pt-4 pb-6 shadow-md overflow-hidden">
            <div className="absolute -right-10 -bottom-10 w-44 h-44 rounded-full bg-white/5 pointer-events-none" />
            <div className="relative z-10 space-y-4">
              {/* Top Bar: Home Back + Help Pill + Edit */}
              <div className="flex items-center justify-between gap-2">
                <Link
                  href="/"
                  aria-label="Back to website home"
                  className="min-w-[44px] min-h-[44px] -ml-2 rounded-full inline-flex items-center justify-center text-white/90 hover:bg-white/10"
                >
                  <ChevronLeft className="w-6 h-6" />
                </Link>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openMobileSection("tickets")}
                    className="min-h-[38px] px-3.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LifeBuoy className="w-3.5 h-3.5" />
                    <span>Help</span>
                  </button>
                  <button
                    type="button"
                    onClick={openProfileModal}
                    aria-label="Edit profile"
                    className="min-w-[40px] min-h-[40px] rounded-full bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Clean Identity Block */}
              <div className="space-y-1 px-1">
                <h1 className="font-heading font-black text-2xl text-white tracking-tight truncate">
                  {displayName}
                </h1>
                <p className="text-xs text-slate-200/90 font-medium truncate">
                  {displayDepartment} • {displayYear}
                </p>
                {user.email && (
                  <p className="text-xs text-slate-300/80 truncate">
                    {user.email}
                  </p>
                )}
              </div>
            </div>
          </header>

          <div className="px-4 space-y-3.5">
            {/* 2. Flagged BT ID Alert (if any) */}
            {btIdValidation.isFlagged && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>BT ID Format Flagged</span>
                  </p>
                  <p className="text-[11px] text-amber-800 truncate">
                    Expected: <span className="font-mono font-bold">{btIdValidation.expectedExample || "BT210036CS"}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openProfileModal}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#E78023] text-white text-xs font-bold shrink-0 cursor-pointer"
                >
                  Fix
                </button>
              </div>
            )}

            {/* 3. Primary Accreditation Card (White Card with ACTIVE Pill) */}
            <button
              type="button"
              onClick={() => openMobileSection("accreditation")}
              className="w-full text-left rounded-2xl bg-white border border-slate-200/80 p-4 shadow-2xs flex items-center justify-between gap-3 active:scale-[0.99] transition-transform cursor-pointer"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-heading font-black text-sm text-[#17458F] uppercase tracking-tight">
                    {isVerifiedSrcMember ? "SRC Council" : "SRC Delegate"}
                  </span>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-600 text-white">
                    ACTIVE
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-900 truncate">
                  {isVerifiedSrcMember
                    ? formatDesignationBadge(srcVerification.designationBadge || user.designationBadge || "Council Officer")
                    : `${attendedPassesCount} Events Attended • ${certificates.length} Certificates`}
                </p>
                <p className="text-[11px] text-slate-500">
                  Tap to open Digital ID & Gate QR
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            {/* 4. Dark Spotlight Banner (Next Gate Pass OR Gatekeeper Duty OR Explore) */}
            {nextUpcomingPass ? (
              <button
                type="button"
                onClick={() => setSelectedTicket(nextUpcomingPass)}
                className="w-full rounded-2xl bg-[#1A1025] text-white px-4 py-3.5 flex items-center justify-between gap-3 shadow-sm active:scale-[0.99] transition-transform cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="px-2 py-1 rounded-lg bg-[#E78023] text-white text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                    PASS
                  </span>
                  <span className="text-xs font-semibold text-white truncate">
                    Open QR Pass: {nextUpcomingPass.eventName}
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
              </button>
            ) : gatekeeperEvents.length > 0 ? (
              <Link
                href="/verify"
                className="w-full rounded-2xl bg-[#0F2A22] text-white px-4 py-3.5 flex items-center justify-between gap-3 shadow-sm"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="px-2 py-1 rounded-lg bg-emerald-500 text-slate-950 text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                    GATE
                  </span>
                  <span className="text-xs font-semibold text-white truncate">
                    Gatekeeper Duty ({gatekeeperEvents.length}) • Launch Scanner
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-emerald-300 shrink-0" />
              </Link>
            ) : (
              <Link
                href="/events"
                className="w-full rounded-2xl bg-[#17458F] text-white px-4 py-3.5 flex items-center justify-between gap-3 shadow-sm"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="px-2 py-1 rounded-lg bg-white/15 text-amber-300 text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                    NEW
                  </span>
                  <span className="text-xs font-semibold text-white truncate">
                    Explore upcoming campus fests & workshops
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-200 shrink-0" />
              </Link>
            )}

            {/* 5. 4-Tile Quick Action Grid */}
            <div className="grid grid-cols-4 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => openMobileSection("passes")}
                className="rounded-2xl bg-white border border-slate-200/80 p-3 flex flex-col items-start justify-between gap-2.5 min-h-[88px] shadow-2xs active:scale-[0.97] transition-transform cursor-pointer text-left"
              >
                <Ticket className="w-5 h-5 text-slate-800" />
                <span className="text-[11px] font-semibold text-slate-700 leading-tight">
                  Event<br />Passes
                </span>
              </button>

              <button
                type="button"
                onClick={() => openMobileSection("certificates")}
                className="rounded-2xl bg-white border border-slate-200/80 p-3 flex flex-col items-start justify-between gap-2.5 min-h-[88px] shadow-2xs active:scale-[0.97] transition-transform cursor-pointer text-left"
              >
                <Award className="w-5 h-5 text-slate-800" />
                <span className="text-[11px] font-semibold text-slate-700 leading-tight">
                  My<br />Certs
                </span>
              </button>

              <button
                type="button"
                onClick={() => openMobileSection("hub")}
                className="rounded-2xl bg-white border border-slate-200/80 p-3 flex flex-col items-start justify-between gap-2.5 min-h-[88px] shadow-2xs active:scale-[0.97] transition-transform cursor-pointer text-left"
              >
                <FileText className="w-5 h-5 text-slate-800" />
                <span className="text-[11px] font-semibold text-slate-700 leading-tight">
                  Hub<br />Activity
                </span>
              </button>

              <button
                type="button"
                onClick={() => openMobileSection("tickets")}
                className="rounded-2xl bg-white border border-slate-200/80 p-3 flex flex-col items-start justify-between gap-2.5 min-h-[88px] shadow-2xs active:scale-[0.97] transition-transform cursor-pointer text-left"
              >
                <LifeBuoy className="w-5 h-5 text-slate-800" />
                <span className="text-[11px] font-semibold text-slate-700 leading-tight">
                  Query<br />Tickets
                </span>
              </button>
            </div>

            {/* 6. Grouped Vertical Menu List */}
            <div className="rounded-2xl bg-white border border-slate-200/80 shadow-2xs divide-y divide-slate-100 overflow-hidden">
              {isVerifiedSrcMember && (
                <button
                  type="button"
                  onClick={() => openMobileSection("src_portal")}
                  className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <Award className="w-5 h-5 text-[#E78023] shrink-0" />
                    <span className="text-sm font-semibold text-slate-800 truncate">SRC Council Operations</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                      {userSrcDispatches.length}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => openMobileSection("passes")}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <Ticket className="w-5 h-5 text-slate-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-800 truncate">My Event Passes</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-bold text-slate-400">{registrations.length}</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => openMobileSection("certificates")}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <Award className="w-5 h-5 text-slate-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-800 truncate">Official E-Certificates</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-bold text-slate-400">{certificates.length}</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => openMobileSection("hub")}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <FileText className="w-5 h-5 text-slate-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-800 truncate">Engagement Hub Submissions</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-bold text-slate-400">{hubResponses.length}</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => openMobileSection("tickets")}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <LifeBuoy className="w-5 h-5 text-slate-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-800 truncate">Support Tickets & Query Status</span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => openMobileSection("accreditation")}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <ShieldCheck className="w-5 h-5 text-slate-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-800 truncate">Digital ID & Gate QR</span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              {isUserAdmin && (
                <Link
                  href="/admin"
                  className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <ShieldCheck className="w-5 h-5 text-[#E78023] shrink-0" />
                    <span className="text-sm font-semibold text-slate-800 truncate">SRC Admin Console</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </Link>
              )}

              {gatekeeperEvents.length > 0 && (
                <Link
                  href="/verify"
                  className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <QrCode className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span className="text-sm font-semibold text-slate-800 truncate">Gate Check-In Scanner</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </Link>
              )}

              <button
                type="button"
                onClick={openProfileModal}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <User className="w-5 h-5 text-slate-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-800 truncate">Edit Profile & BT ID</span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => logout()}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-rose-50 active:bg-rose-100 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <LogOut className="w-5 h-5 text-rose-600 shrink-0" />
                  <span className="text-sm font-semibold text-rose-600 truncate">Sign Out</span>
                </div>
                <ChevronRight className="w-4 h-4 text-rose-400 shrink-0" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* MOBILE SUB-VIEW TOP BAR (<768px when inside a specific section) */
        <div className="md:hidden sticky top-16 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setMobileView("home")}
            className="min-h-[44px] px-2.5 rounded-xl hover:bg-slate-100 text-slate-800 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <span className="font-heading font-extrabold text-xs uppercase tracking-wider text-slate-900 truncate">
            {activeDashboardTab === "passes"
              ? "Event Passes"
              : activeDashboardTab === "certificates"
              ? "My Certificates"
              : activeDashboardTab === "hub"
              ? "Hub Activity"
              : activeDashboardTab === "tickets"
              ? "Query Tickets"
              : activeDashboardTab === "src_portal"
              ? "SRC Operations"
              : "Digital ID Badge"}
          </span>
          <button
            type="button"
            onClick={() => openMobileSection("tickets")}
            className="min-h-[44px] px-2.5 rounded-xl text-[#17458F] font-bold text-xs inline-flex items-center gap-1 cursor-pointer"
          >
            <LifeBuoy className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ============================================================= */}
      {/* DESKTOP & TABLET EXECUTIVE HEADER (>=768px)                   */}
      {/* ============================================================= */}
      <section className="hidden md:block relative bg-gradient-to-br from-[#0B132B] via-[#0F172A] to-[#17458F] text-white pt-8 pb-16 px-6 lg:px-8 border-b border-slate-800 overflow-hidden">
        <div className="absolute top-0 right-0 -mt-20 -mr-20 w-96 h-96 bg-[#E78023]/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 left-1/3 -mb-24 w-80 h-80 bg-[#17458F]/40 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-7xl mx-auto relative z-10 space-y-5">
          {/* Status & Role Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {isVerifiedSrcMember ? (
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-gradient-to-r from-amber-500/20 to-orange-500/20 text-amber-300 border border-amber-400/40 flex items-center gap-1.5 shadow-xs">
                  <Award className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    {srcVerification.designationBadge 
                      ? formatDesignationBadge(srcVerification.designationBadge) 
                      : user.designationBadge 
                      ? formatDesignationBadge(user.designationBadge) 
                      : "COUNCIL OFFICER"}
                  </span>
                </span>
              ) : (
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-blue-500/20 text-blue-300 border border-blue-400/30 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-300" />
                  <span>{isFaculty ? "ACADEMIC STAFF" : isExternal ? "VISITING DELEGATE" : "JDCOEM STUDENT"}</span>
                </span>
              )}

              {gatekeeperEvents.length > 0 && (
                <Link
                  href="/verify"
                  className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 flex items-center gap-1.5 hover:bg-emerald-500/30 transition-colors shadow-xs"
                >
                  <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span>GATEKEEPER ({gatekeeperEvents.length})</span>
                </Link>
              )}
            </div>

            <SyncingPill
              isSyncing={isInitialLoading || isCertificatesLoading || (activeDashboardTab === "hub" && isHubLoading)}
              label="Syncing profile"
            />
          </div>

          {/* Main Identity Row (Clean Typography, No Avatar Box / BT Pill) */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-1.5 min-w-0 max-w-2xl">
              <p className="text-xs font-semibold text-slate-300 tracking-wider uppercase">
                {greeting},
              </p>
              <h1 className="font-heading font-black text-3xl lg:text-4xl text-white tracking-tight uppercase leading-tight truncate">
                {displayName}
              </h1>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 pt-0.5">
                {btIdValidation.isFlagged && (
                  <>
                    <button
                      type="button"
                      onClick={openProfileModal}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-300 text-[10px] font-bold tracking-wide transition-colors cursor-pointer"
                      title="Your BT ID has formatting discrepancies. Click to update."
                    >
                      <AlertTriangle className="w-3 h-3 text-amber-400 animate-pulse" />
                      <span>FLAGGED</span>
                    </button>
                    <span className="text-slate-600">•</span>
                  </>
                )}

                <span className="font-medium text-slate-200">{displayDepartment}</span>
                <span className="text-slate-600">•</span>
                <span className="text-slate-300">{displayYear}</span>
              </div>
            </div>

            {/* Quick Actions Toolbar (44px+ touch targets on mobile) */}
            <div className="flex flex-wrap items-center gap-2 pt-1 lg:pt-0 shrink-0">
              {isUserAdmin && (
                <Link
                  href="/admin"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-md shadow-amber-400/25 transition-all cursor-pointer font-sans"
                >
                  <ShieldCheck className="w-4 h-4 text-slate-950" />
                  <span>Admin Console</span>
                </Link>
              )}

              {gatekeeperEvents.length > 0 && !isUserAdmin && (
                <Link
                  href="/verify"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-950/20 transition-all cursor-pointer font-sans"
                >
                  <QrCode className="w-4 h-4 text-emerald-200" />
                  <span>Gate Scanner</span>
                </Link>
              )}

              <Button
                onClick={openProfileModal}
                variant="outline"
                size="sm"
                className="min-h-[44px] sm:min-h-[38px] bg-white/10 hover:bg-white/20 text-white border-white/20 font-bold text-xs px-4 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 mr-1.5" />
                <span>Edit Profile</span>
              </Button>

              <Button
                onClick={() => logout()}
                variant="ghost"
                size="sm"
                className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] text-slate-300 hover:text-white hover:bg-white/10 font-bold text-xs px-3 cursor-pointer"
                title="Sign out of student account"
                aria-label="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Flagged BT ID Institutional Alert Callout */}
          {btIdValidation.isFlagged && (
            <div className="rounded-2xl bg-amber-500/15 border border-amber-400/40 p-4 sm:p-5 backdrop-blur-md text-white shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2">
              <div className="flex items-start gap-3.5">
                <div className="h-10 w-10 rounded-2xl bg-amber-500/20 border border-amber-400/50 text-amber-400 flex items-center justify-center shrink-0 mt-0.5 shadow-inner">
                  <AlertTriangle className="w-5 h-5 text-amber-400 animate-pulse" />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-heading font-extrabold text-sm sm:text-base tracking-tight text-white uppercase">
                      Action Required: College BT ID Flagged
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-300 text-[10px] font-extrabold uppercase tracking-wider">
                      Format Discrepancy
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-200 font-medium leading-relaxed">
                    {btIdValidation.reason}. Expected format for your branch:{" "}
                    <strong className="font-mono text-emerald-300 font-bold underline decoration-emerald-400/50">
                      {btIdValidation.expectedExample || "e.g. BT210036CS"}
                    </strong>
                  </p>
                  <p className="text-[11px] text-slate-300 flex items-center gap-1.5 pt-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Your event registrations, passes, and campus check-ins remain fully valid and active.</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 w-full md:w-auto pt-1 md:pt-0">
                <button
                  type="button"
                  onClick={openProfileModal}
                  className="w-full md:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#E78023] to-[#D26E17] hover:from-[#d26e17] hover:to-[#be6113] active:scale-[0.98] text-white text-xs font-bold uppercase tracking-wider shadow-lg shadow-[#E78023]/30 transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Fix BT ID in Profile</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 2. DESKTOP & TABLET CAMPUS WALLET SUMMARY STRIP (>=768px) */}
      <section className="hidden md:block max-w-7xl mx-auto px-6 lg:px-8 -mt-7 relative z-20">
        <div className="rounded-2xl bg-white border border-slate-200/90 shadow-md p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
          {/* Compact Inline Wallet Counters */}
          <div className="grid grid-cols-4 gap-1 sm:gap-2 flex-1">
            <button
              type="button"
              onClick={() => {
                setActiveDashboardTab("passes");
                setPassFilter("UPCOMING");
              }}
              className="text-left px-2.5 sm:px-3.5 py-2 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#17458F]"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Upcoming
              </span>
              <span className="font-heading font-black text-lg sm:text-xl text-[#E78023]">
                <MetricValueLoader
                  isLoading={isInitialLoading}
                  value={upcomingPassesCount}
                  hasCachedValue={registrations.length > 0 || !isInitialLoading}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveDashboardTab("passes");
                setPassFilter("CHECKED_IN");
              }}
              className="text-left px-2.5 sm:px-3.5 py-2 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#17458F]"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Attended
              </span>
              <span className="font-heading font-black text-lg sm:text-xl text-emerald-700">
                <MetricValueLoader
                  isLoading={isInitialLoading}
                  value={attendedPassesCount}
                  hasCachedValue={registrations.length > 0 || !isInitialLoading}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveDashboardTab("certificates")}
              className="text-left px-2.5 sm:px-3.5 py-2 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#17458F]"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Certs
              </span>
              <span className="font-heading font-black text-lg sm:text-xl text-amber-600">
                <MetricValueLoader
                  isLoading={isCertificatesLoading}
                  value={certificates.length}
                  hasCachedValue={certificates.length > 0 || !isCertificatesLoading}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveDashboardTab("hub")}
              className="text-left px-2.5 sm:px-3.5 py-2 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#17458F]"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Hub
              </span>
              <span className="font-heading font-black text-lg sm:text-xl text-[#17458F]">
                <MetricValueLoader
                  isLoading={isHubLoading}
                  value={hubResponses.length}
                  hasCachedValue={hubResponses.length > 0 || !isHubLoading}
                />
              </span>
            </button>
          </div>

          {/* 1-Tap Next Gate Pass Spotlight */}
          {nextUpcomingPass ? (
            <button
              type="button"
              onClick={() => setSelectedTicket(nextUpcomingPass)}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#17458F] hover:bg-[#123670] text-white flex items-center justify-between md:justify-center gap-3 shadow-sm transition-all cursor-pointer shrink-0 group focus-visible:outline-2 focus-visible:outline-[#E78023]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <QrCode className="w-4 h-4 text-[#E78023] shrink-0" />
                <div className="text-left min-w-0">
                  <span className="block text-[9px] font-bold uppercase tracking-widest text-blue-200 leading-none">
                    Next Gate Pass
                  </span>
                  <span className="block text-xs font-extrabold truncate max-w-[180px] sm:max-w-[220px]">
                    {nextUpcomingPass.eventName}
                  </span>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-amber-300 group-hover:translate-x-0.5 transition-transform shrink-0" />
            </button>
          ) : (
            <Link
              href="/events"
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center justify-center gap-2 text-xs font-bold transition-colors shrink-0"
            >
              <Sparkles className="w-4 h-4 text-[#E78023]" />
              <span>Explore Events</span>
            </Link>
          )}
        </div>
      </section>

      {/* 3. MAIN DASHBOARD WORKSPACE (Desktop Persistent Rail + Main Stage; Mobile Sub-View Only) */}
      <main className={cn(
        "max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 md:pt-6 space-y-6",
        mobileView === "home" ? "hidden md:block" : "block"
      )}>
        
        {/* Assigned Gatekeeper Clearance Widget */}
        {gatekeeperEvents.length > 0 && (
          <div className="rounded-3xl bg-gradient-to-r from-emerald-950 via-slate-900 to-[#17458F] text-white p-5 sm:p-6 border border-emerald-500/30 shadow-lg relative overflow-hidden animate-in fade-in">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                    <UserCheck className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-300">
                    Assigned Gatekeeper Duty
                  </span>
                </div>
                <h2 className="font-heading font-extrabold text-base sm:text-lg text-white">
                  You have check-in clearance for {gatekeeperEvents.length} {gatekeeperEvents.length === 1 ? "event" : "events"}
                </h2>
                <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                  Your student account ({user?.btId?.toUpperCase()}) is authorized to authenticate delegate passes and mark gate attendance. Clearance automatically expires 1 day after event completion.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {gatekeeperEvents.map((evt) => {
                    const status = getGateCheckInAccessStatus(evt, user?.btId, false);
                    return (
                      <span key={evt.id} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 text-slate-200 text-xs font-medium border border-white/10">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                        <span className="font-bold text-white truncate max-w-[200px]">{evt.name}</span>
                        {status.expiresAt && (
                          <span className="text-slate-400 text-[11px]">
                            • until {status.expiresAt.toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
              <Link
                href="/verify"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs uppercase tracking-wider transition-all shadow-md shrink-0 self-start sm:self-center"
              >
                <QrCode className="w-4 h-4" />
                <span>Launch Gate Scanner</span>
              </Link>
            </div>
          </div>
        )}

        {/* DESKTOP PERSISTENT LEFT RAIL + MAIN STAGE */}
        <div className="lg:flex lg:items-start lg:gap-7">
          {/* Desktop Left Workspace Navigation Rail */}
          <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-24 space-y-4">
            <nav aria-label="Student workspace sections" className="rounded-2xl bg-white border border-slate-200/90 p-2 shadow-xs space-y-1">
              {isVerifiedSrcMember && (
                <button
                  type="button"
                  onClick={() => setActiveDashboardTab("src_portal")}
                  className={cn(
                    "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer",
                    activeDashboardTab === "src_portal"
                      ? "bg-[#E78023] text-white shadow-xs"
                      : "text-amber-900 bg-amber-50/70 hover:bg-amber-100/80"
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <Award className="w-4 h-4 shrink-0" />
                    <span>SRC Operations</span>
                  </span>
                  <span className={cn(
                    "text-[10px] px-2 py-0.5 rounded-full font-extrabold",
                    activeDashboardTab === "src_portal" ? "bg-white/20 text-white" : "bg-amber-200/80 text-amber-950"
                  )}>
                    {directDispatchesCount > 0 ? `${directDispatchesCount} Direct` : userSrcDispatches.length}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveDashboardTab("passes")}
                className={cn(
                  "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer",
                  activeDashboardTab === "passes"
                    ? "bg-[#17458F] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Ticket className="w-4 h-4 shrink-0" />
                  <span>Event Passes</span>
                </span>
                <span className={cn(
                  "text-[10px] px-2 py-0.5 rounded-full font-bold",
                  activeDashboardTab === "passes" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                )}>
                  {registrations.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDashboardTab("certificates")}
                className={cn(
                  "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer",
                  activeDashboardTab === "certificates"
                    ? "bg-[#17458F] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Award className="w-4 h-4 shrink-0" />
                  <span>My Certificates</span>
                </span>
                <span className={cn(
                  "text-[10px] px-2 py-0.5 rounded-full font-bold",
                  activeDashboardTab === "certificates" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"
                )}>
                  {certificates.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDashboardTab("hub")}
                className={cn(
                  "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer",
                  activeDashboardTab === "hub"
                    ? "bg-[#17458F] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <FileText className="w-4 h-4 shrink-0" />
                  <span>Hub Activity</span>
                </span>
                <span className={cn(
                  "text-[10px] px-2 py-0.5 rounded-full font-bold",
                  activeDashboardTab === "hub" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                )}>
                  {hubResponses.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDashboardTab("tickets")}
                className={cn(
                  "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer",
                  activeDashboardTab === "tickets"
                    ? "bg-[#17458F] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <LifeBuoy className="w-4 h-4 shrink-0" />
                  <span>Query Tickets</span>
                </span>
                {studentTickets.length > 0 && (
                  <span className={cn(
                    "text-[10px] px-2 py-0.5 rounded-full font-bold",
                    activeDashboardTab === "tickets" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                  )}>
                    {studentTickets.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveDashboardTab("accreditation")}
                className={cn(
                  "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer",
                  activeDashboardTab === "accreditation"
                    ? "bg-[#17458F] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Digital ID Badge</span>
                </span>
              </button>
            </nav>

            {/* Quick Campus Links */}
            <div className="rounded-2xl bg-white border border-slate-200/90 p-3.5 shadow-xs space-y-2">
              <p className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 px-1">
                Quick Shortcuts
              </p>
              <Link
                href="/events"
                className="flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <span>Browse Events</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </Link>
              <Link
                href="/hub"
                className="flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <span>Engagement Hub</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </Link>
              <Link
                href="/verify"
                className="flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <span>Verify Credential</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </Link>
            </div>
          </aside>

          <div className="flex-1 min-w-0 space-y-6">
        {/* Tablet-Only Navigation Switcher Tabs (Mobile uses Bottom Dock; Desktop uses Left Rail) */}
        <div className="relative hidden md:block lg:hidden">
          <div className="flex items-center justify-between bg-white border border-slate-200/80 rounded-2xl p-1.5 sm:p-2 shadow-xs gap-3 overflow-x-auto no-scrollbar pr-8 sm:pr-2">
            <div className="flex items-center gap-1.5 sm:gap-2">
            
            {/* Tab 1: EXCLUSIVE SRC MEMBER PORTAL (ONLY FOR VERIFIED SRC MEMBERS - FIRST POSITION) */}
            {isVerifiedSrcMember && (
              <button
                type="button"
                onClick={() => setActiveDashboardTab("src_portal")}
                className={`min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                  activeDashboardTab === "src_portal"
                    ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-orange-500/25"
                    : "bg-gradient-to-r from-amber-50 to-orange-50 text-amber-900 hover:brightness-95 border border-amber-300/80"
                }`}
              >
                <Award className="w-4 h-4 text-amber-300" />
                <span>SRC Operations</span>
                {directDispatchesCount > 0 ? (
                  <span className="bg-rose-500 text-white text-[10px] font-extrabold px-1.5 py-0.2 rounded-full animate-pulse">
                    {directDispatchesCount} Direct
                  </span>
                ) : (
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    activeDashboardTab === "src_portal" ? "bg-white/20 text-white" : "bg-amber-200/70 text-amber-900 font-bold"
                  }`}>
                    {userSrcDispatches.length}
                  </span>
                )}
              </button>
            )}

            {/* Tab 2: Event Passes ("Event Passes" on PC, "Passes" on Mobile) */}
            <button
              type="button"
              onClick={() => setActiveDashboardTab("passes")}
              className={`min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                activeDashboardTab === "passes"
                  ? "bg-[#17458F] text-white shadow-sm"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Ticket className="w-4 h-4" />
              <span className="hidden sm:inline">Event Passes</span>
              <span className="sm:hidden">Passes</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                activeDashboardTab === "passes" ? "bg-white/20 text-white" : "bg-white text-slate-700 font-bold border border-slate-200"
              }`}>
                {registrations.length}
              </span>
            </button>

            {/* Tab 3: Official Certificates ("My Certificates" on PC, "Certs" on Mobile) */}
            <button
              type="button"
              onClick={() => setActiveDashboardTab("certificates")}
              className={`min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                activeDashboardTab === "certificates"
                  ? "bg-[#17458F] text-white shadow-sm"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Award className="w-4 h-4 text-amber-500" />
              <span className="hidden sm:inline">My Certificates</span>
              <span className="sm:hidden">Certs</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                activeDashboardTab === "certificates" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800 font-bold"
              }`}>
                {isCertificatesLoading && certificates.length === 0 ? (
                  <Loader2 className="w-3 h-3 animate-spin inline-block" />
                ) : (
                  certificates.length
                )}
              </span>
            </button>

            {/* Tab 4: Hub Activity ("Hub Activity" on PC, "Hub" on Mobile) */}
            <button
              type="button"
              onClick={() => setActiveDashboardTab("hub")}
              className={`min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                activeDashboardTab === "hub"
                  ? "bg-[#17458F] text-white shadow-sm"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              <FileText className="w-4 h-4" />
              <span className="hidden sm:inline">Hub Activity</span>
              <span className="sm:hidden">Hub</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                activeDashboardTab === "hub" ? "bg-white/20 text-white" : "bg-white text-slate-700 font-bold border border-slate-200"
              }`}>
                {hubResponses.length}
              </span>
            </button>

            {/* Tab 5: Support Tickets & Query Status */}
            <button
              type="button"
              onClick={() => setActiveDashboardTab("tickets")}
              className={`min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                activeDashboardTab === "tickets"
                  ? "bg-[#17458F] text-white shadow-sm"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              <LifeBuoy className="w-4 h-4" />
              <span>Tickets</span>
              {studentTickets.length > 0 && (
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeDashboardTab === "tickets" ? "bg-white/20 text-white" : "bg-white text-slate-700 font-bold border border-slate-200"
                }`}>
                  {studentTickets.length}
                </span>
              )}
            </button>

            {/* Tab 5: Mobile/Tablet-only Accreditation Card Tab */}
            <button
              type="button"
              onClick={() => setActiveDashboardTab("accreditation")}
              className={`lg:hidden min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                activeDashboardTab === "accreditation"
                  ? "bg-[#17458F] text-white shadow-sm"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span className="hidden sm:inline">Digital Accreditation</span>
              <span className="sm:hidden">Badge</span>
            </button>
          </div>

          <div className="text-xs font-semibold text-slate-400 hidden md:block pr-2">
            {activeDashboardTab === "src_portal" 
              ? "Verified Council Session" 
              : `${registrations.length + hubResponses.length} Active Records`}
          </div>
          </div>
          <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white via-white/80 to-transparent rounded-r-2xl sm:hidden" />
        </div>

        {/* ------------------------------------------------------------- */}
        {/* TAB 3: THE EXCLUSIVE SRC COUNCIL MEMBER EXECUTIVE SUITE */}
        {/* ------------------------------------------------------------- */}
        {activeDashboardTab === "src_portal" && isVerifiedSrcMember && (
          <div className="space-y-6">
            
            {/* VIP Council Header Banner */}
            <div className="rounded-3xl bg-gradient-to-br from-[#0B132B] via-[#111C35] to-[#0A1024] text-white p-6 sm:p-8 relative overflow-hidden shadow-xl border border-amber-500/30">
              <div className="absolute top-0 right-0 -mt-16 -mr-16 w-72 h-72 bg-amber-500/15 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute bottom-0 left-1/4 -mb-16 w-72 h-72 bg-[#17458F]/40 rounded-full blur-3xl pointer-events-none" />

              <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-extrabold uppercase tracking-widest">
                    <Award className="w-3.5 h-3.5 text-amber-400" />
                    <span>VERIFIED SRC COUNCIL MEMBER • {srcVerification.level || "Central Governance"}</span>
                  </div>

                  <h2 className="font-heading font-black text-2xl sm:text-3xl text-white tracking-tight uppercase">
                    SRC Central Dispatch & Council Headquarters
                  </h2>

                  <p className="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
                    Welcome to the private operational desk for Student Representative Council officers. Receive synchronized administrative directives, conclave schedules, and official payment reconciliations for council kits and dues.
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 text-center shrink-0 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                    Your Council Clearance
                  </span>
                  <p className="font-heading font-extrabold text-base text-amber-300">
                    {srcVerification.designationBadge || user.designationBadge || "Council Officer"}
                  </p>
                  <p className="text-[11px] font-mono text-slate-300">
                    BT ID: {displayBtId}
                  </p>
                </div>
              </div>
            </div>

            {/* Sub-Filters for SRC Portal */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSrcFilter("ALL")}
                  className={`px-3 py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer ${
                    srcFilter === "ALL"
                      ? "bg-[#17458F] text-white shadow-xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  All Dispatches ({userSrcDispatches.length})
                </button>

                {directDispatchesCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSrcFilter("DIRECT")}
                    className={`px-3 py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 ${
                      srcFilter === "DIRECT"
                        ? "bg-[#E78023] text-white shadow-xs"
                        : "bg-amber-100 text-amber-900 hover:bg-amber-200 border border-amber-300"
                    }`}
                  >
                    <Target className="w-3 h-3" />
                    <span>Direct to Me ({directDispatchesCount})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSrcFilter("UPDATE")}
                  className={`px-3 py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer ${
                    srcFilter === "UPDATE"
                      ? "bg-[#17458F] text-white shadow-xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Notices & Updates
                </button>

                <button
                  type="button"
                  onClick={() => setSrcFilter("EVENT")}
                  className={`px-3 py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer ${
                    srcFilter === "EVENT"
                      ? "bg-[#17458F] text-white shadow-xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Council Meets
                </button>

                <button
                  type="button"
                  onClick={() => setSrcFilter("PAYMENT")}
                  className={`px-3 py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer ${
                    srcFilter === "PAYMENT"
                      ? "bg-[#17458F] text-white shadow-xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Payment QRs & Dues
                </button>

                <button
                  type="button"
                  onClick={() => setSrcFilter("FORM")}
                  className={`px-3 py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 ${
                    srcFilter === "FORM"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  <ClipboardList className="w-3 h-3" />
                  <span>SRC Forms ({formsCount})</span>
                </button>
              </div>

              <span className="text-[11px] text-slate-400 font-medium">
                Live Cloud Synchronized
              </span>
            </div>

            {/* Dispatches Feed */}
            <div className="space-y-4">
              {filteredSrcDispatches.length === 0 ? (
                <div className="p-12 text-center rounded-3xl bg-white border border-dashed border-slate-200 space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-50 flex items-center justify-center mx-auto text-[#E78023]">
                    <BellRing className="w-6 h-6" />
                  </div>
                  <h3 className="font-heading font-bold text-base text-slate-800">No Dispatches in this View</h3>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    There are no current notices or payment dues under this filter. Check back soon for council updates.
                  </p>
                </div>
              ) : (
                filteredSrcDispatches.map((item) => {
                  const isDirect = item.targetType === "single_member";
                  const isPayment = item.category === "payment_qr";
                  const isEvent = item.category === "event";
                  const isAcknowledged = acknowledgedDues.includes(item.id);

                  return (
                    <div
                      key={item.id}
                      className={`rounded-3xl border transition-all p-5 sm:p-7 shadow-xs hover:shadow-md ${
                        isDirect
                          ? "bg-gradient-to-br from-amber-50/40 via-white to-orange-50/20 border-amber-300"
                          : item.priority === "urgent"
                          ? "bg-rose-50/30 border-rose-300"
                          : "bg-white border-slate-200"
                      }`}
                    >
                      <div className="space-y-4">
                        
                        {/* Header metadata */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {/* Direct Target Pill */}
                            {isDirect && (
                              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#E78023] text-white flex items-center gap-1 shadow-xs">
                                <Target className="w-3 h-3" />
                                <span>Direct Dispatch to Your BT ID</span>
                              </span>
                            )}

                            {/* Priority */}
                            <span className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full tracking-wider ${
                              item.priority === "urgent"
                                ? "bg-rose-500 text-white animate-pulse"
                                : item.priority === "important"
                                ? "bg-amber-500 text-white"
                                : "bg-blue-600 text-white"
                            }`}>
                              {item.priority}
                            </span>

                            {/* Category */}
                            <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                              {item.category.replace("_", " ")}
                            </span>

                            {item.badgeText && (
                              <span className="text-[10px] font-semibold text-slate-500 bg-slate-50 px-2 py-0.5 rounded">
                                {item.badgeText}
                              </span>
                            )}
                          </div>

                          <div className="text-[11px] text-slate-400 font-medium">
                            {new Date(item.createdAt).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric"
                            })}
                          </div>
                        </div>

                        {/* Title */}
                        <div>
                          <h3 className="font-heading font-extrabold text-lg sm:text-xl text-slate-900 leading-snug">
                            {item.title}
                          </h3>
                        </div>

                        {/* Message Content */}
                        <p className="text-xs sm:text-sm text-slate-700 leading-relaxed font-sans max-w-4xl">
                          {item.content}
                        </p>

                        {/* Event Details Card */}
                        {isEvent && item.eventDetails && (
                          <div className="p-4 rounded-2xl bg-blue-50/80 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="space-y-1.5 text-xs text-[#17458F]">
                              <div className="flex items-center gap-2 font-bold text-sm">
                                <Calendar className="w-4 h-4 text-[#17458F]" />
                                <span>{item.eventDetails.eventName}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-slate-700">
                                <span className="font-semibold text-slate-900">{item.eventDetails.date}</span>
                                {item.eventDetails.time && <span>• {item.eventDetails.time}</span>}
                                <span>• 📍 {item.eventDetails.venue}</span>
                              </div>
                              {item.eventDetails.agenda && (
                                <p className="text-[11px] text-slate-500 pt-0.5">
                                  Agenda: {item.eventDetails.agenda}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <Button
                                onClick={() => downloadCalendarEvent(item.eventDetails!, item.title)}
                                variant="outline"
                                size="sm"
                                className="bg-white text-xs font-bold gap-1.5 text-[#17458F] border-blue-300 hover:bg-blue-100 cursor-pointer"
                              >
                                <CalendarPlus className="w-3.5 h-3.5" />
                                <span>Add to Calendar</span>
                              </Button>

                              {item.eventDetails.actionUrl && (
                                <a
                                  href={item.eventDetails.actionUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 py-2 px-3.5 rounded-xl bg-[#17458F] hover:bg-[#123670] text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
                                >
                                  <span>Join Meeting</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Payment QR Card */}
                        {isPayment && item.paymentDetails && (
                          <div className="p-5 rounded-2xl bg-gradient-to-br from-purple-50 via-white to-purple-50/50 border border-purple-200 shadow-xs space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                              <div className="space-y-2">
                                <div className="flex items-center gap-2.5">
                                  <div className="h-10 w-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-black">
                                    ₹
                                  </div>
                                  <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-purple-700">Official Council Dues</p>
                                    <p className="font-heading font-black text-2xl text-purple-950 leading-none">
                                      ₹{item.paymentDetails.amount}
                                    </p>
                                  </div>
                                </div>

                                <p className="text-xs font-bold text-slate-800">
                                  Purpose: {item.paymentDetails.purpose}
                                </p>

                                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                                  <span className="text-slate-600">UPI ID:</span>
                                  <button
                                    type="button"
                                    onClick={() => copyToClipboard(item.paymentDetails!.upiId, true)}
                                    className="px-2.5 py-1 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-900 font-bold flex items-center gap-1 transition-all cursor-pointer"
                                  >
                                    <span>{item.paymentDetails.upiId}</span>
                                    {copiedUpiId === item.paymentDetails.upiId ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3 h-3 text-purple-600" />
                                    )}
                                    {copiedUpiId === item.paymentDetails.upiId && (
                                      <span className="text-[9px] text-emerald-700 font-sans font-bold">Copied!</span>
                                    )}
                                  </button>
                                </div>

                                {item.paymentDetails.deadline && (
                                  <p className="text-[11px] font-semibold text-rose-600 flex items-center gap-1">
                                    <Clock className="w-3.5 h-3.5" />
                                    <span>Clearance Deadline: {item.paymentDetails.deadline}</span>
                                  </p>
                                )}

                                {item.paymentDetails.note && (
                                  <p className="text-[11px] text-slate-500 italic max-w-xl">
                                    {item.paymentDetails.note}
                                  </p>
                                )}
                              </div>

                              {/* Interactive QR Code Component */}
                              <div className="flex flex-col items-center gap-2 shrink-0">
                                <div 
                                  onClick={() => setSelectedPaymentQrModal(item)}
                                  className="relative p-2 rounded-2xl bg-white border border-purple-200 shadow-sm hover:shadow-md transition-all cursor-pointer group"
                                  title="Click to expand full QR code"
                                >
                                  {item.paymentDetails.qrImageUrl ? (
                                    <div className="relative h-28 w-28 rounded-xl overflow-hidden">
                                      <Image
                                        src={item.paymentDetails.qrImageUrl}
                                        alt="Official Payment QR"
                                        fill
                                        unoptimized={true}
                                        className="object-contain"
                                      />
                                    </div>
                                  ) : (
                                    <ScannableQRCode
                                      value={`upi://pay?pa=${item.paymentDetails.upiId}&pn=${encodeURIComponent(item.paymentDetails.payeeName)}&am=${item.paymentDetails.amount}&cu=INR`}
                                      size={112}
                                    />
                                  )}
                                  <div className="absolute inset-0 bg-black/30 backdrop-blur-[1px] opacity-0 group-hover:opacity-100 transition-opacity rounded-2xl flex items-center justify-center text-white">
                                    <Maximize2 className="w-5 h-5" />
                                  </div>
                                </div>
                                <span className="text-[10px] text-slate-400 font-medium">Click to enlarge QR</span>
                              </div>
                            </div>

                            {/* Payment Actions Row */}
                            <div className="pt-3 border-t border-purple-100 flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-2">
                                <a
                                  href={`upi://pay?pa=${item.paymentDetails.upiId}&pn=${encodeURIComponent(item.paymentDetails.payeeName)}&am=${item.paymentDetails.amount}&cu=INR`}
                                  className="inline-flex items-center gap-1.5 py-2 px-4 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs shadow-sm transition-all cursor-pointer"
                                >
                                  <CreditCard className="w-3.5 h-3.5" />
                                  <span>Pay via UPI App</span>
                                </a>

                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setSelectedPaymentQrModal(item)}
                                  className="text-xs font-semibold text-purple-900 border-purple-300 hover:bg-purple-50 cursor-pointer"
                                >
                                  <QrCode className="w-3.5 h-3.5 mr-1" />
                                  <span>View Full QR</span>
                                </Button>
                              </div>

                              {/* Acknowledge Clearance Toggle */}
                              <button
                                type="button"
                                onClick={() => toggleAcknowledgeDue(item.id)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                                  isAcknowledged
                                    ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200"
                                }`}
                              >
                                <CheckCircle2 className={`w-3.5 h-3.5 ${isAcknowledged ? "text-emerald-600" : "text-slate-400"}`} />
                                <span>{isAcknowledged ? "Marked as Cleared" : "Mark as Paid"}</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {/* SRC Forms Interactive Question Card */}
                        {(item.category === "form" || (item.formFields && item.formFields.length > 0)) && (
                          <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-emerald-50/50 via-white to-slate-50 border border-emerald-200 shadow-xs space-y-4">
                            {/* Optional Cover Banner */}
                            {item.coverImage && (
                              <div className="relative w-full h-44 sm:h-56 rounded-xl overflow-hidden border border-emerald-200 shadow-xs">
                                <img
                                  src={item.coverImage}
                                  alt={item.title}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            )}

                            {/* Form Header */}
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-100 pb-3.5">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <div className="h-8 w-8 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
                                    <ClipboardList className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <h4 className="font-heading font-extrabold text-sm sm:text-base text-slate-900">
                                      SRC Council Operations Form
                                    </h4>
                                    <p className="text-[11px] text-slate-500 font-medium">
                                      Official survey & operational intake for Council Officers
                                    </p>
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                {item.isAcceptingResponses === false ? (
                                  <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[11px] flex items-center gap-1">
                                    <Power className="w-3 h-3 text-rose-500" />
                                    <span>Responses Closed</span>
                                  </span>
                                ) : (
                                  <span className="px-2.5 py-1 rounded-lg bg-emerald-100/80 text-emerald-800 font-bold text-[11px] flex items-center gap-1">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                                    <span>Accepting Responses</span>
                                  </span>
                                )}
                                <span className="px-2.5 py-1 rounded-lg bg-emerald-100/80 text-emerald-800 font-bold text-[11px]">
                                  {item.formFields?.length || 0} Questions
                                </span>
                                {item.formDeadline && (
                                  <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[11px] flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    <span>Due: {item.formDeadline}</span>
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Check if student has already submitted a response */}
                            {(() => {
                              const existingResp = userDispatchResponses.find((r) => r.dispatchId === item.id);
                              const isEditing = editingFormIds[item.id];
                              const currentAnswers = formAnswers[item.id] || (existingResp ? existingResp.answers : {});
                              const feedback = formFeedback[item.id];

                              if (existingResp && !isEditing) {
                                return (
                                  <div className="space-y-4">
                                    {/* Submitted Response Status Card */}
                                    <div className="p-4 rounded-2xl bg-white border border-emerald-200 space-y-3">
                                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                                        <div className="flex items-center gap-2">
                                          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                                          <div>
                                            <p className="font-heading font-bold text-xs sm:text-sm text-slate-900">
                                              Your Response Has Been Recorded
                                            </p>
                                            <p className="text-[11px] text-slate-500">
                                              Submitted on {new Date(existingResp.submittedAt).toLocaleDateString("en-IN", {
                                                day: "numeric",
                                                month: "short",
                                                year: "numeric",
                                                hour: "2-digit",
                                                minute: "2-digit"
                                              })}
                                              {existingResp.updatedAt && " (Edited)"}
                                            </p>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-2">
                                          {(() => {
                                            const isNoApproval = item.requiresApproval === false;
                                            const isApproved = (isNoApproval && existingResp.status !== "rejected") || existingResp.status === "approved";
                                            return (
                                              <span className={`text-[10px] font-extrabold uppercase px-2.5 py-1 rounded-full ${
                                                existingResp.status === "rejected"
                                                  ? "bg-rose-100 text-rose-800 border border-rose-300"
                                                  : isApproved
                                                  ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                                  : existingResp.status === "resolved"
                                                  ? "bg-cyan-100 text-cyan-800 border border-cyan-300"
                                                  : existingResp.status === "reviewed"
                                                  ? "bg-blue-100 text-blue-800 border border-blue-300"
                                                  : "bg-amber-100 text-amber-800 border border-amber-300"
                                              }`}>
                                                {existingResp.status === "rejected"
                                                  ? "REJECTED"
                                                  : isApproved
                                                  ? "APPROVED"
                                                  : existingResp.status === "resolved"
                                                  ? "RESOLVED"
                                                  : existingResp.status === "reviewed"
                                                  ? "REVIEWED"
                                                  : "PENDING REVIEW"}
                                              </span>
                                            );
                                          })()}

                                          {item.allowResponseEditing !== false && item.isAcceptingResponses !== false && (
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="outline"
                                              onClick={() => handleStartEditResponse(item, existingResp)}
                                              className="text-xs font-bold text-[#17458F] border-[#17458F]/30 hover:bg-blue-50 cursor-pointer gap-1.5 h-8"
                                            >
                                              <Edit2 className="w-3.5 h-3.5" />
                                              <span>Edit Response</span>
                                            </Button>
                                          )}
                                          {item.isAcceptingResponses === false && (
                                            <span className="text-[11px] font-semibold text-slate-400 italic">
                                              (Submissions Closed)
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      {/* Admin Note if present */}
                                      {existingResp.adminNote && (
                                        <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs space-y-1">
                                          <p className="font-bold text-blue-900 flex items-center gap-1.5">
                                            <ShieldCheck className="w-3.5 h-3.5 text-[#17458F]" />
                                            <span>Secretariat Review Note:</span>
                                          </p>
                                          <p className="text-slate-700 leading-relaxed pl-5">
                                            {existingResp.adminNote}
                                          </p>
                                        </div>
                                      )}

                                      {/* WhatsApp Group Join Card (Post-submission) — section-path aware */}
                                      {(() => {
                                        const sections = getFormSectionGroups(item.formFields || []);
                                        // Prefer the WA link from the sections the respondent actually visited
                                        const pathWa = existingResp.sectionPath
                                          ? getWhatsAppLinkForPath(sections, existingResp.sectionPath)
                                          : null;
                                        // Fall back: first WA link anywhere in the form, then top-level prop
                                        const fallbackWa = item.formFields?.find((f) => f.type === "whatsapp_link" && f.waGroupUrl);
                                        const effectiveWaUrl = pathWa?.waGroupUrl || item.whatsappGroupUrl || fallbackWa?.waGroupUrl;
                                        const effectiveWaName = pathWa?.waGroupName || pathWa?.question || item.whatsappGroupName || fallbackWa?.waGroupName || fallbackWa?.question || "Official WhatsApp Group";
                                        if (!effectiveWaUrl) return null;

                                        return (
                                          <div className="pt-2">
                                            <WhatsAppJoinCard
                                              whatsappGroupUrl={effectiveWaUrl}
                                              whatsappGroupName={effectiveWaName}
                                              variant="card"
                                              title="Official WhatsApp Group Join Link"
                                              subtitle="Connect with coordinators, receive real-time circulars, and collaborate with members."
                                            />
                                          </div>
                                        );
                                      })()}

                                      {/* Submitted Answers Summary (Grouped By Section) */}
                                      {(() => {
                                        const sections = getFormSectionGroups(item.formFields || []);
                                        const analyzed = analyzeSectionResponses(sections, existingResp.answers || {});

                                        return (
                                          <div className="space-y-4 pt-1">
                                            <div className="flex items-center justify-between">
                                              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                                Submitted Answers:
                                              </p>
                                              {sections.length > 1 && (
                                                <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                                                  {sections.length} Sections
                                                </span>
                                              )}
                                            </div>

                                            {sections.length > 1 ? (
                                              <div className="space-y-3">
                                                {analyzed.map((secInfo) => {
                                                  const { section, answeredCount, totalCount, isCompletelySkipped } = secInfo;
                                                  const eligibleFields = section.fields.filter((f) => f.type !== "note" && f.type !== "section" && f.type !== "whatsapp_link");

                                                  return (
                                                    <div
                                                      key={section.id}
                                                      className={cn(
                                                        "p-3.5 rounded-2xl border",
                                                        isCompletelySkipped ? "bg-slate-50/50 border-slate-200/60 opacity-60" : "bg-slate-50/90 border-slate-200"
                                                      )}
                                                    >
                                                      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200/60">
                                                        <div>
                                                          <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded mr-1.5">
                                                            Section {section.sectionIndex}
                                                          </span>
                                                          <span className="text-xs font-bold text-slate-800">
                                                            {section.title}
                                                          </span>
                                                        </div>
                                                        {isCompletelySkipped ? (
                                                          <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-600">
                                                            Skipped via Branching
                                                          </span>
                                                        ) : (
                                                          <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                                            Completed ({answeredCount}/{totalCount})
                                                          </span>
                                                        )}
                                                      </div>

                                                      {!isCompletelySkipped && (
                                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                          {eligibleFields.map((q) => {
                                                            const ans = existingResp.answers?.[q.id];
                                                            const ansText = Array.isArray(ans)
                                                              ? ans.join(", ")
                                                              : ans !== undefined && ans !== null && ans !== ""
                                                              ? String(ans)
                                                              : "—";

                                                            return (
                                                              <div key={q.id} className="p-2.5 rounded-xl bg-white border border-slate-200/80 text-xs">
                                                                <span className="font-medium text-slate-500 block truncate">
                                                                  {q.question}
                                                                </span>
                                                                <span className="font-bold text-slate-900 block mt-0.5 whitespace-pre-wrap break-words">
                                                                  {ansText}
                                                                </span>
                                                              </div>
                                                            );
                                                          })}
                                                        </div>
                                                      )}
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            ) : (
                                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                                {(item.formFields || []).map((q, idx) => {
                                                  if (q.type === "note" || q.type === "section") return null;
                                                  const ans = existingResp.answers?.[q.id];
                                                  const ansText = Array.isArray(ans)
                                                    ? ans.join(", ")
                                                    : ans !== undefined && ans !== null && ans !== ""
                                                    ? String(ans)
                                                    : "—";

                                                  return (
                                                    <div key={q.id || idx} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
                                                      <span className="font-medium text-slate-500 block truncate">
                                                        {q.question}
                                                      </span>
                                                      <span className="font-bold text-slate-900 block mt-0.5 whitespace-pre-wrap break-words">
                                                        {ansText}
                                                      </span>
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })()}
                                    </div>
                                  </div>
                                );
                              }

                              {/* If no response yet and responses are closed, show closed notice */}
                              if (item.isAcceptingResponses === false) {
                                return (
                                  <div className="p-6 rounded-2xl bg-amber-50/70 border border-amber-200 text-center space-y-2">
                                    <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center mx-auto">
                                      <Power className="w-5 h-5 text-amber-700" />
                                    </div>
                                    <h5 className="font-heading font-bold text-sm text-slate-900">
                                      This Form is No Longer Accepting Responses
                                    </h5>
                                    <p className="text-xs text-slate-600 max-w-md mx-auto">
                                      Council administration has closed submissions for this form. If you require assistance or need to submit late records, please contact the SRC Secretariat.
                                    </p>
                                  </div>
                                );
                              }

                              {/* Interactive Form Questions with Multi-Section Navigation */}
                              const sections = getFormSectionGroups(item.formFields || []);
                              const currentSectionId = activeFormSectionIds[item.id] || sections[0]?.id || "section-1";
                              const currentSection = sections.find((s) => s.id === currentSectionId) || sections[0];
                              const sectionHistory = formSectionHistories[item.id] || [];
                              const canGoBack = sectionHistory.length > 0;
                              const activeRouteInfo = getActiveRouteInfo(sections, currentAnswers, currentSectionId, sectionHistory);
                              const isLastStep = activeRouteInfo.isLastStep;

                              return (
                                <div className="space-y-4 pt-1">
                                  {/* Feedback Alert */}
                                  {feedback && (
                                    <div className={cn(
                                      "p-3 rounded-xl flex items-center gap-2 text-xs font-semibold",
                                      feedback.type === "success"
                                        ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                                        : "bg-rose-100 text-rose-900 border border-rose-300"
                                    )}>
                                      {feedback.type === "success" ? (
                                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                      ) : (
                                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                                      )}
                                      <span>{feedback.text}</span>
                                    </div>
                                  )}

                                  {/* Section Header (if multiple sections exist) */}
                                  {sections.length > 1 && currentSection && (
                                    <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50/50 border border-emerald-200/80 space-y-2.5 shadow-2xs">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-emerald-600/10 text-emerald-800">
                                          Section {activeRouteInfo.currentStepNumber} of {activeRouteInfo.totalSteps}
                                        </span>
                                        <span className="text-[11px] font-semibold text-slate-500">
                                          {activeRouteInfo.progressPercent}% Completed
                                        </span>
                                      </div>
                                      <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden">
                                        <div
                                          className="h-full bg-emerald-600 transition-all duration-300 rounded-full"
                                          style={{ width: `${activeRouteInfo.progressPercent}%` }}
                                        />
                                      </div>
                                      <h4 className="font-heading font-extrabold text-sm text-slate-900 pt-0.5">
                                        {currentSection.title}
                                      </h4>
                                      {currentSection.description && (
                                        <p className="text-xs text-slate-600 font-medium leading-relaxed">{currentSection.description}</p>
                                      )}
                                    </div>
                                  )}

                                  <div className="space-y-4">
                                    {(currentSection ? currentSection.fields : item.formFields || []).map((field, idx) => {
                                      // 1. Note / Announcement
                                      if (field.type === "note") {
                                        return (
                                          <div key={field.id || idx} className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200 space-y-1">
                                            <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                                              <AlertCircle className="w-4 h-4 text-[#E78023] shrink-0" />
                                              <span>{field.question || "Council Notice"}</span>
                                            </div>
                                            {field.noteContent && (
                                              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line pl-6">
                                                {field.noteContent}
                                              </p>
                                            )}
                                          </div>
                                        );
                                      }

                                      if (field.type === "section") {
                                        return null;
                                      }

                                      // WhatsApp Group Link inline element (unlocks after submit)
                                      if (field.type === "whatsapp_link") {
                                        return (
                                          <div key={field.id || idx} className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200/90 flex items-center gap-3.5">
                                            <div className="w-10 h-10 rounded-xl bg-[#25D366]/15 text-[#25D366] flex items-center justify-center shrink-0">
                                              <MessageCircle className="w-5 h-5 fill-[#25D366]" />
                                            </div>
                                            <div className="space-y-0.5">
                                              <p className="text-xs font-bold text-emerald-950">{field.question || "Official WhatsApp Group"}</p>
                                              <p className="text-[11px] text-emerald-700 font-medium">
                                                {field.description || "The official WhatsApp group invite link will be provided immediately upon submitting your response."}
                                              </p>
                                              {field.waGroupName && (
                                                <p className="text-[10px] font-mono font-bold text-emerald-600 uppercase tracking-wider">
                                                  Group: {field.waGroupName}
                                                </p>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      }

                                      const qVal = currentAnswers[field.id];

                                      return (
                                        <div key={field.id || idx} className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-2xs space-y-2">
                                          <div className="space-y-0.5">
                                            <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                              <span>{idx + 1}. {field.question}</span>
                                              {field.required && (
                                                <span className="text-rose-500 font-bold">*</span>
                                              )}
                                            </label>
                                            {field.description && (
                                              <p className="text-[11px] text-slate-500 font-medium">
                                                {field.description}
                                              </p>
                                            )}
                                          </div>

                                          {/* Short Text */}
                                          {field.type === "short_text" && (
                                            <input
                                              type="text"
                                              placeholder={field.placeholder || "Your answer..."}
                                              value={qVal || ""}
                                              onChange={(e) => handleAnswerChange(item.id, field.id, e.target.value)}
                                              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/60 text-xs font-medium text-slate-900 focus:outline-none focus:border-emerald-600 focus:bg-white"
                                            />
                                          )}

                                          {/* Long Text / Paragraph */}
                                          {field.type === "long_text" && (
                                            <textarea
                                              rows={3}
                                              placeholder={field.placeholder || "Detailed remarks or feedback..."}
                                              value={qVal || ""}
                                              onChange={(e) => handleAnswerChange(item.id, field.id, e.target.value)}
                                              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/60 text-xs font-medium text-slate-900 focus:outline-none focus:border-emerald-600 focus:bg-white leading-relaxed"
                                            />
                                          )}

                                          {/* Multiple Choice */}
                                          {field.type === "multiple_choice" && (
                                            <div className="space-y-1.5 pt-1">
                                              {(field.options || []).map((opt) => {
                                                const isSelected = qVal === opt;
                                                return (
                                                  <button
                                                    key={opt}
                                                    type="button"
                                                    onClick={() => handleAnswerChange(item.id, field.id, opt)}
                                                    className={cn(
                                                      "w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left text-xs font-medium transition-all cursor-pointer",
                                                      isSelected
                                                        ? "bg-emerald-50 border-emerald-500 text-emerald-950 font-bold shadow-2xs"
                                                        : "bg-slate-50/60 border-slate-200 text-slate-700 hover:bg-slate-100"
                                                    )}
                                                  >
                                                    <div className={cn(
                                                      "w-4 h-4 rounded-full border flex items-center justify-center shrink-0",
                                                      isSelected
                                                        ? "border-emerald-600 bg-emerald-600 text-white"
                                                        : "border-slate-300 bg-white"
                                                    )}>
                                                      {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                                                    </div>
                                                    <span>{opt}</span>
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          )}

                                          {/* Checkboxes */}
                                          {field.type === "checkboxes" && (
                                            <div className="space-y-1.5 pt-1">
                                              {(field.options || []).map((opt) => {
                                                const selectedList: string[] = Array.isArray(qVal) ? qVal : [];
                                                const isChecked = selectedList.includes(opt);
                                                return (
                                                  <button
                                                    key={opt}
                                                    type="button"
                                                    onClick={() => {
                                                      const next = isChecked
                                                        ? selectedList.filter((x) => x !== opt)
                                                        : [...selectedList, opt];
                                                      handleAnswerChange(item.id, field.id, next);
                                                    }}
                                                    className={cn("w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left text-xs font-medium transition-all cursor-pointer", isChecked ? "bg-emerald-50 border-emerald-500 text-emerald-950 font-bold shadow-2xs" : "bg-slate-50/60 border-slate-200 text-slate-700 hover:bg-slate-100")}
                                                  >
                                                    <div className={cn("w-4 h-4 rounded-md border flex items-center justify-center shrink-0", isChecked ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white")}>
                                                      {isChecked && <Check className="w-3 h-3 text-white stroke-[3]" />}
                                                    </div>
                                                    <span>{opt}</span>
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          )}

                                          {/* Dropdown */}
                                          {field.type === "dropdown" && (
                                            <select
                                              value={qVal || ""}
                                              onChange={(e) => handleAnswerChange(item.id, field.id, e.target.value)}
                                              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/60 text-xs font-medium text-slate-900 focus:outline-none focus:border-emerald-600 focus:bg-white"
                                            >
                                              <option value="">-- Choose Option --</option>
                                              {(field.options || []).map((opt) => (
                                                <option key={opt} value={opt}>
                                                  {opt}
                                                </option>
                                              ))}
                                            </select>
                                          )}

                                          {/* Linear Scale */}
                                          {field.type === "linear_scale" && (() => {
                                            const sMin = field.scaleMin ?? 1;
                                            const sMax = field.scaleMax ?? 5;
                                            const scaleSteps = Array.from({ length: sMax - sMin + 1 }, (_, i) => sMin + i);
                                            return (
                                              <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200 space-y-2.5">
                                                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                                                  {field.scaleMinLabel && (
                                                    <span className="hidden sm:inline-block text-xs font-semibold text-slate-600 pb-2 shrink-0 max-w-[140px] leading-snug">
                                                      {field.scaleMinLabel}
                                                    </span>
                                                  )}
                                                  <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 mx-auto">
                                                    {scaleSteps.map((num) => {
                                                      const isSelected = qVal !== undefined && qVal !== null && String(qVal) === String(num);
                                                      return (
                                                        <button
                                                          key={num}
                                                          type="button"
                                                          onClick={() => handleAnswerChange(item.id, field.id, String(num))}
                                                          className={cn(
                                                            "flex flex-col items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border transition-all cursor-pointer min-w-[40px] min-h-[50px]",
                                                            isSelected
                                                              ? "bg-emerald-50 border-emerald-600 text-emerald-900 shadow-2xs"
                                                              : "bg-white border-slate-200 text-slate-700 hover:bg-slate-100"
                                                          )}
                                                        >
                                                          <span className={cn("text-xs font-bold", isSelected ? "text-emerald-700" : "text-slate-700")}>
                                                            {num}
                                                          </span>
                                                          <div className={cn("w-4 h-4 rounded-full border flex items-center justify-center", isSelected ? "border-emerald-600 bg-emerald-600" : "border-slate-300 bg-white")}>
                                                            {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                                                          </div>
                                                        </button>
                                                      );
                                                    })}
                                                  </div>
                                                  {field.scaleMaxLabel && (
                                                    <span className="hidden sm:inline-block text-xs font-semibold text-slate-600 pb-2 text-right shrink-0 max-w-[140px] leading-snug">
                                                      {field.scaleMaxLabel}
                                                    </span>
                                                  )}
                                                </div>
                                                {(field.scaleMinLabel || field.scaleMaxLabel) && (
                                                  <div className="flex sm:hidden items-center justify-between gap-4 pt-1 text-[11px] font-semibold text-slate-500">
                                                    <span>{field.scaleMinLabel ? `${sMin}: ${field.scaleMinLabel}` : ""}</span>
                                                    <span className="text-right">{field.scaleMaxLabel ? `${sMax}: ${field.scaleMaxLabel}` : ""}</span>
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })()}
                                        </div>
                                      );
                                    })}
                                  </div>

                                  {/* Form Navigation / Submit Row */}
                                  <div className="pt-3 border-t border-emerald-100 flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-2">
                                      {canGoBack && (
                                        <button
                                          type="button"
                                          onClick={() => handleFormPrevSection(item)}
                                          className="px-3.5 py-2 rounded-xl border border-slate-200 hover:border-slate-300 bg-white text-slate-700 text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                                        >
                                          <ChevronLeft className="w-3.5 h-3.5" />
                                          <span>Back</span>
                                        </button>
                                      )}
                                      <div className="hidden sm:flex items-center gap-2 text-[11px] text-slate-500">
                                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                                        <span>Answers transmitted directly to Council Administration.</span>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2">
                                      {isEditing && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          onClick={() => setEditingFormIds((prev) => ({ ...prev, [item.id]: false }))}
                                          disabled={submittingForms[item.id]}
                                          className="text-xs font-medium text-slate-600 cursor-pointer"
                                        >
                                          Cancel
                                        </Button>
                                      )}

                                      {!isLastStep && sections.length > 1 ? (
                                        <Button
                                          type="button"
                                          size="sm"
                                          onClick={() => handleFormNextSection(item)}
                                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer"
                                        >
                                          <span>Next Section</span>
                                          <ChevronRight className="w-3.5 h-3.5" />
                                        </Button>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={submittingForms[item.id]}
                                          onClick={() => handleSubmitForm(item)}
                                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer"
                                        >
                                          <Send className="w-3.5 h-3.5" />
                                          <span>
                                            {submittingForms[item.id]
                                              ? "Submitting..."
                                              : isEditing
                                              ? "Save Changes"
                                              : "Submit Form"}
                                          </span>
                                        </Button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        )}

                        {/* Author signature footer */}
                        <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                          <div className="flex items-center gap-1.5">
                            <Building className="w-3.5 h-3.5 text-slate-400" />
                            <span>Issued by: <strong className="text-slate-700 font-semibold">{item.authorName}</strong> ({item.authorRole || "Secretariat"})</span>
                          </div>
                          <span className="text-emerald-700 font-bold flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            <span>Verified Central Dispatch</span>
                          </span>
                        </div>

                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 1: EVENT PASSES & TICKETS */}
        {/* ------------------------------------------------------------- */}
        {activeDashboardTab === "passes" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
            {/* Left 8 Cols on xl, full width on lg: Passes List & Filters */}
            <div className="lg:col-span-12 xl:col-span-8 space-y-5">
              
              {/* Filter sub-tabs + Client-side Search (44px+ touch targets) */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-2.5 sm:p-3 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
                <div className="flex items-center gap-1.5 text-xs overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setPassFilter("ALL")}
                    className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-2 sm:py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                      passFilter === "ALL"
                        ? "bg-[#17458F] text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    All Passes ({registrations.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => setPassFilter("UPCOMING")}
                    className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-2 sm:py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                      passFilter === "UPCOMING"
                        ? "bg-[#17458F] text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Upcoming ({upcomingPassesCount})
                  </button>

                  <button
                    type="button"
                    onClick={() => setPassFilter("CHECKED_IN")}
                    className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-2 sm:py-1.5 rounded-xl font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                      passFilter === "CHECKED_IN"
                        ? "bg-[#17458F] text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Attended ({attendedPassesCount})
                  </button>
                </div>

                {registrations.length > 2 && (
                  <div className="relative w-full sm:w-56 shrink-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={passSearch}
                      onChange={(e) => setPassSearch(e.target.value)}
                      placeholder="Filter passes..."
                      aria-label="Filter event passes"
                      className="w-full min-h-[44px] sm:min-h-[36px] pl-8 pr-9 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#17458F] focus:bg-white transition-colors"
                    />
                    {passSearch && (
                      <button
                        type="button"
                        onClick={() => setPassSearch("")}
                        aria-label="Clear pass filter"
                        className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Passes Cards List (Independent Non-Blocking Skeleton) */}
              {isInitialLoading ? (
                <SectionCardSkeleton variant="row" count={3} />
              ) : filteredPasses.length === 0 ? (
                <div className="p-12 text-center rounded-3xl bg-white border border-dashed border-slate-200 shadow-xs space-y-4">
                  <div className="w-14 h-14 rounded-3xl bg-orange-50 text-[#E78023] flex items-center justify-center mx-auto shadow-inner">
                    <QrCode className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="font-heading font-bold text-lg text-slate-800">
                      {passFilter === "CHECKED_IN" ? "No Past Attended Events" : "No Active Event Passes Yet"}
                    </h3>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto">
                      Explore ongoing collegiate festivals, hackathons, cultural contests, and workshops to claim your scannable pass.
                    </p>
                  </div>
                  <Link
                    href="/events"
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#E78023] hover:bg-[#d57017] text-white text-xs font-bold uppercase tracking-wider shadow-md shadow-[#E78023]/20 transition-all cursor-pointer"
                  >
                    <span>Browse College Events</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredPasses.map((pass) => {
                    const matchedEvent = findMatchingEvent(events, pass);
                    const groupUrl = resolveEventWhatsAppUrl(matchedEvent, pass);

                    const eventImage = (
                      matchedEvent?.cardImage ||
                      matchedEvent?.posterImage ||
                      matchedEvent?.poster ||
                      matchedEvent?.headerImage ||
                      (matchedEvent as any)?.imageUrl
                    );

                    const isCheckedIn = pass.status === "CHECKED_IN";
                    const isEventCancelled = Boolean(matchedEvent?.isCancelled || matchedEvent?.status === "Cancelled");
                    const isCancelled = pass.status === "CANCELLED" || isEventCancelled;
                    const isRefunded = pass.refundStatus === "PROCESSED" || pass.paymentStatus === "REFUNDED";

                    return (
                      <div
                        key={pass.id}
                        className={`rounded-3xl border transition-all p-5 sm:p-6 bg-white shadow-xs hover:shadow-md ${
                          isCheckedIn 
                            ? "border-emerald-200 bg-emerald-50/10" 
                            : isRefunded
                            ? "border-purple-200 bg-purple-50/20"
                            : isCancelled 
                            ? "border-rose-200 bg-rose-50/20" 
                            : "border-slate-200"
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-5">
                          
                          {/* Event Thumbnail & Details */}
                          <div className="flex items-start gap-4 flex-1 min-w-0">
                            {eventImage ? (
                              <div className="relative h-20 w-20 sm:h-24 sm:w-24 rounded-2xl overflow-hidden shrink-0 border border-slate-200 shadow-xs bg-slate-100">
                                <Image
                                  src={eventImage}
                                  alt={pass.eventName}
                                  fill
                                  unoptimized={true}
                                  className="object-cover"
                                />
                              </div>
                            ) : (
                              <div className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl bg-[#0F172A] text-white flex flex-col items-center justify-center shrink-0 p-2 text-center">
                                <Ticket className="w-6 h-6 text-[#E78023] mb-1" />
                                <span className="text-[9px] font-bold uppercase tracking-wider line-clamp-1">
                                  {pass.teamType}
                                </span>
                              </div>
                            )}

                            <div className="space-y-1.5 flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full ${
                                  isRefunded
                                    ? "bg-purple-100 text-purple-900 border border-purple-300"
                                    : isCheckedIn
                                    ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                    : isCancelled
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-orange-100 text-orange-900 border border-orange-300"
                                }`}>
                                  {isRefunded ? "Refund Completed" : isCheckedIn ? "Attended & Checked In" : isEventCancelled ? "Event Cancelled" : isCancelled ? "Cancelled" : "Confirmed Pass"}
                                </span>

                                <span className="text-[10px] font-bold uppercase text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                  {pass.teamType} Pass
                                </span>

                                <span className="text-[10px] font-mono text-slate-400">
                                  #{pass.ticketCode}
                                </span>
                              </div>

                              <h4 className="font-heading font-extrabold text-base sm:text-lg text-slate-900 truncate">
                                {pass.eventName}
                              </h4>

                              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                                {(matchedEvent?.date || pass.registeredAt) && (
                                  <span className="flex items-center gap-1 font-medium">
                                    <Calendar className="w-3.5 h-3.5 text-[#17458F]" />
                                    <span>{matchedEvent?.date || pass.registeredAt}</span>
                                  </span>
                                )}
                                {matchedEvent?.venue && (
                                  <span className="flex items-center gap-1 truncate text-slate-500">
                                    <MapPin className="w-3.5 h-3.5 text-[#E78023]" />
                                    <span>{matchedEvent.venue}</span>
                                  </span>
                                )}
                              </div>

                              {pass.teamMembers && pass.teamMembers.length > 0 && (
                                <p className="text-[11px] text-slate-500 truncate pt-0.5">
                                  Squad: <strong className="text-slate-700">{pass.teamMembers.join(", ")}</strong>
                                </p>
                              )}

                              {isCancelled && !isRefunded && (
                                <div className="mt-2.5 p-3 rounded-2xl bg-rose-50/90 border border-rose-200 text-rose-950 text-xs space-y-1">
                                  <div className="font-bold text-[11px] text-rose-800 uppercase tracking-wider">
                                    {isEventCancelled ? "Event Officially Cancelled" : "Pass Cancelled"}
                                  </div>
                                  <p className="text-[11px] text-rose-800 leading-relaxed">
                                    {(Boolean(matchedEvent?.isPaid) || pass.paymentStatus === "PAID" || (typeof pass.amountPaid === "number" && pass.amountPaid > 0))
                                      ? "This event has been cancelled by the SRC JDCOEM administration. Refund will be granted Soon!"
                                      : "This event has been cancelled by the SRC JDCOEM administration."}
                                  </p>
                                </div>
                              )}

                              {isRefunded && (
                                <div className="mt-2.5 p-3 rounded-2xl bg-purple-50/90 border border-purple-200 text-purple-950 text-xs space-y-1">
                                  <div className="flex items-center justify-between font-bold text-[11px]">
                                    <span className="flex items-center gap-1.5 text-purple-900">
                                      <RotateCcw className="w-3.5 h-3.5 text-purple-700" />
                                      <span>Full 100% Refund Credited (₹{(pass.refundAmount || pass.amountPaid || 0).toFixed(2)})</span>
                                    </span>
                                    <span className="text-[10px] text-purple-700 font-mono">
                                      {pass.refundedAt ? new Date(pass.refundedAt).toLocaleDateString("en-IN") : "Completed"}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-purple-800 leading-relaxed">
                                    Funds were refunded directly to your original payment source. {pass.refundArn ? `Bank ARN: ${pass.refundArn}` : "Bank settlement reference is updating."}
                                  </p>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Quick Pass Actions (Tactile Ticket-Stub Divider & 44px+ Touch Targets) */}
                          <div className="flex flex-wrap items-center gap-2 shrink-0 pt-3 sm:pt-0 border-t border-dashed sm:border-t-0 border-slate-200">
                            <button
                              type="button"
                              onClick={() => setSelectedTicket(pass)}
                              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-[#E78023] hover:bg-[#D26E17] active:scale-[0.98] text-white font-bold text-xs shadow-xs shadow-[#E78023]/20 transition-all cursor-pointer flex-1 sm:flex-initial"
                            >
                              <QrCode className="w-4 h-4 shrink-0" />
                              <span>Open Pass</span>
                            </button>

                            {groupUrl && (
                              <a
                                href={groupUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] active:bg-[#1da850] text-white font-bold text-xs shadow-xs transition-all cursor-pointer flex-1 sm:flex-initial"
                              >
                                <MessageCircle className="w-4 h-4 fill-white shrink-0" />
                                <span>Join Group</span>
                              </a>
                            )}

                            {!isCheckedIn && !isCancelled && (
                              <button
                                type="button"
                                onClick={() => setCancellingTicket(pass)}
                                className="min-h-[44px] sm:min-h-[38px] px-2.5 text-[11px] font-semibold text-slate-400 hover:text-rose-600 transition-colors cursor-pointer ml-auto sm:ml-0"
                              >
                                Cancel Pass
                              </button>
                            )}
                          </div>

                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right 4 Cols on xl: Persistent Digital Student / Council Accreditation Card */}
            <div className="hidden xl:block xl:col-span-4 sticky top-24 space-y-4">
              <div className="flex items-center justify-between px-1">
                <h3 className="font-heading font-extrabold text-sm uppercase tracking-wider text-slate-700">
                  Digital Accreditation Pass
                </h3>
              </div>

              {/* Accreditation Badge Card */}
              <div className="rounded-3xl bg-gradient-to-br from-[#0B132B] via-[#111C35] to-[#0A1024] text-white p-6 shadow-xl border border-slate-700 relative overflow-hidden space-y-5">
                <div className="absolute top-0 right-0 -mr-12 -mt-12 w-44 h-44 bg-[#E78023]/15 rounded-full blur-2xl pointer-events-none" />

                {/* Top Seal */}
                <div className="flex items-center justify-between border-b border-white/10 pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="relative h-10 w-10 rounded-xl bg-white p-1 shrink-0">
                      <Image
                        src="/assets/SRC Logo.png"
                        alt="SRC Official Seal"
                        fill
                        unoptimized={true}
                        className="object-contain"
                      />
                    </div>
                    <div>
                      <p className="text-[9px] font-extrabold uppercase tracking-widest text-[#E78023]">
                        {isVerifiedSrcMember ? "COUNCIL CREDENTIAL" : "JDCOEM NAGPUR"}
                      </p>
                      <h4 className="font-heading font-bold text-sm text-white">
                        {isVerifiedSrcMember ? "COUNCIL OFFICER" : "STUDENT DELEGATE"}
                      </h4>
                    </div>
                  </div>

                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/10 text-slate-300">
                    2025-26
                  </span>
                </div>

                {/* Role Designation Strip if Council */}
                {isVerifiedSrcMember && (
                  <div className="p-2.5 rounded-xl bg-gradient-to-r from-amber-500/20 to-orange-500/20 border border-amber-400/40 text-amber-300 text-xs font-bold flex items-center gap-2">
                    <Award className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="truncate">
                      {srcVerification.designationBadge || user.designationBadge || "Council Officer"}
                    </span>
                  </div>
                )}

                {/* Member Data */}
                <div className="space-y-3 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">Full Name</span>
                    <p className="font-heading font-extrabold text-base text-white truncate">{displayName}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">Department</span>
                      <p className="font-semibold text-slate-200 truncate">{getDepartmentShortName(displayDepartment)}</p>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">College BT ID</span>
                      <p className="font-mono font-bold text-[#E78023] truncate">{displayBtId}</p>
                    </div>
                  </div>
                </div>

                {/* Universal Scannable QR Code */}
                <div className="p-4 rounded-2xl bg-white text-slate-900 flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Campus Check-In Pass</p>
                    <p className="font-mono text-xs font-bold text-[#17458F]">SRC:ACC:{displayBtId}</p>
                    <p className="text-[10px] text-slate-500">Scan at entry gates</p>
                  </div>
                  <div className="shrink-0">
                    <ScannableQRCode
                      value={`https://srcjdcoem.in/verify/${encodeURIComponent(displayBtId)}`}
                      size={60}
                    />
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between text-[11px] text-slate-400">
                  <span>Authorized by JDCOEM SRC</span>
                  <button
                    type="button"
                    onClick={openProfileModal}
                    className="text-[#E78023] hover:underline font-semibold"
                  >
                    Edit Info
                  </button>
                </div>
              </div>
            </div>

          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 2: ENGAGEMENT HUB ACTIVITY */}
        {/* ------------------------------------------------------------- */}
        {activeDashboardTab === "hub" && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-sm text-slate-800 uppercase tracking-wider">
                  Campus Engagement Hub Submissions
                </h3>
                <p className="text-xs text-slate-500">
                  Track the status of your committee applications, contest entries, suggestions, and grievance tickets.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <SyncingPill isSyncing={isHubLoading} label="Syncing hub..." />
                <Link
                  href="/hub"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#17458F] text-white text-xs font-bold hover:bg-[#123670] transition-all cursor-pointer"
                >
                  <span>Visit Hub</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>

            {isHubLoading && hubResponses.length === 0 ? (
              <SectionCardSkeleton count={2} variant="card" />
            ) : hubResponses.length === 0 ? (
              <div className="p-12 text-center rounded-3xl bg-white border border-dashed border-slate-200 space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#17458F] flex items-center justify-center mx-auto">
                  <FileText className="w-6 h-6" />
                </div>
                <h4 className="font-heading font-bold text-base text-slate-800">No Hub Submissions Yet</h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Participate in open applications, photo challenges, student voice polls, or submit campus feedback.
                </p>
                <Link
                  href="/hub"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#E78023] text-white text-xs font-bold uppercase tracking-wider shadow-sm"
                >
                  Explore Hub Openings
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {hubResponses.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setSelectedHubSubmission(item)}
                    className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs hover:shadow-md transition-all cursor-pointer space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-blue-50 text-[#17458F] border border-blue-200">
                        {item.listingType || "Application"}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(item.createdAt || (item as any).submittedAt || Date.now()).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric"
                        })}
                      </span>
                    </div>

                    <h4 className="font-heading font-extrabold text-base text-slate-900 line-clamp-1">
                      {item.listingTitle || "Engagement Submission"}
                    </h4>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium">Status:</span>
                      {(() => {
                        const parentListing = listings.find((l) => l.id === item.listingId || l.slug === item.listingSlug);
                        const isNoApproval = parentListing?.requiresApproval === false;
                        const isApproved = (isNoApproval && item.status !== "rejected") || item.status === "approved";

                        if (item.status === "rejected") {
                          return (
                            <span className="font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                              Rejected
                            </span>
                          );
                        }
                        if (isApproved) {
                          return (
                            <span className="font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                              Approved
                            </span>
                          );
                        }
                        if (item.status === "resolved") {
                          return (
                            <span className="font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-cyan-100 text-cyan-800 border border-cyan-200">
                              Resolved
                            </span>
                          );
                        }
                        if (item.status === "reviewed") {
                          return (
                            <span className="font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                              Reviewed
                            </span>
                          );
                        }
                        return (
                          <span className="font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                            Pending
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 4: MOBILE ACCREDITATION CARD VIEW */}
        {/* ------------------------------------------------------------- */}
        {activeDashboardTab === "accreditation" && (
          <div className="max-w-md mx-auto space-y-4">
            <div className="rounded-3xl bg-gradient-to-br from-[#0B132B] via-[#111C35] to-[#0A1024] text-white p-6 sm:p-8 shadow-2xl border border-slate-700 relative overflow-hidden space-y-5">
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-2.5">
                  <div className="relative h-11 w-11 rounded-xl bg-white p-1 shrink-0">
                    <Image
                      src="/assets/SRC Logo.png"
                      alt="SRC Official Seal"
                      fill
                      unoptimized={true}
                      className="object-contain"
                    />
                  </div>
                  <div>
                    <p className="text-[10px] font-extrabold uppercase tracking-widest text-[#E78023]">
                      {isVerifiedSrcMember ? "COUNCIL CREDENTIAL" : "JDCOEM NAGPUR"}
                    </p>
                    <h4 className="font-heading font-bold text-base text-white">
                      {isVerifiedSrcMember ? "COUNCIL OFFICER" : "STUDENT DELEGATE"}
                    </h4>
                  </div>
                </div>

                <span className="text-xs font-mono px-2.5 py-1 rounded bg-white/10 text-slate-300">
                  2025-26
                </span>
              </div>

              {isVerifiedSrcMember && (
                <div className="p-3 rounded-2xl bg-gradient-to-r from-amber-500/20 to-orange-500/20 border border-amber-400/40 text-amber-300 text-xs font-bold flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="truncate">
                    {srcVerification.designationBadge || user.designationBadge || "Council Officer"}
                  </span>
                </div>
              )}

              <div className="space-y-3 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">Full Name</span>
                  <p className="font-heading font-extrabold text-lg text-white">{displayName}</p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">Department</span>
                    <p className="font-semibold text-slate-200">{displayDepartment}</p>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">College BT ID</span>
                    <p className="font-mono font-bold text-[#E78023]">{displayBtId}</p>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white text-slate-900 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Universal Check-In Pass</p>
                  <p className="font-mono text-xs font-bold text-[#17458F]">SRC:ACC:{displayBtId}</p>
                  <p className="text-[10px] text-slate-500">Scan at collegiate event gates</p>
                </div>
                <div className="shrink-0">
                  <ScannableQRCode
                    value={`https://srcjdcoem.in/verify/${encodeURIComponent(displayBtId)}`}
                    size={72}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB 5: CERTIFICATES VIEW */}
        {/* ------------------------------------------------------------- */}
        {activeDashboardTab === "certificates" && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h3 className="font-heading font-extrabold text-xl text-slate-900 flex items-center gap-2">
                  <Award className="w-5 h-5 text-amber-500" />
                  Official E-Certificates ({isCertificatesLoading && certificates.length === 0 ? "..." : certificates.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Verified certificates issued by the Student Representation Council with permanent authenticity verification
                </p>
              </div>
            </div>

            {/* Independent Non-Blocking Loading / Empty State / Grid */}
            {isCertificatesLoading && certificates.length === 0 ? (
              <SectionCardSkeleton variant="card" count={3} />
            ) : certificates.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-200 p-8 sm:p-12 text-center max-w-lg mx-auto shadow-xs space-y-4">
                <div className="h-16 w-16 rounded-2xl bg-amber-50 border border-amber-200 text-amber-500 flex items-center justify-center mx-auto shadow-xs">
                  <Award className="w-8 h-8" />
                </div>
                <div className="space-y-1.5">
                  <h4 className="font-heading font-extrabold text-base sm:text-lg text-slate-900">
                    No Certificates Earned Yet
                  </h4>
                  <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto">
                    Once you participate in collegiate events, workshops, fests, or hackathons, your official verified certificates with scannable QR verification will be published directly here.
                  </p>
                </div>
                <div className="pt-2">
                  <Link
                    href="/events"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#17458F] hover:bg-[#0f2e60] text-white text-xs font-bold transition-all shadow-xs"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>Explore Upcoming Events</span>
                  </Link>
                </div>
              </div>
            ) : (
              /* Certificates Grid */
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {certificates.map((cert) => {
                  const isRevoked = cert.status === "REVOKED";

                  return (
                    <div
                      key={cert.id}
                      className="bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md transition-all overflow-hidden flex flex-col justify-between group"
                    >
                      {/* Top Header Card Ribbon */}
                      <div
                        className="p-4 text-white relative overflow-hidden"
                        style={{
                          background: `linear-gradient(135deg, ${cert.colorPalette?.primary || "#0B2545"}, ${cert.colorPalette?.secondary || "#134074"})`,
                        }}
                      >
                        <div className="flex items-center justify-between pb-1">
                          <span className="text-[10px] font-extrabold uppercase tracking-widest text-amber-300 truncate max-w-[180px]">
                            {isCentralizedCertificate(cert) ? "SRC JDCOEM" : (cert.organizerClub || "SRC JDCOEM")}
                          </span>
                          <span className="text-[9px] font-mono px-2 py-0.5 rounded bg-white/15 text-slate-200 shrink-0">
                            {cert.certificateNumber}
                          </span>
                        </div>
                        <h4 className="font-heading font-extrabold text-base text-white truncate">
                          {cert.title}
                        </h4>
                        <p className="text-xs text-slate-200 font-medium truncate">
                          {cert.eventName}
                        </p>
                      </div>

                      {/* Middle Details */}
                      <div className="p-4 space-y-3 text-xs flex-1">
                        <div className="flex items-center justify-between">
                          <div>
                            <span className="text-[9px] uppercase font-bold text-slate-400 block tracking-wider">
                              Issued To
                            </span>
                            <p className="font-bold text-slate-800">{cert.recipientName}</p>
                          </div>
                          <div className="text-right">
                            <span className="text-[9px] uppercase font-bold text-slate-400 block tracking-wider">
                              Issue Date
                            </span>
                            <p className="font-mono text-slate-600">{cert.issueDate}</p>
                          </div>
                        </div>

                        {/* Status Stamp / Rank */}
                        <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                          {isRevoked ? (
                            <span className="text-[10px] font-bold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded flex items-center gap-1">
                              Revoked Credential
                            </span>
                          ) : cert.type === "ACHIEVEMENT" || cert.rankOrPosition ? (
                            <span className="text-[10px] font-extrabold text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-0.5 rounded flex items-center gap-1 shadow-2xs">
                              <Award className="w-3.5 h-3.5 text-amber-600" />
                              Rank: {cert.rankOrPosition || "1st"}
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3 text-emerald-600" />
                              Genuine Verified
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Card Action Buttons (44px+ Touch Targets) */}
                      <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={isDownloadingCertId === cert.id}
                          onClick={() => handleDownloadCertificate(cert)}
                          className="flex-1 min-h-[44px] sm:min-h-[38px] text-xs font-bold bg-[#17458F] text-white hover:bg-[#0f2e60] py-2 flex items-center justify-center gap-1.5 shadow-2xs"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {isDownloadingCertId === cert.id ? "Saving PNG..." : "Download PNG"}
                        </Button>
                        <Link
                          href={`/verify/certificate/${encodeURIComponent(cert.certificateNumber || cert.id)}`}
                          className="min-h-[44px] sm:min-h-[38px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Verify</span>
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ------------------------------------------------------------- */}
        {/* TAB: SUPPORT TICKETS & QUERY STATUS */}
        {/* ------------------------------------------------------------- */}
        {activeDashboardTab === "tickets" && (
          <div className="space-y-4">
            <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-heading font-bold text-sm text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <LifeBuoy className="w-4 h-4 text-[#17458F]" />
                  <span>Support Tickets & Query Status</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Track live resolution status and SRC Council responses for inquiries raised with your account.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => loadStudentTickets(true)}
                  disabled={isTicketsLoading}
                  className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={cn("w-3.5 h-3.5", isTicketsLoading && "animate-spin")} />
                  <span>Refresh</span>
                </button>
                <Link
                  href="/contact"
                  className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#17458F] text-white text-xs font-bold hover:bg-[#123670] transition-all cursor-pointer"
                >
                  <span>Raise New Query</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>

            {ticketsError && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
                {ticketsError}
              </div>
            )}

            {isTicketsLoading && studentTickets.length === 0 ? (
              <SectionCardSkeleton count={2} variant="row" />
            ) : studentTickets.length === 0 ? (
              <div className="p-10 sm:p-12 text-center rounded-3xl bg-white border border-dashed border-slate-200 space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#17458F] flex items-center justify-center mx-auto">
                  <LifeBuoy className="w-6 h-6" />
                </div>
                <h4 className="font-heading font-bold text-base text-slate-800">No Support Tickets Yet</h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Need help with a registration, payment UTR verification, or certificate? Submit a query and track its resolution here.
                </p>
                <Link
                  href="/contact"
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E78023] hover:bg-[#D26E17] text-white text-xs font-bold uppercase tracking-wider shadow-xs transition-colors"
                >
                  <span>Contact SRC Support</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            ) : (
              <div className="space-y-3.5">
                {studentTickets.map((ticket) => {
                  const statusNorm = (ticket.status || "new").toLowerCase();
                  const statusLabel =
                    statusNorm === "resolved"
                      ? "Resolved"
                      : statusNorm === "in_progress"
                      ? "In Progress"
                      : statusNorm === "closed"
                      ? "Closed"
                      : "Open / Received";
                  const statusClasses =
                    statusNorm === "resolved"
                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : statusNorm === "in_progress"
                      ? "bg-amber-50 text-amber-800 border-amber-200"
                      : statusNorm === "closed"
                      ? "bg-slate-100 text-slate-600 border-slate-200"
                      : "bg-blue-50 text-[#17458F] border-blue-200";

                  return (
                    <div
                      key={ticket.id}
                      className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn("text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full border", statusClasses)}>
                            {statusLabel}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            #{ticket.id.slice(0, 12)}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {ticket.submittedAt
                            ? new Date(ticket.submittedAt).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                              })
                            : "Recently submitted"}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <h4 className="font-heading font-extrabold text-sm sm:text-base text-slate-900">
                          {ticket.subject}
                        </h4>
                        {(ticket.eventName || ticket.utrNumber) && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                            {ticket.eventName && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 font-semibold text-slate-700">
                                Event: {ticket.eventName}
                              </span>
                            )}
                            {ticket.utrNumber && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 font-mono font-semibold text-slate-700">
                                UTR: {ticket.utrNumber}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                        {ticket.message}
                      </p>

                      {ticket.adminNotes && (
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-[#17458F]">
                            <span>SRC Council Response</span>
                            {ticket.updatedAt && (
                              <span className="font-normal text-slate-400">
                                Updated {new Date(ticket.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                            {ticket.adminNotes}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

          </div>
        </div>
      </main>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 1: PASS VIEWER MODAL */}
      {/* ------------------------------------------------------------- */}
      {selectedTicket && (
        <Modal
          isOpen={Boolean(selectedTicket)}
          onClose={() => setSelectedTicket(null)}
          title="Digital Delegate Pass"
          maxWidth="3xl"
          dialogClassName="sm:max-h-[94vh]"
          contentClassName="p-3 sm:p-5 overflow-y-auto overscroll-contain"
          footer={
            <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-3 w-full">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedTicket(null)}
                className="w-full sm:w-auto cursor-pointer"
              >
                Close
              </Button>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                {(() => {
                  const modalEvent = findMatchingEvent(events, selectedTicket);
                  const mGroupUrl = resolveEventWhatsAppUrl(modalEvent, selectedTicket);

                  if (!mGroupUrl) return null;
                  return (
                    <a
                      href={mGroupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] active:bg-[#1da850] text-white font-bold text-xs shadow-xs transition-all cursor-pointer w-full sm:w-auto"
                    >
                      <MessageCircle className="w-3.5 h-3.5 fill-white shrink-0" />
                      <span>Join Group</span>
                    </a>
                  );
                })()}

                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleDownloadSelectedTicket}
                  disabled={isDownloadingTicket}
                  className="w-full sm:w-auto font-bold gap-2 cursor-pointer shadow-md shadow-[#E78023]/20"
                >
                  <Download className="w-4 h-4" />
                  <span>{isDownloadingTicket ? "Exporting PNG..." : ticketDownloadSuccess ? "Pass Saved!" : "Download Pass (PNG)"}</span>
                </Button>
              </div>
            </div>
          }
        >
          <div className="w-full min-w-0">
            {(() => {
              const modalEvent = findMatchingEvent(events, selectedTicket);
              const isModalEventCancelled = Boolean(modalEvent?.isCancelled || modalEvent?.status === "Cancelled");
              return (
                <TicketPass
                  registrationId={selectedTicket.id}
                  eventName={selectedTicket.eventName}
                  eventDate={modalEvent?.date || selectedTicket.registeredAt}
                  eventVenue={modalEvent?.venue || "Campus Venue"}
                  participantName={selectedTicket.participantName}
                  department={selectedTicket.department}
                  year={selectedTicket.year}
                  teamType={selectedTicket.teamType}
                  teamName={selectedTicket.teamName}
                  teamMembers={selectedTicket.teamMembers}
                  ticketCode={selectedTicket.ticketCode}
                  status={isModalEventCancelled ? "CANCELLED" : selectedTicket.status}
                  cancellationNotice={modalEvent?.cancellationNotice || selectedTicket.cancellationReason}
                  paymentStatus={selectedTicket.paymentStatus}
                  paymentId={selectedTicket.paymentId}
                  mode="dashboard"
                />
              );
            })()}
          </div>
        </Modal>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 2: CANCEL PASS MODAL */}
      {/* ------------------------------------------------------------- */}
      {cancellingTicket && (
        <CancelRegistrationModal
          isOpen={Boolean(cancellingTicket)}
          onClose={() => setCancellingTicket(null)}
          registration={cancellingTicket}
          onCancelled={() => {
            setRegistrations((prev) => prev.filter((r) => r.id !== cancellingTicket.id));
            setCancellingTicket(null);
          }}
        />
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 3: ENLARGED PAYMENT QR MODAL */}
      {/* ------------------------------------------------------------- */}
      {selectedPaymentQrModal && selectedPaymentQrModal.paymentDetails && (
        <Modal
          isOpen={Boolean(selectedPaymentQrModal)}
          onClose={() => setSelectedPaymentQrModal(null)}
          title="Official Council Payment QR"
          maxWidth="md"
        >
          <div className="p-2 space-y-5 text-center">
            <div className="space-y-1">
              <h4 className="font-heading font-extrabold text-xl text-slate-900">
                {selectedPaymentQrModal.paymentDetails.purpose}
              </h4>
              <p className="font-heading font-black text-3xl text-purple-700">
                ₹{selectedPaymentQrModal.paymentDetails.amount}
              </p>
            </div>

            {/* High-density QR view */}
            <div className="mx-auto p-4 rounded-3xl bg-white border-2 border-purple-200 shadow-md inline-block">
              {selectedPaymentQrModal.paymentDetails.qrImageUrl ? (
                <div className="relative h-64 w-64 rounded-2xl overflow-hidden">
                  <Image
                    src={selectedPaymentQrModal.paymentDetails.qrImageUrl}
                    alt="Enlarged Payment QR"
                    fill
                    unoptimized={true}
                    className="object-contain"
                  />
                </div>
              ) : (
                <ScannableQRCode
                  value={`upi://pay?pa=${selectedPaymentQrModal.paymentDetails.upiId}&pn=${encodeURIComponent(selectedPaymentQrModal.paymentDetails.payeeName)}&am=${selectedPaymentQrModal.paymentDetails.amount}&cu=INR`}
                  size={240}
                />
              )}
            </div>

            {/* Payment Details */}
            <div className="p-3.5 rounded-2xl bg-purple-50 border border-purple-200 text-xs text-purple-950 space-y-1.5 text-left">
              <div className="flex justify-between">
                <span className="text-slate-500">UPI Payee:</span>
                <strong className="font-semibold">{selectedPaymentQrModal.paymentDetails.payeeName}</strong>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">UPI ID:</span>
                <button
                  type="button"
                  onClick={() => copyToClipboard(selectedPaymentQrModal.paymentDetails!.upiId, true)}
                  className="font-mono font-bold text-purple-800 hover:underline flex items-center gap-1"
                >
                  <span>{selectedPaymentQrModal.paymentDetails.upiId}</span>
                  <Copy className="w-3 h-3" />
                </button>
              </div>
              {selectedPaymentQrModal.paymentDetails.deadline && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Due Deadline:</span>
                  <strong className="text-rose-600 font-semibold">{selectedPaymentQrModal.paymentDetails.deadline}</strong>
                </div>
              )}
            </div>

            {/* Quick Actions */}
            <div className="flex flex-col sm:flex-row items-center gap-2 pt-2">
              <a
                href={`upi://pay?pa=${selectedPaymentQrModal.paymentDetails.upiId}&pn=${encodeURIComponent(selectedPaymentQrModal.paymentDetails.payeeName)}&am=${selectedPaymentQrModal.paymentDetails.amount}&cu=INR`}
                className="w-full py-3 px-4 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md"
              >
                <CreditCard className="w-4 h-4" />
                <span>Open in UPI App (GPay/PhonePe)</span>
              </a>

              <Button
                variant="outline"
                size="md"
                onClick={() => setSelectedPaymentQrModal(null)}
                className="w-full sm:w-auto"
              >
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 4: HUB SUBMISSION REVIEW MODAL */}
      {/* ------------------------------------------------------------- */}
      {selectedHubSubmission && (
        <Modal
          isOpen={Boolean(selectedHubSubmission)}
          onClose={() => setSelectedHubSubmission(null)}
          title="Hub Submission Details"
          maxWidth="lg"
        >
          <div className="space-y-4 pt-2 text-xs">
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Submission Title</span>
              <h4 className="font-heading font-extrabold text-lg text-slate-900">
                {selectedHubSubmission.listingTitle || "Engagement Response"}
              </h4>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <div>
                <span className="text-[10px] text-slate-400 font-medium uppercase">Type</span>
                <p className="font-bold text-slate-800 uppercase">{selectedHubSubmission.listingType}</p>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 font-medium uppercase">Date Submitted</span>
                <p className="font-semibold text-slate-800">
                  {new Date(selectedHubSubmission.createdAt || (selectedHubSubmission as any).submittedAt || Date.now()).toLocaleString("en-IN")}
                </p>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 font-medium uppercase">Status</span>
                <div className="pt-0.5">
                  {(() => {
                    const parentListing = listings.find((l) => l.id === selectedHubSubmission.listingId || l.slug === selectedHubSubmission.listingSlug);
                    const isNoApproval = parentListing?.requiresApproval === false;
                    const isApproved = (isNoApproval && selectedHubSubmission.status !== "rejected") || selectedHubSubmission.status === "approved";

                    if (selectedHubSubmission.status === "rejected") {
                      return (
                        <span className="inline-block font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                          Rejected
                        </span>
                      );
                    }
                    if (isApproved) {
                      return (
                        <span className="inline-block font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                          Approved
                        </span>
                      );
                    }
                    if (selectedHubSubmission.status === "resolved") {
                      return (
                        <span className="inline-block font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-cyan-100 text-cyan-800 border border-cyan-200">
                          Resolved
                        </span>
                      );
                    }
                    if (selectedHubSubmission.status === "reviewed") {
                      return (
                        <span className="inline-block font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                          Reviewed
                        </span>
                      );
                    }
                    return (
                      <span className="inline-block font-bold uppercase text-[10px] px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                        Pending
                      </span>
                    );
                  })()}
                </div>
              </div>
            </div>

            {selectedHubSubmission.answers && (
              <div className="space-y-2">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Submitted Answers</span>
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 max-h-48 overflow-y-auto">
                  {Object.entries(selectedHubSubmission.answers).map(([key, val]) => (
                    <div key={key} className="space-y-0.5 border-b border-slate-200/60 pb-1.5 last:border-0">
                      <span className="text-[10px] font-bold text-slate-500 uppercase">{key}:</span>
                      <p className="text-slate-800 font-medium">{typeof val === "object" ? JSON.stringify(val) : String(val)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-3 border-t border-slate-200">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedHubSubmission(null)}
              >
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* ------------------------------------------------------------- */}
      {/* OFFSCREEN CONTAINER (IDENTICAL DOM CONTAINER TO ADMIN PREVIEW) */}
      {/* ------------------------------------------------------------- */}
      {downloadingCert && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            left: "-9999px",
            top: "-9999px",
            width: "896px",
            zIndex: -100,
            pointerEvents: "none",
            opacity: 1,
          }}
        >
          <div className="p-5">
            <div className="space-y-4">
              <div className="bg-slate-100 p-4 rounded-2xl overflow-x-auto">
                <CertificateView
                  id={`export-cert-${downloadingCert.id}`}
                  certificate={downloadingCert}
                />
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
