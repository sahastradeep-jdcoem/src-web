export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerAuth, checkRateLimit } from "@/lib/firebase/authServer";
import { db, collection, getDocs, limit, query, where } from "@/lib/firebase/serverDb";

export interface ClaimableCheckoutSessionDTO {
  orderId: string;
  eventId: string;
  eventSlug: string;
  eventName: string;
  amount: number;
  createdAt: string;
  expiresAt: string;
  status: string;
  submittedUtr?: string;
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/**
 * GET /api/student/pending-sessions
 * On-demand cross-device lookup for a student's recent EXPIRED / timed-out checkout sessions (< 24h).
 * Strictly bounded (limit 5) and rate-limited to protect Firestore read quotas.
 */
export async function GET(req: NextRequest) {
  try {
    const authRes = await verifyCallerAuth(req);
    if (!authRes.authenticated || !authRes.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateKey = `student_pending_sessions:${authRes.uid || authRes.email}`;
    const rate = checkRateLimit(rateKey, 15, 60_000);
    if (!rate.allowed) {
      return NextResponse.json({ error: "Too many requests. Please wait a moment." }, { status: 429 });
    }

    if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      return NextResponse.json({ sessions: [] });
    }

    const rawEmail = authRes.email.trim();
    const lowerEmail = rawEmail.toLowerCase();
    const sessionsCol = collection(db, "active_checkout_sessions");

    const queries = [getDocs(query(sessionsCol, where("email", "==", lowerEmail), limit(5)))];
    if (rawEmail !== lowerEmail) {
      queries.push(getDocs(query(sessionsCol, where("email", "==", rawEmail), limit(5))));
    }

    const results = await Promise.allSettled(queries);
    const nowMs = Date.now();
    const byEvent = new Map<string, ClaimableCheckoutSessionDTO>();

    for (const res of results) {
      if (res.status !== "fulfilled" || !res.value?.docs) continue;
      for (const docSnap of res.value.docs) {
        const s = docSnap.data() as Record<string, any>;
        const orderId = String(s.orderId || docSnap.id).trim();
        const status = String(s.status || "").toUpperCase();
        if (!orderId || status === "COMPLETED" || status === "PAID") continue;

        const createdMs = s.createdAt ? new Date(s.createdAt).getTime() : 0;
        if (!createdMs || isNaN(createdMs) || nowMs - createdMs > TWENTY_FOUR_HOURS_MS) continue;

        const expiresMs = s.expiresAt ? new Date(s.expiresAt).getTime() : 0;
        const isTimedOut = status === "EXPIRED" || (status === "WAITING" && expiresMs > 0 && nowMs > expiresMs);
        if (!isTimedOut) continue;

        const regDraft = s.registrationData;
        if (!regDraft || typeof regDraft !== "object") continue;

        const eventId = String(s.eventId || regDraft.eventId || "").trim();
        const eventSlug = String(s.eventSlug || regDraft.eventSlug || "").trim();
        const eventName = String(s.eventName || regDraft.eventName || regDraft.eventTitle || "SRC Event").trim();
        const groupKey = (eventId || eventSlug || eventName).toLowerCase();
        if (!groupKey) continue;

        const existing = byEvent.get(groupKey);
        const existingMs = existing?.createdAt ? new Date(existing.createdAt).getTime() : 0;
        if (!existing || createdMs > existingMs) {
          byEvent.set(groupKey, {
            orderId,
            eventId: eventId || eventSlug,
            eventSlug,
            eventName,
            amount: Number(s.amount || regDraft.amountPaid || 0),
            createdAt: String(s.createdAt || ""),
            expiresAt: String(s.expiresAt || ""),
            status: "EXPIRED",
            submittedUtr: s.submittedUtr ? String(s.submittedUtr) : undefined,
          });
        }
      }
    }

    const sessions = Array.from(byEvent.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return NextResponse.json({ sessions });
  } catch (err) {
    console.warn("[/api/student/pending-sessions GET] Error:", err);
    return NextResponse.json({ error: "Failed to check incomplete payments" }, { status: 500 });
  }
}
