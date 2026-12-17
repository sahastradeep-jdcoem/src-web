"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { buildBoundSignal } from "@/lib/payments/boundSignal";
import { 
  CreditCard, 
  Search, 
  Filter, 
  Download, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  RotateCcw, 
  XCircle, 
  Copy, 
  Check, 
  ExternalLink, 
  Eye, 
  History, 
  Sparkles, 
  Sliders, 
  Calendar, 
  Building2, 
  ChevronDown, 
  ArrowUpRight, 
  ShieldCheck, 
  IndianRupee,
  RefreshCw,
  FileSpreadsheet,
  AlertTriangle,
  Radio,
  Zap,
  X,
  Trash2
} from "lucide-react";
import { PayhookSignalsSection } from "@/components/admin/payments/PayhookSignalsSection";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils";
import { findBestMultiDimensionalMatch, PaymentCandidateSignal, MultiDimensionalMatch } from "@/lib/payments";
import { MultiDimensionalMatchBadge } from "@/components/payments/MultiDimensionalMatchBadge";
import { getStoredEvents, syncEventsFromFirestore, subscribeToEvents, canUserManageEvent, saveStoredEvent, resolveTenureForEvent, getEventEffectiveStatus } from "@/lib/eventsStore";
import { getStoredTenures, syncTenuresFromFirestore, subscribeToTenures, CouncilTenure, getLatestAvailableTenure } from "@/lib/tenureStore";
import { getActiveTenure } from "@/lib/tenureEngine";
import { 
  getAllRegistrationsFromFirestore, 
  subscribeToPendingRegistrationsFromFirestore,
  subscribeToEventRegistrationsFromFirestore,
  hasRegistrationsLiveSnapshot,
  updateRegistrationRefundInFirestore, 
  updateRegistrationPaymentStatus,
  setCachedPendingPaymentsCount,
  cancelEventRegistrations,
  subscribeToSiteContent,
  isTestPassRecord,
  isHubRecord,
  StudentRegistrationRecord,
  ContactSubmissionRecord,
  subscribeToContactSubmissionsFromFirestore,
  appendTicketMessageInFirestore,
} from "@/lib/firebase/firestore";
import { db, auth } from "@/lib/firebase/config";
import { doc, updateDoc, setDoc, deleteDoc, writeBatch, runTransaction, collection, getDocs, query, where, limit, serverTimestamp } from "firebase/firestore";
import { PaymentConfigModal } from "@/components/admin/registrations/PaymentConfigModal";
import { SyncingPill } from "@/components/ui/LoadingPrimitives";
import { 
  getStoredPaymentConfig, 
  subscribeToPaymentConfig, 
  PaymentConfig 
} from "@/lib/paymentConfigStore";
import { EventItem, RegistrationRecord } from "@/types";
import { useAuth } from "@/context/AuthContext";
import { isEntityOwnedByClub } from "@/types/rbac";

type PaymentTabFilter = "all" | "completed" | "pending" | "suspicious" | "duplicates" | "refunded" | "cancelled" | "expired" | "signals";

function formatIndianCurrency(amount: number): string {
  if (amount % 1 !== 0) {
    return amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return amount.toLocaleString("en-IN");
}

function getTimestampMs(val: any): number {
  if (!val) return NaN;
  if (typeof val === "number") return val > 1e11 ? val : val * 1000;
  if (typeof val === "string") {
    if (/^\d{10,13}$/.test(val.trim())) {
      const num = Number(val.trim());
      return num > 1e11 ? num : num * 1000;
    }
    const d = new Date(val).getTime();
    return isNaN(d) ? NaN : d;
  }
  if (val instanceof Date) return val.getTime();
  if (typeof val?.toDate === "function") {
    const d = val.toDate();
    return isNaN(d.getTime()) ? NaN : d.getTime();
  }
  if (typeof val === "object" && typeof val.seconds === "number") {
    return val.seconds * 1000 + (val.nanoseconds ? val.nanoseconds / 1000000 : 0);
  }
  if (typeof val === "object" && typeof val._seconds === "number") {
    return val._seconds * 1000 + (val._nanoseconds ? val._nanoseconds / 1000000 : 0);
  }
  return NaN;
}

function formatTimestamp(val: any): string {
  if (!val) return "N/A";
  if (typeof val === "string") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? val : d.toLocaleString("en-IN");
  }
  if (val instanceof Date) return val.toLocaleString("en-IN");
  if (typeof val === "object" && typeof val.seconds === "number") {
    return new Date(val.seconds * 1000).toLocaleString("en-IN");
  }
  return String(val);
}

function getPaymentDepartmentShort(deptName?: string | null): string {
  if (!deptName) return "";
  const trimmed = deptName.trim();
  const lower = trimmed.toLowerCase();

  if (lower.includes("basic science") || lower.includes("humanities") || lower === "bsh" || lower === "bshd") return "BSHD";
  if (lower.includes("diploma") || lower === "dip") return "DIP";
  if (lower.includes("data science") || lower === "ds") return "DS";
  if (lower.includes("cyber security") || lower.includes("cyber") || lower === "cy") return "CY";
  if (lower.includes("artificial intelligence") || lower === "ai") return "AI";
  if (lower.includes("computer science") || lower === "cse") return "CSE";
  if (lower.includes("information tech") || lower === "it") return "IT";
  if (lower.includes("civil") || lower === "ce") return "CE";
  if (lower.includes("electrical") || lower === "ee") return "EE";
  if (lower.includes("mechanical") || lower === "me") return "ME";
  if (lower.includes("telecommunication") || lower.includes("etc") || lower.includes("extc")) return "ETC";
  if (lower.includes("master of business") || lower === "mba") return "MBA";
  if (lower.includes("bachelor of business") || lower === "bba") return "BBA";
  if (lower.includes("bachelor of computer") || lower === "bca") return "BCA";
  if (lower.includes("master of computer") || lower === "mca") return "MCA";

  return trimmed;
}

function getShortPositionLabel(designation?: string | null, rbacRole?: string | null): string {
  const raw = String(designation || "").trim();
  const lower = raw.toLowerCase();
  const role = String(rbacRole || "").trim().toUpperCase();

  // Map long SRC designations to short forms
  if (lower.includes("technical affairs secretary") || lower === "tas") return "TAS";
  if (lower.includes("public relations officer") || lower === "pro") return "PRO";
  if (lower.includes("deputy protocol officer") || lower === "dpo") return "DPO";
  if (lower.includes("protocol officer") || lower === "po") return "PO";
  if (lower.includes("chief editor") || lower === "ce") return "CE";
  if ((lower.includes("cultural") && lower.includes("coordinator")) || lower === "cec") return "CEC";
  if ((lower.includes("discipline") && lower.includes("coordinator")) || lower === "dec") return "DEC";
  if (lower.includes("treasurer")) return "Treasurer";
  if (lower.includes("vice president") || lower === "vp") return "VP";
  if (lower.includes("president")) return "President";
  if (lower.includes("mentor")) return "Mentor";
  if (lower.includes("general secretary")) return "GS";
  if (lower.includes("secretary")) return "Secretary";

  // Keep concise custom positions (1-2 words, <= 14 chars) or abbreviate longer ones
  if (raw && !["student", "faculty", "member", "admin", "owner", "council officer"].includes(lower)) {
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length <= 2 && raw.length <= 14) return raw;
    const initials = words.map((w) => w[0]?.toUpperCase() || "").join("");
    if (initials.length >= 2) return initials;
  }

  // Fallback to RBAC role if designation wasn't set
  if (role === "TREASURER") return "Treasurer";
  if (role === "PROTOCOL_OFFICER") return "PO";
  if (role === "PUBLIC_RELATIONS_OFFICER") return "PRO";
  if (role === "CHIEF_EDITOR") return "CE";

  return "Admin";
}

function getApprovalBadgeInfo(r: any, verifiedUpiMap: Map<string, any>) {
  const verifiedBy = String(r.verifiedBy || "").toLowerCase();
  const paymentId = String(r.paymentId || "").trim();
  const synthUtr = String(r.paymentDetails?.syntheticUtr || r.paymentDetails?.gatewaySignalId || "").trim();
  const orderId = String(r.orderId || "").trim();

  // 1. Determine if student manually entered a UTR: "Manual" vs "Auto"
  // Note: Having both a 12-digit Bank UTR and an AUTO-PTM- synthetic signal happens during normal auto-approval
  // dual-signal merging (e.g. Bank SMS + Paytm), so NEVER treat that combination alone as Manual!
  const submittedUtr = String(r.submittedUtr || r.customAnswers?.upiUtr || "").trim();
  const hasManualUtr = Boolean(
    r.isManualUtr === true ||
    r.paymentDetails?.isManualUtr === true ||
    /^\d{12}$/.test(submittedUtr) ||
    (r.paymentStatus === "PENDING" && /^\d{12}$/.test(paymentId))
  );

  const modeLabel = hasManualUtr ? "Manual" : "Auto";
  const modeStyle = hasManualUtr
    ? "bg-amber-50 text-amber-800 border-amber-200/80"
    : "bg-sky-50 text-sky-700 border-sky-200/80";

  // 2. If not yet approved (PENDING), show no approval source badge yet
  if (r.paymentStatus !== "PAID") {
    return {
      source: null,
      modeLabel,
      modeStyle,
      sourceBadgeText: null,
      sourceBadgeStyle: "",
    };
  }

  const paymentDetailsVerifiedBy = String(r.paymentDetails?.verifiedBy || "").toLowerCase();
  const isManualAdminApproval = Boolean(
    verifiedBy.includes("admin") ||
    verifiedBy.includes("treasurer") ||
    verifiedBy.includes("manual") ||
    paymentDetailsVerifiedBy.includes("admin") ||
    paymentDetailsVerifiedBy.includes("treasurer") ||
    paymentDetailsVerifiedBy.includes("manual")
  );

  // Find corresponding signals in verifiedUpiMap if any
  const primarySignal = paymentId ? verifiedUpiMap.get(paymentId) : null;
  const synthSignal = synthUtr ? verifiedUpiMap.get(synthUtr) : null;
  const fallbackSignal =
    (orderId ? Array.from(verifiedUpiMap.values()).find((v: any) => v.matchedOrderId === orderId || v.claimedByOrderId === orderId) : null) ||
    Array.from(verifiedUpiMap.values()).find((v: any) => v.matchedRegistrationId === r.id || v.claimedByRegistrationId === r.id);

  const upiSignal = primarySignal || synthSignal || fallbackSignal;
  const boundSignal = r.paymentDetails?.boundSignal;
  const signalSource = String(upiSignal?.source || boundSignal?.source || "").toLowerCase();
  const primarySource = String(primarySignal?.source || "").toLowerCase();
  const synthSource = String(synthSignal?.source || "").toLowerCase();

  const hasSmsSignal = Boolean(
    signalSource.includes("sms") ||
    signalSource.includes("messages") ||
    signalSource.includes("canara") ||
    primarySource.includes("sms") ||
    primarySource.includes("messages") ||
    verifiedBy.includes("sms") ||
    r.paymentDetails?.reconciledFromBankSms ||
    Boolean(boundSignal?.bankUtr) ||
    (/^\d{12}$/.test(paymentId) && primarySignal && !primarySignal.utr?.startsWith("AUTO-PTM-") && !primarySource.includes("paytm"))
  );

  const hasPaytmSignal = Boolean(
    paymentId.startsWith("AUTO-PTM-") ||
    synthUtr.startsWith("AUTO-PTM-") ||
    Boolean(boundSignal?.syntheticUtr) ||
    r.paymentDetails?.reconciledWithPaytm ||
    Boolean(r.paymentDetails?.syntheticUtrReplaced) ||
    synthSource.includes("paytm") ||
    signalSource.includes("paytm") ||
    verifiedBy.includes("paytm")
  );

  // 4. Determine Approval Source: (SMS & Paytm), (Gmail), (SMS), (Paytm), (Cashfree), (Instamojo)
  let source = "Paytm";
  let sourceBadgeStyle = "bg-blue-50 text-blue-700 border-blue-200/80";

  if (
    signalSource.includes("gmail") ||
    signalSource.includes("email") ||
    verifiedBy.includes("gmail")
  ) {
    source = "Gmail";
    sourceBadgeStyle = "bg-rose-50 text-rose-700 border-rose-200/80";
  } else if (hasSmsSignal && hasPaytmSignal) {
    source = "SMS & Paytm";
    sourceBadgeStyle = "bg-teal-50 text-teal-800 border-teal-200/80";
  } else if (hasSmsSignal) {
    source = "SMS";
    sourceBadgeStyle = "bg-emerald-50 text-emerald-700 border-emerald-200/80";
  } else if (hasPaytmSignal || orderId.startsWith("SRC-PTM-")) {
    source = "Paytm";
    sourceBadgeStyle = "bg-blue-50 text-blue-700 border-blue-200/80";
  } else if (orderId.startsWith("CF_") || verifiedBy.includes("cashfree")) {
    source = "Cashfree";
    sourceBadgeStyle = "bg-slate-100 text-slate-700 border-slate-200/80";
  } else if (orderId.startsWith("IM_") || verifiedBy.includes("instamojo")) {
    source = "Instamojo";
    sourceBadgeStyle = "bg-slate-100 text-slate-700 border-slate-200/80";
  }

  if (isManualAdminApproval) {
    // Extract SRC position from verifiedBy (e.g. "Treasurer (Admin Manual)" -> "Treasurer")
    const rawVer = String(r.verifiedBy || r.paymentDetails?.verifiedBy || "").trim();
    const posMatch = rawVer.match(/^(.+?)\s*\(Admin Manual\)$/i);
    let positionLabel = posMatch ? posMatch[1].trim() : "";
    if (!positionLabel || /paytm|sms|statement|bank|manual|admin/i.test(positionLabel)) {
      if (rawVer.toLowerCase().includes("treasurer")) {
        positionLabel = "Treasurer";
      } else {
        positionLabel = "Admin";
      }
    }
    return {
      source: positionLabel,
      modeLabel,
      modeStyle,
      sourceBadgeText: `(${positionLabel})`,
      sourceBadgeStyle: "bg-amber-50 text-amber-800 border-amber-200/80",
    };
  }

  return {
    source,
    modeLabel,
    modeStyle,
    sourceBadgeText: `(${source})`,
    sourceBadgeStyle,
  };
}

