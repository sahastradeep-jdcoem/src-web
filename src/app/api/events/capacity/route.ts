export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { invalidatePublicCatalogTags } from "@/lib/publicCatalogTags";
import { db } from "@/lib/firebase/config";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  query,
  where,
  limit,
  updateDoc,
  serverTimestamp,
} from "@/lib/firebase/serverDb";

const capacityCache = new Map<string, { payload: any; expiresAt: number }>();
const CAPACITY_CACHE_TTL_MS = 30_000;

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
    const refresh = searchParams.get("refresh") === "1";

    if (!slug && !id) {
      return NextResponse.json({ error: "Event slug or id is required" }, { status: 400 });
    }

    if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      return NextResponse.json({ activeCount: 0, maxRegistrations: null, isFull: false });
    }

    const cacheKey = `${slug}::${id}`;
    if (!refresh) {
      const cached = capacityCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return NextResponse.json(cached.payload);
      }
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
      const qSnap = await getDocs(query(collection(db, "events"), where("slug", "==", slug), limit(1))).catch(() => null);
      if (qSnap && !qSnap.empty) eventDocSnap = qSnap.docs[0];
    }

    const eventData = eventDocSnap?.exists() ? eventDocSnap.data() : null;
    const maxRegistrations =
      eventData && typeof eventData.maxRegistrations === "number" && eventData.maxRegistrations > 0
        ? Math.floor(eventData.maxRegistrations)
        : null;

    if (!maxRegistrations) {
      const payload = {
        activeCount: 0,
        maxRegistrations: null,
        isFull: false,
        status: eventData?.status || null,
      };
      capacityCache.set(cacheKey, { payload, expiresAt: Date.now() + CAPACITY_CACHE_TTL_MS });
      return NextResponse.json(payload);
    }

    if (eventData?.status === "Registration Closed" || eventData?.status === "Cancelled" || eventData?.isCancelled) {
      const payload = {
        activeCount: maxRegistrations,
        maxRegistrations,
        isFull: true,
        status: eventData.status,
      };
      capacityCache.set(cacheKey, { payload, expiresAt: Date.now() + CAPACITY_CACHE_TTL_MS });
      return NextResponse.json(payload);
    }

    // 2. Fast-path count via getCountFromServer (1 read per 1,000 index entries instead of downloading all docs)
    const eventSlug = String(eventData?.slug || slug || "").trim();
    const eventId = String(eventData?.id || id || "").trim();

    let activeCount = 0;
    let needsExactScan = false;

    try {
      const countQueries: Promise<number>[] = [];
      if (eventSlug) {
        countQueries.push(
          getCountFromServer(query(collection(db, "registrations"), where("eventSlug", "==", eventSlug)))
            .then((s) => Number(s.data().count || 0))
            .catch(() => -1)
        );
      }
      if (eventId && eventId !== eventSlug) {
        countQueries.push(
          getCountFromServer(query(collection(db, "registrations"), where("eventId", "==", eventId)))
            .then((s) => Number(s.data().count || 0))
            .catch(() => -1)
        );
      }

      const counts = await Promise.all(countQueries);
      if (counts.some((c) => c < 0)) {
        needsExactScan = true;
      } else {
        const upperBoundTotal = counts.reduce((maxVal, c) => Math.max(maxVal, c), 0);
        // If even the upper bound (including cancelled/failed) is below cap, we know for sure it's not full
        if (upperBoundTotal < maxRegistrations) {
          activeCount = upperBoundTotal;
        } else {
          // Near or at cap: run exact deduplicated non-cancelled check once (cached for 30s)
          needsExactScan = true;
        }
      }
    } catch {
      needsExactScan = true;
    }

    if (needsExactScan) {
      const queries: Promise<any>[] = [];
      if (eventSlug) {
        queries.push(getDocs(query(collection(db, "registrations"), where("eventSlug", "==", eventSlug))));
      }
      if (eventId && eventId !== eventSlug) {
        queries.push(getDocs(query(collection(db, "registrations"), where("eventId", "==", eventId))));
      }

      const snaps = await Promise.allSettled(queries);
      const seenIds = new Set<string>();
      activeCount = 0;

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
          deltaServerAt: serverTimestamp(),
        });
        invalidatePublicCatalogTags("events");
      } catch (err) {
        console.warn("[capacity] Could not auto-close event status:", err);
      }
    }

    const payload = {
      activeCount,
      maxRegistrations,
      isFull,
      status: isFull ? "Registration Closed" : (eventData?.status || null),
    };
    capacityCache.set(cacheKey, { payload, expiresAt: Date.now() + CAPACITY_CACHE_TTL_MS });
    return NextResponse.json(payload);
  } catch (error) {
    console.error("[capacity] Error checking event capacity:", error);
    return NextResponse.json({ activeCount: 0, maxRegistrations: null, isFull: false }, { status: 200 });
  }
}
