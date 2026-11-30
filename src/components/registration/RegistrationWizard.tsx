"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { EventItem } from "@/types";
import { TicketPass } from "@/components/registration/TicketPass";
import { WhatsAppJoinCard } from "@/components/forms/WhatsAppJoinCard";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { saveRegistrationToFirestore, checkExistingStudentRegistration, subscribeToEventRegistrationCount, getEventActiveRegistrationCount, StudentRegistrationRecord } from "@/lib/firebase/firestore";
import { db } from "@/lib/firebase/config";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { useAuth } from "@/context/AuthContext";
import { 
  User, 
  Mail, 
  Phone, 
  GraduationCap, 
  Users, 
  Check, 
  ArrowRight, 
  ArrowLeft, 
  ShieldCheck, 
  Sparkles, 
  Plus, 
  Trash2,
  Hash,
  AlertCircle,
  LogIn,
  CheckCircle2,
  UserCheck,
  Building2,
  Search,
  CreditCard,
  QrCode,
  Copy,
  ExternalLink,
  XCircle,
  Clock,
  Lock,
  ChevronRight,
  MessageCircle,
  X,
  AlertTriangle,
  Loader2
} from "lucide-react";
import { CancelRegistrationModal } from "@/components/registration/CancelRegistrationModal";
import confetti from "canvas-confetti";
import { formatWhatsAppUrl } from "@/lib/srcFormsHelper";
import { 
  getStoredDepartments, 
  DEFAULT_DEPARTMENTS,
  syncDepartmentsFromFirestore,
  subscribeToDepartments,
  resolveCanonicalDepartmentName,
  validateStudentBtId,
  getDepartmentShortName
} from "@/lib/departmentsStore";
import { 
  findRegisteredUserByBtId, 
  lookupUserByBtId, 
  RegisteredUserRecord,
  saveRegisteredUser,
  isExternalUser
} from "@/lib/usersStore";

import { 
  getStoredPaymentConfig,
  syncPaymentConfigFromFirestore,
  subscribeToPaymentConfig,
  PaymentConfig 
} from "@/lib/paymentConfigStore";
import { getCurrentTenure, getStoredTenures } from "@/lib/tenureStore";
import { getActiveTenure, resolveEventTenure } from "@/lib/tenureEngine";
import { isRegistrationDeadlinePassed, isEventCompletedByDate, getEventEffectiveStatus, resolveTenureForEvent, formatCloseTimeTo12h } from "@/lib/eventsStore";
import { loadCashfreeSDK } from "@/lib/cashfreeClient";
import { PaytmCheckoutModal, PaytmCheckoutData } from "@/components/registration/PaytmCheckoutModal";
import { PaymentInstructionsModal } from "@/components/registration/PaymentInstructionsModal";

interface RegistrationWizardProps {
  event: EventItem;
}

function isDepartmentEligible(
  studentDept: string | undefined,
  eligibleDepts: string[] | undefined,
  allDepts: string[] = DEFAULT_DEPARTMENTS
): boolean {
  if (!eligibleDepts || !Array.isArray(eligibleDepts) || eligibleDepts.length === 0) {
    return true;
  }
  if (!studentDept || !studentDept.trim()) return false;
  
  const canonicalStudentDept = resolveCanonicalDepartmentName(studentDept, allDepts).trim().toLowerCase();
  
  return eligibleDepts.some((dept) => {
    const canonicalEligible = resolveCanonicalDepartmentName(dept, allDepts).trim().toLowerCase();
    return canonicalEligible === canonicalStudentDept || 
      dept.trim().toLowerCase() === canonicalStudentDept ||
      canonicalStudentDept.includes(dept.trim().toLowerCase()) ||
      dept.trim().toLowerCase().includes(canonicalStudentDept);
  });
}

function isYearEligible(
  studentYear: string | undefined,
  eligibleYears: string[] | undefined
): boolean {
  if (!eligibleYears || !Array.isArray(eligibleYears) || eligibleYears.length === 0) {
    return true;
  }
  if (!studentYear || !studentYear.trim()) return false;
  
  const norm = studentYear.trim().toLowerCase();
  
  return eligibleYears.some((y) => {
    const eligibleNorm = y.trim().toLowerCase();
    if (eligibleNorm === norm) return true;
    if (norm.includes("1st") && eligibleNorm.includes("1st")) return true;
    if (norm.includes("2nd") && eligibleNorm.includes("2nd")) return true;
    if (norm.includes("3rd") && eligibleNorm.includes("3rd")) return true;
    if ((norm.includes("4th") || norm.includes("final")) && (eligibleNorm.includes("4th") || eligibleNorm.includes("final"))) return true;
    return false;
  });
}

const YEARS = ["1st Year", "2nd Year", "3rd Year", "4th Year", "4th Year / Final Year"];

export interface TeamMemberEntry {
  name: string;
  btId: string;
  department?: string;
  year?: string;
  email?: string;
  isLeader?: boolean;
}

