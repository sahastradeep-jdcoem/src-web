"use client";

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  subscribeToRegistrationsFromFirestore,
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
  syncTenuresFromFirestore,
} from "@/lib/tenureStore";
import { getActiveTenure } from "@/lib/tenureEngine";
import { EventItem, RegistrationRecord } from "@/types";
import type { ContactSubmissionRecord } from "@/lib/firebase/firestore";

interface MobileAdminContextValue {
  registrations: RegistrationRecord[];
  events: EventItem[];
  inquiries: ContactSubmissionRecord[];
  currentTenure: CouncilTenure | null;
  pendingPaymentsCount: number;
  pendingRegistrationsCount: number;
  newInquiriesCount: number;
  isSyncing: boolean;
  isOffline: boolean;
  lastUpdated: Date | null;
}

const MobileAdminContext = createContext<MobileAdminContextValue>({
  registrations: [],
  events: [],
  inquiries: [],
  currentTenure: null,
  pendingPaymentsCount: 0,
  pendingRegistrationsCount: 0,
  newInquiriesCount: 0,
  isSyncing: true,
  isOffline: false,
  lastUpdated: null,
});

export function MobileAdminProvider({ children }: { children: React.ReactNode }) {
  const { user, isOwner, adminAccess, isAuthReady, isFirebaseAuthenticated } = useAuth();
  const [registrations, setRegistrations] = useState<RegistrationRecord[]>([]);
  const [events, setEvents] = useState<EventItem[]>(() => getStoredEvents());
  const [tenures, setTenures] = useState<CouncilTenure[]>(() => getStoredTenures());
  const [inquiries, setInquiries] = useState<ContactSubmissionRecord[]>([]);
  const [isSyncing, setIsSyncing] = useState(true);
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

  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;

    const unsubs: Array<() => void> = [];

    syncTenuresFromFirestore()
      .then((res) => {
        if (Array.isArray(res) && res.length > 0) setTenures(res);
      })
      .catch(() => {});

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
      })
    );

    if (canReadRegsOrPayments) {
      unsubs.push(
        subscribeToRegistrationsFromFirestore((regs) => {
          const clean = (regs || [])
            .filter((r) => !isHubRecord(r) && !isTestPassRecord(r))
            .map((r) => ({
              ...r,
              registrationId: (r as any).registrationId || r.id,
            })) as unknown as RegistrationRecord[];
          setRegistrations(clean);
          setIsSyncing(false);
          setLastUpdated(new Date());
        })
      );
    } else {
      setIsSyncing(false);
    }

    if (canReadInquiries) {
      unsubs.push(
        subscribeToContactSubmissionsFromFirestore((items) => {
          setInquiries(items || []);
          setLastUpdated(new Date());
        })
      );
    }

    return () => {
      unsubs.forEach((u) => {
        try {
          u();
        } catch {}
      });
    };
  }, [isAuthReady, isFirebaseAuthenticated, user?.uid, canReadRegsOrPayments, canReadInquiries]);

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

  const pendingPaymentsCount = useMemo(
    () =>
      scopedRegistrations.filter(
        (r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED"
      ).length,
    [scopedRegistrations]
  );

  const pendingRegistrationsCount = useMemo(
    () => scopedRegistrations.filter((r) => r.status === "PENDING").length,
    [scopedRegistrations]
  );

  const newInquiriesCount = useMemo(
    () => inquiries.filter((i) => (i.status || "new") === "new").length,
    [inquiries]
  );

  return (
    <MobileAdminContext.Provider
      value={{
        registrations: scopedRegistrations,
        events: scopedEvents,
        inquiries,
        currentTenure,
        pendingPaymentsCount,
        pendingRegistrationsCount,
        newInquiriesCount,
        isSyncing,
        isOffline,
        lastUpdated,
      }}
    >
      {children}
    </MobileAdminContext.Provider>
  );
}

export function useMobileAdmin() {
  return useContext(MobileAdminContext);
}
