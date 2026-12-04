export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebase/config";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  updateDoc,
} from "@/lib/firebase/serverDb";

function isNonCountableRecord(data: any): boolean {
  if (!data) return true;
  if (data.status === "CANCELLED" || data.paymentStatus === "FAILED") return true;
  const idStr = String(data.id || "").toLowerCase();
  const regIdStr = String(data.registrationId || "").toLowerCase();
  if (idStr.startsWith("hub-") || regIdStr.startsWith("hub-")) return true;
  if (data.isTestPass || idStr.includes("test-pass")) return true;
  return false;
}

/**
 * Authoritative server-side event capacity check.
 * Queries active registrations via Admin SDK bridge, auto-shifts event status
 * to "Registration Closed" in Firestore when maxRegistrations is reached.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const slug = (searchParams.get("slug") || "").trim();
    const id = (searchParams.get("id") || "").trim();

    if (!slug && !id) {
      return NextResponse.json({ error: "Event slug or id is required" }, { status: 400 });
    }

    if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      return NextResponse.json({ activeCount: 0, maxRegistrations: null, isFull: false });
    }

    // 1. Resolve canonical event document
    let eventDocSnap: any = null;
    if (id) {
      const candidate = await getDoc(doc(db, "events", id)).catch(() => null);
      if (candidate?.exists()) eventDocSnap = candidate;
    }
    if (!eventDocSnap && slug) {
      const candidate = await getDoc(doc(db, "events", slug)).catch(() => null);
      if (candidate?.exists()) eventDocSnap = candidate;
    }
    if (!eventDocSnap && slug) {
      const qSnap = await getDocs(query(collection(db, "events"), where("slug", "==", slug))).catch(() => null);
      if (qSnap && !qSnap.empty) eventDocSnap = qSnap.docs[0];
    }

    const eventData = eventDocSnap?.exists() ? eventDocSnap.data() : null;
    const maxRegistrations =
      eventData && typeof eventData.maxRegistrations === "number" && eventData.maxRegistrations > 0
        ? Math.floor(eventData.maxRegistrations)
        : null;

    if (!maxRegistrations) {
      return NextResponse.json({
        activeCount: 0,
        maxRegistrations: null,
        isFull: false,
        status: eventData?.status || null,
      });
    }

    // 2. Count all active registrations matching eventSlug OR eventId (deduplicated)
    const eventSlug = String(eventData?.slug || slug || "").trim();
    const eventId = String(eventData?.id || id || "").trim();

    const queries: Promise<any>[] = [];
    if (eventSlug) {
      queries.push(getDocs(query(collection(db, "registrations"), where("eventSlug", "==", eventSlug))));
    }
    if (eventId && eventId !== eventSlug) {
      queries.push(getDocs(query(collection(db, "registrations"), where("eventId", "==", eventId))));
    } else if (eventId) {
      queries.push(getDocs(query(collection(db, "registrations"), where("eventId", "==", eventId))));
    }

    const snaps = await Promise.allSettled(queries);
    const seenIds = new Set<string>();
    let activeCount = 0;

    for (const res of snaps) {
      if (res.status === "fulfilled" && res.value?.docs) {
        for (const d of res.value.docs) {
          if (seenIds.has(d.id)) continue;
          seenIds.add(d.id);
          const data = { id: d.id, ...d.data() };
          if (!isNonCountableRecord(data)) {
            activeCount++;
          }
        }
      }
    }

    const isFull = activeCount >= maxRegistrations;

    // 3. Auto-shift event status to "Registration Closed" in Firestore when cap is reached
    if (
      isFull &&
      eventDocSnap?.exists() &&
      (eventData?.status === "Registration Open" || eventData?.status === "Dates Coming Soon (Open)")
    ) {
      try {
        await updateDoc(doc(db, "events", eventDocSnap.id), {
          status: "Registration Closed",
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.warn("[capacity] Could not auto-close event status:", err);
      }
    }

    return NextResponse.json({
      activeCount,
      maxRegistrations,
      isFull,
      status: isFull ? "Registration Closed" : (eventData?.status || null),
    });
  } catch (error) {
    console.error("[capacity] Error checking event capacity:", error);
    return NextResponse.json({ activeCount: 0, maxRegistrations: null, isFull: false }, { status: 200 });
  }
}
