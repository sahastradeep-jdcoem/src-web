"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Link from "next/link";
import { 
  Search, 
  Filter, 
  Download, 
  FileSpreadsheet,
  Eye, 
  CheckCircle2, 
  Clock, 
  QrCode, 
  Users, 
  Sparkles,
  Check,
  ShieldCheck,
  Trash2,
  Inbox,
  CreditCard,
  Receipt,
  BarChart3,
  HelpCircle,
  User,
  Table as TableIcon,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  ArrowRight,
  Calendar,
  Building2,
  GraduationCap,
  Printer,
  ExternalLink,
  FileText,
  Layers,
  Phone,
  Mail,
  Hash,
  AlertCircle,
  XCircle,
  Banknote,
  RefreshCw,
  RotateCcw,
  Copy,
  Award,
  AlertTriangle
} from "lucide-react";
import { RegistrationRecord, EventItem, SrcFormField, CustomQuestion } from "@/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { 
  getStoredEvents, 
  syncEventsFromFirestore, 
  subscribeToEvents,
  resolveTenureForEvent,
  canUserManageEvent
} from "@/lib/eventsStore";
import { 
  getDepartmentShortName, 
  resolveCanonicalDepartmentName, 
  getStoredDepartments, 
  subscribeToDepartments, 
  syncDepartmentsFromFirestore 
} from "@/lib/departmentsStore";
import { getStoredTenures, syncTenuresFromFirestore, subscribeToTenures, getCurrentTenure, getLatestAvailableTenure, CouncilTenure } from "@/lib/tenureStore";
import { getActiveTenure } from "@/lib/tenureEngine";
import { ScannableQRCode } from "@/components/ui/ScannableQRCode";
import { db, auth } from "@/lib/firebase/config";
import { doc, updateDoc, setDoc } from "firebase/firestore";
import { 
  checkInStudentPass, 
  getAllRegistrationsFromFirestore, 
  subscribeToRegistrationsFromFirestore, 
  deleteRegistrationFromFirestore,
  updateRegistrationRefundInFirestore,
  updateRegistrationPaymentStatus,
  subscribeToSiteContent,
  isTestPassRecord,
  isHubRecord
} from "@/lib/firebase/firestore";
import { PaymentConfigModal } from "@/components/admin/registrations/PaymentConfigModal";
import { SyncCashfreeModal } from "@/components/admin/payments/SyncCashfreeModal";
import { 
  getStoredPaymentConfig, 
  subscribeToPaymentConfig, 
  PaymentConfig 
} from "@/lib/paymentConfigStore";
import { useAuth } from "@/context/AuthContext";
import { isEntityOwnedByClub } from "@/types/rbac";

type ActiveTab = "summary" | "question" | "individual" | "table";

