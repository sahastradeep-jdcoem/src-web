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
import { subscribeToEvents, canUserManageEvent, getStoredEvents } from "@/lib/eventsStore";
import { EventItem, RegistrationRecord } from "@/types";
import type { ContactSubmissionRecord } from "@/lib/firebase/firestore";

interface MobileAdminContextValue {
  registrations: RegistrationRecord[];
  events: EventItem[];
  inquiries: ContactSubmissionRecord[];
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

  const scopedEvents = useMemo(() => {
    if (!isScopedEventManager) return events;
    return events.filter((e) => canUserManageEvent(e, adminAccess, user?.btId, events));
  }, [events, isScopedEventManager, adminAccess, user?.btId]);

  const scopedRegistrations = useMemo(() => {
    if (!isScopedEventManager) return registrations;
    const allowedSlugs = new Set(scopedEvents.map((e) => e.slug.toLowerCase()));
    const allowedIds = new Set(scopedEvents.map((e) => e.id));
    return registrations.filter(
      (r) =>
        (r.eventId && allowedIds.has(r.eventId)) ||
        (r.eventSlug && allowedSlugs.has(r.eventSlug.toLowerCase()))
    );
  }, [registrations, isScopedEventManager, scopedEvents]);

  const pendingPaymentsCount = useMemo(
    () =>
      scopedRegistrations.filter(
        (r) => r.paymentStatus === "PENDING" && r.status !== "CANCELLED"
      ).length,
    [scopedRegistrations]
  );

  const pendingRegistrationsCount = useMemo(
    () =>
      scopedRegistrations.filter(
        (r) => r.status === "PENDING"
      ).length,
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
