"use client";

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import {
  collection,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase/config";
import { useAuth } from "@/context/AuthContext";
import {
  subscribeToRegistrationsFromFirestore,
  subscribeToEventRegistrationsFromFirestore,
  subscribeToContactSubmissionsFromFirestore,
  isHubRecord,
  isTestPassRecord,
} from "@/lib/firebase/firestore";
import { hasAdminCapability } from "@/types/rbac";
import {
  subscribeToEvents,
  canUserManageEvent,
  getStoredEvents,
  resolveTenureForEvent,
} from "@/lib/eventsStore";
import {
  CouncilTenure,
  getStoredTenures,
  subscribeToTenures,
} from "@/lib/tenureStore";
import { getActiveTenure } from "@/lib/tenureEngine";
import { EventItem, RegistrationRecord } from "@/types";
import type { ContactSubmissionRecord } from "@/lib/firebase/firestore";

interface MobileAdminContextValue {
  registrations: RegistrationRecord[];
  events: EventItem[];
  inquiries: ContactSubmissionRecord[];
  currentTenure: CouncilTenure | null;
  totalRegistrationsCount: number;
  totalInquiriesCount: number;
  pendingPaymentsCount: number;
  pendingRegistrationsCount: number;
  newInquiriesCount: number;
  isSyncing: boolean;
  isCountsLoading: boolean;
  isEventsLoading: boolean;
  isRegsLoading: boolean;
  isInquiriesLoading: boolean;
  isOffline: boolean;
  lastUpdated: Date | null;
  hasFullRegsLoaded: boolean;
  setScopedEventSlug: (slug: string) => void;
  requestAllRegistrations: () => void;
}

const MobileAdminContext = createContext<MobileAdminContextValue>({
  registrations: [],
  events: [],
  inquiries: [],
  currentTenure: null,
  totalRegistrationsCount: 0,
  totalInquiriesCount: 0,
  pendingPaymentsCount: 0,
  pendingRegistrationsCount: 0,
  newInquiriesCount: 0,
  isSyncing: true,
  isCountsLoading: true,
  isEventsLoading: true,
  isRegsLoading: true,
  isInquiriesLoading: true,
  isOffline: false,
  lastUpdated: null,
  hasFullRegsLoaded: false,
  setScopedEventSlug: () => {},
  requestAllRegistrations: () => {},
});

export function MobileAdminProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "";
  const { user, isOwner, adminAccess, isAuthReady, isFirebaseAuthenticated } = useAuth();
  const [registrations, setRegistrations] = useState<RegistrationRecord[]>([]);
  const [events, setEvents] = useState<EventItem[]>(() => getStoredEvents());
  const [tenures, setTenures] = useState<CouncilTenure[]>(() => getStoredTenures());
  const [inquiries, setInquiries] = useState<ContactSubmissionRecord[]>([]);
  const [homeCounts, setHomeCounts] = useState<{
    totalRegs: number | null;
    pendingPay: number | null;
    pendingReg: number | null;
    totalInquiries: number | null;
    newInquiries: number | null;
  }>({
    totalRegs: null,
    pendingPay: null,
    pendingReg: null,
    totalInquiries: null,
    newInquiries: null,
  });
  const [hasFullRegsLoaded, setHasFullRegsLoaded] = useState(false);
  const [hasFullInquiriesLoaded, setHasFullInquiriesLoaded] = useState(false);
  const [isSyncing, setIsSyncing] = useState(true);
  const [isEventsLoading, setIsEventsLoading] = useState(true);
  const [isInquiriesLoading, setIsInquiriesLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const canReadRegsOrPayments =
    isOwner ||
    hasAdminCapability(adminAccess, "club_registrations") ||
    hasAdminCapability(adminAccess, "events_manage") ||
    hasAdminCapability(adminAccess, "payments");

  const canReadInquiries =
    isOwner || hasAdminCapability(adminAccess, "inquiries_manage");

  const isScopedEventManager =
    !isOwner &&
    adminAccess?.role !== "ADMIN" &&
    adminAccess?.accessLevel !== "ADMIN" &&
    (adminAccess?.role === "CLUB_OWNER" ||
      adminAccess?.role === "EVENT_COORDINATOR" ||
      Boolean(adminAccess?.hasEventCoordinatorAccess));

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!navigator.onLine);
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  const needsFullRegsRoute = pathname.startsWith("/admin/mobile/events");
  const needsFullInquiriesRoute =
    pathname.startsWith("/admin/mobile/tickets") ||
    pathname.startsWith("/admin/mobile/inquiries");

  const [enableFullRegs, setEnableFullRegs] = useState(false);
  const [enableFullInquiries, setEnableFullInquiries] = useState(false);
  const [scopedEventSlug, setScopedEventSlug] = useState<string>("");
  const [loadAllRegsConfirmed, setLoadAllRegsConfirmed] = useState(false);

  useEffect(() => {
    if (scopedEventSlug !== "all" && loadAllRegsConfirmed) {
      setLoadAllRegsConfirmed(false);
    }
  }, [scopedEventSlug, loadAllRegsConfirmed]);

  useEffect(() => {
    if (needsFullRegsRoute) {
      setEnableFullRegs(true);
    }
  }, [needsFullRegsRoute]);

  useEffect(() => {
    if (needsFullInquiriesRoute) {
      setEnableFullInquiries(true);
    }
  }, [needsFullInquiriesRoute]);

  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;

    const unsubs: Array<() => void> = [];

    unsubs.push(
      subscribeToTenures((cloudTenures) => {
        if (Array.isArray(cloudTenures) && cloudTenures.length > 0) {
          setTenures(cloudTenures);
        }
      })
    );

    unsubs.push(
      subscribeToEvents((evts) => {
        if (Array.isArray(evts)) {
          setEvents(evts);
          setLastUpdated(new Date());
        }
        setIsEventsLoading(false);
      })
    );

    if (canReadRegsOrPayments) {
      if (enableFullRegs) {
        unsubs.push(
          subscribeToRegistrationsFromFirestore((regs) => {
            const clean = (regs || [])
              .filter((r) => !isHubRecord(r) && !isTestPassRecord(r))
              .map((r) => ({
                ...r,
                registrationId: (r as any).registrationId || r.id,
              })) as unknown as RegistrationRecord[];
            setRegistrations(clean);
            setHasFullRegsLoaded(true);
            setIsSyncing(false);
            setLastUpdated(new Date());
          })
        );
      } else if (db) {
        let active = true;
        const regsCol = collection(db, "registrations");
        Promise.allSettled([
          getCountFromServer(query(regsCol, where("status", "!=", "CANCELLED")))
            .then((s) => s.data().count)
            .catch(() => getCountFromServer(regsCol).then((s) => s.data().count)),
          getCountFromServer(query(regsCol, where("paymentStatus", "==", "PENDING"))).then((s) => s.data().count),
          getCountFromServer(query(regsCol, where("status", "==", "PENDING"))).then((s) => s.data().count),
          getDocs(query(regsCol, orderBy("registeredAt", "desc"), limit(12))),
          getDocs(query(regsCol, where("paymentStatus", "==", "PENDING"), limit(5))),
        ]).then((results) => {
          if (!active) return;
          const [totalRes, pendPayRes, pendRegRes, recentSnapRes, pendPaySnapRes] = results;
          setHomeCounts((prev) => ({
            ...prev,
            totalRegs: totalRes.status === "fulfilled" ? Number(totalRes.value || 0) : prev.totalRegs,
            pendingPay: pendPayRes.status === "fulfilled" ? Number(pendPayRes.value || 0) : prev.pendingPay,
            pendingReg: pendRegRes.status === "fulfilled" ? Number(pendRegRes.value || 0) : prev.pendingReg,
          }));

          const mergedMap = new Map<string, RegistrationRecord>();
          const addDocs = (snap: any) => {
            if (!snap?.docs) return;
            snap.docs.forEach((d: any) => {
              const raw = { id: d.id, ...d.data() };
              if (!isHubRecord(raw) && !isTestPassRecord(raw)) {
                mergedMap.set(d.id, {
                  ...raw,
                  registrationId: raw.registrationId || d.id,
                } as unknown as RegistrationRecord);
              }
            });
          };
          if (recentSnapRes.status === "fulfilled") addDocs(recentSnapRes.value);
          if (pendPaySnapRes.status === "fulfilled") addDocs(pendPaySnapRes.value);

          setRegistrations(Array.from(mergedMap.values()));
          setIsSyncing(false);
          setLastUpdated(new Date());
        });

        unsubs.push(() => {
          active = false;
        });
      }
    } else {
      setIsSyncing(false);
    }

    if (canReadInquiries) {
      if (enableFullInquiries) {
        unsubs.push(
          subscribeToContactSubmissionsFromFirestore((items) => {
            setInquiries(items || []);
            setHasFullInquiriesLoaded(true);
            setIsInquiriesLoading(false);
            setLastUpdated(new Date());
          })
        );
      } else if (db) {
        let active = true;
        const inqCol = collection(db, "support_tickets");
        Promise.allSettled([
          getCountFromServer(inqCol).then((s) => s.data().count),
          getCountFromServer(query(inqCol, where("status", "==", "new"))).then((s) => s.data().count),
          getDocs(query(inqCol, where("status", "==", "new"), limit(5))),
        ]).then((results) => {
          if (!active) return;
          const [totalRes, newRes, newSnapRes] = results;
          setHomeCounts((prev) => ({
            ...prev,
            totalInquiries: totalRes.status === "fulfilled" ? Number(totalRes.value || 0) : prev.totalInquiries,
            newInquiries: newRes.status === "fulfilled" ? Number(newRes.value || 0) : prev.newInquiries,
          }));
          if (newSnapRes.status === "fulfilled" && newSnapRes.value?.docs) {
            setInquiries(
              newSnapRes.value.docs.map((d) => ({ id: d.id, ...d.data() } as ContactSubmissionRecord))
            );
          }
          setLastUpdated(new Date());
          setIsInquiriesLoading(false);
        });
        unsubs.push(() => {
          active = false;
        });
      }
    } else {
      setIsInquiriesLoading(false);
    }

    return () => {
      unsubs.forEach((u) => {
        try {
          u();
        } catch {}
      });
    };
  }, [
    isAuthReady,
    isFirebaseAuthenticated,
    user?.uid,
    canReadRegsOrPayments,
    canReadInquiries,
    enableFullRegs,
    enableFullInquiries,
  ]);

  // Dedicated event-scoped / explicit-all registrations listener for Mobile Registrations & Payments
  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid || !canReadRegsOrPayments) return;
    if (enableFullRegs) return; // Already streaming full collection
    if (!scopedEventSlug) return;
    if (scopedEventSlug === "all" && !loadAllRegsConfirmed) return;

    setIsSyncing(true);

    const handleScopedRegs = (regs: any[]) => {
      const clean = (regs || [])
        .filter((r) => !isHubRecord(r) && !isTestPassRecord(r))
        .map((r) => ({
          ...r,
          registrationId: (r as any).registrationId || r.id,
        })) as unknown as RegistrationRecord[];
      setRegistrations(clean);
      if (scopedEventSlug === "all") setHasFullRegsLoaded(true);
      setIsSyncing(false);
      setLastUpdated(new Date());
    };

    if (scopedEventSlug === "all") {
      const unsub = subscribeToRegistrationsFromFirestore(handleScopedRegs);
      return () => unsub();
    }

    const targetLower = scopedEventSlug.toLowerCase();
    const matchedEvt = events.find(
      (e) =>
        (e.slug && e.slug.toLowerCase() === targetLower) ||
        (e.name && e.name.toLowerCase() === targetLower) ||
        (e.id && e.id.toLowerCase() === targetLower)
    );

    const ids: string[] = [];
    const slugs: string[] = [scopedEventSlug];
    if (matchedEvt) {
      if (matchedEvt.id) ids.push(matchedEvt.id);
      if (matchedEvt.slug) slugs.push(matchedEvt.slug);
      const pId = (matchedEvt.id || "").toLowerCase();
      const pSlug = (matchedEvt.slug || "").toLowerCase();
      const pName = (matchedEvt.name || "").toLowerCase().trim();
      events.forEach((child) => {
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
      ids.push(scopedEventSlug);
    }

    const unsub = subscribeToEventRegistrationsFromFirestore({ ids, slugs }, handleScopedRegs);
    return () => unsub();
  }, [
    isAuthReady,
    isFirebaseAuthenticated,
    user?.uid,
    canReadRegsOrPayments,
    enableFullRegs,
    scopedEventSlug,
    loadAllRegsConfirmed,
    events,
  ]);

  // Resolve current active tenure strictly
  const currentTenure = useMemo(() => {
    return (
      tenures.find((t) => t.isCurrent) ||
      tenures.find((t) => t.status === "active") ||
      getActiveTenure()
    );
  }, [tenures]);

  // Filter events to current tenure only (+ RBAC scope)
  const scopedEvents = useMemo(() => {
    const currentTenureEvents = events.filter((e) => {
      if (!currentTenure) return true;
      const resolved = resolveTenureForEvent(e, tenures);
      return resolved
        ? resolved.id === currentTenure.id
        : e.tenureId === currentTenure.id || !e.tenureId;
    });

    if (!isScopedEventManager) return currentTenureEvents;
    return currentTenureEvents.filter((e) =>
      canUserManageEvent(e, adminAccess, user?.btId, currentTenureEvents)
    );
  }, [events, tenures, currentTenure, isScopedEventManager, adminAccess, user?.btId]);

  // Filter registrations to current tenure events only (+ RBAC scope)
  const scopedRegistrations = useMemo(() => {
    const allowedSlugs = new Set(scopedEvents.map((e) => e.slug.toLowerCase()));
    const allowedIds = new Set(scopedEvents.map((e) => e.id));

    return registrations.filter((r) => {
      const matchesCurrentEvent =
        (r.eventId && allowedIds.has(r.eventId)) ||
        (r.eventSlug && allowedSlugs.has(r.eventSlug.toLowerCase()));

      if (matchesCurrentEvent) return true;

      // If not matched to a known current-tenure event, only include for non-scoped admins
      // if the registration explicitly carries the current tenureId and isn't from a past event.
      if (!isScopedEventManager && currentTenure && r.tenureId === currentTenure.id) {
        return true;
      }
      return false;
    });
  }, [registrations, scopedEvents, isScopedEventManager, currentTenure]);

  const totalRegistrationsCount = useMemo(() => {
    if (hasFullRegsLoaded || isScopedEventManager || homeCounts.totalRegs === null) {
      return scopedRegistrations.length;
    }
    return homeCounts.totalRegs;
  }, [hasFullRegsLoaded, isScopedEventManager, homeCounts.totalRegs, scopedRegistrations.length]);

  const pendingPaymentsCount = useMemo(() => {
    if (!hasFullRegsLoaded && !isScopedEventManager && homeCounts.pendingPay !== null) {
      return homeCounts.pendingPay;
    }
    return scopedRegistrations.filter(
      (r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED"
    ).length;
  }, [hasFullRegsLoaded, isScopedEventManager, homeCounts.pendingPay, scopedRegistrations]);

  const pendingRegistrationsCount = useMemo(() => {
    if (!hasFullRegsLoaded && !isScopedEventManager && homeCounts.pendingReg !== null) {
      return homeCounts.pendingReg;
    }
    return scopedRegistrations.filter((r) => r.status === "PENDING").length;
  }, [hasFullRegsLoaded, isScopedEventManager, homeCounts.pendingReg, scopedRegistrations]);

  const totalInquiriesCount = useMemo(() => {
    if (!hasFullInquiriesLoaded && homeCounts.totalInquiries !== null) {
      return homeCounts.totalInquiries;
    }
    return inquiries.length;
  }, [hasFullInquiriesLoaded, homeCounts.totalInquiries, inquiries.length]);

  const newInquiriesCount = useMemo(() => {
    if (!hasFullInquiriesLoaded && homeCounts.newInquiries !== null) {
      return homeCounts.newInquiries;
    }
    return inquiries.filter((i) => (i.status || "new") === "new").length;
  }, [hasFullInquiriesLoaded, homeCounts.newInquiries, inquiries]);

  return (
    <MobileAdminContext.Provider
      value={{
        registrations: scopedRegistrations,
        events: scopedEvents,
        inquiries,
        currentTenure,
        totalRegistrationsCount,
        totalInquiriesCount,
        pendingPaymentsCount,
        pendingRegistrationsCount,
        newInquiriesCount,
        isSyncing,
        isCountsLoading: isSyncing && homeCounts.totalRegs === null,
        isEventsLoading,
        isRegsLoading: enableFullRegs ? !hasFullRegsLoaded : isSyncing,
        isInquiriesLoading,
        isOffline,
        lastUpdated,
        hasFullRegsLoaded,
        setScopedEventSlug,
        requestAllRegistrations: () => setLoadAllRegsConfirmed(true),
      }}
    >
      {children}
    </MobileAdminContext.Provider>
  );
}

export function useMobileAdmin() {
  return useContext(MobileAdminContext);
}