export default function AdminPaymentsPage() {
  const { adminAccess, user, isOwner, isAuthReady, isFirebaseAuthenticated } = useAuth();
  const isClubOwner = adminAccess?.role === "CLUB_OWNER" && adminAccess.active !== false;
  const isScopedEventManager = !isOwner && adminAccess?.role !== "TREASURER" && (isClubOwner || adminAccess?.role === "EVENT_COORDINATOR" || Boolean(adminAccess?.hasEventCoordinatorAccess));
  const [registrations, setRegistrations] = useState<RegistrationRecord[]>([]);
  const [selectedExpiredOrderIds, setSelectedExpiredOrderIds] = useState<Set<string>>(() => new Set());
  const [isBulkDeletingExpired, setIsBulkDeletingExpired] = useState(false);
  const [isRegsCloudSyncing, setIsRegsCloudSyncing] = useState(() => !hasRegistrationsLiveSnapshot());
  const [eventsList, setEventsList] = useState<EventItem[]>([]);
  const [tenuresList, setTenuresList] = useState<CouncilTenure[]>([]);

  // Comprehensive lookup of all events across live store and historical tenure snapshots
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

  // Helper to determine if a payment/registration record strictly belongs to the club or event coordinator scope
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

  const [userSelectedTenure, setUserSelectedTenure] = useState(false);
  const [selectedTenureId, setSelectedTenureId] = useState<string>(() => {
    return getActiveTenure().id;
  });
  const [selectedEventSlug, setSelectedEventSlug] = useState<string>("");

  const scopedEventsList = useMemo(() => {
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

  // Cleanly deselect event filter if current selected event is not in scopedEventsList
  useEffect(() => {
    if (selectedEventSlug && selectedEventSlug !== "all" && scopedEventsList.length > 0) {
      const existsInScope = scopedEventsList.some(
        (e) => (e.slug && e.slug.toLowerCase() === selectedEventSlug.toLowerCase()) || e.id === selectedEventSlug
      );
      if (!existsInScope) {
        setSelectedEventSlug("");
      }
    }
  }, [scopedEventsList, selectedEventSlug]);
  const [statusTab, setStatusTab] = useState<PaymentTabFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  
  // Autocomplete Event dropdown
  const [eventSearchQuery, setEventSearchQuery] = useState("");
  const [isEventDropdownOpen, setIsEventDropdownOpen] = useState(false);
  const eventDropdownRef = useRef<HTMLDivElement | null>(null);

  // Active records & Action modals
  const [selectedRecord, setSelectedRecord] = useState<RegistrationRecord | null>(null);
  const [historyRecord, setHistoryRecord] = useState<RegistrationRecord | null>(null);
  const [refundTargetRecord, setRefundTargetRecord] = useState<RegistrationRecord | null>(null);
  const [refundAmountInput, setRefundAmountInput] = useState<string>("");
  const [refundReasonInput, setRefundReasonInput] = useState<string>("Event cancellation / Delegate refund");
  const [isRefunding, setIsRefunding] = useState(false);

  const [approveTargetRecord, setApproveTargetRecord] = useState<RegistrationRecord | null>(null);
  const [approveUtrInput, setApproveUtrInput] = useState<string>("");
  const [isApproving, setIsApproving] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const autoReconciledRef = useRef(false);

  const [cancelTargetRecord, setCancelTargetRecord] = useState<RegistrationRecord | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState<string>("Payment not received or cancelled by admin");
  const [isCancelling, setIsCancelling] = useState(false);

  const [copiedUtr, setCopiedUtr] = useState<string | null>(null);
  const [checkingStatusId, setCheckingStatusId] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  // Cancel Event & Bulk Refund State
  const [isCancelEventModalOpen, setIsCancelEventModalOpen] = useState(false);
  const [cancellationNoticeInput, setCancellationNoticeInput] = useState(
    "Event cancelled by SRC Council. Full registration fee refunded."
  );
  const [isCancellingAndRefunding, setIsCancellingAndRefunding] = useState(false);
  const [bulkRefundProgress, setBulkRefundProgress] = useState<{
    current: number;
    total: number;
    currentParticipant?: string;
  } | null>(null);
  const [cancellationSummary, setCancellationSummary] = useState<{
    successCount: number;
    failedCount: number;
    voidedFreeCount: number;
    totalRefunded: number;
  } | null>(null);
  const [cancelConfirmationInput, setCancelConfirmationInput] = useState("");
  const [hasAcknowledgedRisk, setHasAcknowledgedRisk] = useState(false);

  // Payment gateway config modal
  const [isPaymentConfigOpen, setIsPaymentConfigOpen] = useState(false);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(getStoredPaymentConfig());

  // Real-time verified UPI ledger map for instant reconciliation
  const [verifiedUpiMap, setVerifiedUpiMap] = useState<Map<string, { utr: string; amount: number; status: string; receivedAt?: string; transactionTimestamp?: string; payerName?: string; matchedOrderId?: string; matchedRegistrationId?: string; claimedByOrderId?: string; claimedByRegistrationId?: string; source?: string }>>(new Map());

  // Real-time completed checkout sessions map (orderId -> session)
  const [completedSessionsMap, setCompletedSessionsMap] = useState<Map<string, { orderId: string; registrationId?: string; utr: string; submittedUtr?: string; amount: number; receivedAmount?: number; payerName?: string; paidAt?: string; transactionTimestamp?: string; status: string }>>(new Map());

  // Real-time expired checkout sessions list (sessions that timed out before payment proof arrived)
  const [expiredSessionsList, setExpiredSessionsList] = useState<any[]>([]);
  // Open student "Payment Done, Pass Not Received" inquiries with UTR
  const [paymentPassInquiries, setPaymentPassInquiries] = useState<ContactSubmissionRecord[]>([]);

  // 1. Initial Load & Subscriptions
  useEffect(() => {
    setPaymentConfig(getStoredPaymentConfig());
    const unsubConfig = subscribeToPaymentConfig((cfg) => setPaymentConfig(cfg));
    return unsubConfig;
  }, []);

  useEffect(() => {
    // Events
    setEventsList(getStoredEvents());

    // Tenures
    const initialTenures = getStoredTenures();
    setTenuresList(initialTenures);
    if (!userSelectedTenure && initialTenures.length > 0) {
      const latest = getLatestAvailableTenure(initialTenures);
      if (latest) setSelectedTenureId(latest.id);
    }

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

    const handleClickOutside = (event: MouseEvent) => {
      if (eventDropdownRef.current && !eventDropdownRef.current.contains(event.target as Node)) {
        setIsEventDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);

    const handleEventsUpdate = (e: any) => {
      if (e?.detail && Array.isArray(e.detail)) {
        setEventsList(e.detail);
      } else {
        setEventsList(getStoredEvents());
      }
    };
    window.addEventListener("src_events_updated", handleEventsUpdate);
    window.addEventListener("storage", handleEventsUpdate);

    return () => {
      unsubscribeEvents();
      unsubscribeTenures();
      window.removeEventListener("src_events_updated", handleEventsUpdate);
      window.removeEventListener("storage", handleEventsUpdate);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Format records to standardized RegistrationRecord
  const formatRecords = (records: any[]): RegistrationRecord[] => {
    return records
      .filter((r: any) => !isHubRecord(r) && !isTestPassRecord(r))
      .map((r: any) => {
        let cleanRegisteredAt = "";
        if (typeof r.registeredAt === "string") {
          cleanRegisteredAt = r.registeredAt;
        } else if (r.registeredAt && typeof r.registeredAt.toDate === "function") {
          cleanRegisteredAt = r.registeredAt.toDate().toISOString();
        } else if (r.createdAt && typeof r.createdAt.toDate === "function") {
          cleanRegisteredAt = r.createdAt.toDate().toISOString();
        } else if (r.createdAt && typeof r.createdAt.seconds === "number") {
          cleanRegisteredAt = new Date(r.createdAt.seconds * 1000).toISOString();
        }

        const matchedEvt = allKnownEvents.find((e) =>
          (e.id && (e.id.toLowerCase() === (r.eventId || "").toLowerCase() || e.id.toLowerCase() === (r.eventSlug || "").toLowerCase())) ||
          (e.slug && (e.slug.toLowerCase() === (r.eventSlug || "").toLowerCase() || e.slug.toLowerCase() === (r.eventId || "").toLowerCase())) ||
          (e.name && (e.name.toLowerCase() === (r.eventName || "").toLowerCase() || e.name.toLowerCase() === (r.eventTitle || "").toLowerCase()))
        );

        const enrichedEventName = r.eventTitle || r.eventName || matchedEvt?.name || "Event Delegate Pass";
        const enrichedEventSlug = r.eventSlug || matchedEvt?.slug || r.eventId || "general-event";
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
          id: r.id,
          registrationId: r.registrationId || r.id,
          eventId: r.eventId || matchedEvt?.id || "",
          eventSlug: enrichedEventSlug,
          eventName: enrichedEventName,
          parentEventName: enrichedParentName,
          parentEventId: enrichedParentId,
          subEventBadge: enrichedSubBadge,
          participantName: r.leaderName || r.participantName || "Delegate",
          email: r.email || "",
          phone: r.phone || "",
          department: r.department || "",
          year: r.year || "",
          teamType: (r.teamSize && r.teamSize > 1) || r.teamType === "Team" ? "Team" : "Individual",
          registeredAt: cleanRegisteredAt,
          createdAt: r.createdAt || cleanRegisteredAt,
          paidAt: r.paidAt || (r.paymentStatus === "PAID" ? cleanRegisteredAt : undefined),
          status: r.status || "CONFIRMED",
          paymentStatus: r.paymentStatus || (resolvedAmount > 0 ? "PAID" : "FREE"),
          paymentId: r.paymentId || r.customAnswers?.upiUtr || "",
          orderId: r.orderId || "",
          amountPaid: resolvedAmount,
          isManualUtr: Boolean(r.isManualUtr || r.paymentDetails?.isManualUtr),
          submittedUtr: r.submittedUtr || r.customAnswers?.upiUtr || undefined,
          paymentDetails: r.paymentDetails || undefined,
          ticketCode: r.ticketCode || `${r.id.slice(0, 7)}-TK`,
          qrPayload: r.qrPayload || `SRC:PASS:${r.id}`,
          customAnswers: r.customAnswers || {},
          tenureId: r.tenureId || r.tenure || undefined,
          refundId: r.refundId,
          refundStatus: r.refundStatus,
          refundAmount: r.refundAmount,
          refundArn: r.refundArn,
          refundNote: r.refundNote,
          refundInitiatedBy: r.refundInitiatedBy,
          refundMode: r.refundMode,
          refundedAt: r.refundedAt,
          cancellationReason: r.cancellationReason,
          cancelledAt: r.cancelledAt,
          cancelledBy: r.cancelledBy,
          verifiedBy: r.verifiedBy,
          verifiedAt: r.verifiedAt,
        };
      });
  };

  // Dual-Subscription for Registrations
  useEffect(() => {
    // 1. Local Cache (instant optimistic render)
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      if (Array.isArray(local) && local.length > 0) {
        setRegistrations(formatRecords(local));
      }
    } catch {}

    const handleLocalUpdate = (e: any) => {
      if (e?.detail && Array.isArray(e.detail)) {
        setRegistrations(formatRecords(e.detail));
      }
    };
    window.addEventListener("src_registrations_updated", handleLocalUpdate);

    return () => {
      window.removeEventListener("src_registrations_updated", handleLocalUpdate);
    };
  }, []);

  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;
    if (!selectedEventSlug) {
      setIsRegsCloudSyncing(false);
      return;
    }

    setIsRegsCloudSyncing(true);

    const handleRegsUpdate = (liveList: any[]) => {
      if (liveList && Array.isArray(liveList)) {
        const formatted = formatRecords(liveList);
        setRegistrations(formatted);
        if (selectedEventSlug === "all") {
          setCachedPendingPaymentsCount(formatted.length);
          window.dispatchEvent(
            new CustomEvent("src_pending_payments_updated", {
              detail: { pendingCount: formatted.length },
            })
          );
        }
        try {
          localStorage.setItem("src_local_registrations", JSON.stringify(formatted));
        } catch {}
      }
      setIsRegsCloudSyncing(false);
    };

    if (selectedEventSlug === "all") {
      const unsubscribeSnapshot = subscribeToPendingRegistrationsFromFirestore(handleRegsUpdate);
      return () => unsubscribeSnapshot();
    }

    const targetLower = selectedEventSlug.toLowerCase();
    const matchedEvt = allKnownEvents.find(
      (e) =>
        (e.slug && e.slug.toLowerCase() === targetLower) ||
        (e.name && e.name.toLowerCase() === targetLower) ||
        (e.id && e.id.toLowerCase() === targetLower)
    );

    const ids: string[] = [];
    const slugs: string[] = [selectedEventSlug];
    if (matchedEvt) {
      if (matchedEvt.id) ids.push(matchedEvt.id);
      if (matchedEvt.slug) slugs.push(matchedEvt.slug);
      const pId = (matchedEvt.id || "").toLowerCase();
      const pSlug = (matchedEvt.slug || "").toLowerCase();
      const pName = (matchedEvt.name || "").toLowerCase().trim();
      allKnownEvents.forEach((child) => {
        const cParentId = (child.parentEventId || "").toLowerCase();
        const cParentSlug = (child.parentEventSlug || "").toLowerCase();
        const cParentName = (child.parentEventName || "").toLowerCase().trim();
        if (
          (cParentId && (cParentId === pId || cParentId === pSlug)) ||
          (cParentSlug && (cParentSlug === pSlug || cParentSlug === pId)) ||
          (cParentName && cParentName === pName)
        ) {
          if (child.id) ids.push(child.id);
          if (child.slug) slugs.push(child.slug);
        }
      });
    } else {
      ids.push(selectedEventSlug);
    }

    const unsubscribeSnapshot = subscribeToEventRegistrationsFromFirestore(
      { ids, slugs },
      handleRegsUpdate
    );

    return () => {
      unsubscribeSnapshot();
    };
  }, [isAuthReady, isFirebaseAuthenticated, user?.uid, selectedEventSlug, allKnownEvents]);

  // Dual-Subscription for verified incoming UPI payments ledger:
  // 1) Actionable UNCLAIMED queue (never crowded out by historical MATCHED signals)
  // 2) Newest 50 recent signals (for live recent inspection & pre-backfill passes)
  useEffect(() => {
    let unsubUnclaimed: (() => void) | null = null;
    let unsubRecent: (() => void) | null = null;
    let cancelled = false;
    const unclaimedDocs = new Map<string, any>();
    const recentDocs = new Map<string, any>();

    const normalizeSignal = (data: any) => ({
      utr: String(data.utr).trim(),
      amount: Number(data.amount || 0),
      status: data.status || "UNCLAIMED",
      receivedAt: data.receivedAt,
      transactionTimestamp: data.transactionTimestamp || (data.notificationTimestamp ? new Date(data.notificationTimestamp).toISOString() : data.receivedAt),
      payerName: data.payerName,
      matchedOrderId: data.matchedOrderId,
      matchedRegistrationId: data.matchedRegistrationId,
      claimedByOrderId: data.claimedByOrderId,
      claimedByRegistrationId: data.claimedByRegistrationId,
      source: data.source || data.sender || "",
    });

    const emitMergedMap = () => {
      const merged = new Map<string, any>();
      recentDocs.forEach((v, k) => merged.set(k, v));
      unclaimedDocs.forEach((v, k) => merged.set(k, v));
      // Sort descending by receivedAt so UI drawers always show newest first
      const sortedEntries = Array.from(merged.entries()).sort((a, b) => {
        const ta = new Date(a[1].receivedAt || a[1].transactionTimestamp || 0).getTime();
        const tb = new Date(b[1].receivedAt || b[1].transactionTimestamp || 0).getTime();
        return tb - ta;
      });
      setVerifiedUpiMap(new Map(sortedEntries));
    };

    (async () => {
      try {
        const { db } = await import("@/lib/firebase/config");
        const { collection, query, where, limit, orderBy } = await import("firebase/firestore");
        const { subscribeWithRecovery } = await import("@/lib/firebase/resilientSnapshot");
        if (db && !cancelled) {
          const qUnclaimed = query(collection(db, "verified_upi_payments"), where("status", "==", "UNCLAIMED"), limit(150));
          const qRecent = query(collection(db, "verified_upi_payments"), orderBy("receivedAt", "desc"), limit(50));

          unsubUnclaimed = subscribeWithRecovery(
            qUnclaimed,
            (snap) => {
              unclaimedDocs.clear();
              snap.forEach((d) => {
                const data = d.data();
                if (data?.utr) {
                  unclaimedDocs.set(String(data.utr).trim(), normalizeSignal(data));
                }
              });
              emitMergedMap();
            },
            {
              onError: (err) => console.warn("Notice: unclaimed verified_upi_payments subscription warning:", err),
            }
          );

          if (selectedEventSlug) {
            unsubRecent = subscribeWithRecovery(
              qRecent,
              (snap) => {
                recentDocs.clear();
                snap.forEach((d) => {
                  const data = d.data();
                  if (data?.utr) {
                    recentDocs.set(String(data.utr).trim(), normalizeSignal(data));
                  }
                });
                emitMergedMap();
              },
              {
                onError: (err) => console.warn("Notice: recent verified_upi_payments subscription warning:", err),
              }
            );
          }
        }
      } catch (e) {
        console.warn("Notice: verified_upi_payments init error:", e);
      }
    })();
    return () => {
      cancelled = true;
      if (unsubUnclaimed) unsubUnclaimed();
      if (unsubRecent) unsubRecent();
    };
  }, [selectedEventSlug]);

  // Dual-Subscription for active checkout sessions (0 reads on mount until an event or All Pending is selected)
  useEffect(() => {
    if (!selectedEventSlug) return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { db } = await import("@/lib/firebase/config");
        const { collection, query, limit, orderBy } = await import("firebase/firestore");
        const { subscribeWithRecovery } = await import("@/lib/firebase/resilientSnapshot");
        if (db && !cancelled) {
          const q = query(collection(db, "active_checkout_sessions"), orderBy("createdAt", "desc"), limit(150));
          unsub = subscribeWithRecovery(
            q,
            (snap) => {
              const map = new Map<string, any>();
              const expiredArr: any[] = [];
              snap.forEach((d) => {
                const data = d.data();
                const orderId = String(data?.orderId || d.id).trim();
                if (!orderId) return;
                if (data?.status === "COMPLETED") {
                  map.set(orderId, {
                    orderId,
                    registrationId: data.registrationId ? String(data.registrationId).trim() : undefined,
                    utr: data.utr ? String(data.utr).trim() : "",
                    submittedUtr: data.submittedUtr ? String(data.submittedUtr).trim() : undefined,
                    amount: Number(data.amount || 0),
                    receivedAmount: Number(data.receivedAmount || data.amount || 0),
                    payerName: data.payerName,
                    paidAt: data.paidAt,
                    transactionTimestamp: data.transactionTimestamp || data.paidAt || data.createdAt,
                    status: data.status,
                  });
                } else if (data?.status === "EXPIRED") {
                  expiredArr.push({
                    orderId,
                    registrationId: data.registrationId ? String(data.registrationId).trim() : undefined,
                    eventId: data.eventId || data.registrationData?.eventId || "",
                    eventSlug: data.eventSlug || data.registrationData?.eventSlug || "",
                    eventName: data.eventName || data.eventTitle || data.registrationData?.eventTitle || data.registrationData?.eventName || "Event",
                    parentEventId: data.registrationData?.parentEventId || "",
                    parentEventName: data.registrationData?.parentEventName || "",
                    participantName: data.participantName || data.registrationData?.participantName || data.registrationData?.leaderName || "Student",
                    email: data.email || data.registrationData?.email || "",
                    phone: data.phone || data.registrationData?.phone || "",
                    department: data.department || data.registrationData?.department || "",
                    btId: data.btId || data.registrationData?.btId || "",
                    tenureId: data.tenureId || data.registrationData?.tenureId || "",
                    amount: Number(data.amount || data.registrationData?.amountPaid || 0),
                    createdAt: data.createdAt,
                    expiredAt: data.expiredAt || data.expiresAt || data.createdAt,
                    expiredReason: data.expiredReason || "TTL_EXPIRED",
                    registrationData: data.registrationData || null,
                  });
                }
              });
              setCompletedSessionsMap(map);
              setExpiredSessionsList(expiredArr);
            },
            {
              onError: (err) => console.warn("Notice: active_checkout_sessions subscription warning (will auto-recover):", err),
            }
          );
        }
      } catch (e) {
        console.warn("Notice: active_checkout_sessions init error:", e);
      }
    })();
    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [selectedEventSlug]);

  // Real-time subscription to student payment/pass inquiries for direct alignment with expired sessions
  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;
    if (!selectedEventSlug) return;
    const unsub = subscribeToContactSubmissionsFromFirestore((items) => {
      const openPaymentRequests = items.filter((item) => {
        const st = (item.status || "new").toLowerCase();
        return Boolean(item.utrNumber?.trim()) && st !== "resolved" && st !== "archived";
      });
      setPaymentPassInquiries(openPaymentRequests);
    });
    return () => unsub();
  }, [isAuthReady, isFirebaseAuthenticated, user?.uid, selectedEventSlug]);

  // Precompute O(1) lookup indices over verifiedUpiMap and candidate array ONCE per ledger/session change
  const {
    upiByOrderIdMap,
    upiByRegIdMap,
    realBankByOrderIdMap,
    realBankByRegIdMap,
    precomputedCandidates,
  } = useMemo(() => {
    const byOrder = new Map<string, any>();
    const byReg = new Map<string, any>();
    const bankByOrder = new Map<string, any>();
    const bankByReg = new Map<string, any>();
    const candidates: PaymentCandidateSignal[] = [];

    for (const sess of completedSessionsMap.values()) {
      candidates.push({
        orderId: sess.orderId,
        registrationId: sess.registrationId,
        utr: sess.utr,
        submittedUtr: sess.submittedUtr,
        amount: sess.amount,
        receivedAmount: sess.receivedAmount,
        payerName: sess.payerName,
        timestamp: sess.transactionTimestamp || sess.paidAt,
        source: "active_checkout_session",
      });
    }

    for (const v of verifiedUpiMap.values()) {
      const ord = v.claimedByOrderId || v.matchedOrderId;
      const reg = v.claimedByRegistrationId || v.matchedRegistrationId;
      if (ord && !byOrder.has(ord)) byOrder.set(ord, v);
      if (reg && !byReg.has(reg)) byReg.set(reg, v);

      const isRealBankUtr = !v.utr.startsWith("AUTO-PTM-") && /^\d{12}$/.test(v.utr);
      if (isRealBankUtr) {
        if (ord && !bankByOrder.has(ord)) bankByOrder.set(ord, v);
        if (reg && !bankByReg.has(reg)) bankByReg.set(reg, v);
      }

      const isAlreadyClaimed =
        Boolean(v.claimedByRegistrationId || v.matchedRegistrationId || v.claimedByOrderId) ||
        ["CLAIMED", "MATCHED", "MERGED"].includes(String(v.status || "").toUpperCase());

      if (!isAlreadyClaimed) {
        candidates.push({
          orderId: ord,
          registrationId: reg,
          matchedOrderId: v.matchedOrderId,
          matchedRegistrationId: v.matchedRegistrationId,
          claimedByOrderId: v.claimedByOrderId,
          claimedByRegistrationId: v.claimedByRegistrationId,
          status: v.status,
          utr: v.utr,
          amount: v.amount,
          payerName: v.payerName,
          timestamp: v.transactionTimestamp || v.receivedAt,
          source: "verified_upi_payments",
        } as any);
      }
    }

    return {
      upiByOrderIdMap: byOrder,
      upiByRegIdMap: byReg,
      realBankByOrderIdMap: bankByOrder,
      realBankByRegIdMap: bankByReg,
      precomputedCandidates: candidates,
    };
  }, [verifiedUpiMap, completedSessionsMap]);

  // Reconcile and enrich each registration record with the actual gateway received amount (O(1) per row)
  const enrichedRegistrations = useMemo(() => {
    return registrations.map((r) => {
      // 1. Cross-reference against completed active checkout session (stores micro-paisa amount)
      const session = r.orderId ? completedSessionsMap.get(r.orderId) : null;
      const sessionAmt = Number(session?.receivedAmount || session?.amount || 0);

      // 2. O(1) Cross-reference against verified incoming UPI ledger
      const upiSignal = (r.paymentId ? verifiedUpiMap.get(r.paymentId) : null)
        || (r.orderId ? upiByOrderIdMap.get(r.orderId) : null)
        || upiByRegIdMap.get(r.id)
        || (r.registrationId ? upiByRegIdMap.get(r.registrationId) : null);
      const signalAmt = Number(upiSignal?.amount || 0);
      const boundSignalAmt = Number((r as any).paymentDetails?.boundSignal?.sessionAmount || (r as any).paymentDetails?.boundSignal?.amount || 0);

      const gatewayActualAmount = sessionAmt > 0 ? sessionAmt : (signalAmt > 0 ? signalAmt : boundSignalAmt);

      if (gatewayActualAmount > 0 && Math.abs((r.amountPaid || 0) - gatewayActualAmount) > 0.005) {
        return {
          ...r,
          amountPaid: gatewayActualAmount,
          paymentDetails: {
            ...((r as any).paymentDetails || {}),
            amount: gatewayActualAmount,
            receivedAmount: gatewayActualAmount,
          },
        };
      }
      return r;
    });
  }, [registrations, completedSessionsMap, verifiedUpiMap, upiByOrderIdMap, upiByRegIdMap]);

  // Shared tenure + event matching helpers so registrations and expired sessions stay 100% aligned
  const matchesSelectedTenure = useCallback((r: any): boolean => {
    if (selectedTenureId === "all") return true;
    const currentTenure = tenuresList.find((t) => t.id === selectedTenureId);
    if (!currentTenure) return true;

    const tenureEvents = currentTenure.events || [];
    const tenureEventSlugs = new Set(tenureEvents.map((e) => (e.slug || "").toLowerCase()));
    const tenureEventIds = new Set(tenureEvents.map((e) => (e.id || "").toLowerCase()));
    const tenureEventNames = new Set(tenureEvents.map((e) => (e.name || "").toLowerCase()));

    const targetId = selectedTenureId.toLowerCase().trim();
    const targetLabel = (currentTenure.label || "").toLowerCase().trim();
    const targetYearDigits = (currentTenure.academicYear || currentTenure.label || "").replace(/[^0-9]/g, "");
    const tenureStartMs = currentTenure.startDate ? new Date(currentTenure.startDate).getTime() : NaN;
    const tenureEndMs = currentTenure.endDate ? new Date(currentTenure.endDate).getTime() : NaN;

    if (r.tenureId) {
      const cleanTid = String(r.tenureId).toLowerCase().trim();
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
    }

    const rSlug = (r.eventSlug || "").toLowerCase();
    const rId = (r.eventId || "").toLowerCase();
    const rName = (r.eventName || "").toLowerCase();
    if (
      (rSlug && (tenureEventSlugs.has(rSlug) || tenureEventIds.has(rSlug))) ||
      (rId && (tenureEventIds.has(rId) || tenureEventSlugs.has(rId))) ||
      (rName && tenureEventNames.has(rName))
    ) {
      return true;
    }

    if (currentTenure.isCurrent || currentTenure.status === "active") {
      const matchesCurrentEvent = eventsList.some((e) =>
        (e.id && (e.id === r.eventId || e.id === r.eventSlug)) ||
        (e.slug && (e.slug === r.eventSlug || e.slug === r.eventId)) ||
        (e.name && e.name.toLowerCase() === rName)
      );
      if (matchesCurrentEvent || !r.tenureId) return true;
    }

    if (!isNaN(tenureStartMs) && !isNaN(tenureEndMs) && !currentTenure.isCurrent) {
      const targetTime = r.paidAt || r.registeredAt || r.createdAt;
      if (targetTime) {
        const t = getTimestampMs(targetTime);
        if (!isNaN(t) && t >= tenureStartMs && t <= tenureEndMs) return true;
      }
    }
    return false;
  }, [selectedTenureId, tenuresList, eventsList]);

  const matchesSelectedEvent = useCallback((r: any): boolean => {
    if (!selectedEventSlug) return false;
    if (selectedEventSlug === "all") return true;

    const selectedEvt = allKnownEvents.find(
      (e) =>
        (e.slug && e.slug.toLowerCase() === selectedEventSlug.toLowerCase()) ||
        (e.name && e.name.toLowerCase() === selectedEventSlug.toLowerCase()) ||
        e.id === selectedEventSlug
    );

    const childNames = new Set<string>();
    const childSlugs = new Set<string>();
    const childIds = new Set<string>();
    if (selectedEvt && selectedEvt.isParentFest) {
      allKnownEvents.forEach((e) => {
        if (
          (e.parentEventId && (e.parentEventId === selectedEvt.id || e.parentEventId === selectedEvt.slug)) ||
          (e.parentEventSlug && (e.parentEventSlug === selectedEvt.slug || e.parentEventSlug === selectedEvt.id)) ||
          (e.parentEventName && e.parentEventName.toLowerCase().trim() === selectedEvt.name.toLowerCase().trim())
        ) {
          if (e.name) childNames.add(e.name.toLowerCase());
          if (e.slug) childSlugs.add(e.slug.toLowerCase());
          if (e.id) childIds.add(e.id.toLowerCase());
        }
      });
    }

    const rName = (r.eventName || "").toLowerCase();
    const rSlug = (r.eventSlug || "").toLowerCase();
    const rId = (r.eventId || "").toLowerCase();
    const rParentId = (r.parentEventId || "").toLowerCase();
    const rParentName = (r.parentEventName || "").toLowerCase();

    const matchesDirect =
      rName === selectedEventSlug.toLowerCase() ||
      rSlug === selectedEventSlug.toLowerCase() ||
      rId === selectedEventSlug.toLowerCase() ||
      (selectedEvt && (
        rName === (selectedEvt.name || "").toLowerCase() ||
        rSlug === (selectedEvt.slug || "").toLowerCase() ||
        rId === selectedEvt.id.toLowerCase()
      ));

    const matchesChild =
      childNames.has(rName) ||
      childSlugs.has(rSlug) ||
      childIds.has(rId) ||
      childSlugs.has(rId) ||
      childIds.has(rSlug) ||
      (selectedEvt && (
        rParentId === selectedEvt.id.toLowerCase() ||
        rParentId === selectedEvt.slug.toLowerCase() ||
        (rParentName && rParentName === selectedEvt.name.toLowerCase())
      ));

    return Boolean(matchesDirect || matchesChild);
  }, [selectedEventSlug, allKnownEvents]);

  // Filter Payments by Tenure & Event
  const filteredByTenure = useMemo(() => {
    return enrichedRegistrations.filter(isRegistrationOwned).filter(matchesSelectedTenure);
  }, [enrichedRegistrations, isRegistrationOwned, matchesSelectedTenure]);

  const filteredByEvent = useMemo(() => {
    if (!selectedEventSlug) return [];
    if (selectedEventSlug === "all") return filteredByTenure;
    return filteredByTenure.filter(matchesSelectedEvent);
  }, [filteredByTenure, selectedEventSlug, matchesSelectedEvent]);

  // Current selected event object (null if all or empty)
  const currentSelectedEventObj = useMemo(() => {
    if (!selectedEventSlug || selectedEventSlug === "all") return null;
    return (
      allKnownEvents.find(
        (e) =>
          (e.slug && e.slug.toLowerCase() === selectedEventSlug.toLowerCase()) ||
          (e.name && e.name.toLowerCase() === selectedEventSlug.toLowerCase()) ||
          e.id === selectedEventSlug
      ) || null
    );
  }, [selectedEventSlug, allKnownEvents]);

  // Paid delegate passes eligible for automated gateway refund
  const eligibleForBulkRefund = useMemo(() => {
    if (!currentSelectedEventObj) return [];
    return filteredByEvent.filter(
      (r) =>
        ((r.amountPaid && r.amountPaid > 0) || r.paymentStatus === "PAID") &&
        r.refundStatus !== "PROCESSED" &&
        r.paymentStatus !== "REFUNDED"
    );
  }, [currentSelectedEventObj, filteredByEvent]);

  // Complimentary / non-paid passes to mark cancelled/voided
  const eligibleNonPaidForCancel = useMemo(() => {
    if (!currentSelectedEventObj) return [];
    return filteredByEvent.filter(
      (r) =>
        (!r.amountPaid || r.amountPaid === 0) &&
        r.paymentStatus !== "PAID" &&
        r.status !== "CANCELLED"
    );
  }, [currentSelectedEventObj, filteredByEvent]);

  // Total ₹ value of unrefunded paid passes under this event
  const totalBulkRefundAmount = useMemo(() => {
    return eligibleForBulkRefund.reduce((sum, r) => sum + (Number(r.amountPaid) || 0), 0);
  }, [eligibleForBulkRefund]);

  // Authorization check for event cancellation
  const canCancelCurrentEvent = useMemo(() => {
    if (!currentSelectedEventObj) return false;
    return canUserManageEvent(currentSelectedEventObj, adminAccess, user?.btId, allKnownEvents);
  }, [currentSelectedEventObj, adminAccess, user?.btId, allKnownEvents]);

  // Retroactive Audit Engine: Detects duplicate 12-digit UTRs, mismatched ledger owners, or unbacked PAID passes
  const suspiciousAuditMap = useMemo(() => {
    const reasonsMap = new Map<string, string[]>();
    const utrUsageCounts = new Map<string, number>();

    const allPaid = filteredByEvent.filter(
      (r) => r.paymentStatus === "PAID" && r.status !== "CANCELLED" && !r.refundStatus
    );

    // Count occurrences of every 12-digit numeric UTR across all active PAID passes
    // Determine the oldest timestamp covered by our bounded recent-history listeners (limit 50 recent signals / 100 sessions)
    // so older pre-backfill passes outside the recent window are not falsely flagged as missing proof.
    let oldestSignalMs = 0;
    const recentMatchedCount = Array.from(verifiedUpiMap.values()).filter((v) => v.status !== "UNCLAIMED").length;
    if (recentMatchedCount >= 40 || verifiedUpiMap.size >= 50) {
      let minMs = Infinity;
      verifiedUpiMap.forEach((v) => {
        if (v.status === "UNCLAIMED") return;
        const ms = getTimestampMs(v.receivedAt || v.transactionTimestamp);
        if (ms && ms < minMs) minMs = ms;
      });
      if (minMs < Infinity) oldestSignalMs = minMs;
    }
    let oldestSessionMs = 0;
    if (completedSessionsMap.size >= 100) {
      let minMs = Infinity;
      completedSessionsMap.forEach((s) => {
        const ms = getTimestampMs(s.paidAt || s.transactionTimestamp);
        if (ms && ms < minMs) minMs = ms;
      });
      if (minMs < Infinity) oldestSessionMs = minMs;
    }

    for (const r of allPaid) {
      const utr = String(r.paymentId || (r as any).paymentDetails?.bankUtr || "").trim();
      if (/^\d{12}$/.test(utr)) {
        utrUsageCounts.set(utr, (utrUsageCounts.get(utr) || 0) + 1);
      }
    }

    for (const r of allPaid) {
      const reasons: string[] = [];
      const fee = Number(r.amountPaid || 0);
      const payId = String(r.paymentId || "").trim();
      const bankUtr = String((r as any).paymentDetails?.bankUtr || "").trim();
      const synthUtr = String((r as any).paymentDetails?.syntheticUtr || "").trim();
      const verifiedByLower = String(r.verifiedBy || "").toLowerCase();

      const resolved12Utr = /^\d{12}$/.test(payId)
        ? payId
        : (/^\d{12}$/.test(bankUtr) ? bankUtr : "");

      if (resolved12Utr && (utrUsageCounts.get(resolved12Utr) || 0) > 1) {
        reasons.push(`Duplicate 12-digit UTR (${resolved12Utr}) shared across ${utrUsageCounts.get(resolved12Utr)} passes`);
      }

      const detailsVerifiedByLower = String((r as any).paymentDetails?.verifiedBy || "").toLowerCase();
      const isThirdPartyOrAdmin =
        fee <= 0 ||
        verifiedByLower.includes("cashfree") ||
        verifiedByLower.includes("instamojo") ||
        verifiedByLower.includes("admin") ||
        verifiedByLower.includes("treasurer") ||
        verifiedByLower.includes("manual") ||
        detailsVerifiedByLower.includes("admin") ||
        detailsVerifiedByLower.includes("treasurer") ||
        detailsVerifiedByLower.includes("manual");

      if (!isThirdPartyOrAdmin && fee > 0) {
        const ledgerByPayId = payId ? verifiedUpiMap.get(payId) : undefined;
        const ledgerByBankUtr = bankUtr ? verifiedUpiMap.get(bankUtr) : undefined;
        const ledgerBySynth = synthUtr ? verifiedUpiMap.get(synthUtr) : undefined;
        const ledgerByLink =
          upiByRegIdMap.get(r.id) ||
          (r.registrationId ? upiByRegIdMap.get(r.registrationId) : undefined) ||
          (r.orderId ? upiByOrderIdMap.get(r.orderId) : undefined);

        const matchedLedger = ledgerByBankUtr || ledgerByPayId || ledgerBySynth || ledgerByLink;
        const matchedSession = r.orderId ? completedSessionsMap.get(r.orderId) : undefined;
        const boundSignal = (r as any).paymentDetails?.boundSignal;
        const hasBoundSignal = Boolean(boundSignal && boundSignal.utr);

        if (!matchedLedger && !matchedSession && !hasBoundSignal) {
          const regTimeMs = getTimestampMs(r.paidAt || r.registeredAt || r.createdAt) || 0;
          const isOutsideRecentWindow =
            (verifiedUpiMap.size === 0 && completedSessionsMap.size === 0) ||
            (oldestSignalMs > 0 && regTimeMs > 0 && regTimeMs < oldestSignalMs) ||
            (oldestSessionMs > 0 && regTimeMs > 0 && regTimeMs < oldestSessionMs);
          if (!isOutsideRecentWindow) {
            reasons.push("No PayHook signal or checkout proof in ledger");
          }
        } else {
          const claimedOwner = matchedLedger?.claimedByRegistrationId || matchedLedger?.matchedRegistrationId;
          if (claimedOwner && claimedOwner !== r.id && claimedOwner !== r.registrationId) {
            reasons.push(`Ledger UTR is claimed by another pass (${claimedOwner.slice(-6)})`);
          }
          const sessOwner = matchedSession?.registrationId;
          if (sessOwner && sessOwner !== r.id && sessOwner !== r.registrationId) {
            reasons.push(`Checkout session belongs to another pass (${sessOwner.slice(-6)})`);
          }
          const verifiedAmt = Number(
            matchedSession?.receivedAmount ||
            matchedSession?.amount ||
            matchedLedger?.amount ||
            boundSignal?.sessionAmount ||
            boundSignal?.amount ||
            0
          );
          if (verifiedAmt > 0 && verifiedAmt + 1.0 < fee) {
            reasons.push(`Underpaid proof (Signal ₹${verifiedAmt} vs Fee ₹${fee})`);
          }
        }
      }

      if (reasons.length > 0) {
        reasonsMap.set(r.id, reasons);
      }
    }

    return reasonsMap;
  }, [filteredByEvent, verifiedUpiMap, completedSessionsMap]);

  // Duplicate Registration & Payment Audit: Finds same-student-in-event duplicates (pre-fix webhook/tab dupes) & shared UTR/Order duplicates
  const duplicatesAuditMap = useMemo(() => {
    const active = filteredByEvent.filter(
      (r) =>
        r.status !== "CANCELLED" &&
        r.paymentStatus !== "FAILED" &&
        r.paymentStatus !== "REFUNDED" &&
        r.refundStatus !== "PROCESSED"
    );

    const groups = new Map<string, { label: string; ids: string[] }>();
    const addToGroup = (key: string, label: string, regId: string) => {
      if (!groups.has(key)) groups.set(key, { label, ids: [] });
      const entry = groups.get(key)!;
      if (!entry.ids.includes(regId)) entry.ids.push(regId);
    };

    for (const r of active) {
      const evKey = String(r.eventId || r.eventSlug || r.eventName || "event").trim().toLowerCase();
      const email = String(r.email || "").trim().toLowerCase();
      const btId = String(r.btId || "").trim().toUpperCase();
      const phoneDigits = String(r.phone || "").replace(/\D/g, "").slice(-10);
      const cleanName = String(r.participantName || "").trim().toLowerCase().replace(/\s+/g, " ");

      if (email) {
        addToGroup(`${evKey}::email::${email}`, `Email (${email})`, r.id);
      }
      if (btId && btId !== "STUDENT" && btId.length >= 4) {
        addToGroup(`${evKey}::bt::${btId}`, `BT ID (${btId})`, r.id);
      }
      if (phoneDigits.length >= 10 && cleanName.length >= 3) {
        addToGroup(`${evKey}::pn::${phoneDigits}::${cleanName}`, `Name+Phone (${r.participantName})`, r.id);
      }

      const rawUtr = String(r.paymentId || (r as any).paymentDetails?.bankUtr || "").trim();
      if (/^\d{12}$/.test(rawUtr)) {
        addToGroup(`global::utr::${rawUtr}`, `UTR (${rawUtr})`, r.id);
      }
      const orderId = String(r.orderId || "").trim();
      if (orderId) {
        addToGroup(`global::order::${orderId}`, `Order ID (${orderId})`, r.id);
      }
    }

    const dupMap = new Map<string, { reasons: string[]; groupKey: string }>();
    for (const [key, grp] of groups.entries()) {
      if (grp.ids.length < 2) continue;
      const badge = `${grp.ids.length}× Duplicate ${grp.label}`;
      for (const regId of grp.ids) {
        const prev = dupMap.get(regId);
        if (prev) {
          if (!prev.reasons.includes(badge)) prev.reasons.push(badge);
        } else {
          dupMap.set(regId, { reasons: [badge], groupKey: key });
        }
      }
    }

    return dupMap;
  }, [filteredByEvent]);

  // Filtered Expired Checkout Sessions (sessions that timed out without completing)
  const filteredExpiredSessions = useMemo(() => {
    if (!selectedEventSlug) return [];

    // Exclude sessions where the registration or student+event already has a confirmed PAID pass
    const paidOrderIds = new Set<string>();
    const paidRegIds = new Set<string>();
    const paidStudentEvents = new Set<string>();
    for (const r of registrations) {
      if (r.paymentStatus === "PAID" && r.status !== "CANCELLED" && !r.refundStatus) {
        if (r.orderId) paidOrderIds.add(String(r.orderId).trim());
        if (r.id) paidRegIds.add(String(r.id).trim());
        if (r.registrationId) paidRegIds.add(String(r.registrationId).trim());
        const eKey = String(r.email || "").toLowerCase().trim();
        const evKey = String(r.eventId || r.eventSlug || r.eventName || "").toLowerCase().trim();
        if (eKey && evKey) paidStudentEvents.add(`${eKey}::${evKey}`);
      }
    }

    return expiredSessionsList
      .filter((s) => {
        if (paidOrderIds.has(s.orderId)) return false;
        if (s.registrationId && paidRegIds.has(s.registrationId)) return false;
        const eKey = String(s.email || "").toLowerCase().trim();
        const evKeys = [s.eventId, s.eventSlug, s.eventName].filter(Boolean).map((x) => String(x).toLowerCase().trim());
        if (eKey && evKeys.some((ev) => paidStudentEvents.has(`${eKey}::${ev}`))) return false;
        return matchesSelectedTenure(s) && matchesSelectedEvent(s);
      })
      .map((s) => ({
        ...(s.registrationData || {}),
        id: s.orderId,
        registrationId: s.registrationId || s.orderId,
        orderId: s.orderId,
        eventId: s.eventId,
        eventSlug: s.eventSlug,
        eventName: s.eventName,
        parentEventId: s.parentEventId,
        parentEventName: s.parentEventName,
        participantName: s.participantName,
        email: s.email,
        phone: s.phone,
        department: s.department,
        btId: s.btId,
        amountPaid: s.amount,
        paymentStatus: "EXPIRED",
        status: "EXPIRED",
        registeredAt: s.createdAt,
        createdAt: s.createdAt,
        isExpiredSession: true,
        expiredAt: s.expiredAt,
        expiredReason: s.expiredReason,
        _sessionDraft: s,
      }))
      .filter((r) => isRegistrationOwned(r as any));
  }, [expiredSessionsList, registrations, selectedEventSlug, matchesSelectedTenure, matchesSelectedEvent, isRegistrationOwned]);

  // Align open "Payment Done, Pass Not Received" inquiries directly to matching expired registrations
  const expiredInquiryMatchMap = useMemo(() => {
    const map = new Map<string, ContactSubmissionRecord>();
    if (filteredExpiredSessions.length === 0 || paymentPassInquiries.length === 0) return map;

    const norm = (val?: string) => String(val || "").toLowerCase().trim();

    for (const session of filteredExpiredSessions) {
      const sKey = session.orderId || session.id;
      const sEmail = norm(session.email);
      const sEventId = norm(session.eventId);
      const sEventName = norm(session.eventName);
      if (!sKey || !sEmail) continue;

      const match = paymentPassInquiries.find((inq) => {
        if (norm(inq.email) !== sEmail) return false;
        const cEventId = norm(inq.eventId);
        const cEventName = norm(inq.eventName);
        if (!cEventId && !cEventName) return true;
        if (cEventId && sEventId && cEventId === sEventId) return true;
        if (cEventName && sEventName) {
          return (
            cEventName === sEventName ||
            cEventName.includes(sEventName) ||
            sEventName.includes(cEventName)
          );
        }
        return false;
      });

      if (match) {
        map.set(sKey, match);
      }
    }
    return map;
  }, [filteredExpiredSessions, paymentPassInquiries]);

  // Primary Table Rows (Filtered by Status Tab & Search)
  const displayedPayments = useMemo(() => {
    let list: any[] = statusTab === "expired" ? filteredExpiredSessions : filteredByEvent;

    // Filter by Status Tab
    if (statusTab === "completed") {
      list = list.filter((r) => r.paymentStatus === "PAID" && r.status !== "CANCELLED" && !r.refundStatus);
    } else if (statusTab === "pending") {
      list = list.filter((r) => r.paymentStatus === "PENDING" || (r.status === "PENDING" && r.paymentStatus !== "PAID"));
    } else if (statusTab === "suspicious") {
      list = list.filter((r) => suspiciousAuditMap.has(r.id));
    } else if (statusTab === "duplicates") {
      list = list.filter((r) => duplicatesAuditMap.has(r.id));
    } else if (statusTab === "refunded") {
      list = list.filter((r) => r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED");
    } else if (statusTab === "cancelled") {
      list = list.filter((r) => r.status === "CANCELLED" || r.paymentStatus === "FAILED");
    }

    // Filter by Search Query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((r) => {
        const matchedInq = expiredInquiryMatchMap.get(r.orderId || r.id);
        return (
          (r.orderId && r.orderId.toLowerCase().includes(q)) ||
          (r.paymentId && r.paymentId.toLowerCase().includes(q)) ||
          (r.participantName && r.participantName.toLowerCase().includes(q)) ||
          (r.email && r.email.toLowerCase().includes(q)) ||
          (r.phone && r.phone.includes(q)) ||
          (r.eventName && r.eventName.toLowerCase().includes(q)) ||
          (r.ticketCode && r.ticketCode.toLowerCase().includes(q)) ||
          (matchedInq?.utrNumber && matchedInq.utrNumber.toLowerCase().includes(q))
        );
      });
    }

    // Sort: When viewing Duplicates tab, keep duplicate pairs/groups adjacent; otherwise latest first
    return [...list].sort((a, b) => {
      if (statusTab === "duplicates") {
        const gA = duplicatesAuditMap.get(a.id)?.groupKey || "";
        const gB = duplicatesAuditMap.get(b.id)?.groupKey || "";
        if (gA !== gB) return gA.localeCompare(gB);
      }
      const targetA = a.paidAt || a.registeredAt || a.createdAt || a.refundedAt;
      const targetB = b.paidAt || b.registeredAt || b.createdAt || b.refundedAt;
      const timeA = getTimestampMs(targetA) || 0;
      const timeB = getTimestampMs(targetB) || 0;
      if (timeB !== timeA) return timeB - timeA;
      return String(b.id || "").localeCompare(String(a.id || ""));
    });
  }, [filteredByEvent, filteredExpiredSessions, statusTab, searchQuery, suspiciousAuditMap, duplicatesAuditMap, expiredInquiryMatchMap]);

  // Multi-Dimensional Convergence Scoring Engine using precomputed signal candidates
  const getVerifiedMatchForRecord = useCallback((r: RegistrationRecord) => {
    return findBestMultiDimensionalMatch(r, precomputedCandidates) || undefined;
  }, [precomputedCandidates]);

  // Registrations with Pending UTR that have a STRICTLY eligible verified match (requiring Score >= 75 & Identity Anchor)
  const pendingVerifiedMatches = useMemo(() => {
    return filteredByEvent
      .filter((r) => r.paymentStatus === "PENDING" || (r.status === "PENDING" && r.paymentStatus !== "PAID"))
      .map((r) => ({ record: r, match: getVerifiedMatchForRecord(r) }))
      .filter(
        (item): item is { record: RegistrationRecord; match: NonNullable<ReturnType<typeof getVerifiedMatchForRecord>> } =>
          Boolean(item.match && item.match.isEligibleForAutoApproval)
      );
  }, [filteredByEvent, getVerifiedMatchForRecord]);

  // Instant 1-Tap Auto-Reconciliation with Verified Bank Signal
  const handle1TapAutoApprove = useCallback(async (
    targetRecord: RegistrationRecord,
    verifiedPay: { utr: string; amount: number; payerName?: string; source?: string; isEligibleForAutoApproval?: boolean }
  ) => {
    if (verifiedPay.isEligibleForAutoApproval === false) {
      alert("This signal does not meet auto-approval criteria. Please verify manually before approving.");
      return;
    }
    const docId = targetRecord.id;
    const regTicketId = targetRecord.registrationId || targetRecord.id;
    const finalUtr = verifiedPay.utr;
    const isSynth = finalUtr.startsWith("AUTO-PTM-");
    const matchingLedger = verifiedUpiMap.get(finalUtr)
      || Array.from(verifiedUpiMap.values()).find((v) => v.matchedRegistrationId === docId || (targetRecord.orderId && v.matchedOrderId === targetRecord.orderId));
    const ledgerSourceLower = String(matchingLedger?.source || verifiedPay.source || "").toLowerCase();
    const isPaytmSignal = isSynth || ledgerSourceLower.includes("paytm");
    const rawStudentManualUtr = String(
      (targetRecord as any).submittedUtr ||
      (targetRecord as any).paymentDetails?.bankUtr ||
      (targetRecord as any).customAnswers?.upiUtr ||
      targetRecord.paymentId ||
      ""
    ).trim();
    const hasValidManualUtr = /^\d{12}$/.test(rawStudentManualUtr);
    const resolvedPaymentId = (!isSynth && /^\d{12}$/.test(finalUtr))
      ? finalUtr
      : (hasValidManualUtr ? rawStudentManualUtr : finalUtr);
    const nowIso = new Date().toISOString();

    setIsApproving(true);
    try {
      const { db } = await import("@/lib/firebase/config");
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        // Atomic 1:1 Lock Check in Firestore Transaction so 1 signal can NEVER be assigned to 2 students
        await runTransaction(db, async (tx) => {
          const ledgerRef = doc(db, "verified_upi_payments", finalUtr);
          const ledgerSnap = await tx.get(ledgerRef);
          if (ledgerSnap.exists()) {
            const lData = ledgerSnap.data();
            if (
              lData.claimedByRegistrationId &&
              lData.claimedByRegistrationId !== docId &&
              lData.claimedByRegistrationId !== regTicketId
            ) {
              throw new Error(`Payment signal ${finalUtr} is already claimed by ${lData.matchedStudentName || lData.claimedByRegistrationId}.`);
            }
          }

          tx.set(
            ledgerRef,
            {
              status: "MATCHED",
              claimedByRegistrationId: docId,
              claimedByOrderId: targetRecord.orderId || null,
              matchedRegistrationId: docId,
              matchedOrderId: targetRecord.orderId || null,
              matchedStudentName: targetRecord.participantName,
              matchedAt: nowIso,
            },
            { merge: true }
          );

          if (targetRecord.orderId) {
            tx.set(
              doc(db, "active_checkout_sessions", targetRecord.orderId),
              {
                status: "COMPLETED",
                registrationId: docId,
                utr: finalUtr,
                receivedAmount: verifiedPay.amount,
              },
              { merge: true }
            );
          }
        });
      }

      await updateRegistrationPaymentStatus(docId, "PAID", "SRC Auto-Reconciliation (PayHook)", verifiedPay.amount);
      if (regTicketId !== docId) {
        await updateRegistrationPaymentStatus(regTicketId, "PAID", "SRC Auto-Reconciliation (PayHook)", verifiedPay.amount);
      }

      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        try {
          const updatePayload: Record<string, any> = {
            paymentStatus: "PAID",
            status: "CONFIRMED",
            paymentId: resolvedPaymentId,
            paidAt: nowIso,
            amountPaid: Number(verifiedPay.amount || targetRecord.amountPaid || 0),
            verifiedBy: isPaytmSignal ? "Paytm Auto-Gateway (SRC PayHook - Paytm Notification)" : "Bank SMS Auto-Gateway (SRC PayHook)",
            verifiedAt: nowIso,
            payerName: verifiedPay.payerName || null,
            "paymentDetails.amount": verifiedPay.amount,
            "paymentDetails.utr": resolvedPaymentId,
            "paymentDetails.boundSignal": buildBoundSignal({
              utr: resolvedPaymentId,
              bankUtr: hasValidManualUtr ? rawStudentManualUtr : (!isSynth && /^\d{12}$/.test(finalUtr) ? finalUtr : null),
              syntheticUtr: isSynth ? finalUtr : null,
              source: (verifiedPay as any).source || (isPaytmSignal ? "Paytm Notification" : "Google Messages (SMS)"),
              amount: Number(verifiedPay.amount || targetRecord.amountPaid || 0),
              payerName: verifiedPay.payerName || null,
              matchedAt: nowIso,
              sessionId: targetRecord.orderId || null,
              existing: (targetRecord as any).paymentDetails?.boundSignal || null,
            }),
          };
          if (isSynth) {
            updatePayload["paymentDetails.syntheticUtr"] = finalUtr;
            updatePayload["paymentDetails.gatewaySignalId"] = finalUtr;
          }
          if (hasValidManualUtr) {
            updatePayload["paymentDetails.bankUtr"] = rawStudentManualUtr;
            updatePayload.isManualUtr = true;
            updatePayload.submittedUtr = rawStudentManualUtr;
            updatePayload["paymentDetails.isManualUtr"] = true;
          } else if (!isSynth && /^\d{12}$/.test(finalUtr)) {
            updatePayload["paymentDetails.bankUtr"] = finalUtr;
          }
          updatePayload.deltaServerAt = serverTimestamp();
          await updateDoc(doc(db, "registrations", docId), updatePayload);
        } catch (e) {
          console.warn("Direct doc update warning:", e);
        }
      }

      setRegistrations((prev) =>
        prev.map((r) =>
          r.id === docId || r.registrationId === regTicketId
            ? {
                ...r,
                paymentStatus: "PAID",
                status: "CONFIRMED",
                paymentId: resolvedPaymentId,
                paidAt: nowIso,
                amountPaid: Number(verifiedPay.amount || r.amountPaid || 0),
                verifiedBy: isPaytmSignal ? "Paytm Auto-Gateway (SRC PayHook - Paytm Notification)" : "Bank SMS Auto-Gateway (SRC PayHook)",
                verifiedAt: nowIso,
                payerName: verifiedPay.payerName || (r as any).payerName,
                ...(hasValidManualUtr ? { isManualUtr: true, submittedUtr: rawStudentManualUtr } : {}),
              }
            : r
        )
      );

      setFeedbackNotice(`Reconciled & Approved! Pass issued for ${targetRecord.participantName} (UTR: ${resolvedPaymentId}).`);
      setTimeout(() => setFeedbackNotice(null), 5000);

      const alignedAutoInquiry = expiredInquiryMatchMap.get(targetRecord.orderId || docId);
      if (alignedAutoInquiry) {
        const passMsgBody = `Your UTR (${resolvedPaymentId}) has been verified and your pass for ${targetRecord.eventName || "the event"} has been issued. Your QR Digital Pass is now active in your Student Dashboard under 'My Passes'.`;
        try {
          await appendTicketMessageInFirestore(
            alignedAutoInquiry.id,
            {
              id: `msg_${Date.now()}`,
              senderRole: "admin",
              senderName: user?.displayName || user?.email || "Treasury / Admin",
              senderEmail: user?.email || undefined,
              body: passMsgBody,
              createdAt: nowIso,
            },
            {
              status: "resolved",
              adminNotes: passMsgBody,
              unreadByAdmin: false,
              unreadByStudent: true,
              resolvedAt: nowIso,
              updatedBy: user?.email || user?.displayName || "Admin",
            }
          );
          setPaymentPassInquiries((prev) =>
            prev.map((inq) =>
              inq.id === alignedAutoInquiry.id ? { ...inq, status: "resolved" } : inq
            )
          );
        } catch (ticketErr) {
          console.error("Failed to auto-resolve aligned support ticket:", ticketErr);
        }

        const ticketEmail = String(alignedAutoInquiry.email || targetRecord.email || "").trim();
        if (ticketEmail && ticketEmail.includes("@")) {
          import("@/lib/firebase/auth")
            .then(({ getCurrentIdToken }) => getCurrentIdToken(false).catch(() => null))
            .then((token) => {
              if (!token) return;
              fetch("/api/admin/notifications/email", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                  type: "ticket_reply",
                  to: ticketEmail,
                  studentName: alignedAutoInquiry.name || targetRecord.participantName || "Student",
                  ticketCode: alignedAutoInquiry.ticketCode || alignedAutoInquiry.id.slice(0, 10),
                  subject: alignedAutoInquiry.subject,
                  replyBody: passMsgBody,
                  statusLabel: "Resolved",
                }),
              }).catch(() => {});
            })
            .catch(() => {});
        }
      } else if (targetRecord.email && (hasValidManualUtr || (targetRecord as any).isManualUtr || String(targetRecord.paymentStatus || "") === "PENDING_VERIFICATION" || targetRecord.paymentStatus === "PENDING")) {
        import("@/lib/firebase/auth")
          .then(({ getCurrentIdToken }) => getCurrentIdToken(false).catch(() => null))
          .then((token) => {
            if (!token) return;
            fetch("/api/admin/notifications/email", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({
                type: "pass_confirmed",
                to: targetRecord.email,
                studentName: targetRecord.participantName || (targetRecord as any).leaderName || "Participant",
                eventName: targetRecord.eventName || (targetRecord as any).eventTitle || "SRC Event",
                registrationId: regTicketId,
                ticketCode: (targetRecord as any).ticketCode || "",
              }),
            }).catch(() => {});
          })
          .catch(() => {});
      }
    } catch (err: any) {
      console.error("1-Tap Auto-Approve error:", err);
      alert(err?.message || "Failed to approve payment match.");
    } finally {
      setIsApproving(false);
    }
  }, [verifiedUpiMap]);

  // Revert Suspicious / Unbacked PAID Pass back to PENDING Verification
  const handleRevertToPending = useCallback(async (targetRecord: RegistrationRecord) => {
    const ok = window.confirm(
      `Revert pass for ${targetRecord.participantName} (${targetRecord.orderId || targetRecord.id}) back to PENDING?\n\nThis will deactivate their confirmed pass until genuine payment is verified.`
    );
    if (!ok) return;

    setIsApproving(true);
    try {
      const nowIso = new Date().toISOString();
      const keptManualUtr = String((targetRecord as any).submittedUtr || "").trim();
      const hasValidManual = /^\d{12}$/.test(keptManualUtr);

      await updateRegistrationPaymentStatus(targetRecord.id, "PENDING", "Reverted by Admin Audit", targetRecord.amountPaid);

      const { db } = await import("@/lib/firebase/config");
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        await updateDoc(doc(db, "registrations", targetRecord.id), {
          paymentStatus: "PENDING",
          status: "PENDING",
          paymentId: hasValidManual ? keptManualUtr : null,
          verifiedBy: null,
          verifiedAt: null,
          paidAt: null,
          revertedByAdminAt: nowIso,
          revertedReason:
            (suspiciousAuditMap.get(targetRecord.id) || duplicatesAuditMap.get(targetRecord.id)?.reasons || []).join("; ") ||
            "Manual Admin Audit Revert",
          "paymentDetails.paymentStatus": "PENDING",
          "paymentDetails.boundSignal": null,
          deltaServerAt: serverTimestamp(),
        });

        // Unlock verified_upi_payments ledger entry if it was claimed by this reverted registration
        // so the genuine owner (e.g. a student with matching manual UTR) can immediately claim/auto-approve it!
        const utrToUnlock = String(targetRecord.paymentId || (targetRecord as any).paymentDetails?.bankUtr || "").trim();
        if (utrToUnlock) {
          try {
            const existingSignal = verifiedUpiMap.get(utrToUnlock);
            const claimedOwner = existingSignal?.claimedByRegistrationId || existingSignal?.matchedRegistrationId;
            if (!claimedOwner || claimedOwner === targetRecord.id || claimedOwner === targetRecord.registrationId) {
              await setDoc(
                doc(db, "verified_upi_payments", utrToUnlock),
                {
                  status: "UNCLAIMED",
                  claimedByRegistrationId: null,
                  claimedByOrderId: null,
                  matchedRegistrationId: null,
                  matchedOrderId: null,
                  matchedStudentName: null,
                  matchedAt: null,
                },
                { merge: true }
              );

              // Also reset stale MATCHED metadata in upi_webhook_logs so Signal Payload Details stays accurate
              const logsSnap = await getDocs(
                query(collection(db, "upi_webhook_logs"), where("utr", "==", utrToUnlock), limit(10))
              );
              for (const lDoc of logsSnap.docs) {
                if (lDoc.data()?.status !== "MERGED") {
                  await updateDoc(lDoc.ref, {
                    status: "UNCLAIMED",
                    matchedRegistrationId: null,
                    matchedOrderId: null,
                    matchedStudentName: null,
                    matchedEventName: null,
                  }).catch(() => {});
                }
              }

              // Immediately re-scan in case another PENDING student (with exact 12-digit manual UTR) is waiting for this UTR
              const idToken = auth?.currentUser ? await auth.currentUser.getIdToken().catch(() => "") : "";
              await fetch("/api/upi/reconcile", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
                },
                body: JSON.stringify({ targetUtr: utrToUnlock }),
              }).catch(() => {});
            }
          } catch (unlockErr) {
            console.warn("Notice: ledger unlock on revert warning:", unlockErr);
          }
        }

        if (targetRecord.orderId) {
          await setDoc(
            doc(db, "active_checkout_sessions", targetRecord.orderId),
            { status: "EXPIRED", registrationId: null },
            { merge: true }
          ).catch(() => {});
        }
      }

      setRegistrations((prev) =>
        prev.map((r) =>
          r.id === targetRecord.id
            ? {
                ...r,
                paymentStatus: "PENDING",
                status: "PENDING",
                paymentId: hasValidManual ? keptManualUtr : undefined,
                verifiedBy: undefined,
                paidAt: undefined,
              }
            : r
        )
      );

      setFeedbackNotice(`Pass for ${targetRecord.participantName} reverted to PENDING for verification.`);
      setTimeout(() => setFeedbackNotice(null), 5000);
    } catch (err: any) {
      console.error("Revert to pending error:", err);
      alert(err?.message || "Failed to revert pass status.");
    } finally {
      setIsApproving(false);
    }
  }, [suspiciousAuditMap, duplicatesAuditMap, verifiedUpiMap]);

  // KPI Metrics Calculation (Strict Revenue & Refund Tracking)
  const kpiStats = useMemo(() => {
    // Gross revenue: all transactions that were paid (including those subsequently refunded)
    const allPaidRecords = filteredByEvent.filter(
      (r) => r.paymentStatus === "PAID" || r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED"
    );
    const totalGrossRevenue = allPaidRecords.reduce((acc, curr) => acc + (curr.amountPaid || 0), 0);

    // Active paid passes (strictly excluding pending, refunded, voided, and cancelled)
    const activePaidList = filteredByEvent.filter(
      (r) =>
        r.paymentStatus === "PAID" &&
        r.refundStatus !== "PROCESSED" &&
        r.status !== "CANCELLED"
    );

    const pendingList = filteredByEvent.filter(
      (r) => r.paymentStatus === "PENDING" || (r.status === "PENDING" && r.paymentStatus !== "PAID")
    );
    const refundedList = filteredByEvent.filter(
      (r) => r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED"
    );
    const totalRefundsAmount = refundedList.reduce(
      (acc, curr) => acc + (Number(curr.refundAmount) || Number(curr.amountPaid) || 0),
      0
    );

    // Strict Net Revenue Invariant: Net Collections = Gross - Total Refunds
    const totalNetRevenue = Math.max(0, totalGrossRevenue - totalRefundsAmount);

    return {
      totalNetRevenue,
      totalGrossRevenue,
      totalPaidCount: activePaidList.length,
      pendingCount: pendingList.length,
      refundedCount: refundedList.length,
      totalRefundsAmount,
      totalTransactions: filteredByEvent.length,
    };
  }, [filteredByEvent]);

  // Copy UTR helper
  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedUtr(id);
    setTimeout(() => setCopiedUtr(null), 2500);
  };

  // Export Excel Functionality
  const handleExportExcel = async () => {
    if (displayedPayments.length === 0) {
      alert("No payment transactions to export.");
      return;
    }

    const XLSX = await import("xlsx");
    const exportRows = displayedPayments.map((r, idx) => ({
      "Sr No": idx + 1,
      "Order ID": r.orderId || "N/A",
      "UPI UTR / Ref": r.paymentId || "N/A",
      "Participant Name": r.participantName,
      "Contact Phone": r.phone,
      "Email Address": r.email,
      "Department": r.department,
      "Event Name": r.eventName,
      "Amount Paid (INR)": r.amountPaid,
      "Payment Status": r.paymentStatus,
      "Pass Status": r.status,
      "Date & Time": r.paidAt || r.registeredAt || "N/A",
      "Refund Status": r.refundStatus || "N/A",
      "Refund Amount (INR)": r.refundAmount || (r.refundStatus === "PROCESSED" ? r.amountPaid : 0),
      "Refund ID": r.refundId || "N/A",
      "Refund Bank ARN": r.refundArn || "N/A",
      "Refund Reason": r.refundNote || r.cancellationReason || "N/A",
      "Refund Initiated By": r.refundInitiatedBy || r.cancelledBy || "N/A",
      "Refund Date": r.refundedAt || "N/A",
    }));

    const ws = XLSX.utils.json_to_sheet(exportRows);

    // Auto-fit column widths
    const colKeys = Object.keys(exportRows[0] || {});
    ws["!cols"] = colKeys.map((k) => {
      const maxLen = Math.max(
        k.length,
        ...exportRows.map((r) => String((r as any)[k] !== undefined ? (r as any)[k] : "").length)
      );
      return { wch: Math.min(Math.max(maxLen + 3, 12), 40) };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Payments Ledger");
    const safeSlug = selectedEventSlug === "all" ? "All_Events" : selectedEventSlug.replace(/\s+/g, "_");
    XLSX.writeFile(wb, `SRC_Payments_${safeSlug}_${Date.now()}.xlsx`);
  };

  // Dedicated 1-Click Export for Refunds Audit Ledger
  const handleExportRefundsExcel = async () => {
    const refundedRecords = filteredByEvent.filter(
      (r) => r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED"
    );
    if (refundedRecords.length === 0) {
      alert("No refunded transactions found for this scope.");
      return;
    }

    const XLSX = await import("xlsx");
    const exportRows = refundedRecords.map((r, idx) => ({
      "Sr No": idx + 1,
      "Refund ID": r.refundId || "N/A",
      "Bank ARN / RRN": r.refundArn || "Pending Settlement",
      "Order ID": r.orderId || "N/A",
      "Original UPI UTR": r.paymentId || "N/A",
      "Participant Name": r.participantName,
      "Phone": r.phone,
      "Email": r.email,
      "Department": r.department,
      "Event Name": r.eventName,
      "Refund Amount (INR)": r.refundAmount || r.amountPaid || 0,
      "Refund Status": r.refundStatus || "PROCESSED",
      "Refund Mode": r.refundMode || "ORIGINAL_PAYMENT_MODE",
      "Refund Reason": r.refundNote || r.cancellationReason || "N/A",
      "Refund Initiated By": r.refundInitiatedBy || r.cancelledBy || "SRC Admin",
      "Refund Timestamp": r.refundedAt || "N/A",
    }));

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const colKeys = Object.keys(exportRows[0] || {});
    ws["!cols"] = colKeys.map((k) => {
      const maxLen = Math.max(
        k.length,
        ...exportRows.map((r) => String((r as any)[k] !== undefined ? (r as any)[k] : "").length)
      );
      return { wch: Math.min(Math.max(maxLen + 3, 14), 45) };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Refunds Audit Ledger");
    const safeSlug = selectedEventSlug === "all" ? "All_Events" : selectedEventSlug.replace(/\s+/g, "_");
    XLSX.writeFile(wb, `SRC_Refunds_Ledger_${safeSlug}_${Date.now()}.xlsx`);
  };

  // Instant Reconcile Unclaimed Signals Handler + Automatic Mount Check
  const handleReconcileUnclaimed = useCallback(async (silent = false) => {
    setIsReconciling(true);
    try {
      const idToken = auth?.currentUser ? await auth.currentUser.getIdToken().catch(() => "") : "";
      const res = await fetch("/api/upi/reconcile", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.reconciledCount > 0) {
        const names = (data.matches || []).map((m: any) => `${m.studentName} (${m.utr})`).join(", ");
        setFeedbackNotice(`Reconciled ${data.reconciledCount} unclaimed signal${data.reconciledCount > 1 ? "s" : ""}: ${names}`);
        setTimeout(() => setFeedbackNotice(null), 6000);
      } else if (!silent) {
        setFeedbackNotice("Scan complete — no new unclaimed signal matches found.");
        setTimeout(() => setFeedbackNotice(null), 4000);
      }
    } catch (err) {
      if (!silent) {
        setFeedbackNotice("Could not run reconciliation scan. Please retry.");
        setTimeout(() => setFeedbackNotice(null), 4000);
      }
    } finally {
      setIsReconciling(false);
    }
  }, []);

  useEffect(() => {
    if (autoReconciledRef.current) return;
    if (verifiedUpiMap.size === 0 || registrations.length === 0) return;
    const hasPending = registrations.some((r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED");
    if (!hasPending) return;
    autoReconciledRef.current = true;
    handleReconcileUnclaimed(true);
  }, [verifiedUpiMap, registrations, handleReconcileUnclaimed]);

  // Approve Payment Action
  const handleApproveConfirm = async () => {
    if (!approveTargetRecord) return;
    if (isScopedEventManager && !isRegistrationOwned(approveTargetRecord)) {
      alert("You can only approve payments for events assigned to your club or BT ID.");
      return;
    }
    const docId = approveTargetRecord.id;
    const regTicketId = approveTargetRecord.registrationId || approveTargetRecord.id;
    const sessionDraft = (approveTargetRecord as any)._sessionDraft;
    const isExpiredRecovery = Boolean((approveTargetRecord as any).isExpiredSession && sessionDraft);
    const trimmedUtr = approveUtrInput.trim();
    if (isExpiredRecovery && !trimmedUtr) {
      alert("Please enter the 12-digit Bank UTR from Paytm / Bank statement to issue this pass.");
      return;
    }
    const finalUtr = trimmedUtr || approveTargetRecord.paymentId || `MANUAL-${Date.now().toString().slice(-6)}`;

    setIsApproving(true);
    try {
      const nowIso = new Date().toISOString();
      const positionLabel = getShortPositionLabel(user?.designationBadge, adminAccess?.role);
      const verifiedByStr = `${positionLabel} (Admin Manual)`;

      if (isExpiredRecovery) {
        const { db } = await import("@/lib/firebase/config");
        if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
          throw new Error("Firestore not configured");
        }
        const { deleteField } = await import("firebase/firestore");
        const regDraft = sessionDraft.registrationData || {};
        const finalRegId = sessionDraft.registrationId || regDraft.id || docId;
        const paidAmt = Number(sessionDraft.amount || approveTargetRecord.amountPaid || 0);
        const regPayload = {
          ...regDraft,
          id: finalRegId,
          registrationId: finalRegId,
          orderId: sessionDraft.orderId,
          eventId: sessionDraft.eventId || regDraft.eventId || "",
          eventSlug: sessionDraft.eventSlug || regDraft.eventSlug || "",
          eventName: sessionDraft.eventName || regDraft.eventName || regDraft.eventTitle || "",
          eventTitle: regDraft.eventTitle || sessionDraft.eventName || "",
          participantName: sessionDraft.participantName || regDraft.participantName || regDraft.leaderName || "Student",
          leaderName: regDraft.leaderName || sessionDraft.participantName || "Student",
          email: sessionDraft.email || regDraft.email || "",
          phone: sessionDraft.phone || regDraft.phone || "",
          department: sessionDraft.department || regDraft.department || "",
          btId: sessionDraft.btId || regDraft.btId || "",
          status: "CONFIRMED",
          paymentStatus: "PAID",
          paymentId: finalUtr,
          amountPaid: paidAmt,
          paidAt: nowIso,
          verifiedAt: nowIso,
          verifiedBy: verifiedByStr,
          recoveredFromSession: true,
          paymentDetails: {
            ...(regDraft.paymentDetails || {}),
            paymentStatus: "PAID",
            utr: finalUtr,
            bankUtr: finalUtr,
            amount: paidAmt,
            verifiedAt: nowIso,
            verifiedBy: verifiedByStr,
            isManualAdminApproval: true,
          },
        };

        await setDoc(doc(db, "registrations", finalRegId), { ...regPayload, deltaServerAt: serverTimestamp() }, { merge: true });
        await setDoc(
          doc(db, "active_checkout_sessions", sessionDraft.orderId),
          {
            status: "COMPLETED",
            utr: finalUtr,
            receivedAmount: paidAmt,
            paidAt: nowIso,
            completedAt: nowIso,
            expiredReason: deleteField(),
          },
          { merge: true }
        );

        const auditId = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
        await setDoc(doc(db, "payment_audit_trail", auditId), {
          auditId,
          operation: "EXPIRED_SESSION_MANUAL_RECOVERY",
          registrationId: finalRegId,
          orderId: sessionDraft.orderId,
          utr: finalUtr,
          amount: paidAmt,
          verifiedBy: verifiedByStr,
          previousPaymentStatus: "EXPIRED",
          newPaymentStatus: "PAID",
          timestamp: nowIso,
        }).catch(() => {});

        setRegistrations((prev) => [regPayload as any, ...prev.filter((r) => r.id !== finalRegId)]);
        setExpiredSessionsList((prev) => prev.filter((s) => s.orderId !== sessionDraft.orderId));
      } else {
        await updateRegistrationPaymentStatus(docId, "PAID", verifiedByStr);
        if (regTicketId !== docId) {
          await updateRegistrationPaymentStatus(regTicketId, "PAID", verifiedByStr);
        }

        if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
          try {
            const docRef = doc(db, "registrations", docId);
            await updateDoc(docRef, {
              paymentStatus: "PAID",
              status: "CONFIRMED",
              paymentId: finalUtr,
              paidAt: nowIso,
              verifiedBy: verifiedByStr,
              verifiedAt: nowIso,
              "paymentDetails.paymentStatus": "PAID",
              "paymentDetails.utr": finalUtr,
              "paymentDetails.bankUtr": finalUtr,
              "paymentDetails.verifiedBy": verifiedByStr,
            });
          } catch (e) {
            console.warn("Direct doc update warning:", e);
          }
        }

        setRegistrations((prev) =>
          prev.map((r) =>
            r.id === docId || r.registrationId === regTicketId
              ? {
                  ...r,
                  paymentStatus: "PAID",
                  status: "CONFIRMED",
                  paymentId: finalUtr,
                  paidAt: nowIso,
                  verifiedBy: verifiedByStr,
                  verifiedAt: nowIso,
                }
              : r
          )
        );
      }

      // Auto-resolve aligned student "Payment Done, Pass Not Received" ticket when pass is issued
      const alignedInquiry = expiredInquiryMatchMap.get(approveTargetRecord.orderId || docId);
      if (alignedInquiry) {
        const passMsgBody = `Your UTR (${finalUtr}) has been verified and your pass for ${approveTargetRecord.eventName || "the event"} has been issued. Your QR Digital Pass is now active in your Student Dashboard under 'My Passes'.`;
        try {
          await appendTicketMessageInFirestore(
            alignedInquiry.id,
            {
              id: `msg_${Date.now()}`,
              senderRole: "admin",
              senderName: user?.displayName || user?.email || "Treasury / Admin",
              senderEmail: user?.email || undefined,
              body: passMsgBody,
              createdAt: nowIso,
            },
            {
              status: "resolved",
              adminNotes: passMsgBody,
              unreadByAdmin: false,
              unreadByStudent: true,
              resolvedAt: nowIso,
              updatedBy: user?.email || user?.displayName || "Admin",
            }
          );
          setPaymentPassInquiries((prev) =>
            prev.map((inq) =>
              inq.id === alignedInquiry.id ? { ...inq, status: "resolved" } : inq
            )
          );
        } catch (ticketErr) {
          console.error("Failed to auto-resolve aligned support ticket:", ticketErr);
        }
      }

      setFeedbackNotice(`Payment Approved! Pass issued for ${approveTargetRecord.participantName} (UTR: ${finalUtr}).`);
      setTimeout(() => setFeedbackNotice(null), 5000);

      const emailTarget = String(alignedInquiry?.email || approveTargetRecord.email || "").trim();
      if (emailTarget && emailTarget.includes("@")) {
        const regIdForEmail = approveTargetRecord.registrationId || docId;
        const nameTarget = approveTargetRecord.participantName || (approveTargetRecord as any).leaderName || alignedInquiry?.name || "Participant";
        const eventTarget = approveTargetRecord.eventName || (approveTargetRecord as any).eventTitle || alignedInquiry?.eventName || "SRC Event";
        const ticketCodeTarget = (approveTargetRecord as any).ticketCode || "";
        const passMsgBodyForEmail = `Your UTR (${finalUtr}) has been verified and your pass for ${eventTarget} has been issued. Your QR Digital Pass is now active in your Student Dashboard under 'My Passes'.`;
        import("@/lib/firebase/auth")
          .then(({ getCurrentIdToken }) => getCurrentIdToken(false).catch(() => null))
          .then((token) => {
            if (!token) return;
            fetch("/api/admin/notifications/email", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify(
                alignedInquiry
                  ? {
                      type: "ticket_reply",
                      to: emailTarget,
                      studentName: nameTarget,
                      ticketCode: alignedInquiry.ticketCode || alignedInquiry.id.slice(0, 10),
                      subject: alignedInquiry.subject,
                      replyBody: passMsgBodyForEmail,
                      statusLabel: "Resolved",
                    }
                  : {
                      type: "pass_confirmed",
                      to: emailTarget,
                      studentName: nameTarget,
                      eventName: eventTarget,
                      registrationId: regIdForEmail,
                      ticketCode: ticketCodeTarget,
                    }
              ),
            }).catch(() => {});
          })
          .catch(() => {});
      }

      setApproveTargetRecord(null);
    } catch (err: any) {
      console.error("Failed to approve payment:", err);
      alert(err?.message ? `Error approving payment: ${err.message}` : "Error approving payment. Please check your connection.");
    } finally {
      setIsApproving(false);
    }
  };

  // Delete Expired Checkout Session (when student never actually paid/registered)
  const handleDeleteExpiredSession = async (record: any) => {
    const orderId = String(record?.orderId || record?.id || "").trim();
    if (!orderId) return;
    const ok = window.confirm(
      `Delete expired checkout attempt ${orderId} for ${record.participantName || "this student"}?\n\nThis only removes the abandoned checkout session.`
    );
    if (!ok) return;

    try {
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        await deleteDoc(doc(db, "active_checkout_sessions", orderId));
      }
      setExpiredSessionsList((prev) => prev.filter((s) => s.orderId !== orderId));
      setSelectedExpiredOrderIds((prev) => {
        if (!prev.has(orderId)) return prev;
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      setFeedbackNotice(`Deleted expired checkout session ${orderId}.`);
      setTimeout(() => setFeedbackNotice(null), 4000);
    } catch (err: any) {
      console.error("Failed to delete expired checkout session:", err);
      alert(err?.message || "Failed to delete expired checkout session.");
    }
  };

  // Clear expired selection whenever tab/event/tenure filter changes
  useEffect(() => {
    setSelectedExpiredOrderIds(new Set());
  }, [statusTab, selectedEventSlug, selectedTenureId]);

  const completedExpiredOrderIds = useMemo(() => {
    if (statusTab !== "expired") return [] as string[];
    const eventByKey = new Map<string, EventItem>();
    for (const ev of allKnownEvents) {
      if (ev.id) eventByKey.set(ev.id.toLowerCase().trim(), ev);
      if (ev.slug) eventByKey.set(ev.slug.toLowerCase().trim(), ev);
      if (ev.name) eventByKey.set(ev.name.toLowerCase().trim(), ev);
    }
    const ids: string[] = [];
    for (const r of displayedPayments) {
      const ev =
        (r.eventId && eventByKey.get(String(r.eventId).toLowerCase().trim())) ||
        (r.eventSlug && eventByKey.get(String(r.eventSlug).toLowerCase().trim())) ||
        (r.eventName && eventByKey.get(String(r.eventName).toLowerCase().trim()));
      if (ev && getEventEffectiveStatus(ev) === "Completed") {
        const oid = String(r.orderId || r.id || "").trim();
        if (oid) ids.push(oid);
      }
    }
    return ids;
  }, [statusTab, displayedPayments, allKnownEvents]);

  const handleSelectCompletedExpired = () => {
    if (completedExpiredOrderIds.length === 0) return;
    setSelectedExpiredOrderIds(new Set(completedExpiredOrderIds));
  };

  const handleToggleExpiredRow = (orderId: string) => {
    if (!orderId) return;
    setSelectedExpiredOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  const handleToggleAllExpired = () => {
    if (statusTab !== "expired") return;
    const allIds = displayedPayments.map((r) => String(r.orderId || r.id || "").trim()).filter(Boolean);
    if (allIds.length === 0) return;
    const allSelected = allIds.every((id) => selectedExpiredOrderIds.has(id));
    setSelectedExpiredOrderIds(allSelected ? new Set() : new Set(allIds));
  };

  const handleBulkDeleteExpiredSessions = async () => {
    const ids = Array.from(selectedExpiredOrderIds);
    if (ids.length === 0) return;
    const ok = window.confirm(
      `Delete ${ids.length} selected expired checkout session${ids.length !== 1 ? "s" : ""}?\n\nThis only removes abandoned checkout attempts and cannot be undone.`
    );
    if (!ok) return;

    setIsBulkDeletingExpired(true);
    try {
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
          const chunk = ids.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const oid of chunk) {
            batch.delete(doc(db, "active_checkout_sessions", oid));
          }
          await batch.commit();
        }
      }
      const deletedSet = new Set(ids);
      setExpiredSessionsList((prev) => prev.filter((s) => !deletedSet.has(s.orderId)));
      setSelectedExpiredOrderIds(new Set());
      setFeedbackNotice(`Deleted ${ids.length} expired checkout session${ids.length !== 1 ? "s" : ""}.`);
      setTimeout(() => setFeedbackNotice(null), 5000);
    } catch (err: any) {
      console.error("Failed to bulk delete expired sessions:", err);
      alert(err?.message || "Failed to delete selected expired sessions.");
    } finally {
      setIsBulkDeletingExpired(false);
    }
  };

  // Mark Payment as Refunded Action (Manual UPI / Bank Refund + Void Pass)
  const handleRefundConfirm = async () => {
    if (!refundTargetRecord) return;
    if (isScopedEventManager && !isRegistrationOwned(refundTargetRecord)) {
      alert("You can only mark refunds for events assigned to your club or BT ID.");
      return;
    }
    const regDocId = refundTargetRecord.id;
    const regTicketId = refundTargetRecord.registrationId || refundTargetRecord.id;
    const amountNum = refundTargetRecord.amountPaid ?? 0;
    const adminEmail = auth?.currentUser?.email || "SRC Admin / Treasurer";
    const nowIso = new Date().toISOString();
    const refundId = `MAN-REF-${Date.now().toString().slice(-6)}`;
    const reasonText = refundReasonInput.trim() || "Refunded manually via UPI / Bank";

    setIsRefunding(true);
    try {
      const payload = {
        refundId,
        refundStatus: "PROCESSED" as const,
        refundAmount: amountNum,
        refundedAt: nowIso,
        refundNote: reasonText,
        refundInitiatedBy: adminEmail,
        refundMode: "MANUAL_UPI",
        cancellationReason: reasonText,
        cancelledBy: adminEmail,
      };

      const ok = await updateRegistrationRefundInFirestore(regDocId, payload);
      if (regTicketId && regTicketId !== regDocId) {
        await updateRegistrationRefundInFirestore(regTicketId, payload);
      }

      if (!ok) {
        alert("Failed to update refund status in database. Please try again.");
        return;
      }

      setRegistrations((prev) =>
        prev.map((r) =>
          r.id === regDocId || r.registrationId === regTicketId
            ? {
                ...r,
                ...payload,
                status: "CANCELLED",
                paymentStatus: "REFUNDED",
                cancelledAt: nowIso,
              }
            : r
        )
      );

      setFeedbackNotice(
        `Marked ₹${amountNum.toFixed(2)} as Refunded for ${refundTargetRecord.participantName}. Delegate pass has been voided.`
      );
      setTimeout(() => setFeedbackNotice(null), 6000);
      setRefundTargetRecord(null);
      setRefundReasonInput("");
    } catch (err: any) {
      console.error("Mark as refunded error:", err);
      alert(err?.message || "Error marking payment as refunded. Please check your connection.");
    } finally {
      setIsRefunding(false);
    }
  };

  // Cancel Event & Bulk Refund All Registrations
  const handleExecuteCancelAndRefund = async () => {
    if (!currentSelectedEventObj) return;
    if (!canCancelCurrentEvent) {
      alert("You do not have permission to cancel this event. Only authorized SRC Admins or Event Coordinators can perform this action.");
      return;
    }

    setIsCancellingAndRefunding(true);
    setBulkRefundProgress({ current: 0, total: eligibleForBulkRefund.length });

    let successCount = 0;
    let failedCount = 0;
    let totalRefunded = 0;
    let voidedFreeCount = 0;
    const adminEmail = auth?.currentUser?.email || "SRC Admin / Treasurer";
    const nowIso = new Date().toISOString();
    const noticeText = cancellationNoticeInput.trim() || "Event cancelled by SRC Council administration.";

    try {
      // 1. Mark Event as Cancelled in Firestore & local eventsStore
      const updatedEvent: EventItem = {
        ...currentSelectedEventObj,
        isCancelled: true,
        status: "Cancelled",
        cancelledAt: nowIso,
        cancellationNotice: noticeText,
      };
      await saveStoredEvent(updatedEvent);

      // 2. Cascade cancel all non-paid / complimentary passes
      try {
        voidedFreeCount = await cancelEventRegistrations(
          currentSelectedEventObj.id,
          currentSelectedEventObj.slug,
          currentSelectedEventObj.name,
          noticeText,
          { excludePaid: true }
        );
      } catch (e) {
        console.warn("Cascade cancel error for free registrations:", e);
      }

      // 3. Sequential loop to mark all paid registrations as refunded for manual UPI/bank settlement
      for (let i = 0; i < eligibleForBulkRefund.length; i++) {
        const reg = eligibleForBulkRefund[i];
        setBulkRefundProgress({
          current: i + 1,
          total: eligibleForBulkRefund.length,
          currentParticipant: reg.participantName || reg.email || `Registration #${i + 1}`,
        });

        const refundAmount = Number(reg.amountPaid) || 0;
        const regDocId = reg.id;
        const regTicketId = reg.registrationId || reg.id;
        const refundId = `MAN-BULK-${Date.now().toString().slice(-6)}-${i + 1}`;

        try {
          const payload = {
            refundId,
            refundStatus: "PROCESSED" as const,
            refundAmount,
            refundedAt: nowIso,
            refundNote: `Event Cancelled: ${noticeText}`,
            refundInitiatedBy: adminEmail,
            refundMode: "MANUAL_UPI",
            cancellationReason: `Event Cancelled: ${noticeText}`,
            cancelledBy: adminEmail,
          };
          const ok = await updateRegistrationRefundInFirestore(regDocId, payload);
          if (regTicketId && regTicketId !== regDocId) {
            await updateRegistrationRefundInFirestore(regTicketId, payload);
          }
          if (ok) {
            successCount++;
            totalRefunded += refundAmount;
          } else {
            failedCount++;
          }
        } catch {
          failedCount++;
        }
      }

      // Refresh cached local registrations
      try {
        const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
        const updatedLocal = local.map((r: any) => {
          const matchesEvent =
            r.id?.toLowerCase().includes(currentSelectedEventObj.id.toLowerCase()) ||
            (r.eventId && (r.eventId === currentSelectedEventObj.id || r.eventId === currentSelectedEventObj.slug)) ||
            (r.eventTitle && r.eventTitle.toLowerCase().trim() === currentSelectedEventObj.name.toLowerCase().trim());
          if (matchesEvent) {
            return {
              ...r,
              status: "CANCELLED",
              paymentStatus: r.amountPaid > 0 ? "REFUNDED" : r.paymentStatus,
              cancellationReason: `Event Cancelled: ${noticeText}`,
            };
          }
          return r;
        });
        localStorage.setItem("src_local_registrations", JSON.stringify(updatedLocal));
        window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updatedLocal }));
      } catch {}

      setCancellationSummary({
        successCount,
        failedCount,
        voidedFreeCount,
        totalRefunded,
      });

      setFeedbackNotice(
        `Event cancellation complete! ${successCount} refunds processed (₹${totalRefunded.toLocaleString("en-IN")}), ${voidedFreeCount} complimentary passes voided.`
      );
      setTimeout(() => setFeedbackNotice(null), 8000);
    } catch (err: any) {
      console.error("Bulk cancellation error:", err);
      alert(`Error during bulk cancellation: ${err?.message || "Unknown error"}`);
    } finally {
      setIsCancellingAndRefunding(false);
    }
  };

  const handleCheckRefundStatus = async (_record: RegistrationRecord) => {
    alert("Automated Cashfree refund status sync has been removed.");
  };

  // Cancel Transaction Action
  const handleCancelConfirm = async () => {
    if (!cancelTargetRecord) return;
    if (isScopedEventManager && !isRegistrationOwned(cancelTargetRecord)) {
      alert("You can only cancel payments for events assigned to your club or BT ID.");
      return;
    }
    const docId = cancelTargetRecord.id;
    const regTicketId = cancelTargetRecord.registrationId || cancelTargetRecord.id;

    setIsCancelling(true);
    try {
      const nowIso = new Date().toISOString();
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        try {
          const docRef = doc(db, "registrations", docId);
          await updateDoc(docRef, {
            status: "CANCELLED",
            paymentStatus: "FAILED",
            cancellationReason: cancelReasonInput || "Cancelled by SRC Admin",
            cancelledAt: nowIso,
            cancelledBy: "SRC Admin / Treasurer",
          });
        } catch (e) {
          console.warn("Direct cancel doc update warning:", e);
        }
      }

      // Also update local storage and dispatch event
      try {
        const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
        const updated = local.map((r: any) =>
          r.id === docId || r.registrationId === regTicketId
            ? {
                ...r,
                status: "CANCELLED",
                paymentStatus: "FAILED",
                cancellationReason: cancelReasonInput || "Cancelled by SRC Admin",
                cancelledAt: nowIso,
                cancelledBy: "SRC Admin / Treasurer",
              }
            : r
        );
        localStorage.setItem("src_local_registrations", JSON.stringify(updated));
        window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
      } catch {}

      setRegistrations((prev) =>
        prev.map((r) =>
          r.id === docId || r.registrationId === regTicketId
            ? {
                ...r,
                status: "CANCELLED",
                paymentStatus: "FAILED",
                cancellationReason: cancelReasonInput || "Cancelled by SRC Admin",
                cancelledAt: nowIso,
                cancelledBy: "SRC Admin / Treasurer",
              }
            : r
        )
      );

      setFeedbackNotice(`Transaction cancelled for ${cancelTargetRecord.participantName}.`);
      setTimeout(() => setFeedbackNotice(null), 5000);
      setCancelTargetRecord(null);
    } catch (err) {
      console.error("Cancel error:", err);
      alert("Error cancelling transaction.");
    } finally {
      setIsCancelling(false);
    }
  };

  return (
    <div className="space-y-8 max-w-7xl mx-auto text-[#0F172A] font-sans pb-16">
      
      {/* 1. TOP HEADER & STUDIO TITLE */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-slate-200/60">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#0F172A] uppercase tracking-tight">
            PAYMENTS STUDIO
          </h1>
          <SyncingPill isSyncing={isRegsCloudSyncing} label="Syncing live ledger..." />
        </div>

        {/* Header Actions: Gateway Settings & Export Excel */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {isScopedEventManager && (
            <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-[#17458F]">
              <Sparkles className="w-3.5 h-3.5 text-[#E78023]" />
              <span>{isClubOwner ? `${adminAccess?.clubName || "Assigned Club"} & Assigned Events` : "Assigned Events Only"}</span>
            </span>
          )}
          {!isScopedEventManager && (
            <button
              type="button"
              onClick={() => setIsPaymentConfigOpen(true)}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 transition-all cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5 text-[#17458F]" />
              <span>Gateway Settings</span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold tracking-wide bg-indigo-100 text-indigo-900 border border-indigo-200">
                Paytm UPI
              </span>
            </button>
          )}


          {kpiStats.refundedCount > 0 && (
            <button
              type="button"
              onClick={handleExportRefundsExcel}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-xs font-bold shadow-2xs transition-all cursor-pointer"
              title="Download dedicated Refunds Audit Ledger (.xlsx) with Bank ARNs and reasons"
            >
              <RotateCcw className="w-3.5 h-3.5 text-purple-600" />
              <span>Export Refunds ({kpiStats.refundedCount})</span>
            </button>
          )}

          {/* Cancel Event & Bulk Refund Trigger */}
          {currentSelectedEventObj && (
            <button
              type="button"
              onClick={() => {
                setCancellationSummary(null);
                setCancelConfirmationInput("");
                setHasAcknowledgedRisk(false);
                setIsCancelEventModalOpen(true);
              }}
              disabled={!canCancelCurrentEvent}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                currentSelectedEventObj.isCancelled
                  ? eligibleForBulkRefund.length > 0
                    ? "bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300"
                    : "bg-slate-100 text-slate-500 border border-slate-200"
                  : "bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 hover:border-rose-400"
              }`}
              title={
                !canCancelCurrentEvent
                  ? "You do not have permission to cancel this event."
                  : currentSelectedEventObj.isCancelled
                  ? eligibleForBulkRefund.length > 0
                    ? "Refund remaining passes for this cancelled event"
                    : "Event is cancelled and all passes are refunded"
                  : "Mark event as cancelled and trigger bulk refunds for all registrations"
              }
            >
              <AlertTriangle className={`w-3.5 h-3.5 ${currentSelectedEventObj.isCancelled ? "text-amber-700" : "text-rose-600"}`} />
              <span>
                {currentSelectedEventObj.isCancelled
                  ? eligibleForBulkRefund.length > 0
                    ? `Refund Remaining (${eligibleForBulkRefund.length})`
                    : "Event Cancelled"
                  : `Cancel Event & Refund All (${eligibleForBulkRefund.length})`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleReconcileUnclaimed(false)}
            disabled={isReconciling}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-800 border border-amber-200/90 text-xs font-bold transition-all cursor-pointer"
            title="Scan UNCLAIMED Bank/Paytm signals and match with PENDING registrations"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-600 ${isReconciling ? "animate-spin" : ""}`} />
            <span>{isReconciling ? "Scanning..." : "Reconcile Unclaimed"}</span>
          </button>

          <button
            type="button"
            onClick={() => setStatusTab(statusTab === "signals" ? "all" : "signals")}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              statusTab === "signals"
                ? "bg-[#17458F] text-white shadow-xs"
                : "bg-blue-50 text-[#17458F] hover:bg-blue-100 border border-blue-200/80"
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${statusTab === "signals" ? "text-cyan-300" : "text-[#17458F]"} animate-pulse`} />
            <span>{statusTab === "signals" ? "← Back to Payments" : "PayHook Live Signals"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={displayedPayments.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-xs font-bold text-white shadow-xs transition-all cursor-pointer disabled:cursor-not-allowed"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-100" />
            <span>Export Excel ({displayedPayments.length})</span>
          </button>
        </div>
      </div>

      {/* FEEDBACK BANNER */}
      {feedbackNotice && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center justify-between shadow-xs animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{feedbackNotice}</span>
          </div>
          <button onClick={() => setFeedbackNotice(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. KPI METRICS CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Net Collections */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2 relative overflow-hidden">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">Net Collections</span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="font-heading font-black text-2xl sm:text-3xl text-slate-900 tracking-tight">
              {!selectedEventSlug ? "—" : `₹${formatIndianCurrency(kpiStats.totalNetRevenue)}`}
            </div>
            <p className="text-[10px] text-slate-500 font-medium truncate">
              {!selectedEventSlug ? "Select an event to load records" : `Gross: ₹${formatIndianCurrency(kpiStats.totalGrossRevenue)} · Refunds: ₹${formatIndianCurrency(kpiStats.totalRefundsAmount)}`}
            </p>
          </div>
        </div>

        {/* Completed Transactions */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">Paid Passes</span>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="font-heading font-black text-2xl sm:text-3xl text-slate-900 tracking-tight">
              {!selectedEventSlug ? "—" : kpiStats.totalPaidCount}
            </div>
            <p className="text-[10px] text-slate-400 font-medium">
              {!selectedEventSlug ? "Select an event to load records" : "Active delegate passes issued"}
            </p>
          </div>
        </div>

        {/* Pending UTR Verification */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">Awaiting Verification</span>
            <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="space-y-0.5 flex items-baseline justify-between">
            <div className="font-heading font-black text-2xl sm:text-3xl text-amber-900 tracking-tight">
              {!selectedEventSlug ? "—" : kpiStats.pendingCount}
            </div>
            {selectedEventSlug && kpiStats.pendingCount > 0 && (
              <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full animate-pulse">
                Action Required
              </span>
            )}
          </div>
          <p className="text-[10px] text-slate-400 font-medium">
            {!selectedEventSlug ? "Select an event to load records" : "Submitted UTRs awaiting admin check"}
          </p>
        </div>

        {/* Total Refunds */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">Total Refunds Issued</span>
            <div className="p-2 rounded-xl bg-purple-50 text-purple-600">
              <RotateCcw className="w-4 h-4" />
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="font-heading font-black text-2xl sm:text-3xl text-purple-950 tracking-tight">
              {!selectedEventSlug ? "—" : `₹${formatIndianCurrency(kpiStats.totalRefundsAmount)}`}
            </div>
            <p className="text-[10px] text-slate-400 font-medium">
              {!selectedEventSlug ? "Select an event to load records" : `${kpiStats.refundedCount} transactions refunded & voided`}
            </p>
          </div>
        </div>
      </div>

      {/* 3. FILTER CONTROLS BAR */}
      <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
          
          {/* Left: Tenure & Event Filter */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Tenure Selector */}
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2">
              <Calendar className="w-4 h-4 text-slate-500" />
              <div className="flex flex-col">
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider leading-none">
                  Tenure
                </span>
                <select
                  value={selectedTenureId}
                  onChange={(e) => {
                    setUserSelectedTenure(true);
                    setSelectedTenureId(e.target.value);
                    setSelectedEventSlug("");
                  }}
                  className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer pr-1"
                >
                  <option value="all">All Tenures (Full History)</option>
                  {tenuresList.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.academicYear} {t.status === "active" ? "• Active" : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Event Autocomplete Filter */}
            <div className="relative min-w-[260px] sm:min-w-[320px]" ref={eventDropdownRef}>
              <button
                type="button"
                onClick={() => setIsEventDropdownOpen(!isEventDropdownOpen)}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-800 text-left transition-all"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Filter className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">
                    {!selectedEventSlug
                      ? "Select Event or Fest..."
                      : selectedEventSlug === "all" 
                      ? "All Pending Approvals" 
                      : (eventsList.find((e) => e.slug === selectedEventSlug || e.id === selectedEventSlug)?.name || selectedEventSlug)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedEventSlug && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedEventSlug("");
                      }}
                      className="p-0.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded transition-colors"
                      title="Clear event filter"
                    >
                      <X className="w-3.5 h-3.5" />
                    </span>
                  )}
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isEventDropdownOpen ? "rotate-180" : ""}`} />
                </div>
              </button>

              {isEventDropdownOpen && (
                <div className="absolute top-full left-0 right-0 mt-1.5 z-50 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
                  <div className="p-2 border-b border-slate-100">
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                      <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <input
                        type="text"
                        placeholder="Search event or fest..."
                        value={eventSearchQuery}
                        onChange={(e) => setEventSearchQuery(e.target.value)}
                        className="w-full bg-transparent text-xs font-medium text-slate-800 focus:outline-none placeholder:text-slate-400"
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="max-h-56 overflow-y-auto p-1 divide-y divide-slate-50">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedEventSlug("all");
                        setIsEventDropdownOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs font-bold transition-all ${
                        selectedEventSlug === "all" ? "bg-blue-50 text-[#17458F]" : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      All Pending Approvals (Across Events)
                    </button>
                    {scopedEventsList
                      .filter((e) => !eventSearchQuery || e.name.toLowerCase().includes(eventSearchQuery.toLowerCase()))
                      .map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          onClick={() => {
                            setSelectedEventSlug(e.slug || e.id);
                            setIsEventDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-xl text-xs transition-all flex items-center justify-between ${
                            selectedEventSlug === (e.slug || e.id) ? "bg-blue-50 text-[#17458F] font-bold" : "text-slate-700 hover:bg-slate-50 font-medium"
                          }`}
                        >
                          <span className="truncate">{e.name}</span>
                          {e.isParentFest ? (
                            <span className="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded ml-2 shrink-0">Fest</span>
                          ) : e.parentEventId ? (
                            <span className="text-[9px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded ml-2 shrink-0">Sub-Event</span>
                          ) : null}
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Search Input */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by Order ID, UTR, Student Name, Phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#17458F]/20 focus:bg-white transition-all"
            />
          </div>
        </div>

        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setStatusTab("all")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              statusTab === "all" ? "bg-[#17458F] text-white shadow-2xs" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            All Payments ({!selectedEventSlug ? "—" : filteredByEvent.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("completed")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              statusTab === "completed" ? "bg-emerald-700 text-white shadow-2xs" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Paid ({!selectedEventSlug ? "—" : kpiStats.totalPaidCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("pending")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              statusTab === "pending" ? "bg-amber-600 text-white shadow-2xs" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Pending ({!selectedEventSlug ? "—" : kpiStats.pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("suspicious")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              statusTab === "suspicious"
                ? "bg-rose-600 text-white shadow-2xs"
                : suspiciousAuditMap.size > 0
                ? "text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Suspicious ({!selectedEventSlug ? "—" : suspiciousAuditMap.size})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("duplicates")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              statusTab === "duplicates"
                ? "bg-orange-600 text-white shadow-2xs"
                : duplicatesAuditMap.size > 0
                ? "text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Duplicates ({!selectedEventSlug ? "—" : duplicatesAuditMap.size})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("refunded")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              statusTab === "refunded" ? "bg-purple-700 text-white shadow-2xs" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Refunded ({!selectedEventSlug ? "—" : kpiStats.refundedCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("cancelled")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              statusTab === "cancelled" ? "bg-rose-600 text-white shadow-2xs" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Cancelled ({!selectedEventSlug ? "—" : filteredByEvent.filter((r) => r.status === "CANCELLED" || r.paymentStatus === "FAILED").length})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("expired")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
              statusTab === "expired"
                ? "bg-slate-800 text-white shadow-2xs"
                : filteredExpiredSessions.length > 0
                ? "text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <span>Expired ({!selectedEventSlug ? "—" : filteredExpiredSessions.length})</span>
            {expiredInquiryMatchMap.size > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-orange-500 text-white text-[10px] font-extrabold leading-none">
                {expiredInquiryMatchMap.size} UTR
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setStatusTab("signals")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer flex items-center gap-1.5 ${
              statusTab === "signals"
                ? "bg-[#17458F] text-white shadow-2xs"
                : "text-slate-600 hover:bg-slate-100 border border-slate-200/80"
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${statusTab === "signals" ? "text-cyan-300" : "text-[#17458F]"} animate-pulse`} />
            <span>PayHook Signals</span>
          </button>
        </div>
      </div>

      {/* Event Context & Cancellation Action Banner */}
      {currentSelectedEventObj && (
        <div className={`p-4 sm:p-5 rounded-3xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in duration-200 ${
          currentSelectedEventObj.isCancelled
            ? "bg-rose-50/80 border-2 border-rose-200 text-rose-950"
            : "bg-slate-50 border border-slate-200 text-slate-800"
        }`}>
          <div className="flex items-start sm:items-center gap-3">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${
              currentSelectedEventObj.isCancelled ? "bg-rose-600 text-white" : "bg-[#17458F] text-white"
            }`}>
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                  {currentSelectedEventObj.name}
                </h4>
                {currentSelectedEventObj.isCancelled ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-rose-600 text-white shadow-2xs">
                    Event Cancelled
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                    Active Event
                  </span>
                )}
                {currentSelectedEventObj.isParentFest && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-100 text-amber-800 border border-amber-200">
                    Festival Hub
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {currentSelectedEventObj.isCancelled
                  ? currentSelectedEventObj.cancellationNotice || "This event was cancelled by SRC Council. Gate passes are voided."
                  : `Scope includes ${filteredByEvent.length} total registrations (${eligibleForBulkRefund.length} unrefunded paid passes, ₹${formatIndianCurrency(totalBulkRefundAmount)} total value).`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            {(!currentSelectedEventObj.isCancelled || eligibleForBulkRefund.length > 0) ? (
              <button
                type="button"
                onClick={() => {
                  setCancellationSummary(null);
                  setCancelConfirmationInput("");
                  setHasAcknowledgedRisk(false);
                  setIsCancelEventModalOpen(true);
                }}
                disabled={!canCancelCurrentEvent}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold transition-all shadow-xs cursor-pointer disabled:cursor-not-allowed"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-white" />
                <span>
                  {currentSelectedEventObj.isCancelled
                    ? `Refund Remaining (${eligibleForBulkRefund.length})`
                    : `Cancel Event & Refund All (${eligibleForBulkRefund.length})`}
                </span>
              </button>
            ) : (
              <span className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>All Passes Refunded</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Refunds Audit Ledger Banner */}
      {statusTab === "refunded" && (
        <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-purple-500/10 via-purple-50 to-indigo-50 border-2 border-purple-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in duration-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-purple-700 text-white flex items-center justify-center shrink-0 shadow-xs">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-extrabold text-purple-950 uppercase tracking-wider flex items-center gap-2">
                <span>Institutional Refunds Audit Ledger</span>
                <span className="px-2 py-0.5 rounded-full bg-purple-200 text-purple-900 text-[10px] font-mono font-bold">
                  {kpiStats.refundedCount} Refunded Pass{kpiStats.refundedCount !== 1 ? "es" : ""} (₹{kpiStats.totalRefundsAmount.toLocaleString("en-IN")})
                </span>
              </h4>
              <p className="text-[11px] text-purple-800 leading-relaxed">
                All refunded delegate passes are voided from entrance gates. Refunded amounts are strictly excluded from net revenue. Process refunds manually via your UPI app or bank, then mark them as refunded here.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleExportRefundsExcel}
            disabled={kpiStats.refundedCount === 0}
            className="px-4 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0 flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-purple-200" />
            <span>Export Refunds Ledger (.xlsx)</span>
          </button>
        </div>
      )}

      {/* 4. TRANSACTIONS LEDGER TABLE OR PAYHOOK SIGNALS */}
      {statusTab === "signals" ? (
        <PayhookSignalsSection userEmail={user?.email} registrations={registrations} />
      ) : (
        <div className="space-y-4">
          {pendingVerifiedMatches.length > 0 && (
            <div className="p-4 rounded-3xl bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-emerald-500/10 border border-emerald-300/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Zap className="w-5 h-5 text-amber-300 fill-amber-300" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                    <span>{pendingVerifiedMatches.length} Verified Bank Payment{pendingVerifiedMatches.length !== 1 ? "s" : ""} Awaiting Final Approval</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-mono">
                      PayHook Verified
                    </span>
                  </h4>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Phone notifications arrived for: <strong>{pendingVerifiedMatches.map((m) => `${m.record.participantName} (₹${(m.match.amount ?? m.record.amountPaid ?? 0).toFixed(2)})`).join(", ")}</strong>.
                  </p>
                </div>
              </div>

              <Button
                size="sm"
                onClick={async () => {
                  for (const { record, match } of pendingVerifiedMatches) {
                    await handle1TapAutoApprove(record, match);
                  }
                }}
                isLoading={isApproving}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5 py-2 h-auto shadow-xs shrink-0"
              >
                <Zap className="w-3.5 h-3.5 mr-1 text-amber-300 fill-amber-300" />
                <span>Auto-Approve {pendingVerifiedMatches.length === 1 ? "Pass" : "All Passes"}</span>
              </Button>
            </div>
          )}

          {/* Expired Tab Bulk Selection Toolbar */}
          {statusTab === "expired" && displayedPayments.length > 0 && (
            <div className="mb-3 px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-700">
                  {selectedExpiredOrderIds.size > 0
                    ? `${selectedExpiredOrderIds.size} selected`
                    : `${displayedPayments.length} expired session${displayedPayments.length !== 1 ? "s" : ""}`}
                </span>
                <button
                  type="button"
                  onClick={handleSelectCompletedExpired}
                  disabled={completedExpiredOrderIds.length === 0}
                  title="Select all expired transactions belonging to events with Completed status"
                  className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 border border-amber-200 text-xs font-bold transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  Select Completed ({completedExpiredOrderIds.length})
                </button>
                <button
                  type="button"
                  onClick={handleToggleAllExpired}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  {displayedPayments.every((r) => selectedExpiredOrderIds.has(String(r.orderId || r.id || "").trim()))
                    ? "Deselect All"
                    : "Select All"}
                </button>
                {selectedExpiredOrderIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedExpiredOrderIds(new Set())}
                    className="px-2.5 py-1.5 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              {selectedExpiredOrderIds.size > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  isLoading={isBulkDeletingExpired}
                  onClick={handleBulkDeleteExpiredSessions}
                  className="bg-rose-600 hover:bg-rose-700 border-rose-600 text-white font-bold text-xs px-3.5 py-1.5 h-auto shadow-xs"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                  <span>Delete Selected ({selectedExpiredOrderIds.size})</span>
                </Button>
              )}
            </div>
          )}

          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                {statusTab === "expired" && (
                  <th className="py-3.5 pl-4 pr-2 w-9">
                    <input
                      type="checkbox"
                      aria-label="Select all expired sessions"
                      checked={
                        displayedPayments.length > 0 &&
                        displayedPayments.every((r) => selectedExpiredOrderIds.has(String(r.orderId || r.id || "").trim()))
                      }
                      onChange={handleToggleAllExpired}
                      className="w-4 h-4 rounded border-slate-300 text-[#17458F] focus:ring-[#17458F] cursor-pointer"
                    />
                  </th>
                )}
                <th className="py-3.5 px-4">Order &amp; Reference</th>
                <th className="py-3.5 px-4">Participant</th>
                <th className="py-3.5 px-4">Event / Fee</th>
                <th className="py-3.5 px-4">Amount</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
              {!selectedEventSlug ? (
                <tr>
                  <td colSpan={statusTab === "expired" ? 7 : 6} className="py-16 text-center">
                    <div className="flex flex-col items-center justify-center space-y-3 max-w-md mx-auto">
                      <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-[#17458F]">
                        <Filter className="w-7 h-7" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-base font-heading font-bold text-slate-800">Select an Event to View Payments</p>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Choose a specific event or competition from the filter above to view payment records and manage transactions, or load all records across the tenure.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setIsEventDropdownOpen(true)}
                          className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#17458F] text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 transition-all cursor-pointer"
                        >
                          Select Event
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedEventSlug("all")}
                          className="px-3.5 py-2 rounded-xl bg-[#17458F] hover:bg-[#123670] text-xs font-bold text-white shadow-xs transition-all cursor-pointer"
                        >
                          All Pending Approvals
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              ) : displayedPayments.length === 0 ? (
                <tr>
                  <td colSpan={statusTab === "expired" ? 7 : 6} className="py-12 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center space-y-2">
                      <CreditCard className="w-8 h-8 text-slate-300 stroke-1" />
                      <p className="text-sm font-bold text-slate-600">No payment records found</p>
                      <p className="text-xs text-slate-400 max-w-sm">
                        Try adjusting your search query, status tab, or tenure filter.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                displayedPayments.map((r) => {
                  const isExpired = Boolean((r as any).isExpiredSession);
                  const matchedInquiry = isExpired ? expiredInquiryMatchMap.get(r.orderId || r.id) : undefined;
                  const isPaid = !isExpired && r.paymentStatus === "PAID" && r.status !== "CANCELLED" && !r.refundStatus;
                  const isPending = !isExpired && (r.paymentStatus === "PENDING" || (r.status === "PENDING" && r.paymentStatus !== "PAID"));
                  const isRefunded = !isExpired && (r.refundStatus === "PROCESSED" || r.paymentStatus === "REFUNDED");
                  const isCancelled = !isExpired && (r.status === "CANCELLED" || r.paymentStatus === "FAILED");
                  const verifiedMatch = isPending ? getVerifiedMatchForRecord(r) : undefined;
                  const suspiciousReasons = suspiciousAuditMap.get(r.id);
                  const duplicateInfo = duplicatesAuditMap.get(r.id);

                  const isSelectedExpired = statusTab === "expired" && selectedExpiredOrderIds.has(String(r.orderId || r.id || "").trim());

                  return (
                    <tr key={isExpired ? `exp-${r.orderId || r.id}` : r.id} className={`transition-colors ${isSelectedExpired ? "bg-amber-50/60 hover:bg-amber-50" : suspiciousReasons ? "bg-rose-50/40 hover:bg-rose-50/70" : duplicateInfo ? "bg-orange-50/40 hover:bg-orange-50/70" : "hover:bg-slate-50/75"}`}>
                      {statusTab === "expired" && (
                        <td className="py-3.5 pl-4 pr-2 align-top">
                          <input
                            type="checkbox"
                            aria-label={`Select expired session ${r.orderId || r.id}`}
                            checked={isSelectedExpired}
                            onChange={() => handleToggleExpiredRow(String(r.orderId || r.id || "").trim())}
                            className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#17458F] focus:ring-[#17458F] cursor-pointer"
                          />
                        </td>
                      )}
                      {/* Order & Reference */}
                      <td className="py-3.5 px-4 space-y-1">
                        {(() => {
                          const rawPaymentId = String(r.paymentId || "").trim();
                          const isDirectSynth = rawPaymentId.startsWith("AUTO-PTM-");
                          const synthUtr = isDirectSynth
                            ? rawPaymentId
                            : String((r as any).paymentDetails?.syntheticUtr || (r as any).paymentDetails?.gatewaySignalId || "").trim();

                          const studentClaimedUtr = String(
                            (!isDirectSynth && /^\d{12}$/.test(rawPaymentId))
                              ? rawPaymentId
                              : ((r as any).submittedUtr || (r as any).paymentDetails?.bankUtr || (r as any).customAnswers?.upiUtr || "")
                          ).trim();
                          const hasValidStudentUtr = /^\d{12}$/.test(studentClaimedUtr);

                          // Strict Invariant: O(1) lookup for genuine Bank SMS / Gmail 12-digit UTR match belonging to THIS registration or order
                          const realBankMatch =
                            realBankByRegIdMap.get(r.id) ||
                            (r.registrationId ? realBankByRegIdMap.get(r.registrationId) : undefined) ||
                            (r.orderId ? realBankByOrderIdMap.get(r.orderId) : undefined);

                          const { modeLabel, modeStyle, sourceBadgeText, sourceBadgeStyle } = getApprovalBadgeInfo(r, verifiedUpiMap);

                          const genuineUtr = realBankMatch?.utr || (hasValidStudentUtr ? studentClaimedUtr : (!isDirectSynth && rawPaymentId ? rawPaymentId : ""));
                          const displayCode = genuineUtr || rawPaymentId;
                          const isShowingGenuineUtr = Boolean(genuineUtr);
                          const codeLabel = isShowingGenuineUtr ? "UTR:" : "REF:";

                          const pillClass = realBankMatch
                            ? "text-emerald-800 bg-emerald-50 border-emerald-200"
                            : isShowingGenuineUtr
                            ? "text-slate-700 bg-slate-50 border-slate-200"
                            : "text-slate-700 bg-slate-100 border-slate-200";

                          return (
                            <>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono font-bold text-slate-900 tracking-tight">
                                  {r.orderId || r.id.slice(0, 14)}
                                </span>
                                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border leading-none ${modeStyle}`}>
                                  {modeLabel}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(r.orderId || r.id, `ord-${r.id}`)}
                                  title="Copy Order ID"
                                  aria-label="Copy Order ID"
                                  className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                                >
                                  {copiedUtr === `ord-${r.id}` ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>

                              {suspiciousReasons && suspiciousReasons.length > 0 && (
                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 border border-rose-300 text-rose-800 text-[10px] font-bold">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>{suspiciousReasons[0]}</span>
                                </div>
                              )}
                              {duplicateInfo && duplicateInfo.reasons.length > 0 && (
                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-100 border border-orange-300 text-orange-800 text-[10px] font-bold">
                                  <Copy className="w-3 h-3 shrink-0" />
                                  <span>{duplicateInfo.reasons[0]}</span>
                                </div>
                              )}

                              {displayCode && (
                                <div className="space-y-0.5">
                                  <div className={`flex items-center gap-1.5 text-[11px] font-mono border px-2 py-0.5 rounded-md w-fit ${pillClass}`}>
                                    <span>{codeLabel}</span>
                                    <span className="font-bold">{displayCode}</span>
                                    {sourceBadgeText && (
                                      <span className={`text-[10px] font-semibold font-sans px-1.5 py-0.5 rounded border normal-case tracking-normal ${sourceBadgeStyle}`}>
                                        {sourceBadgeText}
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleCopy(displayCode, `utr-${r.id}`)}
                                      title={`Copy ${isShowingGenuineUtr ? "UTR" : "Reference"}`}
                                      aria-label={`Copy ${isShowingGenuineUtr ? "UTR" : "Reference"}`}
                                      className="p-0.5 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
                                    >
                                      {copiedUtr === `utr-${r.id}` ? (
                                        <Check className="w-2.5 h-2.5 text-emerald-700" />
                                      ) : (
                                        <Copy className="w-2.5 h-2.5" />
                                      )}
                                    </button>
                                  </div>
                                  {isShowingGenuineUtr && synthUtr && synthUtr !== displayCode && (
                                    <div className="text-[10px] text-slate-400 font-mono">
                                      Signal: <span className="text-slate-500">{synthUtr}</span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </>
                          );
                        })()}
                        <div className="text-[10px] text-slate-400">
                          {r.paidAt ? new Date(r.paidAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" }) : (r.registeredAt ? new Date(r.registeredAt).toLocaleDateString("en-IN") : "N/A")}
                        </div>
                        {matchedInquiry && (
                          <div
                            className="inline-flex items-center gap-1.5 text-[11px] font-mono border border-orange-200 bg-orange-50 text-orange-900 px-2 py-0.5 rounded-md w-fit"
                            title={`Submitted via Contact Form by ${matchedInquiry.name} (${matchedInquiry.email})`}
                          >
                            <span className="font-sans text-[10px] font-bold uppercase text-orange-700">
                              Inquiry UTR:
                            </span>
                            <span className="font-bold">{matchedInquiry.utrNumber}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(matchedInquiry.utrNumber, `inq-utr-${r.id}`)}
                              title="Copy Student Submitted UTR"
                              aria-label="Copy Student Submitted UTR"
                              className="p-0.5 rounded text-orange-700 hover:text-orange-950 cursor-pointer"
                            >
                              {copiedUtr === `inq-utr-${r.id}` ? (
                                <Check className="w-2.5 h-2.5 text-emerald-700" />
                              ) : (
                                <Copy className="w-2.5 h-2.5" />
                              )}
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Participant */}
                      <td className="py-3.5 px-4 space-y-0.5">
                        <div className="font-bold text-slate-900 leading-snug">{r.participantName}</div>
                        {r.department && (
                          <div className="pt-0.5">
                            <span 
                              className="inline-block text-[10px] font-bold text-slate-750 bg-slate-100 border border-slate-200/90 px-1.5 py-0.2 rounded font-sans tracking-wide"
                              title={r.department}
                            >
                              {getPaymentDepartmentShort(r.department)}
                            </span>
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500">{r.phone}</div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[180px]">{r.email}</div>
                      </td>

                      {/* Event / Fee */}
                      <td className="py-3.5 px-4 space-y-1">
                        <div className="font-semibold text-slate-800 line-clamp-1">{r.eventName}</div>
                        {r.teamType === "Team" && (
                          <div>
                            <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/60 px-1.5 py-0.2 rounded">
                              Team
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Amount */}
                      <td className="py-3.5 px-4">
                        <div className="font-heading font-black text-sm text-slate-900">
                          ₹{(r.amountPaid ?? 0).toFixed(2)}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4 space-y-1">
                        {isPaid && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            Paid
                          </span>
                        )}
                        {isPending && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              <Clock className="w-3 h-3 text-amber-600" />
                              Pending
                            </span>
                            {verifiedMatch && (verifiedMatch.isEligibleForAutoApproval || verifiedMatch.matchedDimensionsCount >= 2) && (
                              <MultiDimensionalMatchBadge match={verifiedMatch} />
                            )}
                          </div>
                        )}
                        {isRefunded && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                              <RotateCcw className="w-3 h-3 text-purple-600" />
                              Refunded
                            </span>
                            {r.refundId && (
                              <div className="text-[9px] font-mono text-purple-700 font-semibold truncate max-w-[140px]" title={r.refundId}>
                                ID: {r.refundId}
                              </div>
                            )}
                            {r.refundArn ? (
                              <div className="text-[9px] font-mono text-slate-600 flex items-center gap-1">
                                <span>ARN:</span>
                                <span className="font-bold text-slate-800">{r.refundArn}</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(r.refundArn!, `arn-${r.id}`)}
                                  title="Copy Bank ARN / RRN"
                                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                                >
                                  {copiedUtr === `arn-${r.id}` ? (
                                    <Check className="w-2.5 h-2.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-2.5 h-2.5" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[9px] font-mono text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200/60 block w-fit">
                                Manual UPI / Bank
                              </span>
                            )}
                          </div>
                        )}
                        {isCancelled && !isRefunded && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            <XCircle className="w-3 h-3 text-rose-600" />
                            Cancelled
                          </span>
                        )}
                        {isExpired && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                              <Clock className="w-3 h-3 text-slate-500" />
                              Expired
                            </span>
                            {matchedInquiry ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-100 text-orange-800 border border-orange-200">
                                Pass Request
                              </span>
                            ) : (
                              <div className="text-[9px] font-mono text-slate-500">
                                TTL Timed Out
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Enter UTR & Issue Pass + Delete (For Expired Checkout Sessions) */}
                          {isExpired && (
                            <>
                              <Button
                                onClick={() => {
                                  setApproveTargetRecord(r);
                                  setApproveUtrInput(matchedInquiry?.utrNumber || "");
                                }}
                                variant="primary"
                                size="sm"
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] px-2.5 py-1 h-auto shadow-xs shrink-0"
                              >
                                <Check className="w-3 h-3 mr-1" />
                                <span>Issue Pass</span>
                              </Button>
                              <Button
                                onClick={() => handleDeleteExpiredSession(r)}
                                variant="outline"
                                size="sm"
                                title="Delete abandoned expired checkout session"
                                aria-label="Delete expired checkout session"
                                className="text-rose-600 border-rose-200 hover:bg-rose-50 font-bold p-1.5 h-auto shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </>
                          )}
                          {/* Approve (For Pending) */}
                          {isPending && (
                            verifiedMatch && verifiedMatch.isEligibleForAutoApproval ? (
                              <Button
                                onClick={() => handle1TapAutoApprove(r, verifiedMatch)}
                                variant="primary"
                                size="sm"
                                isLoading={isApproving}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] px-2.5 py-1 h-auto shadow-xs shrink-0"
                              >
                                <Zap className="w-3 h-3 mr-1 text-amber-300 fill-amber-300" />
                                <span>Auto-Approve</span>
                              </Button>
                            ) : (
                              <Button
                                onClick={() => {
                                  setApproveTargetRecord(r);
                                  setApproveUtrInput(r.paymentId || "");
                                }}
                                variant="primary"
                                size="sm"
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] px-2.5 py-1 h-auto"
                              >
                                <Check className="w-3 h-3 mr-1" />
                                <span>Approve</span>
                              </Button>
                            )
                          )}

                          {/* Revert Unbacked / Suspicious / Duplicate Paid Pass to Pending */}
                          {isPaid && (suspiciousReasons || duplicateInfo) && (
                            <Button
                              onClick={() => handleRevertToPending(r)}
                              variant="outline"
                              size="sm"
                              disabled={isApproving}
                              title={[...(suspiciousReasons || []), ...(duplicateInfo?.reasons || [])].join(" | ")}
                              className="text-amber-800 bg-amber-50 border-amber-300 hover:bg-amber-100 font-bold text-[11px] px-2.5 py-1 h-auto"
                            >
                              <AlertTriangle className="w-3 h-3 mr-1 text-amber-600" />
                              <span>Revert Pending</span>
                            </Button>
                          )}

                          {/* Mark as Refunded (For Paid records) */}
                          {isPaid && (
                            <Button
                              onClick={() => {
                                setRefundTargetRecord(r);
                                setRefundAmountInput((r.amountPaid ?? 0).toString());
                              }}
                              variant="outline"
                              size="sm"
                              className="text-purple-700 border-purple-200 hover:bg-purple-50 font-bold text-[11px] px-2.5 py-1 h-auto"
                            >
                              <RotateCcw className="w-3 h-3 mr-1" />
                              <span>Mark Refunded</span>
                            </Button>
                          )}

                          {/* Cancel (For Pending / Paid records, not non-existent Expired sessions) */}
                          {!isExpired && !isCancelled && !isRefunded && (
                            <Button
                              onClick={() => {
                                setCancelTargetRecord(r);
                                setCancelReasonInput("");
                              }}
                              variant="outline"
                              size="sm"
                              className="text-rose-600 border-rose-200 hover:bg-rose-50 font-bold text-[11px] px-2 py-1 h-auto"
                            >
                              <span>Cancel</span>
                            </Button>
                          )}

                          {/* History Timeline */}
                          <button
                            type="button"
                            onClick={() => setHistoryRecord(r)}
                            title="View Transaction Audit History"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <History className="w-4 h-4" />
                          </button>

                          {/* Inspect Ticket Pass */}
                          <a
                            href={`/verify/${r.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Inspect Pass / Accreditation Ticket"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
    )}

      {/* ========================================================================= */}
      {/* 5. ACTION MODALS */}
      {/* ========================================================================= */}

      {/* APPROVE PAYMENT MODAL */}
      {approveTargetRecord && (
        <Modal
          isOpen={!!approveTargetRecord}
          onClose={() => setApproveTargetRecord(null)}
          title="Approve Payment & Issue Pass"
          subtitle="Manually confirm student payment UTR and activate gate check-in pass"
          maxWidth="md"
        >
          <div className="space-y-4 pt-2 text-left">
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Student:</span>
                <span className="font-bold text-slate-900">{approveTargetRecord.participantName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Event:</span>
                <span className="font-semibold text-slate-800">{approveTargetRecord.eventName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Amount Due:</span>
                <span className="font-heading font-black text-slate-900">₹{(approveTargetRecord.amountPaid ?? 0).toFixed(2)}</span>
              </div>
            </div>

            {(() => {
              const alignedInq = expiredInquiryMatchMap.get(approveTargetRecord.orderId || approveTargetRecord.id);
              if (!alignedInq) return null;
              return (
                <div className="p-3 rounded-2xl bg-orange-50 border border-orange-200 text-xs space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-orange-800">
                    Aligned Student Pass Request
                  </p>
                  <p className="text-orange-950 font-medium">
                    Student submitted UTR <span className="font-mono font-bold">{alignedInq.utrNumber}</span> for{" "}
                    <span className="font-semibold">{alignedInq.eventName || approveTargetRecord.eventName}</span>.
                  </p>
                </div>
              );
            })()}

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                12-Digit Bank Reference (UTR)
              </label>
              <input
                type="text"
                placeholder="e.g. 425512345678"
                value={approveUtrInput}
                onChange={(e) => setApproveUtrInput(e.target.value.replace(/\s+/g, ""))}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              <p className="text-[10px] text-slate-400">
                Confirm this UTR matches your Paytm / Bank statement.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={() => setApproveTargetRecord(null)}
                disabled={isApproving}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleApproveConfirm}
                isLoading={isApproving}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Check className="w-4 h-4 mr-1.5" />
                <span>Confirm &amp; Issue Pass</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* MARK AS REFUNDED MODAL */}
      {refundTargetRecord && (
        <Modal
          isOpen={!!refundTargetRecord}
          onClose={() => setRefundTargetRecord(null)}
          title="Mark Payment as Refunded"
          subtitle="Records manual UPI/bank refund and immediately voids the student's entry pass"
          maxWidth="md"
        >
          <div className="space-y-4 pt-2 text-left">
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Participant:</span>
                <span className="font-bold text-slate-900">{refundTargetRecord.participantName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Order ID:</span>
                <span className="font-mono font-bold text-slate-800">{refundTargetRecord.orderId || refundTargetRecord.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Original Amount:</span>
                <span className="font-heading font-black text-slate-900">₹{(refundTargetRecord.amountPaid ?? 0).toFixed(2)}</span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-purple-50/70 border border-purple-200 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-purple-900 uppercase tracking-wider block">
                  Refund Amount (100% Full Ticket)
                </span>
                <span className="font-heading font-black text-xl text-purple-950">
                  ₹{(refundTargetRecord.amountPaid ?? 0).toFixed(2)}
                </span>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-purple-200 text-purple-900">
                Manual UPI / Bank
              </span>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                Reason for Refund
              </label>
              <input
                type="text"
                placeholder="e.g. Student unable to attend, duplicate payment"
                value={refundReasonInput}
                onChange={(e) => setRefundReasonInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
              />
            </div>

            <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 text-purple-900 text-[11px] font-medium leading-relaxed">
              💡 <strong>Note:</strong> Paytm for Business does not support automated refunds from the website. Send the refund manually via UPI or bank, then confirm below to mark this pass as <strong>Refunded</strong> and void it at the entrance gate.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={() => setRefundTargetRecord(null)}
                disabled={isRefunding}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleRefundConfirm}
                isLoading={isRefunding}
                className="bg-purple-700 hover:bg-purple-800 text-white"
              >
                <RotateCcw className="w-4 h-4 mr-1.5" />
                <span>Mark as Refunded</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* CANCEL MODAL */}
      {cancelTargetRecord && (
        <Modal
          isOpen={!!cancelTargetRecord}
          onClose={() => setCancelTargetRecord(null)}
          title="Cancel Transaction"
          subtitle="Mark this session as cancelled or invalid"
          maxWidth="md"
        >
          <div className="space-y-4 pt-2 text-left">
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to cancel the transaction for <strong>{cancelTargetRecord.participantName}</strong> ({cancelTargetRecord.eventName})?
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                Cancellation Reason
              </label>
              <input
                type="text"
                placeholder="e.g. Invalid UTR, Duplicate entry"
                value={cancelReasonInput}
                onChange={(e) => setCancelReasonInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={() => setCancelTargetRecord(null)}
                disabled={isCancelling}
              >
                Keep Active
              </Button>
              <Button
                variant="primary"
                onClick={handleCancelConfirm}
                isLoading={isCancelling}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                <XCircle className="w-4 h-4 mr-1.5" />
                <span>Cancel Transaction</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* AUDIT HISTORY DRAWER */}
      {historyRecord && (
        <Modal
          isOpen={!!historyRecord}
          onClose={() => setHistoryRecord(null)}
          title="Transaction Audit History"
          subtitle={`Full chronological lifecycle for Order ${historyRecord.orderId || historyRecord.id}`}
          maxWidth="2xl"
        >
          <div className="space-y-6 pt-2 text-left">
            {/* Meta summary */}
            <div className="grid grid-cols-2 gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs shadow-2xs">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">Participant</span>
                <span className="font-bold text-slate-900 text-sm">{historyRecord.participantName}</span>
                <span className="text-slate-500 block text-xs mt-0.5">{historyRecord.phone}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">Event</span>
                <span className="font-semibold text-slate-900 text-sm">{historyRecord.eventName}</span>
                <span className="font-mono font-bold text-slate-800 block text-xs mt-0.5">₹{(historyRecord.amountPaid ?? 0).toFixed(2)}</span>
              </div>
            </div>

            {/* Visual Timeline */}
            <div className="space-y-6 relative border-l-2 border-slate-200 ml-4 pl-6 py-1">
              {/* Event 1: Registration Session Initialized */}
              <div className="relative">
                <div className="absolute -left-[32px] top-1 w-3.5 h-3.5 rounded-full bg-blue-500 ring-4 ring-white shadow-2xs" />
                <div className="font-bold text-xs text-slate-900">Registration Initiated</div>
                <div className="text-[11px] text-slate-500">
                  {formatTimestamp(historyRecord.createdAt)}
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">Dynamic UPI QR code and Order ID generated.</p>
              </div>

              {/* Event 2: Payment / UTR Submission */}
              {historyRecord.paymentId && (
                <div className="relative">
                  <div className="absolute -left-[32px] top-1 w-3.5 h-3.5 rounded-full bg-amber-500 ring-4 ring-white shadow-2xs" />
                  <div className="font-bold text-xs text-slate-900">UTR / Reference Logged</div>
                  <div className="text-[11px] font-mono text-slate-700 font-semibold">
                    UTR: {historyRecord.paymentId}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {historyRecord.paidAt ? new Date(historyRecord.paidAt).toLocaleString("en-IN") : "Submitted by client"}
                  </div>
                </div>
              )}

              {/* Event 3: Approval / Verification */}
              {historyRecord.paymentStatus === "PAID" && (
                <div className="relative">
                  <div className="absolute -left-[32px] top-1 w-3.5 h-3.5 rounded-full bg-emerald-500 ring-4 ring-white shadow-2xs" />
                  <div className="font-bold text-xs text-emerald-900">Payment Verified &amp; Pass Activated</div>
                  <div className="text-[11px] text-slate-500">
                    Verified By: {historyRecord.verifiedBy || "Automated Bank Webhook / Auto-Approval"}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Ticket Code: <span className="font-mono font-bold text-slate-700">{historyRecord.ticketCode}</span>
                  </div>
                </div>
              )}

              {/* Event 4: Refund Record */}
              {historyRecord.refundStatus && (
                <div className="relative">
                  <div className="absolute -left-[32px] top-1 w-3.5 h-3.5 rounded-full bg-purple-500 ring-4 ring-white shadow-2xs" />
                  <div className="font-bold text-xs text-purple-900">Refund Processed (100% Full Refund)</div>
                  <div className="text-[11px] text-slate-600">
                    Full refund of <strong>₹{historyRecord.refundAmount || historyRecord.amountPaid || 0}</strong> credited back to source.
                  </div>
                  <div className="text-[10px] font-mono text-purple-700">
                    Refund ID: {historyRecord.refundId || "N/A"}
                  </div>
                  {historyRecord.refundArn && (
                    <div className="text-[10px] font-mono text-slate-700 font-bold">
                      Bank Settlement ARN: {historyRecord.refundArn}
                    </div>
                  )}
                  {historyRecord.refundNote && (
                    <div className="text-[11px] text-slate-500 italic mt-0.5">
                      Note: &ldquo;{historyRecord.refundNote}&rdquo;
                    </div>
                  )}
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Initiated by {historyRecord.refundInitiatedBy || historyRecord.cancelledBy || "SRC Admin"} • {historyRecord.refundedAt ? new Date(historyRecord.refundedAt).toLocaleString("en-IN") : "Processed"}
                  </div>
                </div>
              )}

              {/* Event 5: Cancellation Record */}
              {historyRecord.status === "CANCELLED" && (
                <div className="relative">
                  <div className="absolute -left-[32px] top-1 w-3.5 h-3.5 rounded-full bg-rose-500 ring-4 ring-white shadow-2xs" />
                  <div className="font-bold text-xs text-rose-900">Pass Voided / Cancelled</div>
                  <p className="text-[11px] text-slate-500">
                    Reason: {historyRecord.cancellationReason || "Cancelled by admin"}
                  </p>
                  <div className="text-[10px] text-slate-400">
                    By: {historyRecord.cancelledBy || "SRC Admin"} {historyRecord.cancelledAt ? `• ${new Date(historyRecord.cancelledAt).toLocaleString("en-IN")}` : ""}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <Button variant="primary" onClick={() => setHistoryRecord(null)} size="sm">
                Done
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* CANCEL EVENT & BULK REFUND MODAL */}
      {isCancelEventModalOpen && currentSelectedEventObj && (
        <Modal
          isOpen={isCancelEventModalOpen}
          onClose={() => {
            if (!isCancellingAndRefunding) {
              setIsCancelEventModalOpen(false);
              setCancellationSummary(null);
            }
          }}
          title={cancellationSummary ? "Event Cancellation Complete" : "Cancel Event & Refund All Registrations"}
          subtitle={
            cancellationSummary
              ? `Refund operations finished for ${currentSelectedEventObj.name}`
              : `Bulk refund and pass cancellation for ${currentSelectedEventObj.name}`
          }
          maxWidth="2xl"
        >
          <div className="space-y-5 pt-1 text-left">
            {cancellationSummary ? (
              // SUMMARY VIEW AFTER EXECUTION
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-3 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-sm text-emerald-950">
                        Event Successfully Marked Cancelled
                      </h4>
                      <p className="text-xs text-emerald-800">
                        Public status is updated and passes have been processed.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-emerald-200/60 text-xs">
                    <div className="bg-white/80 p-2.5 rounded-xl border border-emerald-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Refunds Issued</span>
                      <span className="font-heading font-black text-lg text-emerald-700">{cancellationSummary.successCount}</span>
                    </div>
                    <div className="bg-white/80 p-2.5 rounded-xl border border-emerald-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Refunded</span>
                      <span className="font-heading font-black text-lg text-purple-700">₹{cancellationSummary.totalRefunded.toLocaleString("en-IN")}</span>
                    </div>
                    <div className="bg-white/80 p-2.5 rounded-xl border border-emerald-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Free Voided</span>
                      <span className="font-heading font-black text-lg text-slate-700">{cancellationSummary.voidedFreeCount}</span>
                    </div>
                    <div className="bg-white/80 p-2.5 rounded-xl border border-emerald-200">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Failed</span>
                      <span className={`font-heading font-black text-lg ${cancellationSummary.failedCount > 0 ? "text-rose-600" : "text-slate-400"}`}>
                        {cancellationSummary.failedCount}
                      </span>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-500">
                  All eligible paid passes have been marked as <strong>CANCELLED / REFUNDED</strong> in Firestore for manual UPI/bank settlement.
                </p>

                <div className="pt-2 flex justify-end">
                  <Button
                    variant="primary"
                    onClick={() => {
                      setIsCancelEventModalOpen(false);
                      setCancellationSummary(null);
                    }}
                  >
                    Done
                  </Button>
                </div>
              </div>
            ) : isCancellingAndRefunding ? (
              // PROCESSING VIEW WITH PROGRESS BAR
              <div className="space-y-5 py-4 text-center">
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-rose-100 text-rose-600 animate-pulse">
                  <RotateCcw className="w-7 h-7 animate-spin" />
                </div>
                <div className="space-y-1">
                  <h4 className="font-heading font-bold text-base text-slate-900">
                    Processing Bulk Event Refunds...
                  </h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Please do not close or refresh this tab. Recording cancellation and refund audit statuses in Firestore.
                  </p>
                </div>

                {bulkRefundProgress && (
                  <div className="space-y-2 max-w-md mx-auto bg-slate-50 p-4 rounded-2xl border border-slate-200">
                    <div className="flex justify-between text-xs font-bold text-slate-700">
                      <span>Pass {bulkRefundProgress.current} of {bulkRefundProgress.total}</span>
                      <span>
                        {bulkRefundProgress.total > 0
                          ? Math.round((bulkRefundProgress.current / bulkRefundProgress.total) * 100)
                          : 100}%
                      </span>
                    </div>
                    <div className="w-full bg-slate-200 h-2.5 rounded-full overflow-hidden">
                      <div
                        className="bg-rose-600 h-2.5 rounded-full transition-all duration-300"
                        style={{
                          width: `${bulkRefundProgress.total > 0 ? (bulkRefundProgress.current / bulkRefundProgress.total) * 100 : 100}%`,
                        }}
                      />
                    </div>
                    {bulkRefundProgress.currentParticipant && (
                      <p className="text-[11px] text-slate-500 truncate">
                        Refunding: <strong className="text-slate-800">{bulkRefundProgress.currentParticipant}</strong>
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : (
              // CONFIRMATION FORM VIEW
              <div className="space-y-4">
                {/* Warning Alert */}
                <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-200 text-rose-950 flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-1">
                    <span className="font-extrabold uppercase tracking-wide block">
                      Critical Event Cancellation &amp; Mark Refunded Action
                    </span>
                    <p className="text-rose-900/90 leading-relaxed">
                      Marking <strong>{currentSelectedEventObj.name}</strong> as cancelled will update its public status to <span className="font-bold">Cancelled</span> across the portal.
                      All eligible paid delegate registrations will be marked as <strong>Refunded</strong> (process payouts manually via UPI/bank).
                    </p>
                  </div>
                </div>

                {/* Scope Breakdown Card */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Eligible to Mark Refunded</span>
                    <span className="font-heading font-black text-xl text-rose-700">
                      {eligibleForBulkRefund.length} <span className="text-xs font-normal text-slate-500">pass{eligibleForBulkRefund.length !== 1 ? "es" : ""}</span>
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Total Refund Payout</span>
                    <span className="font-heading font-black text-xl text-purple-700 font-mono">
                      ₹{totalBulkRefundAmount.toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Complimentary / Free Passes</span>
                    <span className="font-heading font-black text-xl text-slate-700">
                      {eligibleNonPaidForCancel.length} <span className="text-xs font-normal text-slate-500">to void</span>
                    </span>
                  </div>
                </div>

                {/* Public Cancellation Notice */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 block">
                    Public Cancellation Notice &amp; Refund Note <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    rows={3}
                    value={cancellationNoticeInput}
                    onChange={(e) => setCancellationNoticeInput(e.target.value)}
                    placeholder="Enter the official reason for cancelling this event and issuing refunds..."
                    className="w-full p-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                  />
                  <p className="text-[10px] text-slate-400">
                    This message will be attached to every refunded registration record in Firestore and shown to delegates on their digital passes.
                  </p>
                </div>

                {/* Safety Confirmation & Type-to-Unlock Challenge */}
                <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200/80 space-y-3.5">
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs text-rose-950 font-medium select-none">
                    <input
                      type="checkbox"
                      checked={hasAcknowledgedRisk}
                      onChange={(e) => setHasAcknowledgedRisk(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500 cursor-pointer shrink-0"
                    />
                    <span>
                      I understand this action is <strong>permanent and irreversible</strong>. It will immediately cancel the event, void all delegate passes at gate check-in, and mark paid passes totaling <strong>₹{totalBulkRefundAmount.toLocaleString("en-IN")}</strong> as Refunded for manual UPI/bank payout.
                    </span>
                  </label>

                  <div className="space-y-1.5 pt-1 border-t border-rose-200/60">
                    <label className="text-[11px] font-bold text-slate-700 block">
                      To prevent accidental execution, type <span className="font-mono bg-rose-200/70 text-rose-900 px-1.5 py-0.5 rounded font-black tracking-widest">CONFIRM</span> below to unlock:
                    </label>
                    <input
                      type="text"
                      value={cancelConfirmationInput}
                      onChange={(e) => setCancelConfirmationInput(e.target.value)}
                      placeholder="Type CONFIRM here..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 uppercase tracking-widest"
                    />
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                  <Button
                    variant="outline"
                    onClick={() => setIsCancelEventModalOpen(false)}
                    disabled={isCancellingAndRefunding}
                  >
                    Keep Event Active
                  </Button>
                  <Button
                    variant="primary"
                    onClick={handleExecuteCancelAndRefund}
                    disabled={
                      isCancellingAndRefunding ||
                      !canCancelCurrentEvent ||
                      !hasAcknowledgedRisk ||
                      cancelConfirmationInput.trim().toUpperCase() !== "CONFIRM"
                    }
                    className="bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold"
                  >
                    <AlertTriangle className="w-4 h-4 mr-1.5" />
                    <span>
                      {cancelConfirmationInput.trim().toUpperCase() !== "CONFIRM" || !hasAcknowledgedRisk
                        ? "Confirmation Required to Unlock"
                        : currentSelectedEventObj.isCancelled
                        ? `Process Remaining ${eligibleForBulkRefund.length} Refunds`
                        : `Confirm Cancellation & Refund All (${eligibleForBulkRefund.length})`}
                    </span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* GATEWAY SETTINGS MODAL */}
      <PaymentConfigModal
        isOpen={isPaymentConfigOpen}
        onClose={() => setIsPaymentConfigOpen(false)}
      />

    </div>
  );
}