function formatIndianCurrency(amount: number): string {
  if (amount % 1 !== 0) {
    return amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return amount.toLocaleString("en-IN");
}

function getRegistrationTimestampMs(r: any): number {
  if (!r) return 0;
  const candidates = [
    r.registeredAt,
    r.createdAt,
    r.paidAt,
    r.timestamp,
  ];

  for (const val of candidates) {
    if (!val) continue;
    if (typeof val?.toDate === "function") {
      const d = val.toDate();
      if (!isNaN(d.getTime())) return d.getTime();
    }
    if (typeof val?.seconds === "number") {
      return val.seconds * 1000 + (val.nanoseconds ? val.nanoseconds / 1000000 : 0);
    }
    if (typeof val?._seconds === "number") {
      return val._seconds * 1000 + (val._nanoseconds ? val._nanoseconds / 1000000 : 0);
    }
    if (typeof val === "number") {
      return val > 1e11 ? val : val * 1000;
    }
    if (typeof val === "string") {
      if (/^\d{10,13}$/.test(val.trim())) {
        const num = Number(val.trim());
        return num > 1e11 ? num : num * 1000;
      }
      const parsed = new Date(val).getTime();
      if (!isNaN(parsed)) return parsed;
    }
  }
  return 0;
}

export default function AdminRegistrationsPage() {
  const { adminAccess, user, isOwner } = useAuth();
  const isClubOwner = adminAccess?.role === "CLUB_OWNER" && adminAccess.active !== false;
  const isScopedEventManager = !isOwner && (isClubOwner || adminAccess?.role === "EVENT_COORDINATOR" || Boolean(adminAccess?.hasEventCoordinatorAccess));
  const [registrations, setRegistrations] = useState<RegistrationRecord[]>([]);
  const [eventsList, setEventsList] = useState<EventItem[]>([]);
  const [tenuresList, setTenuresList] = useState<CouncilTenure[]>(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredTenures();
      } catch {}
    }
    return [];
  });
  const [departmentsList, setDepartmentsList] = useState<string[]>([]);
  const [userSelectedTenure, setUserSelectedTenure] = useState(false);
  const [selectedTenureId, setSelectedTenureId] = useState<string>(() => {
    return getActiveTenure().id;
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>("summary");
  const [selectedEventSlug, setSelectedEventSlug] = useState<string>("");
  
  // Event Autocomplete & Dropdown filter state
  const [eventSearchQuery, setEventSearchQuery] = useState("");
  const [isEventDropdownOpen, setIsEventDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);
  const eventDropdownRef = useRef<HTMLDivElement | null>(null);
  const optionsListRef = useRef<HTMLDivElement | null>(null);

  // Search & Filters for Table tab
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [tableSortOrder, setTableSortOrder] = useState<"asc" | "desc">("asc");
  
  // Question View State
  const [selectedQuestionIndex, setSelectedQuestionIndex] = useState(0);
  
  // Individual View State (0-indexed responder paging)
  const [individualIndex, setIndividualIndex] = useState(0);
  
  // Modal State
  const [selectedRecord, setSelectedRecord] = useState<RegistrationRecord | null>(null);
  const [checkInNotice, setCheckInNotice] = useState<string | null>(null);

  // Refund Management State
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [bulkRefunding, setBulkRefunding] = useState(false);
  const [bulkRefundProgress, setBulkRefundProgress] = useState({ current: 0, total: 0 });

  // UPI UTR Approval State
  const [copiedUtr, setCopiedUtr] = useState<string | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  // Payment Gateway & UPI Settings State
  const [isPaymentConfigOpen, setIsPaymentConfigOpen] = useState(false);
  const [isSyncCashfreeOpen, setIsSyncCashfreeOpen] = useState(false);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(getStoredPaymentConfig());

  useEffect(() => {
    setPaymentConfig(getStoredPaymentConfig());
    const unsub = subscribeToPaymentConfig((cfg) => setPaymentConfig(cfg));
    return unsub;
  }, []);

  // Load and sync events, tenures & departments from local store & Firestore
  useEffect(() => {
    setEventsList(getStoredEvents());
    syncEventsFromFirestore().then((evts) => {
      if (evts && evts.length > 0) setEventsList(evts);
    });

    const initialTenures = getStoredTenures();
    setTenuresList(initialTenures);
    if (!userSelectedTenure && initialTenures.length > 0) {
      const latest = getLatestAvailableTenure(initialTenures);
      if (latest) setSelectedTenureId(latest.id);
    }

    syncTenuresFromFirestore().then((res) => {
      if (res && res.length > 0) {
        setTenuresList(res);
        if (!userSelectedTenure) {
          const latest = getLatestAvailableTenure(res);
          if (latest) setSelectedTenureId(latest.id);
        }
      }
    });

    setDepartmentsList(getStoredDepartments());
    syncDepartmentsFromFirestore().then((depts) => {
      if (depts && depts.length > 0) setDepartmentsList(depts);
    });

    const unsubscribeEvents = subscribeToEvents((cloudEvts) => {
      if (cloudEvts && Array.isArray(cloudEvts) && cloudEvts.length > 0) {
        setEventsList(cloudEvts);
      }
    });

    const unsubscribeTenures = subscribeToTenures((cloudTenures) => {
      if (cloudTenures && Array.isArray(cloudTenures) && cloudTenures.length > 0) {
        setTenuresList(cloudTenures);
        if (!userSelectedTenure) {
          const latest = getLatestAvailableTenure(cloudTenures);
          if (latest) setSelectedTenureId(latest.id);
        }
      }
    });

    const unsubscribeDepts = subscribeToDepartments((cloudDepts) => {
      if (cloudDepts && Array.isArray(cloudDepts) && cloudDepts.length > 0) {
        setDepartmentsList(cloudDepts);
      }
    });

    const handleEventsUpdate = (e: any) => {
      if (e?.detail && Array.isArray(e.detail)) {
        setEventsList(e.detail);
      } else {
        setEventsList(getStoredEvents());
      }
    };
    window.addEventListener("src_events_updated", handleEventsUpdate);
    window.addEventListener("storage", handleEventsUpdate);

    const handleClickOutside = (event: MouseEvent) => {
      if (eventDropdownRef.current && !eventDropdownRef.current.contains(event.target as Node)) {
        setIsEventDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      unsubscribeEvents();
      unsubscribeTenures();
      unsubscribeDepts();
      window.removeEventListener("src_events_updated", handleEventsUpdate);
      window.removeEventListener("storage", handleEventsUpdate);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Sync event query param from URL on initial client load
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const evtParam = params.get("event");
      if (evtParam) {
        setSelectedEventSlug(evtParam);
      }
    }
  }, []);

  // Comprehensive catalog of all events (live store + past tenure snapshots)
  const allKnownEvents = useMemo(() => {
    const map = new Map<string, EventItem>();
    eventsList.forEach((e) => {
      if (e && (e.id || e.slug)) map.set(e.id || e.slug, e);
    });
    tenuresList.forEach((t) => {
      if (Array.isArray(t.events)) {
        t.events.forEach((e) => {
          if (e && (e.id || e.slug) && !map.has(e.id || e.slug)) {
            map.set(e.id || e.slug, e);
          }
        });
      }
    });
    return Array.from(map.values());
  }, [eventsList, tenuresList]);

  const formatRecords = (records: any[], activeDepts?: string[]): RegistrationRecord[] => {
    const depts = activeDepts && activeDepts.length > 0 ? activeDepts : (departmentsList.length > 0 ? departmentsList : getStoredDepartments());
    return records
      .filter((r: any) => !r.id?.startsWith("hub_") && !r.customAnswers?.isHubBallot && !r.customAnswers?.isHubSubmission && !r.eventTitle?.startsWith("[HUB]"))
      .map((r: any) => {
      // Determine the best ISO time string from r.paidAt, r.registeredAt, or r.createdAt
      let fullIsoTime = "";
      if (typeof r.paidAt === "string" && r.paidAt.includes("T")) {
        fullIsoTime = r.paidAt;
      } else if (typeof r.registeredAt === "string" && r.registeredAt.includes("T")) {
        fullIsoTime = r.registeredAt;
      } else if (r.createdAt) {
        if (typeof r.createdAt?.toDate === "function") {
          fullIsoTime = r.createdAt.toDate().toISOString();
        } else if (typeof r.createdAt?.seconds === "number") {
          fullIsoTime = new Date(r.createdAt.seconds * 1000).toISOString();
        } else if (typeof r.createdAt?._seconds === "number") {
          fullIsoTime = new Date(r.createdAt._seconds * 1000).toISOString();
        } else if (typeof r.createdAt === "string" && r.createdAt.includes("T")) {
          fullIsoTime = r.createdAt;
        }
      }

      const cleanRegisteredAt = fullIsoTime || r.registeredAt || (typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString());

      const cleanBt = (r.btId || "").trim().toUpperCase();
      let rawDept = (r.department || "").trim();

      // Check if rawDept is legacy, typo, or missing or degree
      if (!rawDept || rawDept.toLowerCase().includes("b.tech") || rawDept.toLowerCase().includes("bachelor") || rawDept.toLowerCase().includes("data science") || rawDept.toLowerCase() === "ds") {
        if (cleanBt.endsWith("DS") || cleanBt.includes("DS") || rawDept.toLowerCase().includes("data science") || rawDept.toLowerCase() === "ds") {
          rawDept = "CSE(Data Science)";
        } else if (cleanBt.endsWith("CY") || cleanBt.includes("CY") || rawDept.toLowerCase().includes("cyber")) {
          rawDept = "CSE(Cyber Security)";
        } else if (cleanBt.endsWith("AI") || cleanBt.includes("AI") || rawDept.toLowerCase().includes("artificial intelligence")) {
          rawDept = "CSE(AI)";
        } else if (cleanBt.endsWith("CS") || cleanBt.endsWith("CSE") || cleanBt.includes("CS")) {
          rawDept = "Computer Science and Engineering";
        } else if (cleanBt.endsWith("IT") || cleanBt.includes("IT")) {
          rawDept = "Information Technology";
        } else if (cleanBt.endsWith("CE") || cleanBt.includes("CE")) {
          rawDept = "Civil Engineering";
        } else if (cleanBt.endsWith("EE") || cleanBt.includes("EE")) {
          rawDept = "Electrical Engineering";
        } else if (cleanBt.endsWith("ME") || cleanBt.includes("ME")) {
          rawDept = "Mechanical Engineering";
        } else if (cleanBt.endsWith("ETC") || cleanBt.includes("ETC") || cleanBt.includes("EXTC")) {
          rawDept = "Electronics and Telecommunication Engineering";
        }
      }

      const canonicalDept = resolveCanonicalDepartmentName(rawDept, depts);

      // Self-heal Firestore document in background if it had a legacy department string
      if (typeof window !== "undefined" && db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY && r.id && !r.id.startsWith("hub_") && r.department !== canonicalDept) {
        updateDoc(doc(db, "registrations", r.id), {
          department: canonicalDept,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }

      // Auto-heal umbrella parent links if missing
      const matchedEvt = allKnownEvents.find((e) =>
        (e.id && (e.id.toLowerCase() === (r.eventId || "").toLowerCase() || e.id.toLowerCase() === (r.eventSlug || "").toLowerCase())) ||
        (e.slug && (e.slug.toLowerCase() === (r.eventSlug || "").toLowerCase() || e.slug.toLowerCase() === (r.eventId || "").toLowerCase())) ||
        (e.name && (e.name.toLowerCase() === (r.eventName || "").toLowerCase() || e.name.toLowerCase() === (r.eventTitle || "").toLowerCase()))
      );

      const enrichedEventName = r.eventTitle || r.eventName || matchedEvt?.name || "Event Delegate Pass";
      const enrichedEventSlug = r.eventSlug || matchedEvt?.slug || r.eventId || "";
      const enrichedParentId = r.parentEventId || matchedEvt?.parentEventId || undefined;
      const enrichedParentName = r.parentEventName || matchedEvt?.parentEventName || undefined;
      const enrichedSubBadge = r.subEventBadge || matchedEvt?.subEventBadge || undefined;

      const rawPaymentAmount = (r as any).paymentDetails?.amount;
      const resolvedAmount = Number(
        rawPaymentAmount !== undefined && Number(rawPaymentAmount) > 0
          ? rawPaymentAmount
          : ((r as any).amountPaid !== undefined ? (r as any).amountPaid : ((r as any).receivedAmount || 0))
      );

      return {
        ...r,
        id: r.id,
        registrationId: r.id,
        eventId: r.eventId || matchedEvt?.id || "",
        eventSlug: enrichedEventSlug,
        eventName: enrichedEventName,
        parentEventName: enrichedParentName,
        parentEventId: enrichedParentId,
        subEventBadge: enrichedSubBadge,
        participantName: r.leaderName || r.participantName || "Delegate",
        email: r.email,
        phone: r.phone,
        department: canonicalDept,
        year: r.year,
        teamType: (r.teamSize && r.teamSize > 1) || r.teamType === "Team" ? "Team" : "Individual",
        teamName: r.teamName,
        teamMembers: r.teamMembers ? r.teamMembers.map((m: any) => typeof m === "string" ? m : `${m.name} (${m.btId})`) : r.members?.map((m: any) => typeof m === "string" ? m : m.name),
        registeredAt: cleanRegisteredAt,
        createdAt: r.createdAt || fullIsoTime,
        paidAt: r.paidAt || (cleanRegisteredAt.includes("T") ? cleanRegisteredAt : undefined),
        status: r.status || "CONFIRMED",
        paymentStatus: r.paymentStatus || (resolvedAmount > 0 ? "PAID" : "FREE"),
        paymentId: r.paymentId,
        orderId: r.orderId,
        amountPaid: resolvedAmount,
        ticketCode: r.ticketCode || `${r.id.slice(0, 7)}-TK`,
        qrPayload: r.qrPayload || `SRC:PASS:${r.id}`,
        btId: r.btId,
        customAnswers: r.customAnswers,
        cancellationReason: r.cancellationReason,
        cancelledAt: r.cancelledAt,
        cancelledBy: r.cancelledBy,
        refundId: r.refundId,
        refundStatus: r.refundStatus,
        refundAmount: r.refundAmount,
        refundedAt: r.refundedAt,
      };
    });
  };

  const loadLocalRegistrations = () => {
    try {
      const localRecords = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      if (Array.isArray(localRecords) && localRecords.length > 0) {
        const cleaned = localRecords.filter((r: any) => !isTestPassRecord(r) && !isHubRecord(r));
        setRegistrations(formatRecords(cleaned));
      }
    } catch {}
  };

  useEffect(() => {
    // 1. Instant optimistic local render
    loadLocalRegistrations();

    // 2. Real-time multiplexed Firestore subscription (delivers initial cloud snapshot & all live deltas)
    const unsubscribe = subscribeToRegistrationsFromFirestore((cloudRegs) => {
      if (cloudRegs) {
        const cleaned = cloudRegs.filter((r: any) => !isTestPassRecord(r) && !isHubRecord(r));
        const formatted = formatRecords(cleaned);
        setRegistrations(formatted);
        try {
          localStorage.setItem("src_local_registrations", JSON.stringify(formatted));
        } catch {}
      }
    });

    const handleStorage = () => loadLocalRegistrations();
    window.addEventListener("storage", handleStorage);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  // Re-normalize registrations whenever department list updates
  useEffect(() => {
    if (departmentsList.length > 0 && registrations.length > 0) {
      setRegistrations((prev) => formatRecords(prev, departmentsList));
    }
  }, [departmentsList]);

  // Dual-Subscription for active checkout sessions to resolve exact gateway amounts (micro-paisa offsets) & orphaned paid passes
  const [completedSessionsMap, setCompletedSessionsMap] = useState<Map<string, number>>(new Map());
  const [completedSessionsFull, setCompletedSessionsFull] = useState<any[]>([]);
  const [isRecoveringSessionId, setIsRecoveringSessionId] = useState<string | null>(null);

  useEffect(() => {
    let unsub: (() => void) | null = null;
    (async () => {
      try {
        const { db } = await import("@/lib/firebase/config");
        const { collection, onSnapshot, query, limit, orderBy } = await import("firebase/firestore");
        if (db) {
          const q = query(collection(db, "active_checkout_sessions"), orderBy("createdAt", "desc"), limit(100));
          unsub = onSnapshot(q, (snap) => {
            const map = new Map<string, number>();
            const fullList: any[] = [];
            snap.forEach((d) => {
              const data = d.data();
              if (data?.status === "COMPLETED" && (data.orderId || d.id)) {
                const oid = String(data.orderId || d.id).trim();
                const amt = Number(data.receivedAmount || data.amount || 0);
                if (amt > 0) map.set(oid, amt);
                if (data.registrationData && typeof data.registrationData === "object") {
                  fullList.push({ ...data, orderId: oid });
                }
              }
            });
            setCompletedSessionsMap(map);
            setCompletedSessionsFull(fullList);
          });
        }
      } catch (e) {
        console.warn("Notice: active_checkout_sessions subscription note in registrations:", e);
      }
    })();
    return () => {
      if (unsub) unsub();
    };
  }, []);

  const handleRecoverOrphanedSession = async (session: any) => {
    const rd = session.registrationData;
    if (!rd || !db) return;
    setIsRecoveringSessionId(session.orderId);
    try {
      const slugPrefix = String(rd.eventSlug || "SRC").slice(0, 3).toUpperCase() || "SRC";
      const regId = String(
        session.registrationId ||
        rd.registrationId ||
        rd.id ||
        `SRC-${slugPrefix}-26-${String(session.orderId).slice(-6).toUpperCase()}`
      ).trim();
      const utr = String(session.utr || rd.paymentId || `RECOVERED-${Date.now().toString().slice(-6)}`).trim();
      const finalAmt = Number(session.receivedAmount || session.amount || rd.amountPaid || 0);
      const nowIso = new Date().toISOString();
      const isSynth = utr.startsWith("AUTO-PTM-");
      const cleanPayload = JSON.parse(
        JSON.stringify({
          ...rd,
          id: regId,
          registrationId: regId,
          orderId: session.orderId,
          status: "CONFIRMED",
          paymentStatus: "PAID",
          paymentId: utr,
          paidAt: session.completedAt || nowIso,
          amountPaid: finalAmt,
          verifiedBy: "Admin Session Recovery (PayHook Verified)",
          verifiedAt: nowIso,
          recoveredFromSession: true,
          paymentDetails: {
            ...(rd.paymentDetails || {}),
            paymentStatus: "PAID",
            utr,
            amount: finalAmt,
            verifiedAt: nowIso,
            ...(isSynth ? { syntheticUtr: utr, gatewaySignalId: utr } : { bankUtr: utr }),
          },
        })
      );
      await setDoc(doc(db, "registrations", regId), cleanPayload, { merge: true });
      await setDoc(doc(db, "active_checkout_sessions", session.orderId), { registrationId: regId }, { merge: true });
      setCheckInNotice(`Recovered paid pass for ${cleanPayload.participantName || "Student"} (${regId}).`);
      setTimeout(() => setCheckInNotice(null), 5000);
    } catch (err: any) {
      console.error("Failed to recover orphaned session:", err);
      alert("Could not recover pass: " + (err?.message || "Unknown error"));
    } finally {
      setIsRecoveringSessionId(null);
    }
  };

  // Enriched registrations resolving exact micro-paisa gateway revenue
  const enrichedRegistrations = useMemo(() => {
    return registrations.map((r) => {
      const sessionAmt = r.orderId ? completedSessionsMap.get(r.orderId) : undefined;
      const actualAmt = Number(sessionAmt || (r as any).paymentDetails?.amount || r.amountPaid || 0);
      if (actualAmt > 0 && Math.abs((r.amountPaid || 0) - actualAmt) > 0.005) {
        return {
          ...r,
          amountPaid: actualAmt,
          paymentDetails: {
            ...((r as any).paymentDetails || {}),
            amount: actualAmt,
          },
        };
      }
      return r;
    });
  }, [registrations, completedSessionsMap]);

  // Self-heal Firestore registration amount if discrepancy exists
  const selfHealedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (enrichedRegistrations.length === 0) return;
    for (const r of enrichedRegistrations) {
      if (selfHealedIdsRef.current.has(r.id)) continue;
      const sessionAmt = r.orderId ? completedSessionsMap.get(r.orderId) : undefined;
      if (sessionAmt && sessionAmt > 0 && Math.abs((r.amountPaid || 0) - sessionAmt) < 0.005) {
        const rawReg = registrations.find((item) => item.id === r.id);
        if (rawReg && Math.abs((rawReg.amountPaid || 0) - sessionAmt) > 0.005) {
          selfHealedIdsRef.current.add(r.id);
          (async () => {
            try {
              const { db } = await import("@/lib/firebase/config");
              const { doc, updateDoc } = await import("firebase/firestore");
              if (db && r.id) {
                await updateDoc(doc(db, "registrations", r.id), {
                  amountPaid: sessionAmt,
                  "paymentDetails.amount": sessionAmt,
                });
              }
            } catch {}
          })();
        }
      }
    }
  }, [enrichedRegistrations, registrations, completedSessionsMap]);

  // Helper to determine if a registration record strictly belongs to the user's club or event coordinator scope
  const isRegistrationOwned = useCallback((r: any) => {
    if (!isScopedEventManager) return true;
    if (!r) return false;
    if (isClubOwner && isEntityOwnedByClub(r, adminAccess)) return true;
    const rSlug = (r.eventSlug || "").toLowerCase();
    const rId = (r.eventId || "").toLowerCase();
    const rName = (r.eventName || "").toLowerCase();
    const rParentId = (r.parentEventId || "").toLowerCase();
    const rParentSlug = (r.parentEventSlug || "").toLowerCase();
    const rParentName = (r.parentEventName || "").toLowerCase();

    // 1. Direct event check
    const directEvent = allKnownEvents.find((e) =>
      (e.id && (e.id.toLowerCase() === rId || e.id.toLowerCase() === rSlug)) ||
      (e.slug && (e.slug.toLowerCase() === rSlug || e.slug.toLowerCase() === rId)) ||
      (e.name && e.name.toLowerCase() === rName)
    );
    if (directEvent) {
      return canUserManageEvent(directEvent, adminAccess, user?.btId, allKnownEvents);
    }

    // 2. Parent umbrella event check
    if (rParentId || rParentSlug || rParentName) {
      const parentEvent = allKnownEvents.find((e) =>
        (rParentId && e.id && e.id.toLowerCase() === rParentId) ||
        (rParentSlug && e.slug && e.slug.toLowerCase() === rParentSlug) ||
        (rParentName && e.name && e.name.toLowerCase() === rParentName)
      );
      if (parentEvent) {
        return canUserManageEvent(parentEvent, adminAccess, user?.btId, allKnownEvents);
      }
    }
    return false;
  }, [isScopedEventManager, isClubOwner, adminAccess, user?.btId, allKnownEvents]);

  // Events available in selected tenure
  const tenureFilteredEvents = useMemo(() => {
    let result: EventItem[] = [];
    const matchedTenure = tenuresList.find((t) => t.id === selectedTenureId);
    if (selectedTenureId === "all" || !matchedTenure) {
      if (selectedTenureId === "all") {
        result = eventsList;
      } else {
        result = eventsList.filter((e) => {
          const resolved = resolveTenureForEvent(e, tenuresList);
          return resolved ? resolved.id === selectedTenureId : e.tenureId === selectedTenureId;
        });
      }
    } else if (matchedTenure.isCurrent || matchedTenure.status === "active") {
      result = eventsList.filter((e) => {
        const resolved = resolveTenureForEvent(e, tenuresList);
        return resolved ? resolved.id === matchedTenure.id : (e.tenureId === matchedTenure.id || !e.tenureId);
      });
    } else {
      // Past tenure: load past tenure events only when user changes the filter manually
      const snapshotEvents = Array.isArray(matchedTenure.events) ? matchedTenure.events : [];
      const pastFromStore = eventsList.filter((e) => {
        const resolved = resolveTenureForEvent(e, tenuresList);
        return resolved ? resolved.id === matchedTenure.id : e.tenureId === matchedTenure.id;
      });

      const map = new Map<string, EventItem>();
      [...snapshotEvents, ...pastFromStore].forEach((ev) => {
        if (ev && (ev.id || ev.slug)) map.set(ev.id || ev.slug, ev);
      });
      result = Array.from(map.values());
    }

    // STRICT INVARIANT: If scoped event manager (Club Owner or Event Coordinator), filter ALL results down strictly to their assigned events
    if (isScopedEventManager) {
      return result.filter((event) => canUserManageEvent(event, adminAccess, user?.btId, allKnownEvents));
    }
    return result;
  }, [eventsList, selectedTenureId, tenuresList, isScopedEventManager, adminAccess, user?.btId, allKnownEvents]);

  // Autocomplete / search filtered events for dropdown
  const filteredDropdownEvents = useMemo(() => {
    if (!eventSearchQuery.trim()) return tenureFilteredEvents;
    const q = eventSearchQuery.toLowerCase();
    return tenureFilteredEvents.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.slug.toLowerCase().includes(q) ||
        (e.category && e.category.toLowerCase().includes(q))
    );
  }, [tenureFilteredEvents, eventSearchQuery]);

  const clubScopedRegistrations = useMemo(() => {
    return registrations.filter(isRegistrationOwned);
  }, [registrations, isRegistrationOwned]);

  // Selectable event options list for keyboard navigation and rendering
  const selectableEventOptions = useMemo(() => {
    const allOption = {
      slug: "all",
      name: isClubOwner ? `${adminAccess?.clubName || "My Club"} Events & Forms` : "All Events & Forms",
      category: "Overview",
      count: clubScopedRegistrations.length,
      isAll: true,
    };

    const eventOptions = filteredDropdownEvents.map((evt) => {
      // Find all child events if this is an umbrella parent fest
      const childEvents = evt.isParentFest
        ? allKnownEvents.filter(
            (e) =>
              (e.parentEventId && (e.parentEventId === evt.id || e.parentEventId === evt.slug)) ||
              (e.parentEventSlug && (e.parentEventSlug === evt.slug || e.parentEventSlug === evt.id)) ||
              (e.parentEventName && e.parentEventName.toLowerCase().trim() === evt.name.toLowerCase().trim())
          )
        : [];
      const childSlugs = new Set(childEvents.map((c) => (c.slug || "").toLowerCase()));
      const childIds = new Set(childEvents.map((c) => (c.id || "").toLowerCase()));
      const childNames = new Set(childEvents.map((c) => (c.name || "").toLowerCase()));

      const count = clubScopedRegistrations.filter((r) => {
        const rName = (r.eventName || "").toLowerCase();
        const rSlug = (r.eventSlug || "").toLowerCase();
        const rId = (r.eventId || "").toLowerCase();
        const rParentId = (r.parentEventId || "").toLowerCase();
        const rParentName = (r.parentEventName || "").toLowerCase();

        // Direct match
        if (
          rName === evt.name.toLowerCase() ||
          rSlug === evt.slug.toLowerCase() ||
          rId === evt.id.toLowerCase() ||
          rId === evt.slug.toLowerCase() ||
          rSlug === evt.id.toLowerCase()
        ) {
          return true;
        }

        // Umbrella aggregation: if this is a parent fest, count all sub-competition registrations
        if (evt.isParentFest) {
          if (
            childNames.has(rName) ||
            childSlugs.has(rSlug) ||
            childIds.has(rId) ||
            childSlugs.has(rId) ||
            childIds.has(rSlug) ||
            rParentId === evt.id.toLowerCase() ||
            rParentId === evt.slug.toLowerCase() ||
            (rParentName && rParentName === evt.name.toLowerCase())
          ) {
            return true;
          }
        }
        return false;
      }).length;

      return {
        slug: evt.slug,
        name: evt.parentEventName ? `${evt.name} (Part of ${evt.parentEventName})` : evt.name,
        category: evt.isParentFest ? "Umbrella Event" : (evt.category || "Event"),
        count,
        isAll: false,
      };
    });

    return [allOption, ...eventOptions];
  }, [filteredDropdownEvents, clubScopedRegistrations, allKnownEvents, isClubOwner, adminAccess?.clubName]);

  // Keep highlighted index in sync when search changes
  useEffect(() => {
    if (eventSearchQuery.trim() && selectableEventOptions.length > 1) {
      setHighlightedIndex(1); // highlight the first matching event
    } else {
      setHighlightedIndex(0);
    }
  }, [eventSearchQuery, selectableEventOptions.length]);

  // Auto-scroll highlighted option into view
  useEffect(() => {
    if (isEventDropdownOpen && optionsListRef.current) {
      const el = optionsListRef.current.querySelector(`[data-option-index="${highlightedIndex}"]`);
      if (el) {
        el.scrollIntoView({ block: "nearest" });
      }
    }
  }, [highlightedIndex, isEventDropdownOpen]);

  const handleSelectEventOption = (slug: string) => {
    setSelectedEventSlug(slug);
    setIsEventDropdownOpen(false);
    setEventSearchQuery("");
    setIndividualIndex(0);
  };

  const handleEventInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isEventDropdownOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setIsEventDropdownOpen(true);
        setHighlightedIndex(selectableEventOptions.length > 1 && selectedEventSlug !== "all" ? 1 : 0);
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev < selectableEventOptions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev > 0 ? prev - 1 : selectableEventOptions.length - 1
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (selectableEventOptions[highlightedIndex]) {
        handleSelectEventOption(selectableEventOptions[highlightedIndex].slug);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setIsEventDropdownOpen(false);
    }
  };

  // Current active event object (if filtered to a specific event)
  const currentSelectedEventObj = useMemo(() => {
    if (!selectedEventSlug || selectedEventSlug === "all") return null;
    return (
      allKnownEvents.find(
        (e) =>
          e.slug.toLowerCase() === selectedEventSlug.toLowerCase() ||
          e.name.toLowerCase() === selectedEventSlug.toLowerCase() ||
          e.id.toLowerCase() === selectedEventSlug.toLowerCase()
      ) || null
    );
  }, [selectedEventSlug, allKnownEvents]);

  const orphanedCompletedSessions = useMemo(() => {
    if (completedSessionsFull.length === 0) return [];
    const existingOrderIds = new Set(registrations.map((r) => String(r.orderId || "").trim()).filter(Boolean));
    const existingRegIds = new Set(registrations.flatMap((r) => [r.id, r.registrationId].filter(Boolean).map((x) => String(x).trim())));

    return completedSessionsFull.filter((s) => {
      if (existingOrderIds.has(s.orderId)) return false;
      if (s.registrationId && existingRegIds.has(String(s.registrationId).trim())) return false;
      if (selectedEventSlug && selectedEventSlug !== "all") {
        const rd = s.registrationData || {};
        const target = selectedEventSlug.toLowerCase();
        const sSlug = String(rd.eventSlug || "").toLowerCase();
        const sName = String(rd.eventName || s.eventName || "").toLowerCase();
        const sId = String(rd.eventId || s.eventId || "").toLowerCase();
        const matchesCurrent =
          sSlug === target ||
          sName === target ||
          sId === target ||
          (currentSelectedEventObj &&
            (sSlug === currentSelectedEventObj.slug.toLowerCase() ||
              sName === currentSelectedEventObj.name.toLowerCase() ||
              sId === currentSelectedEventObj.id.toLowerCase()));
        if (!matchesCurrent) return false;
      }
      return true;
    });
  }, [completedSessionsFull, registrations, selectedEventSlug, currentSelectedEventObj]);

  // Child events under currently selected umbrella festival
  const childEvents = useMemo(() => {
    if (!currentSelectedEventObj || !selectedEventSlug || selectedEventSlug === "all") return [];
    const pId = (currentSelectedEventObj.id || "").toLowerCase();
    const pSlug = (currentSelectedEventObj.slug || "").toLowerCase();
    const pName = (currentSelectedEventObj.name || "").toLowerCase().trim();

    return allKnownEvents.filter((e) => {
      if (e.id === currentSelectedEventObj.id || e.slug === currentSelectedEventObj.slug) return false;
      const eParentId = (e.parentEventId || "").toLowerCase();
      const eParentSlug = (e.parentEventSlug || "").toLowerCase();
      const eParentName = (e.parentEventName || "").toLowerCase().trim();

      return (
        (eParentId && (eParentId === pId || eParentId === pSlug)) ||
        (eParentSlug && (eParentSlug === pSlug || eParentSlug === pId)) ||
        (eParentName && eParentName === pName)
      );
    });
  }, [currentSelectedEventObj, selectedEventSlug, allKnownEvents]);

  const isUmbrellaSelected = useMemo(() => {
    if (!currentSelectedEventObj || !selectedEventSlug || selectedEventSlug === "all") return false;
    return Boolean(currentSelectedEventObj.isParentFest || childEvents.length > 0);
  }, [currentSelectedEventObj, selectedEventSlug, childEvents]);

  // Filter registrations by currently selected tenure & event (including umbrella event aggregation)
  const eventRegistrations = useMemo(() => {
    // If no event filter is chosen yet, return empty list to prevent initial load lag
    if (!selectedEventSlug) return [];

    let list = enrichedRegistrations.filter(isRegistrationOwned);

    // Filter by tenure
    if (selectedTenureId !== "all") {
      const currentTenure = tenuresList.find((t) => t.id === selectedTenureId);
      if (!currentTenure) return list;

      const tenureEvents = tenureFilteredEvents;
      const tenureEventSlugs = new Set(tenureEvents.map((e) => (e.slug || "").toLowerCase()));
      const tenureEventNames = new Set(tenureEvents.map((e) => (e.name || "").toLowerCase()));
      const tenureEventIds = new Set(tenureEvents.map((e) => (e.id || "").toLowerCase()));

      const targetId = selectedTenureId.toLowerCase().trim();
      const targetLabel = (currentTenure.label || "").toLowerCase().trim();
      const targetYearDigits = (currentTenure.academicYear || currentTenure.label || "").replace(/[^0-9]/g, "");

      const tenureStartMs = currentTenure.startDate ? new Date(currentTenure.startDate).getTime() : NaN;
      const tenureEndMs = currentTenure.endDate ? new Date(currentTenure.endDate).getTime() : NaN;
      const isActiveTenure = !!(currentTenure.isCurrent || currentTenure.status === "active");

      list = list.filter((r: any) => {
        const rSlug = (r.eventSlug || "").toLowerCase();
        const rId = (r.eventId || "").toLowerCase();
        const rName = (r.eventName || "").toLowerCase();

        // 1. Authoritative Event Match:
        // Find the event object across all known events and resolve its actual tenure using resolveTenureForEvent
        const matchedEvent = allKnownEvents.find((e) =>
          (e.id && (e.id.toLowerCase() === rId || e.id.toLowerCase() === rSlug)) ||
          (e.slug && (e.slug.toLowerCase() === rSlug || e.slug.toLowerCase() === rId)) ||
          (e.name && e.name.toLowerCase() === rName)
        );

        if (matchedEvent) {
          const evTenure = resolveTenureForEvent(matchedEvent, tenuresList);
          if (evTenure) {
            return evTenure.id === selectedTenureId;
          }
        }

        // 2. Direct membership in this tenure's event set
        if (
          (rSlug && (tenureEventSlugs.has(rSlug) || tenureEventIds.has(rSlug))) ||
          (rId && (tenureEventIds.has(rId) || tenureEventSlugs.has(rId))) ||
          (rName && tenureEventNames.has(rName))
        ) {
          return true;
        }

        // 3. Fallback: Direct match on explicit tenureId (only when event cannot be resolved)
        if (r.tenureId) {
          const cleanTid = r.tenureId.toLowerCase().trim();
          const rYearDigits = cleanTid.replace(/[^0-9]/g, "");
          if (
            cleanTid === targetId ||
            cleanTid === targetLabel ||
            cleanTid.includes(targetLabel) ||
            targetId.includes(cleanTid) ||
            (targetYearDigits && rYearDigits && (targetYearDigits.includes(rYearDigits) || rYearDigits.includes(targetYearDigits)))
          ) {
            return true;
          }
          return false;
        }

        // 4. Fallback timestamp check within tenure boundaries
        if (!isNaN(tenureStartMs)) {
          const targetTime = r.paidAt || r.registeredAt || r.createdAt || r.timestamp;
          if (targetTime) {
            const t = new Date(targetTime).getTime();
            if (!isNaN(t)) {
              if (isActiveTenure && t >= tenureStartMs) {
                return true;
              }
              if (!isActiveTenure && !isNaN(tenureEndMs) && t >= tenureStartMs && t <= tenureEndMs) {
                return true;
              }
            }
          }
        }

        return false;
      });
    }

    // Filter by event
    if (selectedEventSlug !== "all") {
      const childNames = new Set<string>();
      const childSlugs = new Set<string>();
      const childIds = new Set<string>();

      if (isUmbrellaSelected) {
        childEvents.forEach((e) => {
          if (e.name) childNames.add(e.name.toLowerCase());
          if (e.slug) childSlugs.add(e.slug.toLowerCase());
          if (e.id) childIds.add(e.id.toLowerCase());
        });
      }

      list = list.filter((r) => {
        const rName = (r.eventName || "").toLowerCase();
        const rSlug = (r.eventSlug || "").toLowerCase();
        const rId = (r.eventId || "").toLowerCase();
        const rParentId = (r.parentEventId || "").toLowerCase();
        const rParentName = (r.parentEventName || "").toLowerCase();

        const matchesDirect =
          rName === selectedEventSlug.toLowerCase() ||
          rSlug === selectedEventSlug.toLowerCase() ||
          rId === selectedEventSlug.toLowerCase() ||
          (currentSelectedEventObj && (
            rName === currentSelectedEventObj.name.toLowerCase() ||
            rSlug === currentSelectedEventObj.slug.toLowerCase() ||
            rId === currentSelectedEventObj.id.toLowerCase()
          ));

        const matchesChild =
          childNames.has(rName) ||
          childSlugs.has(rSlug) ||
          childIds.has(rId) ||
          childSlugs.has(rId) ||
          childIds.has(rSlug) ||
          (currentSelectedEventObj && (
            rParentId === currentSelectedEventObj.id.toLowerCase() ||
            rParentId === currentSelectedEventObj.slug.toLowerCase() ||
            (rParentName && rParentName === currentSelectedEventObj.name.toLowerCase())
          ));

        return matchesDirect || matchesChild;
      });
    }

    // Chronological Sort (Oldest first / ascending by registration timestamp)
    // Ensures the first person to register receives registration sequence #1,
    // the second gets #2, and the 33rd gets #33.
    list.sort((a, b) => {
      const timeA = getRegistrationTimestampMs(a);
      const timeB = getRegistrationTimestampMs(b);
      if (timeA !== timeB) return timeA - timeB;
      return String(a.id || "").localeCompare(String(b.id || ""));
    });

    return list;
  }, [enrichedRegistrations, isRegistrationOwned, selectedTenureId, tenuresList, tenureFilteredEvents, selectedEventSlug, currentSelectedEventObj, allKnownEvents, isUmbrellaSelected, childEvents]);

  // Export Excel button is enabled only after selecting a specific event filter
  const isExportDisabled = !selectedEventSlug || selectedEventSlug === "all" || eventRegistrations.length === 0;

  // Filtered registrations for the Table tab (with search, status & sort order)
  const tableFilteredRegistrations = useMemo(() => {
    const filtered = eventRegistrations.filter((r) => {
      const matchesSearch =
        r.participantName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.registrationId.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.eventName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (r.paymentId && r.paymentId.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (r.btId && r.btId.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (r.department && r.department.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesStatus =
        statusFilter === "All" ||
        (statusFilter === "REFUNDED" && (r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED")) ||
        (statusFilter === "CONFIRMED" && r.status === "CONFIRMED" && r.refundStatus !== "PROCESSED" && r.paymentStatus !== "REFUNDED") ||
        (statusFilter === "PENDING" && (r.paymentStatus === "PENDING" || r.status === "PENDING")) ||
        (statusFilter !== "REFUNDED" && statusFilter !== "CONFIRMED" && statusFilter !== "PENDING" && r.status === statusFilter);

      return matchesSearch && matchesStatus;
    });

    if (tableSortOrder === "desc") {
      return [...filtered].reverse();
    }
    return filtered;
  }, [eventRegistrations, searchQuery, statusFilter, tableSortOrder]);

  // Summary Metrics for the active event scope
  const metrics = useMemo(() => {
    const total = eventRegistrations.length;
    const checkedIn = eventRegistrations.filter((r) => r.status === "CHECKED_IN").length;
    
    // Strict invariant: Refunded and Cancelled transactions must NEVER be counted as revenue
    const revenue = eventRegistrations.reduce((sum, r) => {
      if (r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED" || r.status === "CANCELLED") {
        return sum;
      }
      if (r.paymentStatus === "PAID") {
        return sum + (r.amountPaid || 0);
      }
      return sum;
    }, 0);

    const paidCount = eventRegistrations.filter(
      (r) => r.paymentStatus === "PAID" && r.status !== "CANCELLED" && r.refundStatus !== "PROCESSED"
    ).length;
    const pendingPaymentCount = eventRegistrations.filter((r) => r.paymentStatus === "PENDING").length;
    const teamCount = eventRegistrations.filter((r) => r.teamType === "Team").length;
    const soloCount = total - teamCount;

    // Department breakdown
    const depts: Record<string, number> = {};
    eventRegistrations.forEach((r) => {
      const d = resolveCanonicalDepartmentName(r.department, departmentsList) || "Unspecified";
      depts[d] = (depts[d] || 0) + 1;
    });

    // Year breakdown
    const years: Record<string, number> = {};
    eventRegistrations.forEach((r) => {
      const y = r.year || "Unspecified";
      years[y] = (years[y] || 0) + 1;
    });

    const refundedCount = eventRegistrations.filter(
      (r) => r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED"
    ).length;
    const refundedAmount = eventRegistrations.reduce(
      (sum, r) => sum + (r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED" ? (r.refundAmount || r.amountPaid || 0) : 0),
      0
    );
    const eligibleForRefund = eventRegistrations.filter(
      (r) =>
        ((r.amountPaid && r.amountPaid > 0) || r.paymentStatus === "PAID") &&
        r.refundStatus !== "PROCESSED" &&
        r.paymentStatus !== "REFUNDED" &&
        r.paymentId &&
        r.paymentId !== "N/A"
    );

    return {
      total,
      checkedIn,
      checkedInPct: total > 0 ? Math.round((checkedIn / total) * 100) : 0,
      revenue,
      paidCount,
      pendingPaymentCount,
      freeCount: total - paidCount,
      teamCount,
      soloCount,
      refundedCount,
      refundedAmount,
      eligibleForRefund,
      eligibleForRefundCount: eligibleForRefund.length,
      departments: Object.entries(depts).sort((a, b) => b[1] - a[1]),
      years: Object.entries(years).sort((a, b) => b[1] - a[1]),
    };
  }, [eventRegistrations, departmentsList]);

  // Sub-event / competition distribution when an umbrella festival filter is active
  const subEventDistribution = useMemo(() => {
    if (!isUmbrellaSelected || !currentSelectedEventObj) return [];

    const countsMap = new Map<string, { name: string; count: number; category?: string; slug?: string }>();

    // 1. Seed all known child events configured under this umbrella festival
    childEvents.forEach((child) => {
      countsMap.set(child.name, {
        name: child.name,
        count: 0,
        category: child.category || "Competition",
        slug: child.slug,
      });
    });

    const pName = (currentSelectedEventObj.name || "").toLowerCase().trim();
    const pSlug = (currentSelectedEventObj.slug || "").toLowerCase().trim();
    const pId = (currentSelectedEventObj.id || "").toLowerCase().trim();

    // 2. Count registrations
    eventRegistrations.forEach((r) => {
      const rName = (r.eventName || "").trim();
      const rSlug = (r.eventSlug || "").trim().toLowerCase();
      const rId = (r.eventId || "").trim().toLowerCase();
      const rBadge = (r.subEventBadge || "").trim();

      // Check if registration directly matches any known child event
      const matchedChild = childEvents.find((c) => {
        const cName = c.name.toLowerCase().trim();
        const cSlug = (c.slug || "").toLowerCase().trim();
        const cId = (c.id || "").toLowerCase().trim();

        return (
          (rName && rName.toLowerCase() === cName) ||
          (rSlug && (rSlug === cSlug || rSlug === cId)) ||
          (rId && (rId === cId || rId === cSlug)) ||
          (rBadge && rBadge.toLowerCase() === cName)
        );
      });

      if (matchedChild) {
        const item = countsMap.get(matchedChild.name);
        if (item) {
          item.count += 1;
        } else {
          countsMap.set(matchedChild.name, {
            name: matchedChild.name,
            count: 1,
            category: matchedChild.category || "Competition",
            slug: matchedChild.slug,
          });
        }
        return;
      }

      // Check if subEventBadge specifies a distinct competition
      if (rBadge && rBadge.toLowerCase() !== pName) {
        const item = countsMap.get(rBadge);
        if (item) {
          item.count += 1;
        } else {
          countsMap.set(rBadge, {
            name: rBadge,
            count: 1,
            category: "Sub-Event",
          });
        }
        return;
      }

      // Check if rName is a distinct sub-event name different from the parent festival
      if (rName && rName.toLowerCase() !== pName) {
        const item = countsMap.get(rName);
        if (item) {
          item.count += 1;
        } else {
          countsMap.set(rName, {
            name: rName,
            count: 1,
            category: "Competition",
          });
        }
        return;
      }

      // Otherwise, registration is for the umbrella festival itself (General Entry / Main Fest Pass)
      const generalLabel = `${currentSelectedEventObj.name} (General Pass)`;
      const item = countsMap.get(generalLabel);
      if (item) {
        item.count += 1;
      } else {
        countsMap.set(generalLabel, {
          name: generalLabel,
          count: 1,
          category: "General Pass",
        });
      }
    });

    return Array.from(countsMap.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
  }, [isUmbrellaSelected, currentSelectedEventObj, childEvents, eventRegistrations]);

  // Helper to format question types into friendly display labels
  const getQuestionTypeLabel = (type?: string) => {
    switch (type) {
      case "short_text": return "Short Answer";
      case "long_text": return "Paragraph";
      case "multiple_choice": return "Multiple Choice";
      case "checkboxes": return "Checkboxes";
      case "dropdown": return "Dropdown";
      default: return "Custom Field";
    }
  };

  // Helper to extract clean answer string/array
  const getAnswerValue = (raw: any): any => {
    if (raw === undefined || raw === null) return "";
    if (typeof raw === "object" && !Array.isArray(raw)) {
      if ("value" in raw) return raw.value;
      if ("answer" in raw) return raw.answer;
    }
    return raw;
  };

  // Build a comprehensive Question Meta Map from eventsList and registration records
  const questionMetaMap = useMemo(() => {
    const map = new Map<string, { id: string; question: string; type: string; options?: string[]; eventName?: string }>();
    
    // 1. Map from all loaded events
    eventsList.forEach((evt) => {
      if (evt.customQuestions && Array.isArray(evt.customQuestions)) {
        evt.customQuestions.forEach((q) => {
          if (q && q.id) {
            map.set(q.id, {
              id: q.id,
              question: q.question || "Custom Question",
              type: q.type || "short_text",
              options: q.options || [],
              eventName: evt.name,
            });
          }
        });
      }
    });

    // 2. Scan all registrations for any embedded question definitions
    registrations.forEach((r) => {
      if (r.customAnswers && typeof r.customAnswers === "object") {
        Object.entries(r.customAnswers).forEach(([k, v]) => {
          if (v && typeof v === "object" && "question" in v) {
            const qTitle = (v as any).question;
            if (qTitle && !qTitle.startsWith("q-")) {
              map.set(k, {
                id: k,
                question: qTitle,
                type: (v as any).type || "short_text",
                options: (v as any).options || [],
                eventName: r.eventName,
              });
            }
          }
        });
      }
    });

    return map;
  }, [eventsList, registrations]);

  // Robust Resolver: extracts clean title, type, and options for any question key
  const getQuestionInfo = (key: string, eventName?: string, r?: RegistrationRecord) => {
    // 1. Check if structured inside registration
    if (r?.customAnswers && typeof r.customAnswers[key] === "object" && r.customAnswers[key] !== null) {
      const obj = r.customAnswers[key] as any;
      if (obj.question && !obj.question.startsWith("q-")) {
        return {
          id: key,
          title: obj.question,
          type: obj.type || "short_text",
          options: obj.options || [],
        };
      }
    }

    // 2. Check questionMetaMap
    const meta = questionMetaMap.get(key);
    if (meta && meta.question && !meta.question.startsWith("q-")) {
      return {
        id: key,
        title: meta.question,
        type: meta.type,
        options: meta.options || [],
      };
    }

    // 3. Search across all eventsList
    for (const evt of eventsList) {
      if (evt.customQuestions) {
        const found = evt.customQuestions.find((q) => q.id === key);
        if (found && found.question && !found.question.startsWith("q-")) {
          return {
            id: key,
            title: found.question,
            type: found.type,
            options: found.options || [],
          };
        }
      }
    }

    // 4. If key is already human-readable text
    if (!key.startsWith("q-")) {
      return {
        id: key,
        title: key,
        type: "short_text",
        options: [],
      };
    }

    // 5. Match by event positional index if event is known
    const targetEvtName = eventName || selectedEventSlug;
    if (targetEvtName && targetEvtName !== "all") {
      const evt = eventsList.find((e) => e.name.toLowerCase() === targetEvtName.toLowerCase() || e.slug.toLowerCase() === targetEvtName.toLowerCase());
      if (evt?.customQuestions && evt.customQuestions.length > 0) {
        const idx = evt.customQuestions.findIndex((q) => q.id === key);
        if (idx !== -1) {
          const q = evt.customQuestions[idx];
          return { id: key, title: q.question, type: q.type, options: q.options || [] };
        }
        // If question count matches single custom question
        if (evt.customQuestions.length === 1) {
          const q = evt.customQuestions[0];
          return { id: key, title: q.question, type: q.type, options: q.options || [] };
        }
      }
    }

    // 6. Friendly fallback label
    return {
      id: key,
      title: "Event Participant Response",
      type: "short_text",
      options: [],
    };
  };

  // Questions available for the Question tab & Summary custom questions
  const availableQuestions = useMemo(() => {
    const questions: {
      id: string;
      title: string;
      type: string;
      options?: string[];
      isStandard?: boolean;
    }[] = [
      { id: "participantName", title: "Full Name & BT ID", type: "short_text", isStandard: true },
      { id: "department", title: "Department / Branch", type: "dropdown", isStandard: true },
      { id: "year", title: "Academic Year", type: "dropdown", isStandard: true },
      { id: "teamType", title: "Participation Format", type: "multiple_choice", options: ["Individual", "Team"], isStandard: true },
      { id: "paymentStatus", title: "Payment & Pass Status", type: "multiple_choice", options: ["FREE", "PAID"], isStandard: true },
    ];

    // If a specific event is selected and has defined custom questions
    if (currentSelectedEventObj?.customQuestions && currentSelectedEventObj.customQuestions.length > 0) {
      currentSelectedEventObj.customQuestions.forEach((q) => {
        if (q.type !== "note" && q.type !== "section" && q.type !== "whatsapp_link" && (q.type as string) !== "whatsapp") {
          questions.push({
            id: q.id,
            title: q.question || "Custom Question",
            type: q.type,
            options: q.options || [],
            isStandard: false,
          });
        }
      });
    } else {
      // Find all custom question IDs that exist across any registration in the current scope
      const customKeyMap = new Map<string, { id: string; title: string; type: string; options?: string[] }>();
      eventRegistrations.forEach((r) => {
        if (r.customAnswers) {
          Object.keys(r.customAnswers).forEach((k) => {
            if (!customKeyMap.has(k)) {
              const info = getQuestionInfo(k, r.eventName, r);
              customKeyMap.set(k, {
                id: k,
                title: info.title,
                type: info.type,
                options: info.options,
              });
            }
          });
        }
      });
      customKeyMap.forEach((qInfo) => {
        questions.push({
          ...qInfo,
          isStandard: false,
        });
      });
    }

    return questions;
  }, [currentSelectedEventObj, eventRegistrations, questionMetaMap, eventsList]);

  // Question aggregation helper for the active question in Question Tab & Summary
  const getQuestionAggregation = (q: { id: string; title: string; type: string; options?: string[]; isStandard?: boolean }) => {
    const responses: { respondent: RegistrationRecord; answer: any }[] = [];
    const optionCounts: Record<string, { count: number; respondents: RegistrationRecord[] }> = {};

    const isChoice = q.type === "multiple_choice" || q.type === "checkboxes" || q.type === "dropdown";

    if (q.options && isChoice) {
      q.options.forEach((opt) => {
        optionCounts[opt] = { count: 0, respondents: [] };
      });
    }

    eventRegistrations.forEach((r) => {
      let rawVal: any = undefined;
      if (q.isStandard) {
        rawVal = (r as any)[q.id];
      } else if (r.customAnswers) {
        rawVal = r.customAnswers[q.id];
      }

      let val = getAnswerValue(rawVal);
      if (q.id === "department" && val) {
        val = resolveCanonicalDepartmentName(String(val), departmentsList);
      }

      if (val !== undefined && val !== null && val !== "") {
        responses.push({ respondent: r, answer: val });

        if (isChoice) {
          if (Array.isArray(val)) {
            val.forEach((item) => {
              const itemVal = q.id === "department" && typeof item === "string" ? resolveCanonicalDepartmentName(item, departmentsList) : item;
              if (!optionCounts[itemVal]) {
                optionCounts[itemVal] = { count: 0, respondents: [] };
              }
              optionCounts[itemVal].count += 1;
              optionCounts[itemVal].respondents.push(r);
            });
          } else {
            const strVal = q.id === "department" ? resolveCanonicalDepartmentName(String(val), departmentsList) : String(val);
            if (!optionCounts[strVal]) {
              optionCounts[strVal] = { count: 0, respondents: [] };
            }
            optionCounts[strVal].count += 1;
            optionCounts[strVal].respondents.push(r);
          }
        }
      }
    });

    return {
      totalAnswered: responses.length,
      responses,
      isChoice,
      optionCounts: Object.entries(optionCounts).sort((a, b) => b[1].count - a[1].count),
    };
  };

  const handleGateCheckIn = async (record: RegistrationRecord) => {
    if (isScopedEventManager && !isRegistrationOwned(record)) {
      alert("You can only check in passes for events assigned to your club or BT ID.");
      return;
    }
    await checkInStudentPass(record.registrationId);
    setRegistrations((prev) =>
      prev.map((r) => (r.id === record.id ? { ...r, status: "CHECKED_IN" as any } : r))
    );
    if (selectedRecord && selectedRecord.id === record.id) {
      setSelectedRecord({ ...selectedRecord, status: "CHECKED_IN" as any });
    }
    setCheckInNotice(`Verified & Checked-In: ${record.participantName} (${record.registrationId})`);
    setTimeout(() => setCheckInNotice(null), 4000);
  };

  const handleDeleteRegistration = async (regId: string, name: string) => {
    const record = registrations.find((r) => r.id === regId || r.registrationId === regId);
    if (isScopedEventManager && record && !isRegistrationOwned(record)) {
      alert("You can only delete registrations for events assigned to your club or BT ID.");
      return;
    }
    if (confirm(`Delete registration record for "${name}" (${regId})?`)) {
      try {
        await deleteRegistrationFromFirestore(regId);
        setRegistrations((prev) => prev.filter((r) => r.id !== regId && r.registrationId !== regId));
        if (selectedRecord && (selectedRecord.id === regId || selectedRecord.registrationId === regId)) {
          setSelectedRecord(null);
        }
        setCheckInNotice(`Deleted registration for ${name} (${regId}).`);
        setTimeout(() => setCheckInNotice(null), 4000);
      } catch (e) {
        console.error("Error deleting registration", e);
        alert("Failed to delete registration from cloud. Please try again.");
      }
    }
  };

  const handleIndividualRefund = async (record: RegistrationRecord) => {
    if (isScopedEventManager && !isRegistrationOwned(record)) {
      alert("You can only process refunds for events assigned to your club or BT ID.");
      return;
    }
    if (!record.paymentId || record.paymentId === "N/A" || record.paymentId.includes("Free")) {
      alert("No valid payment ID found for this registration.");
      return;
    }

    const refundAmount = record.amountPaid || 0;
    const confirmMsg = `Initiate full 100% refund of ₹${refundAmount} for ${record.participantName} (${record.registrationId})?\n\nThis will credit the full registration fee back to the participant's original payment source via Cashfree.`;
    if (!confirm(confirmMsg)) return;

    setRefundingId(record.id);
    try {
      const idToken = auth?.currentUser ? await auth.currentUser.getIdToken() : "";
      const res = await fetch("/api/cashfree/refund", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          orderId: record.orderId || record.paymentId,
          registrationId: record.id,
          refundAmount: refundAmount,
          refundId: `ref_${Date.now()}`,
          note: `Refund for ${record.participantName} (${record.eventName}) by ${auth?.currentUser?.email || "SRC Admin"}`,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        const nowIso = new Date().toISOString();
        await updateRegistrationRefundInFirestore(record.id, {
          refundId: data.refundId,
          refundStatus: data.status,
          refundAmount: data.amount || refundAmount,
          refundedAt: nowIso,
          refundArn: data.refundArn,
          refundMode: data.refundMode,
          refundNote: `Refund for ${record.participantName} (${record.eventName})`,
          refundInitiatedBy: auth?.currentUser?.email || "SRC Admin",
        });

        setRegistrations((prev) =>
          prev.map((r) =>
            r.id === record.id || r.registrationId === record.registrationId
              ? {
                  ...r,
                  refundId: data.refundId,
                  refundStatus: data.status,
                  refundAmount: data.amount || refundAmount,
                  refundedAt: nowIso,
                  refundArn: data.refundArn || r.refundArn,
                  paymentStatus: "REFUNDED",
                  status: "CANCELLED" as any,
                }
              : r
          )
        );

        if (selectedRecord && (selectedRecord.id === record.id || selectedRecord.registrationId === record.registrationId)) {
          setSelectedRecord((prev) =>
            prev
              ? {
                  ...prev,
                  refundId: data.refundId,
                  refundStatus: data.status,
                  refundAmount: data.amount || refundAmount,
                  refundedAt: nowIso,
                  refundArn: data.refundArn || prev.refundArn,
                  paymentStatus: "REFUNDED",
                  status: "CANCELLED" as any,
                }
              : null
          );
        }

        setCheckInNotice(`Refund processed: ₹${data.amount || refundAmount} for ${record.participantName} (Refund ID: ${data.refundId})`);
        setTimeout(() => setCheckInNotice(null), 5000);
      } else {
        alert(`Refund failed: ${data.error || "Unknown gateway error"}`);
      }
    } catch (err: any) {
      console.error("Refund error:", err);
      alert(`Refund request failed: ${err.message || "Network error"}`);
    } finally {
      setRefundingId(null);
    }
  };

  const handleApprovePayment = async (record: RegistrationRecord) => {
    if (isScopedEventManager && !isRegistrationOwned(record)) {
      alert("You can only approve payments for events assigned to your club or BT ID.");
      return;
    }
    const regId = record.registrationId || record.id;
    if (!regId) return;

    if (!confirm(`Approve payment (UTR: ${record.paymentId}) of ₹${record.amountPaid || 0} for ${record.participantName}?\n\nThis will mark the pass as PAID and unlock admission gate clearance.`)) {
      return;
    }

    setActionLoadingId(record.id);
    try {
      const ok = await updateRegistrationPaymentStatus(regId, "PAID", "SRC Admin / Treasurer");
      if (ok) {
        setRegistrations((prev) =>
          prev.map((r) =>
            r.id === record.id || r.registrationId === regId
              ? { ...r, status: "CONFIRMED", paymentStatus: "PAID", paidAt: new Date().toISOString() }
              : r
          )
        );
        if (selectedRecord && (selectedRecord.id === record.id || selectedRecord.registrationId === regId)) {
          setSelectedRecord((prev) =>
            prev ? { ...prev, status: "CONFIRMED", paymentStatus: "PAID", paidAt: new Date().toISOString() } : null
          );
        }
        setCheckInNotice(`Payment Approved! Pass is now active for ${record.participantName}.`);
        setTimeout(() => setCheckInNotice(null), 4000);
      } else {
        alert("Could not update payment status in database. Please check connection.");
      }
    } catch (err) {
      console.error("Failed to approve payment:", err);
      alert("Error approving payment. Please try again.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRejectPayment = async (record: RegistrationRecord) => {
    if (isScopedEventManager && !isRegistrationOwned(record)) {
      alert("You can only reject payments for events assigned to your club or BT ID.");
      return;
    }
    const regId = record.registrationId || record.id;
    if (!regId) return;

    const reason = prompt(
      `Reject payment for ${record.participantName} (UTR: ${record.paymentId})?\nEnter cancellation reason for the student:`,
      "Payment UTR not received or invalid in statement"
    );
    if (reason === null) return; // User pressed Cancel

    setActionLoadingId(record.id);
    try {
      // Mark paymentStatus as FAILED and status as CANCELLED
      await updateRegistrationPaymentStatus(regId, "FAILED", "SRC Admin / Treasurer");
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        const docRef = doc(db, "registrations", regId);
        await updateDoc(docRef, {
          status: "CANCELLED",
          cancellationReason: reason || "Payment UTR rejected by Treasurer",
          cancelledBy: "SRC Admin / Treasurer",
          cancelledAt: new Date().toISOString(),
        });
      }

      setRegistrations((prev) =>
        prev.map((r) =>
          r.id === record.id || r.registrationId === regId
            ? {
                ...r,
                paymentStatus: "FAILED",
                status: "CANCELLED" as any,
                cancellationReason: reason || "Payment UTR rejected by Treasurer",
                cancelledBy: "SRC Admin / Treasurer",
                cancelledAt: new Date().toISOString(),
              }
            : r
        )
      );
      if (selectedRecord && (selectedRecord.id === record.id || selectedRecord.registrationId === regId)) {
        setSelectedRecord((prev) =>
          prev
            ? {
                ...prev,
                paymentStatus: "FAILED",
                status: "CANCELLED" as any,
                cancellationReason: reason || "Payment UTR rejected by Treasurer",
                cancelledBy: "SRC Admin / Treasurer",
                cancelledAt: new Date().toISOString(),
              }
            : null
        );
      }
      setCheckInNotice(`Payment rejected and pass cancelled for ${record.participantName}.`);
      setTimeout(() => setCheckInNotice(null), 4000);
    } catch (err) {
      console.error("Failed to reject payment:", err);
      alert("Error updating database. Please try again.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleBulkRefund = async () => {
    if (isScopedEventManager && currentSelectedEventObj && !canUserManageEvent(currentSelectedEventObj, adminAccess, user?.btId, allKnownEvents)) {
      alert("You can only process refunds for events assigned to your club or BT ID.");
      return;
    }
    const eligible = metrics.eligibleForRefund;
    if (eligible.length === 0) {
      alert("No eligible un-refunded paid registrations found for this event.");
      return;
    }

    const totalPayout = eligible.reduce((sum, r) => sum + (r.amountPaid || 0), 0);
    const confirmMsg = `Are you sure you want to refund all ${eligible.length} paid delegate passes for "${currentSelectedEventObj?.name || selectedEventSlug}"?\n\nTotal refund payout: ₹${totalPayout.toLocaleString("en-IN")}\n\nThis will initiate direct refunds via Cashfree Payment Gateway back to delegates' original payment sources.`;
    if (!confirm(confirmMsg)) return;

    setBulkRefunding(true);
    setBulkRefundProgress({ current: 0, total: eligible.length });

    let successCount = 0;
    let failedCount = 0;

    const idToken = auth?.currentUser ? await auth.currentUser.getIdToken() : "";

    for (let i = 0; i < eligible.length; i++) {
      const record = eligible[i];
      setBulkRefundProgress({ current: i + 1, total: eligible.length });

      try {
        const res = await fetch("/api/cashfree/refund", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            orderId: record.orderId || record.paymentId,
            registrationId: record.id,
            refundAmount: record.amountPaid || 0,
            refundId: `ref_bulk_${Date.now()}_${i}`,
            note: `Event refund by SRC: ${currentSelectedEventObj?.cancellationNotice || currentSelectedEventObj?.name || "Event delegate refund"}`,
          }),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          const nowIso = new Date().toISOString();
          await updateRegistrationRefundInFirestore(record.id, {
            refundId: data.refundId,
            refundStatus: data.status,
            refundAmount: data.amount || record.amountPaid || 0,
            refundedAt: nowIso,
            refundArn: data.refundArn,
            refundMode: data.refundMode,
            refundNote: `Bulk refund for event ${currentSelectedEventObj?.name || selectedEventSlug}`,
            refundInitiatedBy: auth?.currentUser?.email || "SRC Admin / Treasurer",
          });

          setRegistrations((prev) =>
            prev.map((r) =>
              r.id === record.id || r.registrationId === record.registrationId
                ? {
                    ...r,
                    refundId: data.refundId,
                    refundStatus: data.status,
                    refundAmount: data.amount || record.amountPaid || 0,
                    refundedAt: nowIso,
                    refundArn: data.refundArn || r.refundArn,
                    paymentStatus: "REFUNDED",
                    status: "CANCELLED" as any,
                  }
                : r
            )
          );
          successCount++;
        } else {
          failedCount++;
          console.warn(`Refund failed for ${record.id}:`, data.error);
        }
      } catch (err) {
        failedCount++;
        console.error(`Refund network error for ${record.id}:`, err);
      }
    }

    setBulkRefunding(false);
    setCheckInNotice(
      `Bulk Refund Complete: ${successCount} successful${failedCount > 0 ? `, ${failedCount} failed` : ""}.`
    );
    setTimeout(() => setCheckInNotice(null), 6000);
  };

  const handleClearAll = () => {
    if (isScopedEventManager) {
      alert("Only SRC super admins can clear all registrations.");
      return;
    }
    const label = selectedEventSlug === "all" ? "ALL registrations" : `all registrations for ${selectedEventSlug}`;
    if (confirm(`Are you sure you want to delete ${label}? This cannot be undone.`)) {
      if (selectedEventSlug === "all") {
        localStorage.removeItem("src_local_registrations");
        setRegistrations([]);
      } else {
        setRegistrations((prev) => prev.filter((r) => r.eventName.toLowerCase() !== selectedEventSlug.toLowerCase()));
      }
    }
  };

  const formatGoogleFormsTimestamp = (r: any): string => {
    const candidates = [
      r.paidAt,
      r.createdAt,
      r.registeredAt,
      r.timestamp,
    ];

    let dateObj: Date | null = null;

    for (const val of candidates) {
      if (!val) continue;

      // 1. Firestore Timestamp instance
      if (typeof val?.toDate === "function") {
        const d = val.toDate();
        if (!isNaN(d.getTime())) {
          dateObj = d;
          break;
        }
      }

      // 2. Firestore Timestamp raw object
      if (typeof val?.seconds === "number") {
        const d = new Date(val.seconds * 1000 + (val.nanoseconds ? val.nanoseconds / 1000000 : 0));
        if (!isNaN(d.getTime())) {
          dateObj = d;
          break;
        }
      }
      if (typeof val?._seconds === "number") {
        const d = new Date(val._seconds * 1000 + (val._nanoseconds ? val._nanoseconds / 1000000 : 0));
        if (!isNaN(d.getTime())) {
          dateObj = d;
          break;
        }
      }

      // 3. Numeric timestamp (epoch ms or s)
      if (typeof val === "number") {
        const d = new Date(val > 1e11 ? val : val * 1000);
        if (!isNaN(d.getTime())) {
          dateObj = d;
          break;
        }
      }
      if (typeof val === "string" && /^\d{10,13}$/.test(val.trim())) {
        const num = Number(val.trim());
        const d = new Date(num > 1e11 ? num : num * 1000);
        if (!isNaN(d.getTime())) {
          dateObj = d;
          break;
        }
      }

      // 4. ISO string containing time (e.g. 2026-09-02T19:45:00.000Z)
      if (typeof val === "string" && val.includes("T")) {
        const d = new Date(val);
        if (!isNaN(d.getTime())) {
          dateObj = d;
          break;
        }
      }

      // 5. String with time colon ":"
      if (typeof val === "string" && val.includes(":")) {
        const d = new Date(val);
        if (!isNaN(d.getTime())) {
          dateObj = d;
          break;
        }
      }
    }

    // 6. If only date-only string was found (e.g. "2026-09-02"), parse without UTC midnight shift
    if (!dateObj) {
      for (const val of candidates) {
        if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
          const parts = val.trim().split("-");
          dateObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
          break;
        }
      }
    }

    if (!dateObj || isNaN(dateObj.getTime())) {
      dateObj = new Date();
    }

    // Format in standard Google Forms / Excel format: M/D/YYYY HH:MM:SS
    const month = dateObj.getMonth() + 1;
    const day = dateObj.getDate();
    const year = dateObj.getFullYear();
    const hours = String(dateObj.getHours()).padStart(2, "0");
    const minutes = String(dateObj.getMinutes()).padStart(2, "0");
    const seconds = String(dateObj.getSeconds()).padStart(2, "0");

    return `${month}/${day}/${year} ${hours}:${minutes}:${seconds}`;
  };

  const generateExportData = () => {
    // Collect all custom questions across the current scope
    const customQCols = availableQuestions.filter((q) => !q.isStandard);

    // Check if there are any paid registrations in this export scope
    const hasAnyPaid = eventRegistrations.some(
      (r) => (r.amountPaid && r.amountPaid > 0) || r.paymentStatus === "PAID" || (r.paymentId && r.paymentId !== "N/A")
    );

    // Check if there are any team registrations in this export scope
    const hasAnyTeam = eventRegistrations.some(
      (r) => r.teamType === "Team" || Boolean(r.teamName) || (Array.isArray(r.teamMembers) && r.teamMembers.length > 0)
    );

    const sanitizeExcelCell = (val: any): any => {
      if (typeof val === "number" || typeof val === "boolean") return val;
      if (val === null || val === undefined) return "";
      const str = String(val);
      if (/^[=+\-@\t\r]/.test(str)) {
        return `'${str}`;
      }
      return str;
    };

    const rows = eventRegistrations.map((r) => {
      const rowData: Record<string, any> = {
        "Timestamp": sanitizeExcelCell(formatGoogleFormsTimestamp(r)),
        "Email Address": sanitizeExcelCell(r.email || ""),
        "Full Name": sanitizeExcelCell(r.participantName || ""),
        "College BT ID": sanitizeExcelCell(r.btId || ""),
        "WhatsApp Contact": sanitizeExcelCell(r.phone || ""),
        "Department / Branch": sanitizeExcelCell(resolveCanonicalDepartmentName(r.department, departmentsList) || ""),
        "Academic Year": sanitizeExcelCell(r.year || ""),
        "Event": sanitizeExcelCell(r.eventName || ""),
        "Participation Format": sanitizeExcelCell(r.teamType || "Individual"),
      };

      if (hasAnyTeam) {
        rowData["Team Name"] = sanitizeExcelCell(r.teamName || "");
        rowData["Team Members"] = sanitizeExcelCell(Array.isArray(r.teamMembers) ? r.teamMembers.join("; ") : (r.teamMembers || ""));
      }

      // Each custom question gets its OWN dedicated column with its exact prompt text as header
      customQCols.forEach((qCol) => {
        let answer: any = "";
        if (r.customAnswers) {
          if (r.customAnswers[qCol.id] !== undefined) {
            answer = getAnswerValue(r.customAnswers[qCol.id]);
          } else {
            for (const [k, v] of Object.entries(r.customAnswers)) {
              const info = getQuestionInfo(k, r.eventName, r);
              if (info.title.toLowerCase() === qCol.title.toLowerCase() || k === qCol.id) {
                answer = getAnswerValue(v);
                break;
              }
            }
          }
        }
        const formattedAnswer = Array.isArray(answer) ? answer.join(", ") : String(answer ?? "");
        rowData[qCol.title] = sanitizeExcelCell(formattedAnswer);
      });

      rowData["Registration Pass ID"] = sanitizeExcelCell(r.registrationId);
      rowData["Ticket Code"] = sanitizeExcelCell(r.ticketCode || `${r.registrationId}-TK`);
      rowData["Pass Status"] = sanitizeExcelCell(r.status || "CONFIRMED");
      rowData["Cancellation Reason"] = sanitizeExcelCell(r.cancellationReason || (r.status === "CANCELLED" ? "Cancelled by delegate" : "—"));
      rowData["Cancelled At"] = sanitizeExcelCell(r.cancelledAt ? new Date(r.cancelledAt).toLocaleString() : "—");

      // Only include payment tracking columns if the event is a paid event or contains paid registrations
      if (hasAnyPaid) {
        rowData["Payment Status"] = sanitizeExcelCell(r.paymentStatus || "FREE");
        rowData["Amount Paid (INR)"] = Number(r.amountPaid) || 0;
        rowData["Payment Transaction ID"] = sanitizeExcelCell(r.paymentId || "N/A");
        rowData["Order ID"] = sanitizeExcelCell(r.orderId || "N/A");
        rowData["Refund Status"] = sanitizeExcelCell(r.refundStatus || "—");
        rowData["Refund ID"] = sanitizeExcelCell(r.refundId || "—");
        rowData["Refund Bank ARN"] = sanitizeExcelCell(r.refundArn || "—");
        rowData["Refund Note / Reason"] = sanitizeExcelCell(r.refundNote || "—");
        rowData["Refund Initiated By"] = sanitizeExcelCell(r.refundInitiatedBy || "—");
        rowData["Refund Amount (INR)"] = r.refundAmount !== undefined ? Number(r.refundAmount) : (r.refundStatus === "PROCESSED" ? Number(r.amountPaid) : 0);
        rowData["Refunded At"] = sanitizeExcelCell(r.refundedAt ? new Date(r.refundedAt).toLocaleString() : "—");
      }

      return rowData;
    });

    return { rows, customQCols };
  };

  const handleExportExcel = async () => {
    if (eventRegistrations.length === 0) {
      alert("No registrations available to export.");
      return;
    }
    const XLSX = await import("xlsx");
    const { rows } = generateExportData();
    const ws = XLSX.utils.json_to_sheet(rows);

    // Auto-fit column widths for clear spreadsheet viewing
    const colKeys = Object.keys(rows[0] || {});
    ws["!cols"] = colKeys.map((k) => {
      const maxLen = Math.max(
        k.length,
        ...rows.map((r) => String(r[k] !== undefined && r[k] !== null ? r[k] : "").length)
      );
      return { wch: Math.min(Math.max(maxLen + 4, 12), 48) };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Form Responses");
    const filenameSlug = selectedEventSlug === "all" ? "All_Events" : selectedEventSlug.replace(/\s+/g, "_");
    XLSX.writeFile(wb, `SRC_${filenameSlug}_Responses_${Date.now()}.xlsx`);
  };

  const handlePrint = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  // Safe current individual respondent
  const currentIndividual = eventRegistrations[individualIndex] || null;

  return (
    <div className="space-y-8 max-w-7xl mx-auto text-[#0F172A] font-sans pb-16">
      
      {/* Top Header */}
      <div className="pb-1 border-b border-slate-200/60">
        <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#0F172A] uppercase tracking-tight">
          REGISTRATION &amp; RESPONSES STUDIO
        </h1>
      </div>

      {/* FILTER MENU BAR */}
      <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
        
        {/* Left Side: Tenure Filter & Autocomplete Event Filter */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          
          {/* 1. Tenure Dropdown Filter */}
          <div className="min-w-[180px] sm:min-w-[210px]">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
              Tenure Period
            </span>
            <div className="relative">
              <select
                value={selectedTenureId}
                onChange={(e) => {
                  setUserSelectedTenure(true);
                  setSelectedTenureId(e.target.value);
                  setSelectedEventSlug("all");
                  setIndividualIndex(0);
                }}
                className="w-full pl-9 pr-8 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-bold text-slate-800 focus:outline-none focus:border-[#17458F] cursor-pointer appearance-none shadow-2xs"
              >
                <option value="all">All Tenures</option>
                {tenuresList.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.tenureNumber} ({t.label})
                  </option>
                ))}
              </select>
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          {/* 2. Autocomplete & Dropdown Supported Event Filter */}
          <div className="relative flex-1 min-w-[240px]" ref={eventDropdownRef}>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
              Event / Competition Filter
            </span>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={
                  isEventDropdownOpen
                    ? eventSearchQuery
                    : !selectedEventSlug
                    ? ""
                    : selectedEventSlug === "all"
                    ? (isClubOwner ? `${adminAccess?.clubName || "My Club"} Events & Forms` : "All Events & Forms")
                    : (eventsList.find(e => e.slug.toLowerCase() === selectedEventSlug.toLowerCase() || e.name.toLowerCase() === selectedEventSlug.toLowerCase())?.name || selectedEventSlug)
                }
                onFocus={() => {
                  setIsEventDropdownOpen(true);
                  setEventSearchQuery("");
                }}
                onChange={(e) => {
                  setEventSearchQuery(e.target.value);
                  setIsEventDropdownOpen(true);
                }}
                onKeyDown={handleEventInputKeyDown}
                placeholder={
                  !selectedEventSlug 
                    ? "Select an event or choose 'All Events'..." 
                    : selectedEventSlug === "all" 
                    ? "All Events selected (search to change)..." 
                    : "Change event (use ↑↓ keys & Enter)..."
                }
                className="w-full pl-10 pr-9 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-bold text-slate-800 focus:outline-none focus:border-[#17458F] shadow-2xs"
              />
              {selectedEventSlug ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedEventSlug("");
                    setEventSearchQuery("");
                    setIsEventDropdownOpen(false);
                    setIndividualIndex(0);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 rounded-full hover:bg-slate-200 cursor-pointer"
                  title="Clear event filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>

            {/* Autocomplete Dropdown Options Menu with Keyboard Controls */}
            {isEventDropdownOpen && (
              <div 
                ref={optionsListRef}
                className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 max-h-64 overflow-y-auto p-1.5 space-y-1 animate-in fade-in zoom-in-95 duration-150 scrollbar-thin"
              >
                {selectableEventOptions.map((opt, idx) => {
                  const isHighlighted = highlightedIndex === idx;
                  const isCurrentActive = opt.isAll 
                    ? selectedEventSlug === "all" 
                    : (Boolean(selectedEventSlug) && (selectedEventSlug.toLowerCase() === opt.slug.toLowerCase() || selectedEventSlug.toLowerCase() === opt.name.toLowerCase()));

                  return (
                    <button
                      key={opt.slug}
                      type="button"
                      data-option-index={idx}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => handleSelectEventOption(opt.slug)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-between cursor-pointer ${
                        isHighlighted
                          ? "bg-[#17458F] text-white shadow-xs ring-1 ring-[#17458F]"
                          : isCurrentActive
                          ? "bg-slate-100 text-[#17458F]"
                          : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate pr-2">
                        <span className="truncate">{opt.name}</span>
                        {!opt.isAll && (
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                              isHighlighted 
                                ? "bg-white/20 text-white" 
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {opt.category}
                          </span>
                        )}
                      </div>
                      <Badge 
                        variant={isHighlighted ? "orange" : isCurrentActive ? "orange" : "slate"} 
                        size="sm"
                      >
                        {opt.count}
                      </Badge>
                    </button>
                  );
                })}

                {selectableEventOptions.length === 0 && (
                  <div className="p-3 text-center text-xs text-slate-400">
                    No matching events found
                  </div>
                )}
              </div>
            )}
          </div>

        </div>

        {/* Right Corner: Export Excel & Sync Cashfree */}
        <div className="pt-1 md:pt-0 flex flex-wrap items-end gap-2">
          <button
            type="button"
            onClick={() => setIsSyncCashfreeOpen(true)}
            className="h-9 px-3.5 sm:px-4 rounded-xl text-xs font-semibold tracking-normal transition-all duration-200 inline-flex items-center justify-center gap-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-2xs hover:shadow-xs active:scale-[0.98] cursor-pointer"
            title="Recover or sync missing passes using Cashfree Order ID"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#17458F]" />
            <span>Sync Cashfree Pass</span>
          </button>

          <button
            onClick={handleExportExcel}
            disabled={isExportDisabled}
            className={`h-9 px-3.5 sm:px-4 rounded-xl text-xs font-semibold tracking-normal transition-all duration-200 inline-flex items-center justify-center gap-2 ${
              isExportDisabled
                ? "bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60 shadow-none"
                : "bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs hover:shadow-md hover:shadow-emerald-600/20 active:scale-[0.98] cursor-pointer"
            }`}
            title={
              isExportDisabled
                ? "Select an event filter to enable Excel export"
                : `Download Excel (.xlsx) responses for ${currentSelectedEventObj?.name || selectedEventSlug}`
            }
          >
            <FileSpreadsheet className={`w-3.5 h-3.5 ${isExportDisabled ? "text-slate-400" : "text-emerald-100"}`} />
            <span>Export Excel (.xlsx)</span>
          </button>

          {currentSelectedEventObj && (
            <Link
              href={`/admin/certificates?eventId=${encodeURIComponent(currentSelectedEventObj.id || currentSelectedEventObj.slug)}`}
              className="h-9 px-3.5 sm:px-4 rounded-xl text-xs font-semibold tracking-normal transition-all duration-200 inline-flex items-center justify-center gap-2 bg-[#17458F] hover:bg-[#0f2e60] text-white shadow-xs hover:shadow-md hover:shadow-[#17458F]/20 active:scale-[0.98] cursor-pointer"
              title={`Issue certificates for ${currentSelectedEventObj.name}`}
            >
              <Award className="w-3.5 h-3.5 text-amber-300" />
              <span>Issue Certificates</span>
            </Link>
          )}
        </div>

      </div>

      {/* Notice Toast */}
      {checkInNotice && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center gap-2 shadow-xs animate-in fade-in duration-300">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{checkInNotice}</span>
        </div>
      )}

      {/* Event Cancellation & Refund Banner */}
      {currentSelectedEventObj && (currentSelectedEventObj.isCancelled || currentSelectedEventObj.status === "Cancelled") && (
        <div className="p-5 rounded-3xl bg-rose-50 border border-rose-200 text-rose-900 shadow-xs space-y-3 animate-in fade-in duration-300">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-heading font-extrabold text-sm uppercase tracking-wide text-rose-900">
                    Event Cancelled by SRC Administration
                  </span>
                  <Badge variant="rose" size="sm">Cancelled</Badge>
                </div>
                <p className="text-xs text-rose-800 font-medium leading-relaxed">
                  Notice: &quot;{currentSelectedEventObj.cancellationNotice || "This event has been officially cancelled. All delegate registration passes have been cancelled."}&quot;
                </p>
                {currentSelectedEventObj.cancelledAt && (
                  <p className="text-[10px] text-rose-600 font-mono">
                    Cancelled on: {new Date(currentSelectedEventObj.cancelledAt).toLocaleString()}
                  </p>
                )}
              </div>
            </div>

            {/* Bulk Refund Action Button */}
            {metrics.eligibleForRefundCount > 0 && (
              <button
                type="button"
                onClick={handleBulkRefund}
                disabled={bulkRefunding}
                className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition-all shadow-xs inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
              >
                {bulkRefunding ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Refunding {bulkRefundProgress.current} of {bulkRefundProgress.total}...</span>
                  </>
                ) : (
                  <>
                    <Banknote className="w-4 h-4" />
                    <span>Refund All Paid Delegates ({metrics.eligibleForRefundCount})</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Quick Refund Progress Bar */}
          {metrics.paidCount > 0 && (
            <div className="pt-2 border-t border-rose-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-800 font-medium">
              <div className="flex items-center gap-2">
                <span>Refund Progress:</span>
                <span className="font-bold font-mono text-rose-900">
                  {metrics.refundedCount} of {metrics.paidCount} refunded
                </span>
                <span>({formatIndianCurrency(metrics.refundedAmount)} of ₹{formatIndianCurrency(metrics.revenue)})</span>
              </div>
              {metrics.eligibleForRefundCount === 0 && metrics.paidCount > 0 && (
                <span className="text-emerald-700 font-bold inline-flex items-center gap-1 text-[11px]">
                  <CheckCircle2 className="w-3.5 h-3.5" /> All paid registrations refunded
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* GOOGLE FORMS STYLE 4-TAB NAVIGATION */}
      {orphanedCompletedSessions.length > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {orphanedCompletedSessions.length} Paid Checkout Session{orphanedCompletedSessions.length !== 1 ? "s" : ""} Missing Registration Pass
              </span>
            </div>
            <span className="text-[10px] font-medium text-amber-700">
              Student paid via UPI but closed browser before pass submission
            </span>
          </div>
          <div className="space-y-1.5">
            {orphanedCompletedSessions.map((sess) => {
              const rd = sess.registrationData || {};
              const sName = rd.participantName || sess.participantName || "Student";
              const sEvent = rd.eventName || sess.eventName || "Event";
              const sAmt = Number(sess.receivedAmount || sess.amount || rd.amountPaid || 0);
              return (
                <div
                  key={sess.orderId}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-amber-200 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">{sName}</span>
                    {rd.btId && <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{rd.btId}</span>}
                    <span className="text-slate-500">• {sEvent}</span>
                    <span className="font-mono font-bold text-emerald-700">₹{sAmt.toFixed(2)}</span>
                    {sess.utr && <span className="font-mono text-[10px] text-slate-500">UTR: {sess.utr}</span>}
                  </div>
                  <Button
                    size="sm"
                    onClick={() => handleRecoverOrphanedSession(sess)}
                    isLoading={isRecoveringSessionId === sess.orderId}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] px-3 py-1.5 h-auto"
                  >
                    Recover Paid Pass
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex border-b border-slate-200 bg-white rounded-2xl p-1.5 shadow-xs">
        {[
          { id: "summary", label: "Summary", icon: BarChart3, badge: !selectedEventSlug ? "—" : `${eventRegistrations.length}` },
          { id: "question", label: "Question", icon: HelpCircle, badge: !selectedEventSlug ? "—" : `${availableQuestions.length} Qs` },
          { id: "individual", label: "Individual", icon: User, badge: !selectedEventSlug ? "—" : (eventRegistrations.length > 0 ? `${individualIndex + 1} of ${eventRegistrations.length}` : "0") },
          { id: "table", label: "Spreadsheet / Ledger", icon: TableIcon, badge: !selectedEventSlug ? "—" : `${tableFilteredRegistrations.length}` },
        ].map((tab) => {
          const isActive = activeTab === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as ActiveTab)}
              className={`flex-1 py-3 px-4 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer ${
                isActive
                  ? "bg-[#17458F] text-white shadow-sm font-heading"
                  : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <Icon className={`w-4 h-4 ${isActive ? "text-[#E78023]" : "text-slate-400"}`} />
              <span className="hidden sm:inline">{tab.label}</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ${
                isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
              }`}>
                {tab.badge}
              </span>
            </button>
          );
        })}
      </div>

      {!selectedEventSlug ? (
        <div className="p-16 rounded-3xl bg-white border border-slate-200 text-center space-y-4 shadow-xs animate-in fade-in duration-200">
          <div className="mx-auto h-16 w-16 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-[#17458F]">
            <Filter className="w-8 h-8" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h3 className="font-heading font-bold text-lg text-slate-800">
              Select an Event to View Responses
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Choose a specific competition or event from the filter above to load responses and analytics. You can also select <strong>&quot;All Events &amp; Forms&quot;</strong> to inspect the entire cohort.
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsEventDropdownOpen(true)}
              className="rounded-xl border-slate-200 text-slate-700 hover:border-[#17458F] text-xs font-bold"
            >
              <Search className="w-3.5 h-3.5 mr-1.5 text-slate-400" />
              Browse Events ({filteredDropdownEvents.length})
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => handleSelectEventOption("all")}
              className="rounded-xl bg-[#17458F] text-white text-xs font-bold shadow-xs hover:bg-[#123670]"
            >
              Load All Events ({clubScopedRegistrations.length})
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* ========================================================================= */}
          {/* TAB 1: SUMMARY (ANALYTICS & AGGREGATE Q&N BREAKDOWNS) */}
          {/* ========================================================================= */}
          {activeTab === "summary" && (
        <div className="space-y-8 animate-in fade-in duration-200">
          
          {/* Key Metrics Banner */}
          <div className={`grid grid-cols-2 ${metrics.refundedCount > 0 || (currentSelectedEventObj && (currentSelectedEventObj.isCancelled || currentSelectedEventObj.status === "Cancelled")) ? "lg:grid-cols-5" : "lg:grid-cols-4"} gap-4`}>
            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block font-sans">
                Total Registrations
              </span>
              <div className="flex items-baseline justify-between">
                <span className="font-heading font-extrabold text-2xl text-[#17458F]">
                  {metrics.total}
                </span>
                <span className="text-xs text-slate-500 font-semibold">Passes Issued</span>
              </div>
            </div>

            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block font-sans">
                Gate Checked-In
              </span>
              <div className="flex items-baseline justify-between">
                <span className="font-heading font-extrabold text-2xl text-emerald-600">
                  {metrics.checkedIn}
                </span>
                <span className="text-xs text-emerald-700 font-semibold">
                  {metrics.checkedInPct}% Verified
                </span>
              </div>
              {/* Progress bar */}
              <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden mt-2">
                <div 
                  className="bg-emerald-500 h-full rounded-full transition-all duration-500"
                  style={{ width: `${metrics.checkedInPct}%` }}
                />
              </div>
            </div>

            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block font-sans">
                Revenue
              </span>
              <div className="flex items-baseline justify-between">
                <span className="font-heading font-extrabold text-2xl text-[#E78023]">
                  ₹{formatIndianCurrency(metrics.revenue)}
                </span>
                <span className="text-xs text-slate-500 font-semibold">{metrics.paidCount} Paid</span>
              </div>
            </div>

            <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block font-sans">
                Participation Format
              </span>
              <div className="flex items-baseline justify-between">
                <span className="font-heading font-extrabold text-2xl text-slate-800">
                  {metrics.soloCount} / {metrics.teamCount}
                </span>
                <span className="text-xs text-slate-500 font-semibold">Solo / Squads</span>
              </div>
            </div>

            {/* Refund Metric Card if Event is Cancelled or Has Refunds */}
            {(metrics.refundedCount > 0 || (currentSelectedEventObj && (currentSelectedEventObj.isCancelled || currentSelectedEventObj.status === "Cancelled"))) && (
              <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-1">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block font-sans">
                  Refunds
                </span>
                <div className="flex items-baseline justify-between">
                  <span className="font-heading font-extrabold text-2xl text-blue-600">
                    ₹{formatIndianCurrency(metrics.refundedAmount)}
                  </span>
                  <span className="text-xs text-blue-700 font-semibold">
                    {metrics.refundedCount} / {metrics.paidCount}
                  </span>
                </div>
                {/* Progress bar */}
                <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden mt-2">
                  <div 
                    className="bg-blue-500 h-full rounded-full transition-all duration-500"
                    style={{ width: `${metrics.paidCount > 0 ? Math.round((metrics.refundedCount / metrics.paidCount) * 100) : 0}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {metrics.total === 0 ? (
            <div className="p-16 rounded-3xl bg-white border border-slate-200 text-center space-y-3">
              <div className="mx-auto h-14 w-14 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-400">
                <Inbox className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="font-heading font-bold text-base text-slate-800">
                  No Responses Recorded Yet
                </h3>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  When students register for this event, response distributions, bar graphs, and individual forms will automatically render here.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              
              {/* Sub-Event / Competition Breakdown Card (shown when Umbrella Event filter is active) */}
              {isUmbrellaSelected && subEventDistribution.length > 0 && (
                <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-5 lg:col-span-2">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#4F46E5]" />
                      <h3 className="font-heading font-bold text-sm text-slate-900 uppercase">
                        Sub-Event / Competition Distribution
                      </h3>
                    </div>
                    <span className="text-[11px] font-mono font-bold text-slate-400">
                      {subEventDistribution.length} Sub-Events
                    </span>
                  </div>

                  <div
                    className={
                      subEventDistribution.length > 4
                        ? "grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3.5 max-h-[460px] overflow-y-auto pr-1"
                        : "space-y-3 max-h-[460px] overflow-y-auto pr-1"
                    }
                  >
                    {subEventDistribution.map((item) => {
                      const pct = metrics.total > 0 ? Math.round((item.count / metrics.total) * 100) : 0;
                      return (
                        <div key={item.name} className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-semibold gap-2">
                            <span className="text-slate-800 truncate" title={item.name}>
                              {item.name}
                            </span>
                            <span className="text-slate-500 font-mono shrink-0">
                              {item.count} ({pct}%)
                            </span>
                          </div>
                          <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                            <div
                              className="bg-[#4F46E5] h-full rounded-full transition-all duration-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Department Breakdown Card */}
              <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#17458F]" />
                    <h3 className="font-heading font-bold text-sm text-slate-900 uppercase">
                      Department Distribution
                    </h3>
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-400">
                    {metrics.departments.length} Branches
                  </span>
                </div>

                <div className="space-y-3">
                  {metrics.departments.map(([dept, count]) => {
                    const pct = Math.round((count / metrics.total) * 100);
                    return (
                      <div key={dept} className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-semibold">
                          <span className="text-slate-800">{dept}</span>
                          <span className="text-slate-500 font-mono">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-[#17458F] h-full rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Academic Year Breakdown Card */}
              <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <GraduationCap className="w-4 h-4 text-[#E78023]" />
                    <h3 className="font-heading font-bold text-sm text-slate-900 uppercase">
                      Academic Year Distribution
                    </h3>
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-400">
                    {metrics.years.length} Cohorts
                  </span>
                </div>

                <div className="space-y-3">
                  {metrics.years.map(([year, count]) => {
                    const pct = Math.round((count / metrics.total) * 100);
                    return (
                      <div key={year} className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-semibold">
                          <span className="text-slate-800">{year}</span>
                          <span className="text-slate-500 font-mono">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-[#E78023] h-full rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Custom Questions Breakdown Cards */}
              {availableQuestions
                .filter((q) => !q.isStandard)
                .map((q, idx) => {
                  const agg = getQuestionAggregation(q);
                  return (
                    <div
                      key={q.id}
                      className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-4 lg:col-span-2"
                    >
                      <div className="flex items-start justify-between border-b border-slate-100 pb-3 gap-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-mono font-bold text-[#E78023] bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                              Q{idx + 1}
                            </span>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                              {getQuestionTypeLabel(q.type)}
                            </span>
                          </div>
                          <h4 className="font-heading font-extrabold text-base text-[#17458F]">
                            {q.title}
                          </h4>
                        </div>
                        <span className="text-xs font-mono font-bold text-slate-500 bg-slate-100 px-3 py-1 rounded-full shrink-0">
                          {agg.totalAnswered} Responses
                        </span>
                      </div>

                      {/* Options breakdown with percentage bars if choice question */}
                      {agg.isChoice && agg.optionCounts.length > 0 ? (
                        <div className="space-y-3 pt-2">
                          {agg.optionCounts.map(([opt, data]) => {
                            const pct = agg.totalAnswered > 0 ? Math.round((data.count / agg.totalAnswered) * 100) : 0;
                            return (
                              <div key={opt} className="space-y-1">
                                <div className="flex items-center justify-between text-xs font-semibold">
                                  <span className="text-slate-800">{opt}</span>
                                  <span className="text-slate-500 font-mono">
                                    {data.count} ({pct}%)
                                  </span>
                                </div>
                                <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
                                  <div
                                    className="bg-[#17458F] h-full rounded-full transition-all duration-500"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        /* Text responses feed */
                        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                          {agg.responses.length === 0 ? (
                            <p className="text-xs text-slate-400 italic py-2">No responses recorded yet.</p>
                          ) : (
                            agg.responses.map((item, respIdx) => (
                              <div
                                key={respIdx}
                                className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="font-bold text-slate-900">
                                    {item.respondent.participantName}
                                  </span>
                                  <span className="font-mono text-[10px] text-[#E78023] font-bold">
                                    {item.respondent.btId || item.respondent.registrationId}
                                  </span>
                                </div>
                                <p className="text-slate-800 leading-relaxed font-medium">
                                  {Array.isArray(item.answer) ? item.answer.join(", ") : String(item.answer)}
                                </p>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

            </div>
          )}

        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: QUESTION (QUESTION BY QUESTION INSPECTION) */}
      {/* ========================================================================= */}
      {activeTab === "question" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          
          {availableQuestions.length === 0 ? (
            <div className="p-12 rounded-3xl bg-white border border-slate-200 text-center">
              <p className="text-xs text-slate-500">No questions available for this form.</p>
            </div>
          ) : (
            <>
              {/* Question Navigation Bar */}
              <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    disabled={selectedQuestionIndex === 0}
                    onClick={() => setSelectedQuestionIndex((prev) => Math.max(0, prev - 1))}
                    className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed text-slate-700 transition-all cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <select
                    value={selectedQuestionIndex}
                    onChange={(e) => setSelectedQuestionIndex(Number(e.target.value))}
                    className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-[#17458F] cursor-pointer"
                  >
                    {availableQuestions.map((q, idx) => (
                      <option key={q.id} value={idx}>
                        Q{idx + 1}: {q.title}
                      </option>
                    ))}
                  </select>

                  <button
                    disabled={selectedQuestionIndex === availableQuestions.length - 1}
                    onClick={() => setSelectedQuestionIndex((prev) => Math.min(availableQuestions.length - 1, prev + 1))}
                    className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed text-slate-700 transition-all cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <span className="text-xs font-mono font-bold text-slate-500">
                  Question {selectedQuestionIndex + 1} of {availableQuestions.length}
                </span>
              </div>

              {/* Active Question Response Card */}
              {(() => {
                const currentQ = availableQuestions[selectedQuestionIndex];
                if (!currentQ) return null;
                const agg = getQuestionAggregation(currentQ);

                return (
                  <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-6">
                    <div className="border-b border-slate-100 pb-4 space-y-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="orange" size="sm">
                          Question {selectedQuestionIndex + 1}
                        </Badge>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                          {getQuestionTypeLabel(currentQ.type)}
                        </span>
                      </div>
                      <h3 className="font-heading font-extrabold text-xl sm:text-2xl text-[#17458F]">
                        {currentQ.title}
                      </h3>
                      <p className="text-xs text-slate-500 font-medium font-mono">
                        {agg.totalAnswered} of {eventRegistrations.length} delegates responded
                      </p>
                    </div>

                    {/* Grouped Responses if Choice Question */}
                    {agg.isChoice && agg.optionCounts.length > 0 ? (
                      <div className="space-y-4">
                        {agg.optionCounts.map(([optionText, optData]) => (
                          <div
                            key={optionText}
                            className="p-5 rounded-2xl bg-slate-50/70 border border-slate-200 space-y-3"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-sm text-slate-900">
                                {optionText}
                              </span>
                              <span className="text-xs font-mono font-bold text-[#E78023] bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-200">
                                {optData.count} Responses
                              </span>
                            </div>

                            {/* Respondent pills */}
                            <div className="flex items-center gap-2 flex-wrap pt-1">
                              {optData.respondents.map((resp) => (
                                <button
                                  key={resp.id}
                                  onClick={() => {
                                    const foundIdx = eventRegistrations.findIndex((r) => r.id === resp.id);
                                    if (foundIdx !== -1) {
                                      setIndividualIndex(foundIdx);
                                      setActiveTab("individual");
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:border-[#17458F] hover:text-[#17458F] transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                                >
                                  <span>{resp.participantName}</span>
                                  {resp.btId && (
                                    <span className="font-mono text-[9px] text-[#E78023]">
                                      ({resp.btId})
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      /* Flat response stream */
                      <div className="space-y-3">
                        {agg.responses.map((item, i) => (
                          <div
                            key={i}
                            className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-xs text-slate-900">
                                  {item.respondent.participantName}
                                </span>
                                {item.respondent.btId && (
                                  <span className="font-mono text-[10px] text-[#E78023] font-bold">
                                    {item.respondent.btId}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-700 font-medium">
                                {Array.isArray(item.answer) ? item.answer.join(", ") : String(item.answer)}
                              </p>
                            </div>

                            <button
                              onClick={() => {
                                const foundIdx = eventRegistrations.findIndex((r) => r.id === item.respondent.id);
                                if (foundIdx !== -1) {
                                  setIndividualIndex(foundIdx);
                                  setActiveTab("individual");
                                }
                              }}
                              className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-[#17458F] hover:text-white text-slate-700 text-xs font-bold transition-colors cursor-pointer shrink-0"
                            >
                              View Individual Pass
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </>
          )}

        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: INDIVIDUAL (GOOGLE FORMS 1-OF-N RESPONDER VIEW) */}
      {/* ========================================================================= */}
      {activeTab === "individual" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          
          {eventRegistrations.length === 0 ? (
            <div className="p-12 rounded-3xl bg-white border border-slate-200 text-center space-y-2">
              <Inbox className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs text-slate-500">No individual submissions found.</p>
            </div>
          ) : (
            <>
              {/* Responder Paging Navigation Bar */}
              <div className="p-4 rounded-3xl bg-white border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4">
                
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    disabled={individualIndex === 0}
                    onClick={() => setIndividualIndex((prev) => Math.max(0, prev - 1))}
                    className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed text-slate-700 transition-all cursor-pointer"
                    title="Previous Responder"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <select
                    value={individualIndex}
                    onChange={(e) => setIndividualIndex(Number(e.target.value))}
                    className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-[#17458F] cursor-pointer max-w-xs truncate"
                  >
                    {eventRegistrations.map((r, idx) => (
                      <option key={r.id} value={idx}>
                        #{idx + 1}: {r.participantName} ({r.btId || r.registrationId})
                      </option>
                    ))}
                  </select>

                  <button
                    disabled={individualIndex === eventRegistrations.length - 1}
                    onClick={() => setIndividualIndex((prev) => Math.min(eventRegistrations.length - 1, prev + 1))}
                    className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed text-slate-700 transition-all cursor-pointer"
                    title="Next Responder"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {/* Individual Action Controls */}
                {currentIndividual && (
                  <div className="flex items-center gap-2">
                    {currentIndividual.status !== "CHECKED_IN" &&
                     currentIndividual.status !== "CANCELLED" &&
                     currentIndividual.paymentStatus !== "PENDING" &&
                     currentIndividual.paymentStatus !== "FAILED" &&
                     currentIndividual.paymentStatus !== "REFUNDED" &&
                     currentIndividual.refundStatus !== "PROCESSED" ? (
                      <Button
                        onClick={() => handleGateCheckIn(currentIndividual)}
                        variant="primary"
                        size="sm"
                        className="gap-1.5 cursor-pointer bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Mark Gate Check-In</span>
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold uppercase">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Checked-In</span>
                      </span>
                    )}

                    <button
                      onClick={() => handleDeleteRegistration(currentIndividual.id, currentIndividual.participantName)}
                      className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 transition-colors cursor-pointer"
                      title="Delete this submission"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Detailed Individual Response Sheet */}
              {currentIndividual && (
                <div className="p-6 sm:p-10 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-8">
                  
                  {/* Event & Registration Header */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-100">
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#E78023]">
                        Verified Delegate Pass
                      </span>
                      <h2 className="font-heading font-extrabold text-2xl text-[#17458F]">
                        {currentIndividual.eventName}
                      </h2>
                      <p className="text-xs text-slate-500 font-mono font-semibold">
                        Reg ID: {currentIndividual.registrationId} • Code: {currentIndividual.ticketCode}
                      </p>
                      <p className="text-xs text-slate-500 font-medium flex items-center gap-1.5 pt-0.5">
                        <Clock className="w-3.5 h-3.5 text-[#17458F]" />
                        <span>
                          Registered:{" "}
                          <strong className="text-slate-700 font-semibold">
                            {(() => {
                              const regMs = getRegistrationTimestampMs(currentIndividual);
                              return regMs > 0
                                ? new Date(regMs).toLocaleString("en-IN", {
                                    day: "2-digit",
                                    month: "short",
                                    year: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    hour12: true,
                                  })
                                : currentIndividual.registeredAt || "N/A";
                            })()}
                          </strong>
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <Badge
                        variant={currentIndividual.status === "CHECKED_IN" ? "success" : "orange"}
                        size="md"
                      >
                        {currentIndividual.status}
                      </Badge>
                      <Badge
                        variant={currentIndividual.paymentStatus === "PAID" ? "navy" : currentIndividual.paymentStatus === "PENDING" ? "warning" : "slate"}
                        size="md"
                      >
                        {currentIndividual.paymentStatus === "PAID" 
                          ? `PAID • ₹${currentIndividual.amountPaid}` 
                          : currentIndividual.paymentStatus === "PENDING"
                          ? `PENDING REVIEW • ₹${currentIndividual.amountPaid}`
                          : "FREE PASS"}
                      </Badge>
                    </div>
                  </div>

                  {/* Pending Payment Action Banner in Individual View */}
                  {currentIndividual.paymentStatus === "PENDING" && currentIndividual.status !== "CANCELLED" && (
                    <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                          <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>Paytm UPI Payment Verification Required</span>
                        </div>
                        <p className="text-[11px] text-amber-800">
                          Student submitted 12-digit UTR: <span className="font-mono font-bold text-slate-900 bg-amber-100/80 px-1.5 py-0.5 rounded">{currentIndividual.paymentId}</span> for ₹{currentIndividual.amountPaid}. Confirm in your Paytm app.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleApprovePayment(currentIndividual)}
                          disabled={actionLoadingId === currentIndividual.id}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve Pass</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectPayment(currentIndividual)}
                          disabled={actionLoadingId === currentIndividual.id}
                          className="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 disabled:opacity-50 text-rose-700 border border-rose-200 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Top Credentials & QR Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    
                    {/* QR Code Pass */}
                    <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-3 flex flex-col items-center justify-center">
                      <div className="bg-white p-2 rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                        <ScannableQRCode
                          value={
                            typeof window !== "undefined"
                              ? `${window.location.origin}/verify/${encodeURIComponent(currentIndividual.registrationId)}`
                              : `https://srcjdcoem.in/verify/${encodeURIComponent(currentIndividual.registrationId)}`
                          }
                          size={120}
                          level="H"
                          includeMargin={true}
                          renderAs="canvas"
                        />
                      </div>
                      <span className="font-mono text-xs font-bold text-[#E78023] block">
                        {currentIndividual.ticketCode}
                      </span>
                    </div>

                    {/* Primary Delegate Data */}
                    <div className="md:col-span-2 p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                      <h4 className="font-heading font-extrabold text-xs uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-[#17458F]" />
                        <span>Primary Delegate Information</span>
                      </h4>

                      <div className="grid grid-cols-2 gap-4 text-xs font-medium">
                        <div>
                          <span className="text-slate-400 text-[10px] uppercase font-bold block">Name</span>
                          <p className="font-bold text-slate-900 text-sm">{currentIndividual.participantName}</p>
                        </div>
                        <div>
                          <span className="text-slate-400 text-[10px] uppercase font-bold block">College BT ID</span>
                          <p className="font-mono font-bold text-[#E78023] text-sm">{currentIndividual.btId || "N/A"}</p>
                        </div>
                        <div>
                          <span className="text-slate-400 text-[10px] uppercase font-bold block">Email</span>
                          <p className="text-slate-800 truncate font-semibold">{currentIndividual.email}</p>
                        </div>
                        <div>
                          <span className="text-slate-400 text-[10px] uppercase font-bold block">Phone</span>
                          <p className="text-slate-800 font-semibold">{currentIndividual.phone}</p>
                        </div>
                        <div>
                          <span className="text-slate-400 text-[10px] uppercase font-bold block">Department</span>
                          <p className="text-slate-800 font-semibold">{currentIndividual.department}</p>
                        </div>
                        <div>
                          <span className="text-slate-400 text-[10px] uppercase font-bold block">Year</span>
                          <p className="text-slate-800 font-semibold">{currentIndividual.year}</p>
                        </div>
                      </div>
                    </div>

                  </div>

                  {/* Team Roster (If Squad) */}
                  {currentIndividual.teamType === "Team" && (
                    <div className="p-6 rounded-2xl bg-blue-50/50 border border-[#17458F]/20 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="font-heading font-extrabold text-xs uppercase tracking-wider text-[#17458F] flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-[#E78023]" />
                          <span>Squad Roster: {currentIndividual.teamName || "Team"}</span>
                        </h4>
                        <span className="text-[11px] font-bold text-slate-600">
                          {currentIndividual.teamMembers?.length || 1} Members
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        {currentIndividual.teamMembers?.map((m, idx) => (
                          <div key={idx} className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
                            <span className="font-semibold text-slate-800">{m}</span>
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                              Verified
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* SRC Forms Custom Questions & Answers Studio Section */}
                  {currentIndividual.customAnswers && Object.keys(currentIndividual.customAnswers).length > 0 && (
                    <div className="space-y-4 pt-4 border-t border-slate-200">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-[#E78023]" />
                        <h3 className="font-heading font-bold text-sm text-slate-900 uppercase">
                          SRC Forms • Custom Question Responses
                        </h3>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {Object.entries(currentIndividual.customAnswers).map(([qKey, qVal]) => {
                          const qInfo = getQuestionInfo(qKey, currentIndividual.eventName, currentIndividual);
                          const val = getAnswerValue(qVal);
                          const displayVal = Array.isArray(val) ? val.join(", ") : String(val);
                          return (
                            <div key={qKey} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-[#17458F] block">
                                  {qInfo.title}
                                </span>
                                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500 bg-slate-200/60 px-1.5 py-0.5 rounded">
                                  {getQuestionTypeLabel(qInfo.type)}
                                </span>
                              </div>
                              <p className="font-semibold text-slate-900 text-sm break-words">
                                {displayVal || "—"}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                </div>
              )}
            </>
          )}

        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: SPREADSHEET / TABLE VIEW */}
      {/* ========================================================================= */}
      {activeTab === "table" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          
          {/* Pending Payment Verification Callout Banner */}
          {metrics.pendingPaymentCount > 0 && (
            <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-amber-500/10 via-amber-50 to-orange-50 border-2 border-amber-300 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Clock className="w-5 h-5 animate-pulse" />
                </div>
                <div>
                  <h4 className="text-xs font-extrabold text-amber-950 uppercase tracking-wider flex items-center gap-2">
                    <span>{metrics.pendingPaymentCount} Student Payment{metrics.pendingPaymentCount > 1 ? "s" : ""} Awaiting Verification</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 text-[10px] font-mono font-bold">Action Needed</span>
                  </h4>
                  <p className="text-[11px] text-amber-800 leading-relaxed">
                    Students submitted 12-digit UTRs via Paytm UPI. Check transactions in your Paytm for Business app and click &quot;Approve&quot; to activate passes.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStatusFilter("PENDING")}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0 flex items-center gap-1.5"
              >
                <span>Show Pending ({metrics.pendingPaymentCount})</span>
              </button>
            </div>
          )}

          {/* Search & Status Filters */}
          <div className="p-4 sm:p-6 rounded-3xl bg-white border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xs">
            <div className="relative w-full sm:max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by participant name, BT ID, Reg ID, 12-digit UTR..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-xs focus:outline-none focus:border-[#17458F]"
              />
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-bold text-slate-500 mr-1">Status:</span>
                {["All", "CONFIRMED", "CHECKED_IN", "CANCELLED", "PENDING", "REFUNDED"].map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      statusFilter === st
                        ? "bg-[#E78023] text-white shadow-xs"
                        : "bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setTableSortOrder("asc")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    tableSortOrder === "asc"
                      ? "bg-white text-[#17458F] shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="Sort Oldest to Newest"
                >
                  Old → New
                </button>
                <button
                  type="button"
                  onClick={() => setTableSortOrder("desc")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    tableSortOrder === "desc"
                      ? "bg-white text-[#17458F] shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="Sort Newest to Oldest"
                >
                  New → Old
                </button>
              </div>

              <div className="hidden sm:flex items-center gap-2 border-l border-slate-200 pl-3">
                <button
                  onClick={handleExportExcel}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="Download formatted Excel (.xlsx) spreadsheet with all question columns"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Export Excel</span>
                </button>
              </div>
            </div>
          </div>

          {/* Table Container */}
          <div className="rounded-3xl bg-white border border-slate-200 overflow-hidden shadow-xs">
            {tableFilteredRegistrations.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <Inbox className="w-8 h-8 text-slate-300 mx-auto" />
                <h3 className="font-heading font-bold text-sm text-slate-800">
                  No Matching Registrations Found
                </h3>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] tracking-wider font-bold">
                    <tr>
                      <th className="py-4 px-6">Registration ID</th>
                      <th className="py-4 px-6">Participant</th>
                      <th className="py-4 px-6">Event</th>
                      <th className="py-4 px-6">Format</th>
                      <th className="py-4 px-6">Payment</th>
                      <th className="py-4 px-6">Status</th>
                      <th className="py-4 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                    {tableFilteredRegistrations.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-4 px-6 font-mono text-slate-600">
                          <span className="font-bold text-[#17458F] block">{r.registrationId}</span>
                          <span className="text-[10px] text-slate-400">{r.ticketCode}</span>
                        </td>
                        <td className="py-4 px-6">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{r.participantName}</span>
                            {r.btId && (
                              <span className="font-mono text-[10px] text-[#E78023] font-bold px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200">
                                {r.btId}
                              </span>
                            )}
                          </div>
                          <span className="text-slate-500 text-[11px] block">{r.email}</span>
                          <span className="text-slate-400 text-[10px] block">{r.department} • {r.year}</span>
                        </td>
                        <td className="py-4 px-6 font-semibold text-slate-800">
                          {r.eventName}
                        </td>
                        <td className="py-4 px-6">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.teamType === "Team" ? "bg-purple-50 text-purple-700 border border-purple-200" : "bg-slate-100 text-slate-600"
                          }`}>
                            {r.teamType === "Team" ? `Team: ${r.teamName || "Squad"}` : "Solo"}
                          </span>
                        </td>
                        <td className="py-4 px-6">
                          {r.paymentStatus === "PAID" ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CreditCard className="w-3 h-3" />
                                <span>PAID • ₹{r.amountPaid}</span>
                              </span>
                              {r.paymentId && r.paymentId !== "N/A" && (
                                <p className="text-[10px] font-mono text-slate-500 truncate max-w-[140px]" title={r.paymentId}>
                                  UTR: {r.paymentId}
                                </p>
                              )}
                              {r.refundStatus === "PROCESSED" && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wide bg-blue-50 text-blue-700 border border-blue-200 block w-fit">
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  <span>Refunded</span>
                                </span>
                              )}
                              {r.refundStatus === "INITIATED" && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wide bg-amber-50 text-amber-700 border border-amber-200 block w-fit">
                                  <Clock className="w-2.5 h-2.5" />
                                  <span>Refund Initiated</span>
                                </span>
                              )}
                              {r.refundStatus === "FAILED" && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wide bg-rose-50 text-rose-700 border border-rose-200 block w-fit">
                                  <AlertCircle className="w-2.5 h-2.5" />
                                  <span>Refund Failed</span>
                                </span>
                              )}
                            </div>
                          ) : r.paymentStatus === "PENDING" ? (
                            <div className="space-y-1.5">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                                <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                                <span>PENDING • ₹{r.amountPaid}</span>
                              </span>
                              {r.paymentId && (
                                <div className="flex items-center gap-1">
                                  <span className="text-[10px] font-mono font-bold text-slate-700 bg-amber-50/60 px-1.5 py-0.5 rounded border border-amber-200/80">
                                    UTR: {r.paymentId}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      navigator.clipboard.writeText(r.paymentId || "");
                                      setCopiedUtr(r.paymentId || "");
                                      setTimeout(() => setCopiedUtr(null), 2000);
                                    }}
                                    className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                                    title="Copy UTR to Clipboard"
                                  >
                                    {copiedUtr === r.paymentId ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                              <span>FREE PASS</span>
                            </span>
                          )}
                        </td>
                        <td className="py-4 px-6">
                          <Badge
                            variant={r.status === "CHECKED_IN" ? "success" : r.status === "CANCELLED" ? "rose" : "orange"}
                            size="sm"
                          >
                            {r.status}
                          </Badge>
                        </td>
                        <td className="py-4 px-6 text-right flex items-center justify-end gap-2">
                          {/* 1-Tap Approval for PENDING payment */}
                          {r.paymentStatus === "PENDING" && r.status !== "CANCELLED" && (
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleApprovePayment(r)}
                                disabled={actionLoadingId === r.id}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1"
                                title="Verify UTR in Paytm App and Approve Pass"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Approve</span>
                              </button>
                              <button
                                onClick={() => handleRejectPayment(r)}
                                disabled={actionLoadingId === r.id}
                                className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-[11px] font-bold border border-rose-200 transition-colors cursor-pointer flex items-center gap-1"
                                title="Reject Invalid UTR"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>Reject</span>
                              </button>
                            </div>
                          )}

                          {r.status !== "CHECKED_IN" && r.status !== "CANCELLED" && r.paymentStatus !== "PENDING" && r.paymentStatus !== "FAILED" && r.paymentStatus !== "REFUNDED" && r.refundStatus !== "PROCESSED" && (
                            <button
                              onClick={() => handleGateCheckIn(r)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold border border-emerald-200 transition-colors cursor-pointer flex items-center gap-1"
                              title="Mark Gate Check-In"
                            >
                              <Check className="w-3 h-3" />
                              <span>Check In</span>
                            </button>
                          )}
                          {/* Individual Refund action for cancelled paid pass */}
                          {r.status === "CANCELLED" && ((r.amountPaid && r.amountPaid > 0) || r.paymentStatus === "PAID") && r.refundStatus !== "PROCESSED" && r.paymentId && r.paymentId !== "N/A" && (
                            <button
                              onClick={() => handleIndividualRefund(r)}
                              disabled={refundingId === r.id}
                              className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#17458F] text-[11px] font-bold border border-blue-200 transition-colors cursor-pointer flex items-center gap-1 disabled:opacity-50"
                              title={`Initiate Refund of ₹${r.amountPaid} via Paytm`}
                            >
                              {refundingId === r.id ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <Banknote className="w-3 h-3" />
                              )}
                              <span>{refundingId === r.id ? "Refunding..." : `Refund ₹${r.amountPaid}`}</span>
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedRecord(r)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-[#17458F] transition-colors cursor-pointer"
                            title="Inspect Pass"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteRegistration(r.id, r.participantName)}
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 transition-colors cursor-pointer"
                            title="Delete Record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

        </div>
      )}
        </>
      )}

      {/* Modal: View Participant QR & Pass Record */}
      {selectedRecord && (
        <Modal
          isOpen={!!selectedRecord}
          onClose={() => setSelectedRecord(null)}
          title="Delegate Record Inspection"
          subtitle={`Registration Code: ${selectedRecord.registrationId}`}
          maxWidth="lg"
        >
          <div className="space-y-6">
            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-3">
              <div className="h-32 w-32 mx-auto bg-white p-2 rounded-2xl border border-slate-200 flex items-center justify-center overflow-hidden shadow-xs">
                <ScannableQRCode
                  value={
                    typeof window !== "undefined"
                      ? `${window.location.origin}/verify/${encodeURIComponent(selectedRecord.registrationId)}`
                      : `https://srcjdcoem.in/verify/${encodeURIComponent(selectedRecord.registrationId)}`
                  }
                  size={120}
                  level="H"
                  includeMargin={true}
                  renderAs="canvas"
                />
              </div>
              <div>
                <span className="font-mono text-xs font-bold text-[#E78023] block tracking-wider">
                  {selectedRecord.ticketCode || `${selectedRecord.registrationId}-TK`}
                </span>
                <span className="text-[10px] text-slate-500 uppercase tracking-widest font-bold">
                  Accreditation Barcode Payload
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 space-y-1">
                <span className="text-slate-500 uppercase text-[10px] font-bold">Primary Delegate</span>
                <p className="font-bold text-slate-900 text-sm">{selectedRecord.participantName}</p>
                <p className="text-slate-600 text-[11px]">{selectedRecord.email}</p>
                <p className="text-slate-600 text-[11px]">{selectedRecord.phone}</p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 space-y-1">
                <span className="text-slate-500 uppercase text-[10px] font-bold">Academic Branch</span>
                <p className="font-bold text-slate-900">{selectedRecord.department || "—"}</p>
                <p className="text-slate-600">{selectedRecord.year || "—"}</p>
                <Badge 
                  variant={selectedRecord.status === "CHECKED_IN" ? "success" : selectedRecord.status === "CANCELLED" ? "rose" : "orange"} 
                  size="sm" 
                  className="mt-1"
                >
                  {selectedRecord.status}
                </Badge>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 uppercase text-[10px] font-bold">Finance / Gateway</span>
                  {selectedRecord.paymentStatus === "PENDING" ? (
                    <Badge variant="warning" size="sm">Pending Review</Badge>
                  ) : selectedRecord.refundStatus === "PROCESSED" ? (
                    <Badge variant="success" size="sm">Refunded</Badge>
                  ) : selectedRecord.refundStatus === "INITIATED" ? (
                    <Badge variant="warning" size="sm">Refund Pending</Badge>
                  ) : selectedRecord.refundStatus === "FAILED" ? (
                    <Badge variant="rose" size="sm">Refund Failed</Badge>
                  ) : null}
                </div>
                <p className="font-bold text-slate-900 text-sm">
                  {selectedRecord.paymentStatus === "PAID" 
                    ? `₹${selectedRecord.amountPaid || 0}` 
                    : selectedRecord.paymentStatus === "PENDING"
                    ? `₹${selectedRecord.amountPaid || 0} (Pending)`
                    : "Free Pass"}
                </p>
                <div className="flex items-center justify-between gap-1">
                  <p className="text-[10px] font-mono text-slate-600 truncate" title={selectedRecord.paymentId || "Free"}>
                    UTR: <span className="font-bold text-slate-900">{selectedRecord.paymentId || "N/A (Free)"}</span>
                  </p>
                  {selectedRecord.paymentId && selectedRecord.paymentId !== "N/A" && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(selectedRecord.paymentId || "");
                        setCopiedUtr(selectedRecord.paymentId || "");
                        setTimeout(() => setCopiedUtr(null), 2000);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors inline-flex items-center gap-1 text-[10px]"
                      title="Copy UTR"
                    >
                      {copiedUtr === selectedRecord.paymentId ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  )}
                </div>
                {selectedRecord.refundId && (
                  <p className="text-[10px] font-mono text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 truncate" title={selectedRecord.refundId}>
                    Refund ID: {selectedRecord.refundId}
                  </p>
                )}
                {selectedRecord.refundedAt && (
                  <p className="text-[9px] text-slate-400 font-mono">
                    Refunded on: {new Date(selectedRecord.refundedAt).toLocaleString()}
                  </p>
                )}
              </div>
            </div>

            {/* UPI UTR Verification Required Callout inside Modal */}
            {selectedRecord.paymentStatus === "PENDING" && selectedRecord.status !== "CANCELLED" && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 space-y-3">
                <div className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h4 className="text-xs font-bold text-amber-900">UTR Verification Required</h4>
                    <p className="text-[11px] text-amber-800 leading-relaxed">
                      Student submitted 12-digit UTR: <span className="font-mono font-bold text-slate-900 bg-amber-100/90 px-1.5 py-0.5 rounded">{selectedRecord.paymentId}</span> for ₹{selectedRecord.amountPaid}. Please verify against your Paytm for Business statement.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleApprovePayment(selectedRecord)}
                    disabled={actionLoadingId === selectedRecord.id}
                    className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve Payment &amp; Activate Pass</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRejectPayment(selectedRecord)}
                    disabled={actionLoadingId === selectedRecord.id}
                    className="py-2 px-3 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 disabled:opacity-50 text-rose-700 text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            )}

            {/* Cancellation reason callout if cancelled */}
            {selectedRecord.status === "CANCELLED" && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-left text-xs space-y-2 animate-in fade-in duration-200">
                <div className="flex items-center justify-between font-bold text-rose-800 text-[11px] uppercase tracking-wider">
                  <span className="flex items-center gap-1.5">
                    <XCircle className="w-3.5 h-3.5 text-rose-600" />
                    <span>
                      {selectedRecord.cancelledBy && selectedRecord.cancelledBy.includes("Admin")
                        ? "Pass Cancelled by SRC Administration"
                        : "Pass Cancelled"}
                    </span>
                  </span>
                  {selectedRecord.cancelledAt && (
                    <span className="font-mono text-rose-500 font-normal text-[10px]">
                      {new Date(selectedRecord.cancelledAt).toLocaleString()}
                    </span>
                  )}
                </div>
                <p className="text-rose-900 font-medium italic pl-5 leading-relaxed">
                  Reason: &quot;{selectedRecord.cancellationReason || "No specific reason provided."}&quot;
                </p>
                {selectedRecord.cancelledBy && (
                  <span className="text-[10px] text-slate-500 block pt-0.5 pl-5 font-mono">
                    Cancelled by: {selectedRecord.cancelledBy}
                  </span>
                )}

                {/* Refund Action button inside inspection modal if paid and not yet refunded */}
                {((selectedRecord.amountPaid && selectedRecord.amountPaid > 0) || selectedRecord.paymentStatus === "PAID") && selectedRecord.refundStatus !== "PROCESSED" && selectedRecord.paymentId && selectedRecord.paymentId !== "N/A" && (
                  <div className="pt-2 border-t border-rose-200">
                    <button
                      type="button"
                      onClick={() => handleIndividualRefund(selectedRecord)}
                      disabled={refundingId === selectedRecord.id}
                      className="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold transition-all shadow-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {refundingId === selectedRecord.id ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Processing Refund...</span>
                        </>
                      ) : (
                        <>
                          <Banknote className="w-3.5 h-3.5" />
                          <span>Issue Refund of ₹{selectedRecord.amountPaid} via Paytm</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            {selectedRecord.teamType === "Team" && selectedRecord.teamMembers && selectedRecord.teamMembers.length > 0 && (
              <div className="p-4 rounded-xl bg-slate-50 space-y-2">
                <span className="text-slate-500 uppercase text-[10px] font-bold block">
                  Team Members ({selectedRecord.teamName || "Squad"})
                </span>
                <ul className="text-xs space-y-1 text-slate-700">
                  {selectedRecord.teamMembers.map((member, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#E78023]" />
                      <span>{member}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Custom Q&N Answers */}
            {selectedRecord.customAnswers && Object.keys(selectedRecord.customAnswers).length > 0 && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <span className="text-slate-500 uppercase text-[10px] font-bold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#E78023]" />
                  <span>Custom Event Q&amp;N Answers</span>
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {Object.entries(selectedRecord.customAnswers).map(([k, v]) => {
                    const qInfo = getQuestionInfo(k, selectedRecord.eventName, selectedRecord);
                    const val = getAnswerValue(v);
                    const displayVal = Array.isArray(val) ? val.join(", ") : String(val);
                    return (
                      <div key={k} className="p-3 rounded-xl bg-white border border-slate-200 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold text-[#17458F] block">{qInfo.title}</span>
                          <span className="text-[8px] font-bold uppercase text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                            {getQuestionTypeLabel(qInfo.type)}
                          </span>
                        </div>
                        <span className="font-bold text-slate-900 text-xs break-words block">{displayVal || "—"}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
              <Button
                type="button"
                onClick={() => setSelectedRecord(null)}
                variant="outline"
                size="sm"
              >
                Close Inspection
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Payment Gateway & Treasurer UPI Settings Modal */}
      <PaymentConfigModal
        isOpen={isPaymentConfigOpen}
        onClose={() => setIsPaymentConfigOpen(false)}
      />

      {/* Sync Cashfree Pass Modal */}
      <SyncCashfreeModal
        isOpen={isSyncCashfreeOpen}
        onClose={() => setIsSyncCashfreeOpen(false)}
        onSuccess={(newReg) => {
          setRegistrations((prev) => {
            const formatted = formatRecords([newReg]);
            return [formatted[0] || newReg, ...prev.filter((r) => r.id !== newReg.id)];
          });
          setCheckInNotice(`Successfully recovered and synced pass for ${newReg.participantName || "Student"}!`);
        }}
      />

    </div>
  );
}