export function RegistrationWizard({ event }: RegistrationWizardProps) {
  const { user, openAuthModal, updateUserProfile, openProfileModal } = useAuth();
  const [departmentsList, setDepartmentsList] = useState<string[]>(DEFAULT_DEPARTMENTS);

  const isWhatsappField = (q: any) => {
    if (!q) return false;
    if (q.type === "whatsapp_link" || q.type === "whatsapp") return true;
    if (q.waGroupUrl && String(q.waGroupUrl).trim()) return true;
    const qStr = `${q.question || ""} ${q.noteContent || ""} ${q.description || ""}`.toLowerCase();
    if (qStr.includes("chat.whatsapp.com") || qStr.includes("wa.me") || qStr.includes("whatsapp group")) return true;
    return false;
  };

  const extractWhatsappUrl = (q: any): string | undefined => {
    if (!q) return undefined;
    if (q.waGroupUrl && String(q.waGroupUrl).trim()) return String(q.waGroupUrl).trim();
    const urlRegex = /(https?:\/\/(?:chat\.whatsapp\.com|wa\.me)\/[^\s]+)/i;
    const textToScan = `${q.waGroupUrl || ""} ${q.noteContent || ""} ${q.question || ""} ${q.placeholder || ""} ${q.description || ""}`;
    const match = textToScan.match(urlRegex);
    return match ? match[1] : undefined;
  };

  // WhatsApp group link MUST NEVER be treated as a form question! It will appear after payment on the pass screen.
  const whatsappFromQuestions = (event.customQuestions || []).find((q) => isWhatsappField(q));
  const extractedUrlFromQuestions = whatsappFromQuestions ? extractWhatsappUrl(whatsappFromQuestions) : undefined;
  const resolvedWhatsappUrl = event.whatsappGroupUrl?.trim() || extractedUrlFromQuestions || "";
  const resolvedWhatsappName = event.whatsappGroupName?.trim() || whatsappFromQuestions?.waGroupName?.trim() || whatsappFromQuestions?.question?.trim() || `${event.name} • Official Group`;

  const eligibleQuestions = (event.customQuestions || []).filter(
    (q) => !isWhatsappField(q) && q.type !== "section"
  );
  const hasCustomQuestions = eligibleQuestions.length > 0;

  const isIndividualOnly = event.teamType === "Individual";
  const isTeamOnly = event.teamType === "Team";
  // If event is strictly Individual, participation/team step is skipped entirely
  const skipParticipationStep = isIndividualOnly;

  const isDateComingSoon = Boolean(
    event.status === "Coming Soon" ||
    event.status === "Dates Coming Soon (Open)" ||
    !event.date ||
    /\b(coming soon|to be announced|tba|to be decided|tbd)\b/i.test(event.date)
  );
  const displayEventDate = isDateComingSoon ? "Dates Coming Soon" : event.date;

  const STEP_DETAILS = 1;
  const STEP_PARTICIPATION = skipParticipationStep ? -1 : 2;
  const STEP_QUESTIONS = hasCustomQuestions ? (skipParticipationStep ? 2 : 3) : -1;
  const STEP_REVIEW = hasCustomQuestions 
    ? (skipParticipationStep ? 3 : 4) 
    : (skipParticipationStep ? 2 : 3);
  const STEP_PASS = STEP_REVIEW + 1;
  const totalSteps = STEP_REVIEW;

  const [currentStep, setCurrentStep] = useState<number>(1);
  const [hasJoinedWhatsApp, setHasJoinedWhatsApp] = useState(false);
  const stepContainerRef = useRef<HTMLDivElement>(null);
  const isFirstRender = useRef(true);

  // Smoothly scroll the window to the top of the step card when switching wizard steps
  const scrollToStepTop = () => {
    // Dismiss virtual keyboard if active to prevent erratic mobile viewport jumps
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    const performScroll = () => {
      const target = stepContainerRef.current || (typeof document !== "undefined" ? document.getElementById("registration-step-card") : null);
      if (target) {
        const yOffset = -75; // Account for 65px fixed navbar + 10px breathing space
        const y = target.getBoundingClientRect().top + window.scrollY + yOffset;
        window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
      }
    };

    // Trigger across animation frame and post-keyboard retraction delays
    if (typeof window !== "undefined") {
      requestAnimationFrame(() => {
        performScroll();
        setTimeout(performScroll, 50);
        setTimeout(performScroll, 160);
      });
    }
  };

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    scrollToStepTop();
  }, [currentStep]);

  // Determine available format
  const initialFormat = event.teamType === "Team" ? "Team" : "Individual";

  const isFaculty = user?.role === "FACULTY" || user?.userType === "FACULTY";
  const isExternal = isExternalUser(user);
  const isJdcoemOnly = event.targetAudience === "jdcoem_only" || event.isInterCollege === false;

  // Form State
  const [formData, setFormData] = useState({
    fullName: "",
    email: "",
    btId: "",
    phone: "",
    department: "",
    year: "",
    teamType: initialFormat as "Individual" | "Team",
    teamName: "",
    collegeName: "",
    city: "",
  });

  const isDeptEligible = isFaculty || isDepartmentEligible(formData.department || user?.department, event.eligibleDepartments, departmentsList);
  const isYrEligible = isFaculty || isYearEligible(formData.year || user?.year, event.eligibleYears);
  const isDeptOrYearIneligible = Boolean(user && !isExternal && (!isDeptEligible || !isYrEligible));

  const isJdcoemStudent = Boolean(
    user &&
    !user.isDeleted &&
    user.status !== "deleted" &&
    !isExternal &&
    user.userType !== "EXTERNAL_STUDENT" &&
    !isFaculty &&
    !user.employeeId
  );

  const btValidation = isJdcoemStudent
    ? validateStudentBtId(formData.btId || user?.btId, formData.department || user?.department)
    : { isFlagged: false };

  // Team Roster State
  const [teamMembers, setTeamMembers] = useState<TeamMemberEntry[]>([]);
  const [teammateBtIdInput, setTeammateBtIdInput] = useState("");
  const [manualTeammate, setManualTeammate] = useState({
    name: "",
    college: "",
    department: "",
  });
  const [teamAddMode, setTeamAddMode] = useState<"external" | "btId">(isJdcoemOnly ? "btId" : (isExternal ? "external" : "btId"));
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupSuccess, setLookupSuccess] = useState<string | null>(null);
  const [isVerifyingTeammate, setIsVerifyingTeammate] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeRegCount, setActiveRegCount] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!event?.maxRegistrations || event.maxRegistrations <= 0) {
      setActiveRegCount(undefined);
      return;
    }
    return subscribeToEventRegistrationCount(event.slug, event.id, setActiveRegCount);
  }, [event?.slug, event?.id, event?.maxRegistrations]);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(() => getStoredPaymentConfig());
  const [customAnswers, setCustomAnswers] = useState<Record<string, any>>({});
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  const [existingRegistration, setExistingRegistration] = useState<StudentRegistrationRecord | null>(null);
  const [isCheckingDuplicate, setIsCheckingDuplicate] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [generatedTicket, setGeneratedTicket] = useState<{
    id?: string;
    registrationId: string;
    ticketCode: string;
    paymentStatus?: string;
    paymentId?: string;
    orderId?: string;
    amountPaid?: number;
    participantName?: string;
    department?: string;
    year?: string;
    teamType?: "Individual" | "Team";
    teamName?: string;
    teamMembers?: any[];
  } | null>(null);
  const pendingRegistrationDraftRef = useRef<{ regId: string; tkCode: string; payload: any } | null>(null);

  // Alternate Paytm for Business / UPI state
  const [paytmCheckoutData, setPaytmCheckoutData] = useState<PaytmCheckoutData | null>(null);
  const [isPaymentInstructionsOpen, setIsPaymentInstructionsOpen] = useState(false);
  const [isVerifyingPaytm, setIsVerifyingPaytm] = useState(false);
  const [paytmUtr, setPaytmUtr] = useState("");
  const [showManualUtr, setShowManualUtr] = useState(false);
  const [isRegeneratingQR, setIsRegeneratingQR] = useState(false);
  const [isAutoDetectingPayment, setIsAutoDetectingPayment] = useState(false);
  const autoDetectCompletedRef = useRef(false);
  const [checkoutQueueState, setCheckoutQueueState] = useState<{
    ticketId: string;
    position: number;
    queueLength: number;
    activeSlotsUsed: number;
    maxSlots: number;
    estimatedWaitSeconds: number;
  } | null>(null);
  const activeQueueTicketIdRef = useRef<string | null>(null);

  // Heartbeat loop while waiting in the pre-QR 3-slot checkout queue
  useEffect(() => {
    if (!checkoutQueueState?.ticketId || paytmCheckoutData) return;

    let stopped = false;
    const pollQueue = async () => {
      if (stopped) return;
      try {
        const res = await fetch("/api/paytm/queue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "heartbeat",
            ticketId: checkoutQueueState.ticketId,
            eventId: event.id,
            email: formData.email,
            btId: formData.btId,
          }),
        });
        if (!res.ok || stopped) return;
        const qData = await res.json();
        if (stopped) return;

        if (qData.status === "ADMITTED") {
          setCheckoutQueueState(null);
          setIsSubmitting(true);
          const targetDraft = pendingRegistrationDraftRef.current;
          const orderRes = await fetch("/api/paytm/initiate-transaction", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              amount: targetDraft?.payload?.amountPaid || (event.isPaid ? (event.feeAmount || 0) : 0),
              eventId: event.id,
              eventName: event.name,
              participantName: formData.fullName,
              email: formData.email,
              phone: formData.phone,
              btId: formData.btId,
              teamType: formData.teamType,
              teamSize: formData.teamType === "Team" ? teamMembers.length : 1,
              tenureId: resolveEventTenure(event, getStoredTenures()).id,
              upiId: paymentConfig.paytmUpiId,
              payeeName: paymentConfig.paytmMerchantName,
              paytmMid: paymentConfig.paytmMid,
              registrationId: targetDraft?.regId,
              registrationData: targetDraft?.payload,
              queueTicketId: qData.ticketId,
            }),
          });

          if (orderRes.status === 429) {
            setIsSubmitting(false);
            return;
          }
          const orderData = await orderRes.json().catch(() => ({}));
          if (orderRes.ok && orderData.success) {
            const actualAmt = Number(orderData.amount || targetDraft?.payload?.amountPaid || 0);
            if (pendingRegistrationDraftRef.current?.payload) {
              pendingRegistrationDraftRef.current.payload.amountPaid = actualAmt;
              pendingRegistrationDraftRef.current.payload.orderId = orderData.orderId;
            }
            setShowManualUtr(false);
            setPaytmUtr("");
            autoDetectCompletedRef.current = false;
            setPaytmCheckoutData({
              orderId: orderData.orderId,
              amount: actualAmt,
              baseAmount: orderData.baseAmount || orderData.amount,
              microPaisaOffset: orderData.microPaisaOffset || 0,
              formattedAmount: orderData.formattedAmount,
              upiLink: orderData.upiLink,
              gpayLink: orderData.gpayLink,
              phonepeLink: orderData.phonepeLink,
              paytmLink: orderData.paytmLink,
              bhimLink: orderData.bhimLink,
              payeeName: orderData.payeeName || paymentConfig.paytmMerchantName || "SRC JDCOEM",
              upiId: orderData.upiId || paymentConfig.paytmUpiId || "paytm.s3tuv70@pty",
              expiresAt: orderData.expiresAt,
            });
            setIsPaymentInstructionsOpen(true);
          }
          setIsSubmitting(false);
        } else if (qData.status === "QUEUED") {
          setCheckoutQueueState({
            ticketId: qData.ticketId,
            position: Number(qData.position || 1),
            queueLength: Number(qData.queueLength || 1),
            activeSlotsUsed: Number(qData.activeSlotsUsed || 3),
            maxSlots: Number(qData.maxSlots || 3),
            estimatedWaitSeconds: Number(qData.estimatedWaitSeconds || 45),
          });
        }
      } catch {}
    };

    const interval = setInterval(pollQueue, 8000);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [checkoutQueueState?.ticketId, paytmCheckoutData, event.id, event.name, event.isPaid, event.feeAmount, formData.email, formData.btId, formData.fullName, formData.phone, formData.teamType]);

  // Realtime synchronization of Payment Gateway and Treasurer UPI settings
  useEffect(() => {
    let isMounted = true;
    syncPaymentConfigFromFirestore().then((cfg) => {
      if (isMounted && cfg) {
        setPaymentConfig(cfg);
      }
    });
    const unsub = subscribeToPaymentConfig((cfg) => {
      if (isMounted && cfg) {
        setPaymentConfig(cfg);
      }
    });
    return () => {
      isMounted = false;
      unsub();
    };
  }, []);

  // Realtime detection of returnUrl order_id if user was redirected back after Cashfree / Instamojo payment
  useEffect(() => {
    if (typeof window === "undefined") return;
    const urlParams = new URLSearchParams(window.location.search);
    const returnOrderId = urlParams.get("order_id");
    const gatewayParam = urlParams.get("gateway");
    if (!returnOrderId || generatedTicket) return;

    setIsSubmitting(true);
    const verifyEndpoint = gatewayParam === "instamojo"
      ? "/api/instamojo/verify-order"
      : "/api/cashfree/verify-order";

    fetch(verifyEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: returnOrderId, paymentRequestId: returnOrderId }),
    })
      .then((res) => res.json())
      .then((data) => {
        setIsSubmitting(false);
        if (data.isPaid) {
          const reg = data.registration || {};
          const regId = reg.id || reg.registrationId || returnOrderId;
          const tkCode = reg.ticketCode || `${String(regId).slice(0, 7)}-TK`;
          setGeneratedTicket({
            id: regId,
            registrationId: regId,
            ticketCode: tkCode,
            participantName: reg.participantName || reg.leaderName || "Delegate",
            department: reg.department || "Student",
            year: reg.year || "Student",
            teamType: reg.teamType,
            teamName: reg.teamName,
            teamMembers: reg.teamMembers,
            paymentStatus: "PAID",
            paymentId: data.payment?.utr || data.payment?.paymentId || reg.paymentId || `${gatewayParam === "instamojo" ? "IM" : "CF"}_${returnOrderId}`,
            orderId: returnOrderId,
          });
          setCurrentStep(STEP_PASS);
          try {
            confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
          } catch {}

          // Clean query params so refreshing doesn't re-trigger
          if (typeof window !== "undefined" && window.history && window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }
      })
      .catch((e) => {
        setIsSubmitting(false);
        console.warn("Order return check notice:", e);
      });
  }, []);

  // Realtime subscription for instant auto-approval when phone webhook lands
  useEffect(() => {
    if (!generatedTicket || generatedTicket.paymentStatus !== "PENDING" || !generatedTicket.registrationId) {
      return;
    }

    const primaryDocId = generatedTicket.registrationId;
    const currentTicketUtr = generatedTicket.paymentId || "";
    const currentTicketOrderId = generatedTicket.orderId || "";

    const handlePassPaid = () => {
      setGeneratedTicket((prev) => prev ? { ...prev, paymentStatus: "PAID" } : null);
      try {
        confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
      } catch {}
    };

    // 1. Listen to Firestore registrations doc
    let unsubFirestore: (() => void) | null = null;
    try {
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY && primaryDocId) {
        const docRef = doc(db, "registrations", primaryDocId);
        unsubFirestore = onSnapshot(docRef, (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            if (data?.paymentStatus === "PAID") {
              handlePassPaid();
            }
          }
        });
      }
    } catch (e) {
      console.warn("Realtime pass subscription error:", e);
    }

    // 2. HTTP Polling every 7 seconds to check-status API (capped to 30 attempts, snapshot is primary)
    let checkPollCount = 0;
    const pollInterval = setInterval(async () => {
      checkPollCount++;
      if (checkPollCount > 30) {
        clearInterval(pollInterval);
        return;
      }
      try {
        const params = new URLSearchParams();
        if (primaryDocId) params.set("regId", primaryDocId);
        if (currentTicketOrderId) params.set("orderId", currentTicketOrderId);
        if (currentTicketUtr) params.set("utr", currentTicketUtr);

        const res = await fetch(`/api/upi/check-status?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (data?.status === "PAID") {
            clearInterval(pollInterval);
            handlePassPaid();
          }
        }
      } catch {}
    }, 7000);

    // 3. Listen for custom event across tabs
    const handleUpdate = (e: any) => {
      const list = e.detail || [];
      const item = list.find((r: any) => r.id === primaryDocId || r.registrationId === generatedTicket.registrationId || r.id === generatedTicket.registrationId);
      if (item && item.paymentStatus === "PAID") {
        handlePassPaid();
      }
    };
    window.addEventListener("src_registrations_updated", handleUpdate);

    return () => {
      if (unsubFirestore) unsubFirestore();
      clearInterval(pollInterval);
      window.removeEventListener("src_registrations_updated", handleUpdate);
    };
  }, [generatedTicket?.id, generatedTicket?.registrationId, generatedTicket?.paymentStatus]);

  // Check if current user is already registered for this event
  useEffect(() => {
    let isMounted = true;
    const checkDuplicate = async () => {
      const targetEmail = user?.email || formData.email;
      const targetBtId = isExternal ? undefined : (user?.btId || formData.btId);
      if (!targetEmail && !targetBtId) return;

      setIsCheckingDuplicate(true);
      try {
        const found = await checkExistingStudentRegistration(
          event.id,
          event.slug,
          targetEmail,
          targetBtId,
          event.name
        );
        if (isMounted && found) {
          setExistingRegistration(found);
        }
      } catch (e) {
        console.warn("Existing registration check warning", e);
      } finally {
        if (isMounted) setIsCheckingDuplicate(false);
      }
    };
    checkDuplicate();
    return () => { isMounted = false; };
  }, [user, event.id, event.slug, formData.btId, formData.email, isExternal]);

  // Sync profile data directly from authenticated user and live Firestore departments
  useEffect(() => {
    setDepartmentsList(getStoredDepartments());

    syncDepartmentsFromFirestore().then((remote) => {
      if (remote && Array.isArray(remote) && remote.length > 0) {
        setDepartmentsList(remote);
      }
    });

    const unsubscribe = subscribeToDepartments((fresh) => {
      if (fresh && Array.isArray(fresh) && fresh.length > 0) {
        setDepartmentsList(fresh);
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (user) {
      const userIsFaculty = user.role === "FACULTY" || user.userType === "FACULTY";
      const userIsExternal = isExternalUser(user);

      const leaderName = user.displayName || `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email?.split("@")[0] || "Delegate";
      const leaderBtId = userIsExternal ? "" : (user.btId || (userIsFaculty ? (user.employeeId || "FACULTY") : ""));
      const leaderCollege = userIsExternal ? (user.collegeName || "") : "JDCOEM Nagpur";
      const leaderCity = userIsExternal ? (user.city || "Nagpur") : "Nagpur";
      const rawDept = userIsFaculty 
        ? (user.facultyDepartment || user.department || "Academic Faculty") 
        : userIsExternal 
        ? (user.customBranch || user.department || "General Stream") 
        : (user.department || departmentsList[0] || DEFAULT_DEPARTMENTS[0] || "Computer Science and Engineering");

      const leaderDept = (userIsFaculty || userIsExternal)
        ? rawDept
        : resolveCanonicalDepartmentName(rawDept, departmentsList);

      const leaderYear = userIsFaculty ? (user.facultyDesignation || "Faculty Member") : (user.year || "3rd Year");
      const leaderPhone = user.phone || "";
      const leaderEmail = user.email || "";

      setFormData((prev) => ({
        ...prev,
        fullName: leaderName,
        email: leaderEmail,
        btId: leaderBtId,
        phone: leaderPhone,
        department: leaderDept,
        year: leaderYear,
        collegeName: leaderCollege,
        city: leaderCity,
      }));

      // Initialize or sync team leader in roster
      setTeamMembers((prev) => {
        if (prev.length === 0) {
          return [
            {
              name: leaderName,
              btId: userIsExternal ? (leaderCollege || "External Delegate") : (leaderBtId || "Leader"),
              department: userIsExternal ? `${leaderCollege} • ${leaderDept}` : leaderDept,
              year: leaderYear,
              email: leaderEmail,
              isLeader: true,
            },
          ];
        }
        return prev.map((m) =>
          m.isLeader
            ? {
                ...m,
                name: leaderName,
                btId: userIsExternal ? (leaderCollege || "External Delegate") : (leaderBtId || "Leader"),
                department: userIsExternal ? `${leaderCollege} • ${leaderDept}` : leaderDept,
                year: leaderYear,
                email: leaderEmail,
              }
            : m
        );
      });

      if (userIsExternal) {
        setTeamAddMode("external");
      }
    }
  }, [user, departmentsList]);

  // Automatically keep formData.department aligned when departmentsList is refreshed from Firestore
  useEffect(() => {
    if (!isExternal && !isFaculty && formData.department && departmentsList.length > 0) {
      const canonical = resolveCanonicalDepartmentName(formData.department, departmentsList);
      if (canonical && canonical !== formData.department) {
        setFormData((prev) => ({ ...prev, department: canonical }));
        setTeamMembers((prev) =>
          prev.map((m) => (m.isLeader ? { ...m, department: canonical } : m))
        );
      }
    }
  }, [departmentsList, isExternal, isFaculty, formData.department]);

  const minTeamSize = event.minTeamSize || (event.teamType === "Individual" ? 1 : 2);
  const maxTeamSize = event.maxTeamSize || 4;

  const handleAddExternalTeammate = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLookupError(null);
    setLookupSuccess(null);

    const cleanName = manualTeammate.name.trim();
    if (!cleanName || cleanName.length < 2) {
      setLookupError("Please provide teammate's full name (at least 2 characters).");
      return;
    }

    if (teamMembers.length >= maxTeamSize) {
      setLookupError(`Maximum team size of ${maxTeamSize} members reached for this event.`);
      return;
    }

    const memberCollege = manualTeammate.college.trim() || formData.collegeName || "Visiting College";
    const memberDept = manualTeammate.department.trim() || "Visiting Student";

    const newEntry: TeamMemberEntry = {
      name: cleanName,
      btId: memberCollege,
      department: `${memberCollege} • ${memberDept}`,
      year: "Delegate",
      isLeader: false,
    };

    setTeamMembers((prev) => [...prev, newEntry]);
    setManualTeammate({ name: "", college: formData.collegeName || "", department: "" });
    setLookupSuccess(`Added ${cleanName} (${memberCollege}) to squad!`);
    setTimeout(() => setLookupSuccess(null), 3000);
  };

  const handleVerifyAndAddTeammate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLookupError(null);
    setLookupSuccess(null);

    const cleanBtId = teammateBtIdInput.trim().toUpperCase();
    if (!cleanBtId) {
      setLookupError("Please enter a College BT ID to verify.");
      return;
    }

    // 1. Check if same as leader
    if (formData.btId && cleanBtId === formData.btId.trim().toUpperCase()) {
      setLookupError("You are already registered as the Team Leader for this entry.");
      return;
    }

    // 2. Check if already added
    if (teamMembers.some((m) => m.btId.trim().toUpperCase() === cleanBtId)) {
      setLookupError(`Teammate with BT ID ${cleanBtId} is already in your team roster.`);
      return;
    }

    // 3. Check team limit
    if (teamMembers.length >= maxTeamSize) {
      setLookupError(`Maximum team size of ${maxTeamSize} members reached for this event.`);
      return;
    }

    setIsVerifyingTeammate(true);

    try {
      const found = await lookupUserByBtId(cleanBtId);

      if (!found) {
        setLookupError(
          isJdcoemOnly
            ? `BT ID "${cleanBtId}" is not registered on the portal. Please verify the BT ID. Only verified JDCOEM students are eligible for this event.`
            : `BT ID "${cleanBtId}" is not registered on the portal. Please verify the BT ID or add them as a Visiting Teammate.`
        );
        setIsVerifyingTeammate(false);
        return;
      }

      // Check if teammate is already registered for this event
      const teammateDuplicate = await checkExistingStudentRegistration(
        event.id,
        event.slug,
        found.email || undefined,
        cleanBtId,
        event.name
      );

      if (teammateDuplicate) {
        setLookupError(
          `Teammate "${found.displayName || cleanBtId}" is already registered for this event under Pass ID: ${teammateDuplicate.id}.`
        );
        setIsVerifyingTeammate(false);
        return;
      }

      // Check Department and Year Eligibility
      const isTeammateDeptOk = isDepartmentEligible(found.department, event.eligibleDepartments, departmentsList);
      const isTeammateYearOk = isYearEligible(found.year, event.eligibleYears);

      if (!isTeammateDeptOk) {
        setLookupError(
          `Teammate ${cleanBtId} (${found.department || "Unknown Dept"}) is not in an eligible department for this event.`
        );
        setIsVerifyingTeammate(false);
        return;
      }

      if (!isTeammateYearOk) {
        setLookupError(
          `Teammate ${cleanBtId} (${found.year || "Unknown Year"}) is not in an eligible academic year for this event.`
        );
        setIsVerifyingTeammate(false);
        return;
      }

      const memberName = found.displayName || `${found.firstName || ""} ${found.lastName || ""}`.trim() || found.email || "Student";
      const newEntry: TeamMemberEntry = {
        name: memberName,
        btId: cleanBtId,
        department: found.department,
        year: found.year,
        email: found.email || undefined,
        isLeader: false,
      };

      setTeamMembers((prev) => [...prev, newEntry]);
      setTeammateBtIdInput("");
      setLookupSuccess(`Verified: ${memberName} (${found.department || "Student"}) added to squad!`);
      setTimeout(() => setLookupSuccess(null), 3000);
    } catch (err) {
      setLookupError("Error connecting to member registry. Please try again.");
    } finally {
      setIsVerifyingTeammate(false);
    }
  };

  const handleRemoveTeammate = (indexToRemove: number) => {
    if (indexToRemove === 0) return; // Cannot remove team leader
    setTeamMembers((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleProceedToStep2 = async () => {
    const effectiveStatus = getEventEffectiveStatus(event, activeRegCount);
    const isCompleted = effectiveStatus === "Completed";
    const isDeadlinePassed = isRegistrationDeadlinePassed(event);
    const isAllowedToRegister = effectiveStatus === "Registration Open" || effectiveStatus === "Dates Coming Soon (Open)";
    if (isCompleted || isDeadlinePassed || !isAllowedToRegister) {
      if (effectiveStatus === "Registration Closed") {
        alert("Registrations for this event have been closed by the event organizers.");
      } else if (effectiveStatus === "Coming Soon") {
        alert("This event is coming soon. Registrations have not opened yet.");
      } else if (effectiveStatus === "Upcoming") {
        alert("Registrations for this event have not opened yet. Please check back soon!");
      } else if (isDeadlinePassed) {
        alert(`The registration deadline for this event has passed (${event.registrationDeadline || "Closed"}).`);
      } else {
        alert(`Registrations are closed for this event (${effectiveStatus}). Registration cannot happen.`);
      }
      return;
    }
    if (!user) {
      openAuthModal();
      return;
    }

    if (!isDeptEligible) {
      alert(`Registration is restricted for students of ${formData.department || "your department"}. Please check event eligibility.`);
      return;
    }
    if (!isYrEligible) {
      alert(`Registration is restricted for ${formData.year || "your academic year"} students. Please check event eligibility.`);
      return;
    }

    const isNonBtIdUser = user?.role === "FACULTY" || user?.userType === "FACULTY" || isExternalUser(user);

    if (!isNonBtIdUser && !formData.btId.trim()) {
      alert("Your official College BT ID is missing from your profile. Please ensure your BT ID is set in your profile to proceed.");
      return;
    }
    const cleanPhone = (formData.phone || "").replace(/[^0-9]/g, "");
    if (cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
      alert("A valid 10-digit WhatsApp contact number is required in your profile to proceed.");
      return;
    }

    if (!isNonBtIdUser) {
      const val = validateStudentBtId(formData.btId || user?.btId, formData.department || user?.department);
      if (val.isFlagged && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("src_show_flagged_bt_id_notification"));
      }
    }

    // Check if user already registered for this event
    const dup = await checkExistingStudentRegistration(
      event.id,
      event.slug,
      formData.email || user.email,
      formData.btId || user.btId,
      event.name
    );

    if (dup) {
      setExistingRegistration(dup);
      alert(`You are already registered for this event (Registration ID: ${dup.id}). Duplicate registrations for the same participant are not permitted.`);
      return;
    }

    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (skipParticipationStep) {
      if (hasCustomQuestions) {
        setCurrentStep(STEP_QUESTIONS);
      } else {
        setCurrentStep(STEP_REVIEW);
      }
    } else {
      setCurrentStep(STEP_PARTICIPATION);
    }
    scrollToStepTop();
  };

  const handleProceedFromParticipation = () => {
    if (formData.teamType === "Team") {
      const trimmedTeam = formData.teamName.trim();
      if (!trimmedTeam || trimmedTeam.length < 2) {
        alert("Please enter a valid Team / Squad Name (at least 2 characters).");
        return;
      }
      if (trimmedTeam.length > 60) {
        alert("Team name cannot exceed 60 characters.");
        return;
      }
      if (teamMembers.length < minTeamSize) {
        alert(
          minTeamSize === maxTeamSize
            ? `This event requires exactly ${maxTeamSize} members per team. You currently have ${teamMembers.length} member(s). Please add ${minTeamSize - teamMembers.length} more verified teammate(s).`
            : `This event requires at least ${minTeamSize} members per team. You currently have ${teamMembers.length} member(s). Please add ${minTeamSize - teamMembers.length} more verified teammate(s).`
        );
        return;
      }
    }

    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    if (hasCustomQuestions) {
      setCurrentStep(STEP_QUESTIONS);
    } else {
      setCurrentStep(STEP_REVIEW);
    }
    scrollToStepTop();
  };

  const handleProceedFromQuestionsToReview = () => {
    // Validate custom registration questions (excluding non-interactive/WhatsApp fields)
    if (eligibleQuestions.length > 0) {
      const errors: Record<string, string> = {};
      for (const q of eligibleQuestions) {
        if (q.type === "note") continue;
        if (q.required) {
          const val = customAnswers[q.id];
          if (
            val === undefined || 
            val === null || 
            (typeof val === "string" && !val.trim()) ||
            (Array.isArray(val) && val.length === 0)
          ) {
            errors[q.id] = "This question is required by the organizers.";
          }
        }
      }
      if (Object.keys(errors).length > 0) {
        setCustomErrors(errors);
        alert("Please complete all required event-specific questions before proceeding.");
        return;
      }
      setCustomErrors({});
    }

    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setCurrentStep(STEP_REVIEW);
    scrollToStepTop();
  };

  // Dynamic Fee Calculation
  const isPaidEvent = event.noRegistrationRequired
    ? false
    : event.isPaid !== undefined
    ? Boolean(event.isPaid)
    : Boolean(
        (event.feeAmount && event.feeAmount > 0) || 
        (event.teamFeeAmount && event.teamFeeAmount > 0)
      );

  let totalPayableAmount = 0;
  if (isPaidEvent) {
    if (formData.teamType === "Team") {
      if (event.feePricingModel === "per_team" && event.teamFeeAmount) {
        totalPayableAmount = Number(event.teamFeeAmount);
      } else {
        const perMember = typeof event.feeAmount === "number" ? event.feeAmount : 100;
        totalPayableAmount = perMember * teamMembers.length;
      }
    } else {
      totalPayableAmount = typeof event.feeAmount === "number" ? event.feeAmount : 100;
    }
  }

  const buildRegistrationPayload = (regId: string, tkCode: string, paymentDetails?: {
    paymentStatus: "FREE" | "PAID" | "PENDING";
    paymentId?: string;
    orderId?: string;
    amountPaid?: number;
    isManualUtr?: boolean;
    submittedUtr?: string;
  }) => {
    // Build structured custom answers preserving human-readable question titles
    const structuredAnswers: Record<string, any> = {};
    if (eligibleQuestions.length > 0) {
      eligibleQuestions.forEach((q) => {
        if (q.type !== "note" && customAnswers[q.id] !== undefined) {
          structuredAnswers[q.id] = {
            id: q.id,
            question: q.question || "Custom Question",
            type: q.type || "short_text",
            options: q.options || [],
            value: customAnswers[q.id],
          };
        }
      });
    }
    // Also include any raw key answers not matching current customQuestions list
    Object.entries(customAnswers).forEach(([k, v]) => {
      if (!structuredAnswers[k]) {
        structuredAnswers[k] = v;
      }
    });

    const activeMembers = formData.teamType === "Team" ? teamMembers : [];
    const allMemberEmails = Array.from(
      new Set(
        [
          formData.email ? String(formData.email).toLowerCase().trim() : null,
          ...activeMembers.map((m: any) => (m?.email ? String(m.email).toLowerCase().trim() : null)),
        ].filter(Boolean)
      )
    ) as string[];

    const allMemberBtIds = Array.from(
      new Set(
        [
          !isExternal && formData.btId && formData.btId !== "STUDENT"
            ? String(formData.btId).toUpperCase().trim()
            : null,
          ...activeMembers.map((m: any) =>
            m?.btId && m.btId !== "STUDENT" ? String(m.btId).toUpperCase().trim() : null
          ),
        ].filter(Boolean)
      )
    ) as string[];

    return {
      id: regId,
      eventId: event.id,
      eventTitle: event.name,
      eventName: event.name,
      eventSlug: event.slug,
      parentEventName: event.parentEventName,
      parentEventId: event.parentEventId,
      subEventBadge: event.subEventBadge,
      participantName: formData.fullName,
      leaderName: formData.fullName,
      email: formData.email,
      phone: formData.phone,
      college: isExternal ? (formData.collegeName || user?.collegeName || "Other College") : "JD College of Engineering & Management",
      collegeName: isExternal ? (formData.collegeName || user?.collegeName || "Other College") : undefined,
      city: isExternal ? (formData.city || user?.city || "Nagpur") : undefined,
      customBranch: isExternal ? (formData.department || user?.customBranch) : undefined,
      userType: isExternal ? "EXTERNAL_STUDENT" : isFaculty ? "FACULTY" : "JDCOEM_STUDENT",
      isCollegeStudent: !isExternal,
      department: formData.department,
      year: formData.year,
      btId: isExternal ? undefined : formData.btId,
      teamSize: formData.teamType === "Team" ? teamMembers.length : 1,
      teamName: formData.teamType === "Team" ? formData.teamName : undefined,
      teamMembers: formData.teamType === "Team" ? teamMembers : undefined,
      allMemberEmails: allMemberEmails.length > 0 ? allMemberEmails : undefined,
      allMemberBtIds: allMemberBtIds.length > 0 ? allMemberBtIds : undefined,
      qrPayload: isExternal 
        ? `SRC:EXTERNAL:${regId}:${tkCode}:${event.id}:${user?.uid || "EXT"}`
        : `SRC:JDCOEM:${regId}:${tkCode}:${event.id}:${formData.btId}`,
      paymentStatus: paymentDetails?.paymentStatus || "FREE",
      paymentId: paymentDetails?.paymentId,
      orderId: paymentDetails?.orderId,
      amountPaid: paymentDetails?.amountPaid || 0,
      ...(paymentDetails?.isManualUtr ? { isManualUtr: true, submittedUtr: paymentDetails.submittedUtr || paymentDetails.paymentId } : {}),
      ...(paymentDetails?.isManualUtr ? { paymentDetails: { utr: paymentDetails.paymentId, bankUtr: paymentDetails.submittedUtr || paymentDetails.paymentId, isManualUtr: true } } : {}),
      currency: "INR",
      paidAt: paymentDetails?.paymentStatus === "PAID" ? new Date().toISOString() : undefined,
      registeredAt: new Date().toISOString(),
      tenureId: event.tenureId || resolveEventTenure(event, getStoredTenures()).id,
      customAnswers: Object.keys(structuredAnswers).length > 0 ? structuredAnswers : undefined,
    };
  };

  const completeRegistration = async (paymentDetails?: {
    paymentStatus: "FREE" | "PAID" | "PENDING";
    paymentId?: string;
    orderId?: string;
    amountPaid?: number;
    registrationId?: string;
    ticketCode?: string;
    isManualUtr?: boolean;
    submittedUtr?: string;
  }) => {
    if (!user) {
      openAuthModal();
      return;
    }
    const slugPrefix = (event.slug.slice(0, 3) || "SRC").toUpperCase();
    const entropyHex = Math.random().toString(36).substring(2, 8).toUpperCase();
    const entropyTk = Math.random().toString(36).substring(2, 6).toUpperCase();
    const regId = paymentDetails?.registrationId || pendingRegistrationDraftRef.current?.regId || `SRC-${slugPrefix}-26-${entropyHex}`;
    const tkCode = paymentDetails?.ticketCode || pendingRegistrationDraftRef.current?.tkCode || `${slugPrefix}26-TK-${entropyTk}`;

    const registrationPayload = buildRegistrationPayload(regId, tkCode, paymentDetails);

    let confirmedViaServer = false;
    if (
      paymentDetails?.paymentStatus === "PAID" &&
      paymentDetails?.orderId &&
      paymentConfig.gateway === "paytm_business"
    ) {
      try {
        const { auth: fbAuth } = await import("@/lib/firebase/config");
        const idToken = fbAuth?.currentUser ? await fbAuth.currentUser.getIdToken().catch(() => "") : "";
        const confirmRes = await fetch("/api/upi/confirm-pass", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            registrationId: regId,
            orderId: paymentDetails.orderId,
            utr: paymentDetails.paymentId,
            registrationData: registrationPayload,
          }),
        });
        if (confirmRes.ok) {
          const confirmJson = await confirmRes.json().catch(() => ({}));
          if (confirmJson.confirmed && confirmJson.paymentId) {
            registrationPayload.paymentId = confirmJson.paymentId;
            registrationPayload.amountPaid = confirmJson.amount || registrationPayload.amountPaid;
            confirmedViaServer = true;
          }
        }
      } catch (confirmErr) {
        console.warn("Server confirm-pass notice:", confirmErr);
      }
    }

    if (!confirmedViaServer) {
      try {
        await saveRegistrationToFirestore(registrationPayload);
      } catch (e) {
        console.warn("Firestore registration save fallback handled", e);
      }
    } else {
      // Sync confirmed record into local cache without redundant unverified write
      try {
        const existingLocal = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
        const nextLocal = [
          registrationPayload,
          ...(Array.isArray(existingLocal) ? existingLocal.filter((r: any) => r.id !== regId) : []),
        ];
        localStorage.setItem("src_local_registrations", JSON.stringify(nextLocal));
        window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: nextLocal }));
      } catch {}
    }

    setTimeout(() => {
      setGeneratedTicket({
        id: regId,
        registrationId: regId,
        ticketCode: tkCode,
        participantName: formData.fullName,
        department: formData.department,
        year: formData.year,
        teamType: formData.teamType,
        teamName: formData.teamName,
        teamMembers: formData.teamType === "Team" ? teamMembers : undefined,
        paymentStatus: paymentDetails?.paymentStatus,
        paymentId: paymentDetails?.paymentId,
        orderId: paymentDetails?.orderId,
        amountPaid: paymentDetails?.amountPaid,
      });
      setIsSubmitting(false);
      setHasJoinedWhatsApp(false);
      setCurrentStep(STEP_PASS);

      // Fire celebratory confetti!
      try {
        confetti({
          particleCount: 100,
          spread: 70,
          origin: { y: 0.6 },
          colors: ["#E78023", "#17458F", "#FFFFFF", "#3D406B"],
        });
      } catch (e) {
        // Ignore if confetti is unsupported
      }
    }, 500);
  };

  const handleRegenerateQR = async () => {
    if (!paytmCheckoutData) return;
    setIsRegeneratingQR(true);
    try {
      const orderRes = await fetch("/api/paytm/initiate-transaction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: totalPayableAmount,
          eventId: event.id,
          eventName: event.name,
          participantName: formData.fullName,
          email: formData.email,
          phone: formData.phone,
          btId: formData.btId,
          teamType: formData.teamType,
          teamSize: formData.teamType === "Team" ? teamMembers.length : 1,
          tenureId: resolveEventTenure(event, getStoredTenures()).id,
          upiId: paymentConfig.paytmUpiId,
          payeeName: paymentConfig.paytmMerchantName,
          paytmMid: paymentConfig.paytmMid,
          registrationId: pendingRegistrationDraftRef.current?.regId,
          registrationData: pendingRegistrationDraftRef.current?.payload,
          previousOrderId: paytmCheckoutData.orderId,
        }),
      });

      if (!orderRes.ok) {
        const errJson = await orderRes.json().catch(() => ({}));
        throw new Error(errJson.error || "Could not regenerate payment QR code.");
      }

      const orderData = await orderRes.json();
      if (!orderData.success) {
        throw new Error(orderData.error || "Failed to generate payment payload.");
      }

      const actualPayableAmount = Number(orderData.amount || totalPayableAmount);
      if (pendingRegistrationDraftRef.current?.payload) {
        pendingRegistrationDraftRef.current.payload.amountPaid = actualPayableAmount;
        pendingRegistrationDraftRef.current.payload.orderId = orderData.orderId;
      }

      setShowManualUtr(false);
      setPaytmUtr("");
      autoDetectCompletedRef.current = false;
      setPaytmCheckoutData({
        orderId: orderData.orderId,
        amount: actualPayableAmount,
        baseAmount: orderData.baseAmount || orderData.amount,
        microPaisaOffset: orderData.microPaisaOffset || 0,
        formattedAmount: orderData.formattedAmount,
        upiLink: orderData.upiLink,
        gpayLink: orderData.gpayLink,
        phonepeLink: orderData.phonepeLink,
        paytmLink: orderData.paytmLink,
        bhimLink: orderData.bhimLink,
        payeeName: orderData.payeeName || paymentConfig.paytmMerchantName || "SRC JDCOEM",
        upiId: orderData.upiId || paymentConfig.paytmUpiId || "paytm.s3tuv70@pty",
        expiresAt: orderData.expiresAt,
      });
    } catch (err: any) {
      console.error("Payment QR regeneration error:", err);
      alert(err?.message || "Failed to refresh payment QR code. Please check your connection.");
    } finally {
      setIsRegeneratingQR(false);
    }
  };

  const handleVerifyPaytmPayment = async () => {
    if (!paytmCheckoutData) return;

    const cleanedUtr = paytmUtr.trim();
    if (!cleanedUtr) {
      alert("Please enter the 12-digit UPI Reference (UTR) Number from your Google Pay, PhonePe, or Paytm receipt.");
      return;
    }

    if (!/^\d{12}$/.test(cleanedUtr)) {
      alert(`Invalid UTR: "${cleanedUtr}". All Indian UPI payment receipts provide an exact 12-digit numeric reference (e.g. 425512345678).`);
      return;
    }

    setIsVerifyingPaytm(true);
    autoDetectCompletedRef.current = true;
    try {
      const { auth: fbAuth } = await import("@/lib/firebase/config");
      const idToken = fbAuth?.currentUser ? await fbAuth.currentUser.getIdToken().catch(() => "") : "";
      const verifyRes = await fetch("/api/paytm/verify-transaction", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          orderId: paytmCheckoutData.orderId,
          txnId: cleanedUtr,
          amount: paytmCheckoutData.amount,
          registrationId: pendingRegistrationDraftRef.current?.regId,
        }),
      });

      const verifyData = await verifyRes.json();
      if (verifyData.verified) {
        autoDetectCompletedRef.current = true;
        const targetPaymentStatus = (verifyData.paymentStatus as "PAID" | "PENDING") || "PENDING";
        const targetRegId = pendingRegistrationDraftRef.current?.regId;

        // Bridge manual UTR to checkout session so late-arriving webhook signals can instantly link
        try {
          const { db } = await import("@/lib/firebase/config");
          const { doc, setDoc } = await import("firebase/firestore");
          if (db && paytmCheckoutData?.orderId) {
            await setDoc(doc(db, "active_checkout_sessions", paytmCheckoutData.orderId), {
              submittedUtr: cleanedUtr,
              registrationId: targetRegId || null,
              status: targetPaymentStatus === "PAID" ? "COMPLETED" : "WAITING",
            }, { merge: true });
          }
        } catch (e) {
          console.warn("Notice: could not record submittedUtr on checkout session:", e);
        }

        await completeRegistration({
          paymentStatus: targetPaymentStatus,
          paymentId: verifyData.paymentId || cleanedUtr,
          orderId: paytmCheckoutData.orderId,
          amountPaid: paytmCheckoutData.amount || totalPayableAmount,
          isManualUtr: true,
          submittedUtr: cleanedUtr,
        });
        if (targetPaymentStatus === "PENDING" && /^\d{12}$/.test(cleanedUtr)) {
          fetch("/api/upi/reconcile", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
            },
            body: JSON.stringify({
              targetUtr: cleanedUtr,
              ...(targetRegId ? { targetRegistrationId: targetRegId } : {}),
            }),
          }).catch(() => {});
        }
        setPaytmCheckoutData(null);
      } else {
        autoDetectCompletedRef.current = false;
        alert(verifyData.error || "Payment verification failed. Please check your transaction details.");
      }
    } catch (err: any) {
      autoDetectCompletedRef.current = false;
      console.error("Payment verification error:", err);
      alert("Error verifying payment. Please ensure your transaction completed successfully.");
    } finally {
      setIsVerifyingPaytm(false);
    }
  };

  // Hands-Free Auto-Detection: Listen for incoming SRC PayHook webhook payment confirmation
  useEffect(() => {
    if (!paytmCheckoutData?.orderId || isPaymentInstructionsOpen) {
      setIsAutoDetectingPayment(false);
      return;
    }

    setIsAutoDetectingPayment(true);
    autoDetectCompletedRef.current = false;
    const currentOrderId = paytmCheckoutData.orderId;
    const currentAmount = paytmCheckoutData.amount;

    const handleAutoSuccess = async (completedUtr: string) => {
      if (autoDetectCompletedRef.current) return;
      autoDetectCompletedRef.current = true;
      setIsAutoDetectingPayment(false);

      const typedUtr = paytmUtr.trim();
      const userEnteredManualUtr = /^\d{12}$/.test(typedUtr);

      await completeRegistration({
        paymentStatus: "PAID",
        paymentId: completedUtr || (userEnteredManualUtr ? typedUtr : `UPI-AUTO-${Date.now().toString().slice(-8)}`),
        orderId: currentOrderId,
        amountPaid: currentAmount,
        ...(userEnteredManualUtr ? { isManualUtr: true, submittedUtr: typedUtr } : {}),
      });
      setPaytmCheckoutData(null);
    };

    let unsubscribeSnapshot: (() => void) | null = null;
    (async () => {
      try {
        const { db } = await import("@/lib/firebase/config");
        const { doc, onSnapshot } = await import("firebase/firestore");
        if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
          unsubscribeSnapshot = onSnapshot(doc(db, "active_checkout_sessions", currentOrderId), (docSnap) => {
            if (docSnap.exists()) {
              const data = docSnap.data();
              if ((data?.status === "PAID" || data?.status === "COMPLETED") && !autoDetectCompletedRef.current) {
                handleAutoSuccess(data.utr || "");
              }
            }
          });
        }
      } catch (err) {
        console.warn("Real-time checkout session snapshot error:", err);
      }
    })();

    // Polling fallback every 6 seconds to /api/upi/check-status (max 40 attempts, snapshot is primary)
    let fallbackPollCount = 0;
    const pollInterval = setInterval(async () => {
      fallbackPollCount++;
      if (fallbackPollCount > 40 || autoDetectCompletedRef.current) {
        clearInterval(pollInterval);
        return;
      }

      try {
        const res = await fetch(`/api/upi/check-status?orderId=${encodeURIComponent(currentOrderId)}`);
        if (res.ok) {
          const data = await res.json();
          if ((data?.status === "PAID" || data?.status === "COMPLETED") && !autoDetectCompletedRef.current) {
            clearInterval(pollInterval);
            handleAutoSuccess(data.utr || "");
          }
        }
      } catch (e) {
        // Silent polling error catch
      }
    }, 6000);

    return () => {
      if (unsubscribeSnapshot) unsubscribeSnapshot();
      clearInterval(pollInterval);
    };
  }, [paytmCheckoutData?.orderId, isPaymentInstructionsOpen]);

  // Real-Time Pass Auto-Approval Listener:
  // When a student is viewing their pass on STEP_PASS with paymentStatus === "PENDING"
  // (e.g. when PayHook app was offline and student submitted manual UTR),
  // automatically flip the pass to PAID the moment the webhook delivers the delayed notification!
  useEffect(() => {
    if (currentStep !== STEP_PASS || !generatedTicket || generatedTicket.paymentStatus === "PAID") {
      return;
    }

    const regId = generatedTicket.registrationId || generatedTicket.id;
    const orderId = generatedTicket.orderId;

    let unsubReg: (() => void) | null = null;
    let unsubSess: (() => void) | null = null;
    let pollInterval: any = null;

    (async () => {
      try {
        const { db } = await import("@/lib/firebase/config");
        const { doc, onSnapshot, updateDoc } = await import("firebase/firestore");

        // 1. Real-time listener on the registration document
        if (db && regId) {
          unsubReg = onSnapshot(doc(db, "registrations", regId), (snap) => {
            if (snap.exists()) {
              const data = snap.data();
              if (data?.paymentStatus === "PAID" && generatedTicket.paymentStatus !== "PAID") {
                setGeneratedTicket((prev) => prev ? {
                  ...prev,
                  paymentStatus: "PAID",
                  paymentId: data.paymentId || prev.paymentId,
                } : null);
                try {
                  confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
                } catch {}
              }
            }
          });
        }

        // 2. Real-time listener on active_checkout_sessions
        if (db && orderId) {
          unsubSess = onSnapshot(doc(db, "active_checkout_sessions", orderId), async (snap) => {
            if (snap.exists()) {
              const sData = snap.data();
              if (sData?.status === "COMPLETED") {
                const completedAmt = Number(sData.amount || sData.receivedAmount || generatedTicket?.amountPaid || 0);
                const isIncomingSynth = String(sData.utr || "").startsWith("AUTO-PTM-");

                setGeneratedTicket((prev) => {
                  if (!prev) return null;
                  const prevUtr = String(prev.paymentId || "").trim();
                  const hasValidPrevUtr = /^\d{12}$/.test(prevUtr);
                  const finalUtr = (isIncomingSynth && hasValidPrevUtr) ? prevUtr : (sData.utr || prevUtr);
                  return {
                    ...prev,
                    paymentStatus: "PAID",
                    paymentId: finalUtr,
                    amountPaid: completedAmt > 0 ? completedAmt : prev.amountPaid,
                  };
                });

                // Update localStorage
                try {
                  const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
                  const updated = local.map((r: any) => {
                    if (r.id === regId || r.registrationId === regId) {
                      const rUtr = String(r.paymentId || "").trim();
                      const hasValidRUtr = /^\d{12}$/.test(rUtr);
                      const finalUtr = (isIncomingSynth && hasValidRUtr) ? rUtr : (sData.utr || rUtr);
                      return { 
                        ...r, 
                        paymentStatus: "PAID", 
                        status: "CONFIRMED", 
                        paymentId: finalUtr,
                        amountPaid: completedAmt > 0 ? completedAmt : r.amountPaid,
                      };
                    }
                    return r;
                  });
                  localStorage.setItem("src_local_registrations", JSON.stringify(updated));
                  window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
                } catch {}

                // Confirm via server-authoritative confirm-pass endpoint (never mutate PAID directly from client)
                try {
                  if (regId) {
                    const { auth: fbAuth } = await import("@/lib/firebase/config");
                    const idToken = fbAuth?.currentUser ? await fbAuth.currentUser.getIdToken().catch(() => "") : "";
                    const confirmRes = await fetch("/api/upi/confirm-pass", {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
                      },
                      body: JSON.stringify({
                        registrationId: regId,
                        orderId,
                        utr: sData.utr,
                      }),
                    });
                    if (confirmRes.ok) {
                      const confirmJson = await confirmRes.json().catch(() => ({}));
                      if (confirmJson.confirmed && confirmJson.paymentId) {
                        setGeneratedTicket((prev) => prev ? {
                          ...prev,
                          paymentStatus: "PAID",
                          paymentId: confirmJson.paymentId,
                          amountPaid: confirmJson.amount || prev.amountPaid,
                        } : null);
                      }
                    }
                  }
                } catch {}

                try {
                  confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
                } catch {}
              }
            }
          });
        }

        // 3. Fallback polling via check-status API every 7 seconds
        let pollCount = 0;
        pollInterval = setInterval(async () => {
          pollCount++;
          if (pollCount > 25) {
            clearInterval(pollInterval);
            return;
          }
          if (orderId) {
            try {
              const res = await fetch(`/api/upi/check-status?orderId=${encodeURIComponent(orderId)}`);
              if (res.ok) {
                const data = await res.json();
                if (data.status === "PAID") {
                  clearInterval(pollInterval);
                  const isIncomingSynth = String(data.utr || "").startsWith("AUTO-PTM-");
                  setGeneratedTicket((prev) => {
                    if (!prev) return null;
                    const prevUtr = String(prev.paymentId || "").trim();
                    const hasValidPrevUtr = /^\d{12}$/.test(prevUtr);
                    const finalUtr = (isIncomingSynth && hasValidPrevUtr) ? prevUtr : (data.utr || prevUtr);
                    return {
                      ...prev,
                      paymentStatus: "PAID",
                      paymentId: finalUtr,
                    };
                  });
                  try {
                    confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
                  } catch {}
                }
              }
            } catch {}
          }
        }, 3500);
      } catch (e) {
        console.warn("Notice: pass view listener init error:", e);
      }
    })();

    return () => {
      if (unsubReg) unsubReg();
      if (unsubSess) unsubSess();
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [currentStep, generatedTicket?.paymentStatus, generatedTicket?.orderId, generatedTicket?.registrationId]);

  const handleConfirmRegistration = async () => {
    if (isSubmitting) return;
    let latestCount = activeRegCount;
    if (typeof event.maxRegistrations === "number" && event.maxRegistrations > 0) {
      latestCount = await getEventActiveRegistrationCount(event.id, event.slug);
      setActiveRegCount(latestCount);
    }
    const effectiveStatus = getEventEffectiveStatus(event, latestCount);
    const isCompleted = effectiveStatus === "Completed";
    const isDeadlinePassed = isRegistrationDeadlinePassed(event);
    const isAllowedToRegister = effectiveStatus === "Registration Open" || effectiveStatus === "Dates Coming Soon (Open)";
    if (isCompleted || isDeadlinePassed || !isAllowedToRegister) {
      if (effectiveStatus === "Registration Closed") {
        alert("Registrations for this event have been closed by the event organizers.");
      } else if (effectiveStatus === "Coming Soon") {
        alert("This event is coming soon. Registrations have not opened yet.");
      } else if (effectiveStatus === "Upcoming") {
        alert("Registrations for this event have not opened yet. Please check back soon!");
      } else if (isDeadlinePassed) {
        alert(`The registration deadline for this event has passed (${event.registrationDeadline || "Closed"}).`);
      } else {
        alert(`Registrations are closed for this event (${effectiveStatus}). Registration cannot happen.`);
      }
      return;
    }
    setIsSubmitting(true);

    if (isJdcoemStudent) {
      const val = validateStudentBtId(formData.btId || user?.btId, formData.department || user?.department);
      if (val.isFlagged && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("src_show_flagged_bt_id_notification"));
      }
    }

    // Safeguard duplicate check before processing registration
    try {
      const dup = await checkExistingStudentRegistration(
        event.id,
        event.slug,
        formData.email || user?.email,
        formData.btId || user?.btId,
        event.name
      );
      if (dup) {
        setExistingRegistration(dup);
        setIsSubmitting(false);
        alert(`You are already registered for this event (Registration ID: ${dup.id}). Duplicate registrations are not allowed.`);
        return;
      }
    } catch (e) {
      console.warn("Duplicate safeguard check notice", e);
    }

    // 1. Free Event Direct Flow
    if (totalPayableAmount === 0) {
      await completeRegistration({
        paymentStatus: "FREE",
        amountPaid: 0,
      });
      return;
    }

    // 2. Paid Event Flow
    const paidSlugPrefix = (event.slug.slice(0, 3) || "SRC").toUpperCase();
    const draftEntropy = Math.random().toString(36).substring(2, 8).toUpperCase();
    const draftTkEntropy = Math.random().toString(36).substring(2, 6).toUpperCase();
    const draftRegId = `SRC-${paidSlugPrefix}-26-${draftEntropy}`;
    const draftTkCode = `${paidSlugPrefix}26-TK-${draftTkEntropy}`;
    const draftPayload = buildRegistrationPayload(draftRegId, draftTkCode, {
      paymentStatus: "PENDING",
      amountPaid: totalPayableAmount,
    });
    pendingRegistrationDraftRef.current = { regId: draftRegId, tkCode: draftTkCode, payload: draftPayload };

    // Helper to enter/re-enter pre-QR 3-slot queue and initiate QR once admitted
    const enterCheckoutQueueOrInitiate = async (queueTicketId?: string) => {
      const targetDraft = pendingRegistrationDraftRef.current;
      const orderRes = await fetch("/api/paytm/initiate-transaction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: totalPayableAmount,
          eventId: event.id,
          eventName: event.name,
          participantName: formData.fullName,
          email: formData.email,
          phone: formData.phone,
          btId: formData.btId,
          teamType: formData.teamType,
          teamSize: formData.teamType === "Team" ? teamMembers.length : 1,
          tenureId: resolveEventTenure(event, getStoredTenures()).id,
          upiId: paymentConfig.paytmUpiId,
          payeeName: paymentConfig.paytmMerchantName,
          paytmMid: paymentConfig.paytmMid,
          registrationId: targetDraft?.regId || draftRegId,
          registrationData: targetDraft?.payload || draftPayload,
          queueTicketId,
        }),
      });

      if (orderRes.status === 429) {
        // Server queue full: enter waiting queue before showing QR
        const qRes = await fetch("/api/paytm/queue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "enter",
            ticketId: queueTicketId || activeQueueTicketIdRef.current || undefined,
            eventId: event.id,
            email: formData.email,
            btId: formData.btId,
          }),
        });
        const qJson = await qRes.json().catch(() => ({}));
        if (qJson.status === "QUEUED") {
          activeQueueTicketIdRef.current = qJson.ticketId;
          setCheckoutQueueState({
            ticketId: qJson.ticketId,
            position: Number(qJson.position || 1),
            queueLength: Number(qJson.queueLength || 1),
            activeSlotsUsed: Number(qJson.activeSlotsUsed || 3),
            maxSlots: Number(qJson.maxSlots || 3),
            estimatedWaitSeconds: Number(qJson.estimatedWaitSeconds || 45),
          });
          setIsSubmitting(false);
          return;
        }
      }

      if (!orderRes.ok) {
        const errJson = await orderRes.json().catch(() => ({}));
        if (orderRes.status === 409) {
          try {
            const dup = await checkExistingStudentRegistration(
              event.id,
              event.slug,
              formData.email || user?.email,
              formData.btId || user?.btId,
              event.name
            );
            if (dup) setExistingRegistration(dup);
          } catch {}
        }
        throw new Error(errJson.error || "Failed to initialize Paytm payment gateway.");
      }

      const orderData = await orderRes.json();
      if (!orderData.success) {
        throw new Error(orderData.error || "Failed to generate payment payload.");
      }

      const actualPayableAmount = Number(orderData.amount || totalPayableAmount);
      if (pendingRegistrationDraftRef.current?.payload) {
        pendingRegistrationDraftRef.current.payload.amountPaid = actualPayableAmount;
        pendingRegistrationDraftRef.current.payload.orderId = orderData.orderId;
      }

      setCheckoutQueueState(null);
      setShowManualUtr(false);
      setPaytmUtr("");
      autoDetectCompletedRef.current = false;
      setPaytmCheckoutData({
        orderId: orderData.orderId,
        amount: actualPayableAmount,
        baseAmount: orderData.baseAmount || orderData.amount,
        microPaisaOffset: orderData.microPaisaOffset || 0,
        formattedAmount: orderData.formattedAmount,
        upiLink: orderData.upiLink,
        gpayLink: orderData.gpayLink,
        phonepeLink: orderData.phonepeLink,
        paytmLink: orderData.paytmLink,
        bhimLink: orderData.bhimLink,
        payeeName: orderData.payeeName || paymentConfig.paytmMerchantName || "SRC JDCOEM",
        upiId: orderData.upiId || paymentConfig.paytmUpiId || "paytm.s3tuv70@pty",
        expiresAt: orderData.expiresAt,
      });
      setIsPaymentInstructionsOpen(true);
      setIsSubmitting(false);
    };

    // 2. Alternate Payment Gateway: Paytm for Business Dynamic UPI (with pre-QR 3-slot queue)
    if (paymentConfig.gateway === "paytm_business") {
      try {
        const queueRes = await fetch("/api/paytm/queue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "enter",
            eventId: event.id,
            email: formData.email,
            btId: formData.btId,
          }),
        });
        const queueData = await queueRes.json().catch(() => ({}));
        if (queueRes.ok && queueData.status === "QUEUED") {
          activeQueueTicketIdRef.current = queueData.ticketId;
          setCheckoutQueueState({
            ticketId: queueData.ticketId,
            position: Number(queueData.position || 1),
            queueLength: Number(queueData.queueLength || 1),
            activeSlotsUsed: Number(queueData.activeSlotsUsed || 3),
            maxSlots: Number(queueData.maxSlots || 3),
            estimatedWaitSeconds: Number(queueData.estimatedWaitSeconds || 45),
          });
          setIsSubmitting(false);
          return;
        }

        await enterCheckoutQueueOrInitiate(queueData?.ticketId);
      } catch (err: any) {
        console.error("Paytm transaction error:", err);
        alert(err?.message || "Failed to initiate Paytm payment. Please try again.");
        setIsSubmitting(false);
      }
      return;
    }

    // 2.5. Instamojo Payment Gateway Flow (UPI, Cards, Netbanking, QR)
    if (paymentConfig.gateway === "instamojo") {
      try {
        const orderRes = await fetch("/api/instamojo/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: totalPayableAmount,
            eventId: event.id,
            eventName: event.name,
            eventSlug: event.slug,
            parentEventId: event.parentEventId,
            parentEventName: event.parentEventName,
            subEventBadge: event.subEventBadge,
            tenureId: event.tenureId,
            participantName: formData.fullName,
            email: formData.email,
            phone: formData.phone,
            btId: formData.btId,
            registrationId: draftRegId,
            registrationDraft: draftPayload,
          }),
        });

        if (!orderRes.ok) {
          const errData = await orderRes.json().catch(() => ({}));
          throw new Error(errData.error || "Failed to initialize Instamojo checkout order.");
        }

        const orderData = await orderRes.json();
        if (!orderData.success || !orderData.longUrl) {
          throw new Error(orderData.error || "Could not retrieve Instamojo payment link.");
        }

        // Active polling on verify-order so if user returns after paying, it auto-detects
        let isPolledAndCompleted = false;
        const pollInterval = setInterval(async () => {
          if (isPolledAndCompleted) return;
          try {
            const verifyCheck = await fetch("/api/instamojo/verify-order", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId: orderData.orderId }),
            });
            const vData = await verifyCheck.json();
            if (vData.isPaid) {
              isPolledAndCompleted = true;
              clearInterval(pollInterval);

              const confirmedReg = vData.registration;
              const finalRegId = confirmedReg?.id || draftRegId;
              const finalTkCode = confirmedReg?.ticketCode || draftTkCode;

              setGeneratedTicket({
                id: finalRegId,
                registrationId: finalRegId,
                ticketCode: finalTkCode,
                participantName: confirmedReg?.participantName || formData.fullName,
                department: confirmedReg?.department || formData.department,
                year: confirmedReg?.year || formData.year,
                teamType: confirmedReg?.teamType || formData.teamType,
                teamName: confirmedReg?.teamName || formData.teamName,
                teamMembers: confirmedReg?.teamMembers || teamMembers,
                paymentStatus: "PAID",
                paymentId: vData.payment?.paymentId || confirmedReg?.paymentId || `IM_${orderData.orderId}`,
                orderId: orderData.orderId,
              });
              setIsSubmitting(false);
              setHasJoinedWhatsApp(false);
              setCurrentStep(STEP_PASS);
              try {
                confetti({
                  particleCount: 100,
                  spread: 70,
                  origin: { y: 0.6 },
                  colors: ["#E78023", "#17458F", "#FFFFFF", "#3D406B"],
                });
              } catch {}
            }
          } catch (e) {}
        }, 2500);

        setTimeout(() => clearInterval(pollInterval), 300000);

        // Redirect directly to Instamojo checkout
        window.location.href = orderData.longUrl;
      } catch (err: any) {
        console.error("Instamojo transaction error:", err);
        alert(err?.message || "Failed to initialize Instamojo payment. Please try again.");
        setIsSubmitting(false);
      }
      return;
    }

    // 3. Cashfree Payment Gateway Flow (Instant Auto-Checkout Modal)
    try {
      const orderRes = await fetch("/api/cashfree/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: totalPayableAmount,
          eventId: event.id,
          eventName: event.name,
          eventSlug: event.slug,
          parentEventId: event.parentEventId,
          parentEventName: event.parentEventName,
          subEventBadge: event.subEventBadge,
          tenureId: event.tenureId,
          participantName: formData.fullName,
          email: formData.email,
          phone: formData.phone,
          btId: formData.btId,
          registrationId: draftRegId,
          registrationDraft: draftPayload,
        }),
      });

      if (!orderRes.ok) {
        const errData = await orderRes.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to initialize Cashfree checkout order.");
      }

      const orderData = await orderRes.json();
      if (!orderData.success || !orderData.paymentSessionId) {
        throw new Error(orderData.error || "Could not retrieve Cashfree payment session.");
      }

      // Initialize Cashfree checkout SDK
      const CashfreeSDK = await loadCashfreeSDK();
      const cashfreeInstance = CashfreeSDK({
        mode: orderData.environment === "PROD" ? "production" : "sandbox",
      });

      // Set up active polling so even if modal closes or user pays via UPI app, it auto-detects
      let isPolledAndCompleted = false;
      const pollInterval = setInterval(async () => {
        if (isPolledAndCompleted) return;
        try {
          const verifyCheck = await fetch("/api/cashfree/verify-order", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId: orderData.orderId }),
          });
          const vData = await verifyCheck.json();
          if (vData.isPaid) {
            isPolledAndCompleted = true;
            clearInterval(pollInterval);

            const confirmedReg = vData.registration;
            const finalRegId = confirmedReg?.id || draftRegId;
            const finalTkCode = confirmedReg?.ticketCode || draftTkCode;

            setGeneratedTicket({
              id: finalRegId,
              registrationId: finalRegId,
              ticketCode: finalTkCode,
              participantName: confirmedReg?.participantName || formData.fullName,
              department: confirmedReg?.department || formData.department,
              year: confirmedReg?.year || formData.year,
              teamType: confirmedReg?.teamType || formData.teamType,
              teamName: confirmedReg?.teamName || formData.teamName,
              teamMembers: confirmedReg?.teamMembers || teamMembers,
              paymentStatus: "PAID",
              paymentId: vData.payment?.utr || confirmedReg?.paymentId || `CF_${orderData.orderId}`,
              orderId: orderData.orderId,
            });
            setIsSubmitting(false);
            setHasJoinedWhatsApp(false);
            setCurrentStep(STEP_PASS);
            try {
              confetti({
                particleCount: 100,
                spread: 70,
                origin: { y: 0.6 },
                colors: ["#E78023", "#17458F", "#FFFFFF", "#3D406B"],
              });
            } catch {}
          }
        } catch (e) {
          // Ignore polling errors
        }
      }, 2500);

      // Auto-clear polling after 5 minutes
      setTimeout(() => clearInterval(pollInterval), 300000);

      setIsSubmitting(false);

      // Open official Cashfree checkout dropin modal
      const checkoutResult = await cashfreeInstance.checkout({
        paymentSessionId: orderData.paymentSessionId,
        redirectTarget: "_modal",
      });

      // Handle Cashfree Web SDK v3 terminal states
      if (checkoutResult?.error) {
        // Modal dismissed or network error - allow user to retry without resetting form
        console.warn("Cashfree checkout modal dismissed:", checkoutResult.error);
        setIsSubmitting(false);
      } else if (checkoutResult?.redirect) {
        // Navigating away to 3DS / return_url
        return;
      }

      // Check verification immediately after modal payment submission
      const triggerFinalVerification = async () => {
        if (isPolledAndCompleted) return;
        try {
          const finalCheck = await fetch("/api/cashfree/verify-order", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId: orderData.orderId }),
          });
          const fData = await finalCheck.json();
          if (fData.isPaid) {
            isPolledAndCompleted = true;
            clearInterval(pollInterval);

            const confirmedReg = fData.registration;
            const finalRegId = confirmedReg?.id || draftRegId;
            const finalTkCode = confirmedReg?.ticketCode || draftTkCode;

            setGeneratedTicket({
              id: finalRegId,
              registrationId: finalRegId,
              ticketCode: finalTkCode,
              participantName: confirmedReg?.participantName || formData.fullName,
              department: confirmedReg?.department || formData.department,
              year: confirmedReg?.year || formData.year,
              teamType: confirmedReg?.teamType || formData.teamType,
              teamName: confirmedReg?.teamName || formData.teamName,
              teamMembers: confirmedReg?.teamMembers || teamMembers,
              paymentStatus: "PAID",
              paymentId: fData.payment?.utr || confirmedReg?.paymentId || `CF_${orderData.orderId}`,
              orderId: orderData.orderId,
            });
            setIsSubmitting(false);
            setHasJoinedWhatsApp(false);
            setCurrentStep(STEP_PASS);
            try {
              confetti({
                particleCount: 100,
                spread: 70,
                origin: { y: 0.6 },
                colors: ["#E78023", "#17458F", "#FFFFFF", "#3D406B"],
              });
            } catch {}
          }
        } catch (e) {
          console.warn("Post-modal verification notice:", e);
        }
      };

      // If user submitted payment in modal, verify immediately, and also re-check after brief delay
      if (checkoutResult?.paymentDetails) {
        await triggerFinalVerification();
      }
      setTimeout(triggerFinalVerification, 1500);

      return;
    } catch (cfErr: any) {
      console.error("Cashfree checkout error:", cfErr);
      alert(cfErr.message || "Failed to launch Cashfree checkout. Please try again or contact support.");
      setIsSubmitting(false);
      return;
    }
  };


  if (event.status === "Coming Soon") {
    return (
      <div className="max-w-xl mx-auto p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-5 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-amber-50 flex items-center justify-center mx-auto text-amber-600">
          <Sparkles className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <Badge variant="warning" size="md">Coming Soon • Registrations Not Open</Badge>
          <h3 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed font-medium">
            Dates, schedules, and registrations for this event are coming soon. Please stay tuned and follow official announcements on this portal!
          </p>
        </div>
        <div className="pt-2">
          <Link
            href={`/events/${event.slug}`}
            className="inline-flex px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#123670] transition-all shadow-sm"
          >
            &larr; View Event Details
          </Link>
        </div>
      </div>
    );
  }

  if (event.status === "Upcoming") {
    return (
      <div className="max-w-xl mx-auto p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-5 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-amber-50 flex items-center justify-center mx-auto text-amber-600">
          <Clock className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <Badge variant="warning" size="md">Registrations Yet to Start • Event Upcoming</Badge>
          <h3 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed font-medium">
            Official registrations for this event have not opened yet. {event.registrationStartDate ? `Registrations are scheduled to open on ${event.registrationStartDate}. ` : ""}Please stay tuned!
          </p>
        </div>
        <div className="pt-2">
          <Link
            href={`/events/${event.slug}`}
            className="inline-flex px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#123670] transition-all shadow-sm"
          >
            &larr; View Event Details
          </Link>
        </div>
      </div>
    );
  }

  const isWizardCompleted = getEventEffectiveStatus(event) === "Completed";
  if (isWizardCompleted) {
    return (
      <div className="max-w-xl mx-auto p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-5 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto text-slate-500">
          <CheckCircle2 className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <Badge variant="slate" size="md">Registration Closed • Event Completed</Badge>
          <h3 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed font-medium">
            This event has officially concluded and is marked as <strong>Completed</strong>. Registration is closed and cannot be submitted.
          </p>
        </div>
        <div className="pt-2">
          <Link
            href="/events"
            className="inline-flex px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#123670] transition-all shadow-sm"
          >
            &larr; Explore Available Events
          </Link>
        </div>
      </div>
    );
  }

  const isWizardRegistrationClosed = getEventEffectiveStatus(event, activeRegCount) === "Registration Closed";
  if (isWizardRegistrationClosed) {
    return (
      <div className="max-w-xl mx-auto p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-5 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto text-slate-500">
          <AlertCircle className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <Badge variant="slate" size="md">Registration Closed • Entries Closed by Organizer</Badge>
          <h3 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed font-medium">
            Official registrations for this event have been closed by the event organizers. New registrations cannot be submitted.
          </p>
        </div>
        <div className="pt-2">
          <Link
            href="/events"
            className="inline-flex px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#123670] transition-all shadow-sm"
          >
            &larr; Explore Available Events
          </Link>
        </div>
      </div>
    );
  }

  const isWizardDeadlinePassed = isRegistrationDeadlinePassed(event);
  if (isWizardDeadlinePassed) {
    return (
      <div className="max-w-xl mx-auto p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-5 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto text-slate-500">
          <AlertCircle className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <Badge variant="slate" size="md">Registration Closed • Deadline Passed</Badge>
          <h3 className="font-heading font-extrabold text-2xl text-[#0F172A] uppercase">
            {event.name}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed font-medium">
            The registration deadline for this event was <strong>{event.registrationDeadline}{event.registrationCloseTime ? ` at ${formatCloseTimeTo12h(event.registrationCloseTime)}` : ""}</strong>. Registrations are officially closed.
          </p>
        </div>
        <div className="pt-2">
          <Link
            href="/events"
            className="inline-flex px-6 py-3 rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#123670] transition-all shadow-sm"
          >
            &larr; Explore Available Events
          </Link>
        </div>
      </div>
    );
  }

  const steps = [
    { number: STEP_DETAILS, title: "01 DETAILS", shortTitle: "01 INFO" },
    ...(!skipParticipationStep
      ? [{ number: STEP_PARTICIPATION, title: isTeamOnly ? "02 SQUAD" : "02 PARTICIPATION", shortTitle: "02 SQUAD" }]
      : []),
    ...(hasCustomQuestions
      ? [
          {
            number: STEP_QUESTIONS,
            title: `${STEP_QUESTIONS < 10 ? `0${STEP_QUESTIONS}` : STEP_QUESTIONS} QUESTIONS`,
            shortTitle: `${STEP_QUESTIONS < 10 ? `0${STEP_QUESTIONS}` : STEP_QUESTIONS} FORM`,
          },
        ]
      : []),
    {
      number: STEP_REVIEW,
      title: `${STEP_REVIEW < 10 ? `0${STEP_REVIEW}` : STEP_REVIEW} REVIEW`,
      shortTitle: `${STEP_REVIEW < 10 ? `0${STEP_REVIEW}` : STEP_REVIEW} REVIEW`,
    },
    {
      number: STEP_PASS,
      title: `${STEP_PASS < 10 ? `0${STEP_PASS}` : STEP_PASS} PASS`,
      shortTitle: `${STEP_PASS < 10 ? `0${STEP_PASS}` : STEP_PASS} PASS`,
    },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-10 font-sans">
      
      {/* Progress Stepper Bar */}
      <div className={`grid ${
        steps.length === 5 
          ? "grid-cols-5" 
          : steps.length === 4 
          ? "grid-cols-4" 
          : "grid-cols-3"
      } gap-1.5 sm:gap-4`}>
        {steps.map((step) => {
          const isActive = currentStep === step.number;
          const isCompleted = currentStep > step.number;

          return (
            <div
              key={step.number}
              className={`relative p-2.5 sm:p-4 rounded-2xl border transition-all ${
                isActive
                  ? "bg-[#17458F] border-[#E78023] text-white shadow-md"
                  : isCompleted
                  ? "bg-white border-slate-200 text-slate-800"
                  : "bg-slate-100 border-slate-200 text-slate-400 opacity-60"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[9px] sm:text-xs font-bold uppercase tracking-tight sm:tracking-wider font-heading truncate">
                  <span className="sm:hidden">{step.shortTitle}</span>
                  <span className="hidden sm:inline">{step.title}</span>
                </span>
                {isCompleted && (
                  <div className="h-3.5 w-3.5 sm:h-4 sm:w-4 rounded-full bg-[#E78023] text-white flex items-center justify-center shrink-0">
                    <Check className="w-2 sm:w-2.5 h-2 sm:h-2.5 stroke-[3]" />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* STEP 1: PARTICIPANT DETAILS (LOADED DIRECTLY FROM PROFILE) */}
      {currentStep === 1 && (
        <div 
          ref={stepContainerRef}
          id="registration-step-card"
          className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 space-y-8 shadow-sm scroll-mt-20"
        >
          <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-[#E78023]">
                Step 01 of {totalSteps < 10 ? `0${totalSteps}` : totalSteps}
              </span>
              <h3 className="font-heading font-extrabold text-2xl text-[#17458F] uppercase mt-1">
                PRIMARY PARTICIPANT INFORMATION
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Accredited automatically from your verified student profile.
              </p>
            </div>

            {user && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold uppercase tracking-wider">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Verified Profile</span>
              </span>
            )}
          </div>

          {!user ? (
            /* Unauthenticated Prompt */
            <div className="p-8 rounded-3xl bg-amber-50/70 border border-amber-200 text-center space-y-4 max-w-lg mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-[#17458F] text-white flex items-center justify-center mx-auto shadow-md">
                <UserCheck className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h4 className="font-heading font-extrabold text-lg text-[#0F172A]">
                  {isJdcoemOnly ? "JDCOEM Student Sign-In Required" : "Student Sign-In Required"}
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed font-medium">
                  {isJdcoemOnly
                    ? "This event is exclusively reserved for JDCOEM students. Please sign in with your official @jdcoem.ac.in Google account to verify your student credentials."
                    : "Primary participation details are verified directly from your student Google profile. Please sign in to continue your event accreditation."}
                </p>
              </div>
              <Button
                onClick={openAuthModal}
                variant="primary"
                size="md"
                className="gap-2 mx-auto cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign In with College Account</span>
              </Button>
            </div>
          ) : isJdcoemOnly && isExternal ? (
            /* Ineligible External Student Alert */
            <div className="p-8 sm:p-10 rounded-3xl bg-amber-50/90 border-2 border-amber-300 text-amber-950 space-y-5 max-w-xl mx-auto text-center shadow-md animate-in fade-in">
              <div className="w-14 h-14 rounded-3xl bg-amber-500 text-white flex items-center justify-center mx-auto shadow-lg shadow-amber-500/25">
                <GraduationCap className="w-7 h-7" />
              </div>
              <div className="space-y-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                  Campus Exclusive Listing
                </span>
                <h4 className="font-heading font-extrabold text-2xl text-[#0F172A] tracking-tight">
                  JDCOEM Students Only
                </h4>
                <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed">
                  This listing is strictly reserved for verified students of <strong>JD College of Engineering &amp; Management (JDCOEM)</strong>. 
                  Your signed-in profile is registered as an external delegate from <strong className="text-slate-800">{formData.collegeName || user?.collegeName || "another institution"}</strong>.
                </p>
                <p className="text-xs text-slate-500 font-medium pt-1">
                  Registration for this event is unavailable for non-JDCOEM students. You can explore and register for institutional events that are open to all colleges!
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link
                  href="/events"
                  className="px-5 py-2.5 rounded-xl bg-[#17458F] hover:bg-[#123670] text-white text-xs font-bold uppercase tracking-wider transition-all shadow-xs"
                >
                  Browse Inter-College Events
                </Link>
                <Link
                  href={`/events/${event.slug}`}
                  className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all"
                >
                  Return to Event Details
                </Link>
              </div>
            </div>
          ) : isDeptOrYearIneligible ? (
            /* Ineligible Department or Academic Year Alert */
            <div className="p-8 sm:p-10 rounded-3xl bg-amber-50/90 border-2 border-amber-300 text-amber-950 space-y-5 max-w-xl mx-auto text-center shadow-md animate-in fade-in">
              <div className="w-14 h-14 rounded-3xl bg-amber-500 text-white flex items-center justify-center mx-auto shadow-lg shadow-amber-500/25">
                <GraduationCap className="w-7 h-7" />
              </div>
              <div className="space-y-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                  Eligibility Restriction
                </span>
                <h4 className="font-heading font-extrabold text-2xl text-[#0F172A] tracking-tight">
                  Registration Ineligible for Your Stream
                </h4>

                <div className="p-4 rounded-2xl bg-white/80 border border-amber-200 text-left space-y-2 text-xs">
                  {event.eligibleDepartments && event.eligibleDepartments.length > 0 && event.eligibleDepartments.length < 15 && (
                    <div>
                      <span className="text-[10px] uppercase font-bold text-amber-900 tracking-wider block">Eligible Departments:</span>
                      <span className="font-semibold text-slate-700">{event.eligibleDepartments.join(", ")}</span>
                    </div>
                  )}
                  {event.eligibleYears && event.eligibleYears.length > 0 && event.eligibleYears.length < 4 && (
                    <div>
                      <span className="text-[10px] uppercase font-bold text-amber-900 tracking-wider block">Eligible Academic Years:</span>
                      <span className="font-semibold text-slate-700">{event.eligibleYears.join(", ")}</span>
                    </div>
                  )}
                </div>

                <p className="text-xs text-slate-500 font-medium pt-1">
                  Please explore other events open to your department and academic year!
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link
                  href="/events"
                  className="px-5 py-2.5 rounded-xl bg-[#17458F] hover:bg-[#123670] text-white text-xs font-bold uppercase tracking-wider transition-all shadow-xs"
                >
                  Browse Other Events
                </Link>
                <Link
                  href={`/events/${event.slug}`}
                  className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider transition-all"
                >
                  Return to Event Details
                </Link>
              </div>
            </div>
          ) : (
            /* Verified Student Profile Display */
            <div className="space-y-6">
              
              {/* Duplicate Pass Alert Banner (If already registered) */}
              {existingRegistration && (
                <div className="p-6 sm:p-8 rounded-3xl bg-emerald-50/80 border-2 border-emerald-500/30 text-emerald-950 space-y-4 shadow-sm animate-in fade-in duration-300">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-md">
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-300">
                        Duplicate Entry Prevented
                      </span>
                      <h4 className="font-heading font-extrabold text-xl text-emerald-900">
                        You Are Already Registered for This Event
                      </h4>
                      <p className="text-xs text-emerald-800 font-medium leading-relaxed">
                        A confirmed delegate accreditation pass already exists for your profile for <strong>{event.name}</strong>. Multiple entries by the same student are restricted.
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-white border border-emerald-200 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold block">Registration Pass ID</span>
                      <span className="font-mono font-bold text-[#17458F]">{existingRegistration.id}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold block">Entry Status</span>
                      <span className="font-bold text-emerald-700">{existingRegistration.status}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold block">Participation Format</span>
                      <span className="font-semibold text-slate-800">
                        {(existingRegistration.teamSize && existingRegistration.teamSize > 1) || existingRegistration.teamName ? `Squad: ${existingRegistration.teamName || "Team"}` : "Solo Individual"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <Button
                      onClick={() => {
                        setGeneratedTicket({
                          registrationId: existingRegistration.id,
                          ticketCode: (existingRegistration as any).ticketCode || `${existingRegistration.id}-TK`,
                          paymentStatus: existingRegistration.paymentStatus,
                          paymentId: existingRegistration.paymentId,
                        });
                        setHasJoinedWhatsApp(true);
                        setCurrentStep(STEP_PASS);
                        scrollToStepTop();
                      }}
                      variant="primary"
                      size="md"
                      className="gap-2 cursor-pointer shadow-xs bg-emerald-700 hover:bg-emerald-800 text-white"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>View &amp; Download Your Pass</span>
                    </Button>
                    {!event.isPaid && (!event.feeAmount || event.feeAmount === 0) && existingRegistration.status !== "CANCELLED" && existingRegistration.status !== "CHECKED_IN" && (
                      <button
                        type="button"
                        onClick={() => setIsCancelModalOpen(true)}
                        className="px-4 py-2.5 rounded-xl bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 hover:text-rose-800 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5 text-rose-500" />
                        <span>Cancel Registration</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {!existingRegistration && (
                <>
                  {/* Flagged BT ID Institutional Advisory Banner */}
                  {btValidation.isFlagged && (
                    <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 border-2 border-amber-500 text-slate-900 space-y-3 shadow-md">
                      <div className="flex items-start gap-3">
                        <div className="h-8 w-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
                          <AlertTriangle className="w-5 h-5" />
                        </div>
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-heading font-black text-amber-900 text-xs sm:text-sm tracking-wide uppercase flex items-center gap-1.5">
                              <span>⚠️ College BT ID Flagged for Review</span>
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-900 border border-amber-300">
                              Non-Blocking Notice
                            </span>
                          </div>
                          
                          <p className="text-xs text-slate-800 leading-relaxed font-semibold">
                            {btValidation.reason || "Your College BT ID format does not match the institutional format for your department."}
                          </p>
                          
                          {btValidation.expectedExample && (
                            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/90 border border-amber-300 text-xs font-mono font-bold text-slate-900 shadow-2xs">
                              <span className="text-[11px] uppercase text-amber-800 font-sans font-bold">Standard Format:</span>
                              <span className="text-[#17458F] font-black">{btValidation.expectedExample}</span>
                            </div>
                          )}

                          <p className="text-[11px] text-slate-600 leading-relaxed font-medium pt-0.5">
                            <strong>Note:</strong> You can still proceed with registering for this event. However, to guarantee your certificate generation, attendance confirmation, and leaderboard credits, please update your BT ID in your student profile.
                          </p>

                          <div className="pt-2">
                            <button
                              type="button"
                              onClick={() => openProfileModal()}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-all shadow-xs cursor-pointer active:scale-95"
                            >
                              <span>Fix BT ID in Profile</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Important Non-Proxy Registration Guidance Banner */}
                  <div className="p-4 sm:p-5 rounded-2xl bg-amber-50/80 border border-amber-300 text-amber-950 space-y-2 shadow-2xs">
                    <div className="flex items-start gap-3">
                      <div className="h-7 w-7 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
                        <AlertCircle className="w-4 h-4" />
                      </div>
                      <div className="space-y-1 text-xs">
                        <p className="font-bold text-slate-900 text-xs sm:text-sm">
                          Registering for yourself as <span className="text-[#17458F] font-extrabold">{formData.fullName || user?.displayName}</span> {formData.btId ? `(${formData.btId})` : ""}
                        </p>
                        <p className="text-slate-600 leading-relaxed font-medium">
                          <strong>⚠️ Do not register for a friend through your account.</strong> Every event pass and QR code is permanently locked to the signed-in account holder.
                        </p>
                        <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 font-medium">
                          <span>• <strong>Solo Event:</strong> Your friend must sign in to their own Google account.</span>
                          <span>• <strong>Team Event:</strong> Add teammates in Step 02 Squad by BT ID.</span>
                          <Link
                            href="/how-to-register"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-[#17458F] hover:text-[#E78023] hover:underline inline-flex items-center gap-1"
                          >
                            <span>Read Registration Rules &amp; Guide &rarr;</span>
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    
                    {/* Full Name */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-[#E78023]" />
                        <span>Full Name *</span>
                      </label>
                      <input
                        type="text"
                        disabled
                        readOnly
                        value={formData.fullName}
                        className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-semibold cursor-not-allowed select-none"
                      />
                    </div>

                    {/* Email */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-[#E78023]" />
                        <span>Email Address *</span>
                      </label>
                      <input
                        type="email"
                        disabled
                        readOnly
                        value={formData.email}
                        className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-medium cursor-not-allowed select-none"
                      />
                    </div>

                    {/* INTER-COLLEGE SPECIFIC FIELDS: College & City (NO BT ID) */}
                    {isExternal ? (
                      <>
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-[#17458F]" />
                            <span>College / University Name *</span>
                          </label>
                          <input
                            type="text"
                            disabled
                            readOnly
                            value={formData.collegeName || user?.collegeName || "—"}
                            className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-semibold cursor-not-allowed select-none"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-[#E78023]" />
                            <span>City / Location *</span>
                          </label>
                          <input
                            type="text"
                            disabled
                            readOnly
                            value={formData.city || user?.city || "—"}
                            className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-semibold cursor-not-allowed select-none"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                            <GraduationCap className="w-3.5 h-3.5 text-[#17458F]" />
                            <span>Degree *</span>
                          </label>
                          <input
                            type="text"
                            disabled
                            readOnly
                            value={formData.department || user?.degree || user?.customBranch || "—"}
                            className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-semibold cursor-not-allowed select-none"
                          />
                        </div>
                      </>
                    ) : isFaculty ? (
                      /* FACULTY SPECIFIC FIELDS */
                      <>
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                            <GraduationCap className="w-3.5 h-3.5 text-[#E78023]" />
                            <span>Academic Designation *</span>
                          </label>
                          <input
                            type="text"
                            disabled
                            readOnly
                            value={formData.year || user?.facultyDesignation || "Faculty Member"}
                            className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-medium cursor-not-allowed select-none"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-[#17458F]" />
                            <span>Academic Department *</span>
                          </label>
                          <input
                            type="text"
                            disabled
                            readOnly
                            value={resolveCanonicalDepartmentName(formData.department, departmentsList)}
                            className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-medium cursor-not-allowed select-none"
                          />
                        </div>
                      </>
                    ) : (
                      /* JDCOEM STUDENT SPECIFIC FIELDS (Requires BT ID) */
                      <>
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                            <Hash className="w-3.5 h-3.5 text-[#17458F]" />
                            <span>College BT ID *</span>
                          </label>
                          <input
                            type="text"
                            disabled
                            readOnly
                            value={formData.btId}
                            placeholder="Not set in profile"
                            className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-mono font-bold uppercase cursor-not-allowed select-none"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-[#17458F]" />
                            <span>Department / Branch *</span>
                          </label>
                          <input
                            type="text"
                            disabled
                            readOnly
                            value={resolveCanonicalDepartmentName(formData.department, departmentsList)}
                            className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-medium cursor-not-allowed select-none"
                          />
                        </div>
                      </>
                    )}

                    {/* Academic Year (For Students) */}
                    {!isFaculty && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                          <GraduationCap className="w-3.5 h-3.5 text-[#E78023]" />
                          <span>Academic Year *</span>
                        </label>
                        <input
                          type="text"
                          disabled
                          readOnly
                          value={formData.year || user?.year || "—"}
                          className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-medium cursor-not-allowed select-none"
                        />
                      </div>
                    )}

                    {/* WhatsApp Phone */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-[#E78023]" />
                        <span>WhatsApp Contact Phone *</span>
                      </label>
                      <input
                        type="tel"
                        disabled
                        readOnly
                        value={formData.phone}
                        placeholder="Not set in profile"
                        className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 text-sm font-medium cursor-not-allowed select-none"
                      />
                    </div>

                  </div>

                  <div className="flex flex-col sm:flex-row sm:justify-end pt-4 border-t border-slate-100">
                    <Button
                      onClick={handleProceedToStep2}
                      variant="primary"
                      size="md"
                      className="w-full sm:w-auto justify-center gap-2 cursor-pointer min-h-[44px]"
                    >
                      {skipParticipationStep ? (
                        hasCustomQuestions ? (
                          <>
                            <span className="sm:hidden">Continue to Questions</span>
                            <span className="hidden sm:inline">Continue to Questions</span>
                          </>
                        ) : (
                          <>
                            <span className="sm:hidden">Review Summary</span>
                            <span className="hidden sm:inline">Review Summary</span>
                          </>
                        )
                      ) : (
                        <>
                          <span className="sm:hidden">Continue to {isTeamOnly ? "Squad" : "Participation"}</span>
                          <span className="hidden sm:inline">Continue to {isTeamOnly ? "Squad Roster" : "Participation Format"}</span>
                        </>
                      )}
                      <ArrowRight className="w-4 h-4" />
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 2: PARTICIPATION FORMAT & TEAM ROSTER */}
      {currentStep === STEP_PARTICIPATION && (
        <div 
          ref={stepContainerRef}
          id="registration-step-card"
          className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 space-y-8 shadow-sm scroll-mt-20"
        >
          <div className="border-b border-slate-100 pb-4">
            <span className="text-xs font-bold uppercase tracking-wider text-[#E78023]">
              Step {STEP_PARTICIPATION < 10 ? `0${STEP_PARTICIPATION}` : STEP_PARTICIPATION} of {totalSteps < 10 ? `0${totalSteps}` : totalSteps}
            </span>
            <h3 className="font-heading font-extrabold text-2xl text-[#17458F] uppercase mt-1">
              {isTeamOnly ? (
                <>
                  <span className="sm:hidden">SQUAD ROSTER</span>
                  <span className="hidden sm:inline">TEAM &amp; SQUAD ROSTER</span>
                </>
              ) : (
                <>
                  <span className="sm:hidden">PARTICIPATION</span>
                  <span className="hidden sm:inline">PARTICIPATION FORMAT &amp; TEAM ROSTER</span>
                </>
              )}
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              {isTeamOnly
                ? (isExternal
                    ? "Enter your team name and assemble an inter-collegiate squad with visiting teammates."
                    : "Enter your team name and add verified team members by BT ID.")
                : (isExternal 
                    ? "Configure solo entry or assemble an inter-collegiate squad with other college teammates." 
                    : "Configure solo registration or add verified team members by BT ID.")}
            </p>
          </div>

          <div className="space-y-6">
            
            {/* Format Selector: Rendered ONLY when event accommodates both Individual and Team formats */}
            {event.teamType === "Both" && (
              <div className="space-y-3">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Entry Category
                </label>
                
                <div className="grid grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, teamType: "Individual" })}
                    className={`p-4 rounded-2xl border text-center transition-all cursor-pointer ${
                      formData.teamType === "Individual"
                        ? "bg-[#17458F] border-[#E78023] text-white shadow-sm"
                        : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <User className="w-5 h-5 mx-auto mb-1" />
                    <span className="font-heading font-bold text-xs uppercase tracking-wider block">
                      Individual Entry
                    </span>
                    <span className="text-[11px] opacity-80">Single participant pass</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, teamType: "Team" })}
                    className={`p-4 rounded-2xl border text-center transition-all cursor-pointer ${
                      formData.teamType === "Team"
                        ? "bg-[#17458F] border-[#E78023] text-white shadow-sm"
                        : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <Users className="w-5 h-5 mx-auto mb-1" />
                    <span className="font-heading font-bold text-xs uppercase tracking-wider block">
                      Team Entry
                    </span>
                    <span className="text-[11px] opacity-80">
                      {minTeamSize === maxTeamSize
                        ? `Squad (${maxTeamSize} ${maxTeamSize === 1 ? "Member" : "Members"})`
                        : `Squad (${minTeamSize} - ${maxTeamSize} Members)`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Team Specific Inputs & Squad Roster */}
            {formData.teamType === "Team" && (
              <div className={`space-y-6 ${event.teamType === "Both" ? "pt-4 border-t border-slate-100" : ""}`}>
                
                {/* Team Name */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Team / Squad Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.teamName}
                    onChange={(e) => setFormData({ ...formData, teamName: e.target.value })}
                    placeholder="e.g. Code Ninjas or Matrix Squad"
                    className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm font-semibold focus:outline-none focus:border-[#17458F]"
                  />
                </div>

                {/* Team Members List */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="hidden sm:inline text-xs font-bold uppercase tracking-wider text-slate-700">
                      Team Roster
                    </label>
                    <span className="text-[11px] font-bold text-[#E78023]">
                      Requirement: {minTeamSize === maxTeamSize
                        ? `${maxTeamSize} ${maxTeamSize === 1 ? "Member" : "Members"}`
                        : `${minTeamSize} – ${maxTeamSize} Members`}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {teamMembers.map((member, idx) => (
                      <div
                        key={member.btId || idx}
                        className={`flex items-center justify-between p-4 rounded-2xl border text-sm transition-all ${
                          idx === 0
                            ? "bg-blue-50/70 border-[#17458F]/30 shadow-xs"
                            : "bg-slate-50 border-slate-200"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center font-bold text-xs text-[#17458F] shrink-0">
                            0{idx + 1}
                          </div>
                          
                          {idx === 0 ? (
                            <div>
                              <span className="font-bold text-slate-900">{member.name}</span>
                            </div>
                          ) : (
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-slate-900">{member.name}</span>
                                {member.btId && !isExternal && (
                                  <span className="font-mono text-xs font-bold text-[#E78023] px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200">
                                    {member.btId}
                                  </span>
                                )}
                                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                  Squad Member
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                                {member.department} {member.year ? `• ${member.year}` : ""}
                              </p>
                            </div>
                          )}
                        </div>

                        {idx !== 0 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveTeammate(idx)}
                            className="text-slate-400 hover:text-rose-600 transition-colors p-2 rounded-lg hover:bg-rose-50 cursor-pointer"
                            title="Remove Member"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Add Teammate Section */}
                  {teamMembers.length < maxTeamSize ? (
                    <div className="pt-3 space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      
                      {/* Mode Switcher for External vs BT ID lookup (Omitted entirely for JDCOEM-only events) */}
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-[#17458F]" />
                          <span>Add Squad Member</span>
                          {isJdcoemOnly && (
                            <span className="text-[10px] font-mono text-slate-500 font-semibold normal-case">
                              (By JDCOEM BT ID)
                            </span>
                          )}
                        </span>
                        
                        {!isJdcoemOnly && (
                          <div className="flex gap-1.5 text-[11px] font-bold">
                            <button
                              type="button"
                              onClick={() => setTeamAddMode("external")}
                              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                                teamAddMode === "external"
                                  ? "bg-[#17458F] text-white shadow-xs"
                                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                              }`}
                            >
                              Visiting Teammate
                            </button>
                            <button
                              type="button"
                              onClick={() => setTeamAddMode("btId")}
                              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                                teamAddMode === "btId"
                                  ? "bg-[#17458F] text-white shadow-xs"
                                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                              }`}
                            >
                              By JDCOEM BT ID
                            </button>
                          </div>
                        )}
                      </div>

                      {!isJdcoemOnly && teamAddMode === "external" ? (
                        /* Manual External Teammate Form (NO BT ID REQUIRED) */
                        <form onSubmit={handleAddExternalTeammate} className="space-y-3 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              required
                              value={manualTeammate.name}
                              onChange={(e) => setManualTeammate({ ...manualTeammate, name: e.target.value })}
                              placeholder="Teammate Full Name *"
                              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs font-semibold focus:outline-none focus:border-[#17458F]"
                            />
                            <input
                              type="text"
                              value={manualTeammate.college}
                              onChange={(e) => setManualTeammate({ ...manualTeammate, college: e.target.value })}
                              placeholder={`College (Defaults to ${formData.collegeName || "Same College"})`}
                              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs font-semibold focus:outline-none focus:border-[#17458F]"
                            />
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={manualTeammate.department}
                              onChange={(e) => setManualTeammate({ ...manualTeammate, department: e.target.value })}
                              placeholder="Branch / Stream (e.g. Mechanical, CSE)"
                              className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs font-medium focus:outline-none focus:border-[#17458F]"
                            />
                            <Button
                              type="submit"
                              variant="primary"
                              size="sm"
                              className="w-full sm:w-auto justify-center gap-1.5 shrink-0 cursor-pointer text-xs min-h-[44px] sm:min-h-0 py-2.5 px-4"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add to Squad</span>
                            </Button>
                          </div>
                        </form>
                      ) : (
                        /* Lookup by JDCOEM BT ID */
                        <form onSubmit={handleVerifyAndAddTeammate} className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            value={teammateBtIdInput}
                            onChange={(e) => setTeammateBtIdInput(e.target.value.toUpperCase())}
                            placeholder="e.g. BT210036CS"
                            className="flex-1 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs font-mono font-bold uppercase focus:outline-none focus:border-[#17458F]"
                          />
                          <Button
                            type="submit"
                            isLoading={isVerifyingTeammate}
                            variant="primary"
                            size="sm"
                            className="w-full sm:w-auto justify-center gap-1.5 shrink-0 cursor-pointer text-xs min-h-[44px] sm:min-h-0 py-2.5 px-4"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Verify &amp; Add</span>
                          </Button>
                        </form>
                      )}

                      {lookupError && (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2 animate-in fade-in duration-200 font-medium">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <span>{lookupError}</span>
                        </div>
                      )}

                      {lookupSuccess && (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2 animate-in fade-in duration-200 font-medium">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>{lookupSuccess}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-slate-100 text-slate-600 text-xs font-bold text-center">
                      Maximum squad limit of {maxTeamSize} members reached.
                    </div>
                  )}

                </div>
              </div>
            )}

          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <Button
              onClick={() => {
                setCurrentStep(STEP_DETAILS);
                scrollToStepTop();
              }}
              variant="outline"
              size="md"
              className="w-full sm:w-auto justify-center gap-2 cursor-pointer min-h-[44px]"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </Button>

            <Button
              onClick={handleProceedFromParticipation}
              variant="primary"
              size="md"
              className="w-full sm:w-auto justify-center gap-2 cursor-pointer min-h-[44px]"
            >
              <span>{hasCustomQuestions ? "Continue to Questions" : "Review Summary"}</span>
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {/* STEP 3: SRC FORMS QUESTIONS & GUIDELINES (WHEN CUSTOM QUESTIONS EXIST) */}
      {hasCustomQuestions && currentStep === STEP_QUESTIONS && (
        <div 
          ref={stepContainerRef}
          id="registration-step-card"
          className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 space-y-8 shadow-sm scroll-mt-20"
        >
          <div className="border-b border-slate-100 pb-4">
            <span className="text-xs font-bold uppercase tracking-wider text-[#E78023]">
              Step {STEP_QUESTIONS < 10 ? `0${STEP_QUESTIONS}` : STEP_QUESTIONS} of {totalSteps < 10 ? `0${totalSteps}` : totalSteps}
            </span>
            <h3 className="font-heading font-extrabold text-2xl text-[#17458F] uppercase mt-1">
              EVENT QUESTIONS &amp; GUIDELINES
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Please review organizer guidelines and complete the required responses for {event.name}.
            </p>
          </div>

          <div className="space-y-4">
            {eligibleQuestions.map((q, qIdx) => {
              const isError = Boolean(customErrors[q.id]);
              const currentVal = customAnswers[q.id];

              if (q.type === "note") {
                return (
                  <div key={q.id} className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-1.5">
                    <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                      <AlertCircle className="w-4 h-4 text-[#E78023] shrink-0" />
                      <span>{q.question || "Important Notice"}</span>
                    </div>
                    {q.noteContent && (
                      <p className="text-xs text-slate-700 leading-relaxed pl-6 whitespace-pre-line">
                        {q.noteContent}
                      </p>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={q.id}
                  className={`p-4 sm:p-5 rounded-2xl border transition-all space-y-3 ${
                    isError
                      ? "bg-rose-50/50 border-rose-300 ring-2 ring-rose-200"
                      : "bg-slate-50/60 border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <div className="space-y-1">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5 flex-wrap">
                      <span className="text-[#E78023] font-mono text-[11px]">0{qIdx + 1}.</span>
                      <span>{q.question}</span>
                      {q.required && <span className="text-rose-500 font-bold">*</span>}
                    </label>
                    {q.description && (
                      <p className="text-[11px] text-slate-500 font-medium leading-normal">
                        {q.description}
                      </p>
                    )}
                  </div>

                  {/* Question Inputs by Type */}
                  {q.type === "short_text" && (
                    <input
                      type="text"
                      value={currentVal || ""}
                      onChange={(e) => {
                        setCustomAnswers({ ...customAnswers, [q.id]: e.target.value });
                        if (customErrors[q.id]) {
                          const errs = { ...customErrors };
                          delete errs[q.id];
                          setCustomErrors(errs);
                        }
                      }}
                      placeholder={q.placeholder || "Your answer..."}
                      className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs font-medium focus:outline-none focus:border-[#17458F]"
                    />
                  )}

                  {q.type === "long_text" && (
                    <textarea
                      rows={3}
                      value={currentVal || ""}
                      onChange={(e) => {
                        setCustomAnswers({ ...customAnswers, [q.id]: e.target.value });
                        if (customErrors[q.id]) {
                          const errs = { ...customErrors };
                          delete errs[q.id];
                          setCustomErrors(errs);
                        }
                      }}
                      placeholder={q.placeholder || "Enter detailed response..."}
                      className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs font-medium focus:outline-none focus:border-[#17458F]"
                    />
                  )}

                  {q.type === "multiple_choice" && (
                    <div className="space-y-2">
                      {(q.options || []).map((opt) => {
                        const isSelected = currentVal === opt;
                        return (
                          <label
                            key={opt}
                            onClick={() => {
                              setCustomAnswers({ ...customAnswers, [q.id]: opt });
                              if (customErrors[q.id]) {
                                const errs = { ...customErrors };
                                delete errs[q.id];
                                setCustomErrors(errs);
                              }
                            }}
                            className={`flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                              isSelected
                                ? "bg-[#17458F]/5 border-[#17458F] text-[#17458F] font-bold shadow-2xs"
                                : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <div
                              className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                                isSelected ? "border-[#17458F] bg-[#17458F]" : "border-slate-300"
                              }`}
                            >
                              {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                            <span className="text-xs">{opt}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {q.type === "checkboxes" && (
                    <div className="space-y-2">
                      {(q.options || []).map((opt) => {
                        const selectedList: string[] = Array.isArray(currentVal) ? currentVal : [];
                        const isChecked = selectedList.includes(opt);
                        return (
                          <label
                            key={opt}
                            onClick={() => {
                              const next = isChecked
                                ? selectedList.filter((item) => item !== opt)
                                : [...selectedList, opt];
                              setCustomAnswers({ ...customAnswers, [q.id]: next });
                              if (customErrors[q.id]) {
                                const errs = { ...customErrors };
                                delete errs[q.id];
                                setCustomErrors(errs);
                              }
                            }}
                            className={`flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                              isChecked
                                ? "bg-emerald-50/60 border-emerald-600 text-emerald-950 font-bold shadow-2xs"
                                : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <div
                              className={`w-4 h-4 rounded-md border flex items-center justify-center ${
                                isChecked ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300"
                              }`}
                            >
                              {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                            </div>
                            <span className="text-xs">{opt}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {q.type === "dropdown" && (
                    <select
                      value={currentVal || ""}
                      onChange={(e) => {
                        setCustomAnswers({ ...customAnswers, [q.id]: e.target.value });
                        if (customErrors[q.id]) {
                          const errs = { ...customErrors };
                          delete errs[q.id];
                          setCustomErrors(errs);
                        }
                      }}
                      className="w-full px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-900 text-xs font-semibold focus:outline-none focus:border-[#17458F] cursor-pointer"
                    >
                      <option value="">-- Choose an option --</option>
                      {(q.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  )}

                  {isError && (
                    <p className="text-[11px] font-bold text-rose-600 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3" />
                      <span>{customErrors[q.id]}</span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <Button
              onClick={() => {
                setCurrentStep(skipParticipationStep ? STEP_DETAILS : STEP_PARTICIPATION);
                scrollToStepTop();
              }}
              variant="outline"
              size="md"
              className="w-full sm:w-auto justify-center gap-2 cursor-pointer min-h-[44px]"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </Button>

            <Button
              onClick={handleProceedFromQuestionsToReview}
              variant="primary"
              size="md"
              className="w-full sm:w-auto justify-center gap-2 cursor-pointer min-h-[44px]"
            >
              <span>Review Summary</span>
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {/* STEP REVIEW & CONFIRM */}
      {currentStep === STEP_REVIEW && (
        <div 
          ref={stepContainerRef}
          id="registration-step-card"
          className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-10 space-y-8 shadow-sm scroll-mt-20"
        >
          <div className="border-b border-slate-100 pb-4">
            <span className="text-xs font-bold uppercase tracking-wider text-[#E78023]">
              Step {totalSteps < 10 ? `0${totalSteps}` : totalSteps} of {totalSteps < 10 ? `0${totalSteps}` : totalSteps}
            </span>
            <h3 className="font-heading font-extrabold text-2xl text-[#17458F] uppercase mt-1">
              REVIEW &amp; CONFIRM REGISTRATION
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Please inspect your accredited details before generating your verified digital entry pass.
            </p>
          </div>

          {/* Review Card */}
          <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#E78023]">
                  Selected Event
                </span>
                <h4 className="font-heading font-extrabold text-xl text-[#0F172A]">
                  {event.name}
                </h4>
                <p className="text-xs text-slate-500 font-medium">
                  {displayEventDate} • {event.venue}
                </p>
              </div>
              <Badge variant="orange" size="md">
                {event.entryFee || "Free Entry"}
              </Badge>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs font-medium">
              <div>
                <span className="text-slate-500 uppercase text-[10px] font-bold">
                  {isExternal ? "Visiting Delegate" : "Participant / Leader"}
                </span>
                <p className="font-bold text-slate-900">{formData.fullName}</p>
                {isExternal ? (
                  <p className="text-[11px] text-[#17458F] font-bold">📍 {formData.collegeName || "Visiting College"}</p>
                ) : (
                  <p className="font-mono text-[11px] text-[#E78023] font-bold">{formData.btId}</p>
                )}
              </div>

              <div>
                <span className="text-slate-500 uppercase text-[10px] font-bold">
                  Email
                </span>
                <p className="font-semibold text-slate-800 truncate">{formData.email}</p>
              </div>

              <div>
                <span className="text-slate-500 uppercase text-[10px] font-bold">
                  Contact Phone
                </span>
                <p className="font-semibold text-slate-800">{formData.phone}</p>
              </div>

              <div>
                <span className="text-slate-500 uppercase text-[10px] font-bold">
                  {isExternal ? "Stream / Branch" : "Department"}
                </span>
                <p className="font-semibold text-slate-800">{formData.department}</p>
              </div>

              <div>
                <span className="text-slate-500 uppercase text-[10px] font-bold">
                  {isExternal ? "City & Year" : "Year"}
                </span>
                <p className="font-semibold text-slate-800">
                  {isExternal ? `${formData.city || "Nagpur"} • ${formData.year}` : formData.year}
                </p>
              </div>

              <div>
                <span className="text-slate-500 uppercase text-[10px] font-bold">
                  Format
                </span>
                <p className="font-bold text-[#17458F]">
                  {formData.teamType === "Team" ? `Team: ${formData.teamName}` : "Solo Entry"}
                </p>
              </div>
            </div>

            {formData.teamType === "Team" && (
              <div className="pt-4 border-t border-slate-200 text-xs space-y-2">
                <span className="text-[10px] text-slate-500 uppercase font-bold block">
                  Team Squad Roster ({teamMembers.length} Members):
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {teamMembers.map((m, idx) => (
                    <div key={idx} className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between">
                      <div>
                        <span className="font-bold text-slate-900">{m.name}</span>
                        <span className="text-[10px] text-slate-500 block">{m.department}</span>
                      </div>
                      {m.btId && !isExternal && (
                        <span className="font-mono text-xs font-bold text-[#E78023] px-2 py-0.5 rounded-full bg-amber-50">
                          {m.btId}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Custom Question Answers Review */}
            {eligibleQuestions.some((q) => q.type !== "note" && customAnswers[q.id]) && (
              <div className="pt-4 border-t border-slate-200 text-xs space-y-2">
                <span className="text-[10px] text-slate-500 uppercase font-bold block">
                  Event-Specific Answers:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {eligibleQuestions
                    .filter((q) => q.type !== "note" && customAnswers[q.id])
                    .map((q) => {
                      const val = customAnswers[q.id];
                      const displayVal = Array.isArray(val) ? val.join(", ") : String(val);
                      return (
                        <div key={q.id} className="p-3 rounded-xl bg-white border border-slate-200 space-y-0.5">
                          <span className="text-[10px] font-bold text-slate-500 uppercase block truncate">
                            {q.question}
                          </span>
                          <span className="font-semibold text-slate-900 block text-xs break-words">
                            {displayVal}
                          </span>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

          </div>

          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1 font-medium">
            <p className="font-bold">Accreditation Notice:</p>
            <p>
              {isExternal 
                ? "By proceeding, your inter-collegiate entry is confirmed. A digital delegate pass with a secure QR code will be generated instantly."
                : "By proceeding, your registration is locked and linked to your verified BT ID. Digital passes with QR security codes are issued instantly upon confirmation."}
            </p>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <Button
              onClick={() => {
                if (hasCustomQuestions) {
                  setCurrentStep(STEP_QUESTIONS);
                } else if (skipParticipationStep) {
                  setCurrentStep(STEP_DETAILS);
                } else {
                  setCurrentStep(STEP_PARTICIPATION);
                }
                scrollToStepTop();
              }}
              variant="outline"
              size="md"
              className="w-full sm:w-auto justify-center gap-2 cursor-pointer min-h-[44px]"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </Button>

            <Button
              onClick={handleConfirmRegistration}
              isLoading={isSubmitting}
              variant="primary"
              size="md"
              className="w-full sm:w-auto justify-center gap-2 cursor-pointer min-h-[44px]"
            >
              {totalPayableAmount > 0 ? (
                <>
                  <CreditCard className="w-4 h-4" />
                  <span>Pay ₹{totalPayableAmount} &amp; Generate Pass</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Generate Official Pass</span>
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* STEP PASS: PASS TICKET DISPLAY & WHATSAPP INTERSTITIAL GATE */}
      {currentStep === STEP_PASS && generatedTicket && (
        <div ref={stepContainerRef} id="registration-step-card" className="scroll-mt-20 space-y-6">
          {resolvedWhatsappUrl && !hasJoinedWhatsApp ? (
            /* Dedicated WhatsApp Group Gate Screen */
            <div className="max-w-xl mx-auto rounded-3xl bg-white border border-emerald-200/80 p-6 sm:p-10 shadow-lg text-center space-y-6 animate-in fade-in duration-300">
              <div className="mx-auto w-16 h-16 rounded-3xl bg-emerald-50 border border-emerald-200 text-[#25D366] flex items-center justify-center shadow-inner">
                <MessageCircle className="w-8 h-8 fill-[#25D366]" />
              </div>

              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100/80 text-emerald-900 text-[11px] font-bold uppercase tracking-wider">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Registration Confirmed • Next Step</span>
                </div>
                <h3 className="font-heading font-extrabold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                  Join Official WhatsApp Group
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed max-w-md mx-auto">
                  Stage callouts, reporting desks, schedule updates, and coordinator circulars are announced directly in this group. Join the group and return to access your official pass.
                </p>
              </div>

              {/* Group Details Card */}
              <div className="p-5 rounded-2xl bg-emerald-50/70 border border-emerald-200/90 text-left space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 font-mono">
                    Participant Community
                  </span>
                  <span className="text-[10px] font-bold text-emerald-700 bg-white px-2.5 py-0.5 rounded-full border border-emerald-200">
                    Official JDCOEM
                  </span>
                </div>

                <div>
                  <h4 className="font-heading font-extrabold text-base text-slate-900">
                    {resolvedWhatsappName}
                  </h4>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    Direct communication line with event leads and registered participants.
                  </p>
                </div>

                <a
                  href={formatWhatsAppUrl(resolvedWhatsappUrl) || resolvedWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-white font-bold text-sm transition-all shadow-sm active:scale-95 cursor-pointer"
                >
                  <MessageCircle className="w-5 h-5 fill-white" />
                  <span>Join WhatsApp Group</span>
                  <ExternalLink className="w-4 h-4 ml-1" />
                </a>
              </div>

              {/* Progression Action */}
              <div className="pt-2 space-y-3">
                <Button
                  onClick={() => {
                    setHasJoinedWhatsApp(true);
                    scrollToStepTop();
                  }}
                  variant="primary"
                  size="lg"
                  className="w-full justify-center gap-2 cursor-pointer min-h-[48px] text-sm font-bold shadow-md bg-[#17458F] hover:bg-[#123670]"
                >
                  <span>Continue to Event Pass</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>

                <p className="text-[11px] text-slate-400 font-medium">
                  Already joined or using a separate device? Click above to view and download your pass.
                </p>
              </div>
            </div>
          ) : (
            <>
              {resolvedWhatsappUrl && (
                <div className="max-w-xl mx-auto">
                  <WhatsAppJoinCard
                    whatsappGroupUrl={resolvedWhatsappUrl}
                    whatsappGroupName={resolvedWhatsappName}
                    variant="card"
                    title="Participant WhatsApp Community"
                    subtitle="Connect with event coordinators, get instant notices, schedule changes, and collaborate with delegates."
                  />
                </div>
              )}
              <TicketPass
                registrationId={generatedTicket.registrationId}
                eventName={event.name}
                eventDate={displayEventDate}
                eventVenue={event.venue}
                participantName={generatedTicket.participantName || formData.fullName || "Delegate"}
                department={generatedTicket.department || (isExternal ? (formData.collegeName ? `${formData.collegeName} • ${formData.department}` : formData.department) : formData.department)}
                year={generatedTicket.year || (isExternal ? (formData.city ? `📍 ${formData.city} • ${formData.year}` : formData.year) : formData.year)}
                teamType={generatedTicket.teamType || formData.teamType}
                teamName={generatedTicket.teamName || formData.teamName}
                teamMembers={
                  generatedTicket.teamMembers && Array.isArray(generatedTicket.teamMembers)
                    ? generatedTicket.teamMembers.map((m: any) => typeof m === "string" ? m : `${m.name} (${m.department || m.btId || ""})`)
                    : (formData.teamType === "Team" ? teamMembers.map((m) => isExternal ? `${m.name} (${m.department})` : `${m.name} (${m.btId})`) : undefined)
                }
                ticketCode={generatedTicket.ticketCode}
                parentEventName={event.parentEventName}
                subEventBadge={event.subEventBadge}
                paymentStatus={generatedTicket.paymentStatus}
                paymentId={generatedTicket.paymentId}
              />
            </>
          )}
        </div>
      )}

      {/* Modal: Cancel Registration Dialog */}
      {existingRegistration && (
        <CancelRegistrationModal
          isOpen={isCancelModalOpen}
          onClose={() => setIsCancelModalOpen(false)}
          registration={existingRegistration}
          onCancelled={() => {
            setExistingRegistration(null);
          }}
        />
      )}

      {/* Modal: Pre-QR Checkout Queue (Max 3 Concurrent Payments) */}
      {checkoutQueueState && !paytmCheckoutData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center">
                  <Clock className="w-5 h-5 text-amber-600 animate-pulse" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900">
                    Payment Checkout Queue
                  </h3>
                  <p className="text-xs text-slate-500">
                    High-security mode: Max {checkoutQueueState.maxSlots} simultaneous payments
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                {checkoutQueueState.activeSlotsUsed}/{checkoutQueueState.maxSlots} Busy
              </span>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-center space-y-2">
              <div className="text-xs uppercase tracking-wider font-semibold text-slate-500">
                Your Queue Position
              </div>
              <div className="text-3xl font-black text-[#17458F]">
                #{checkoutQueueState.position}
              </div>
              <p className="text-xs text-slate-600">
                Estimated wait: ~{checkoutQueueState.estimatedWaitSeconds}s • QR code unlocks automatically as soon as a slot opens. Do not close this tab.
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-slate-500 py-1">
              <Loader2 className="w-4 h-4 animate-spin text-[#17458F]" />
              <span>Checking slot availability every 8 seconds...</span>
            </div>

            <button
              type="button"
              onClick={async () => {
                const tid = checkoutQueueState.ticketId;
                setCheckoutQueueState(null);
                activeQueueTicketIdRef.current = null;
                setIsSubmitting(false);
                fetch("/api/paytm/queue", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "leave", ticketId: tid }),
                }).catch(() => {});
              }}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Leave Queue & Cancel
            </button>
          </div>
        </div>
      )}

      {/* Modal: Payment Instructions & Rules */}
      {paytmCheckoutData && (
        <PaymentInstructionsModal
          isOpen={isPaymentInstructionsOpen}
          onClose={() => {
            const oid = paytmCheckoutData.orderId;
            setIsPaymentInstructionsOpen(false);
            setPaytmCheckoutData(null);
            fetch("/api/paytm/queue", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "release", orderId: oid, ticketId: activeQueueTicketIdRef.current }),
            }).catch(() => {});
          }}
          onProceed={async () => {
            const newExpiryIso = new Date(Date.now() + 4 * 60 * 1000).toISOString();
            setPaytmCheckoutData((prev) => (prev ? { ...prev, expiresAt: newExpiryIso } : null));
            setIsPaymentInstructionsOpen(false);

            if (paytmCheckoutData?.orderId) {
              try {
                const { db } = await import("@/lib/firebase/config");
                const { doc, updateDoc } = await import("firebase/firestore");
                if (db) {
                  updateDoc(doc(db, "active_checkout_sessions", paytmCheckoutData.orderId), {
                    expiresAt: newExpiryIso,
                  }).catch(() => {});
                }
              } catch (e) {
                // Non-blocking
              }
            }
          }}
          formattedAmount={paytmCheckoutData.formattedAmount}
          eventName={event.name}
        />
      )}

      {/* Modal: Paytm for Business Dynamic UPI Checkout */}
      {paytmCheckoutData && !isPaymentInstructionsOpen && (
        <PaytmCheckoutModal
          isOpen={true}
          onClose={() => {
            if (!isVerifyingPaytm && !isRegeneratingQR) {
              const oid = paytmCheckoutData.orderId;
              setPaytmCheckoutData(null);
              fetch("/api/paytm/queue", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "release", orderId: oid, ticketId: activeQueueTicketIdRef.current }),
              }).catch(() => {});
            }
          }}
          paytmCheckoutData={paytmCheckoutData}
          event={event}
          formData={formData}
          isVerifyingPaytm={isVerifyingPaytm}
          paytmUtr={paytmUtr}
          setPaytmUtr={setPaytmUtr}
          handleVerifyPaytmPayment={handleVerifyPaytmPayment}
          showManualUtr={showManualUtr}
          setShowManualUtr={setShowManualUtr}
          onRegenerateQR={handleRegenerateQR}
          isRegeneratingQR={isRegeneratingQR}
        />
      )}

    </div>
  );
}
