import { NextRequest, NextResponse } from "next/server";
import {
  collection,
  getDocs,
  limit,
  query,
  writeBatch,
  db,
} from "@/lib/firebase/serverDb";
import { verifyCallerAuth } from "@/lib/firebase/authServer";
import { parseDateStringToTimestamp } from "@/lib/eventsStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

async function isAuthorizedCleanup(req: NextRequest): Promise<boolean> {
  // 1. Vercel Cron header / CRON_SECRET
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization") || "";
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }
  if (req.headers.get("x-vercel-cron") === "1") {
    return true;
  }

  // 2. Webhook secret
  const webhookSecret = process.env.UPI_WEBHOOK_SECRET;
  const providedSecret =
    req.headers.get("x-src-webhook-key") ||
    req.nextUrl.searchParams.get("secret") ||
    "";
  if (webhookSecret && providedSecret === webhookSecret) {
    return true;
  }

  // 3. Authenticated Admin
  const caller = await verifyCallerAuth(req);
  return Boolean(caller.authenticated && caller.isAdmin);
}

async function runCleanup() {
  if (!db && !process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
  }

  const nowMs = Date.now();
  const eventsSnap = await getDocs(query(collection(db, "events"), limit(500)));

  const expiredEventNames = new Set<string>();
  const expiredEventsMeta: Array<{ id: string; name: string; completedAtMs: number }> = [];

  for (const d of eventsSnap.docs) {
    const ev = d.data();
    const statusLower = String(ev?.status || "").toLowerCase().trim();
    if (statusLower !== "completed") continue;

    let completedMs = 0;
    if (ev?.completedAt) {
      const parsed = new Date(ev.completedAt).getTime();
      if (!isNaN(parsed)) completedMs = parsed;
    }
    if (!completedMs) {
      const fallbackDate = ev?.rawEndDate || ev?.endDate || ev?.rawDate || ev?.date;
      if (fallbackDate) {
        const ts = parseDateStringToTimestamp(String(fallbackDate), true);
        if (ts) completedMs = ts;
      }
    }

    if (completedMs > 0 && nowMs - completedMs >= SEVEN_DAYS_MS) {
      const cleanName = String(ev?.name || "").toLowerCase().trim();
      if (cleanName) {
        expiredEventNames.add(cleanName);
        expiredEventsMeta.push({ id: d.id, name: ev.name, completedAtMs: completedMs });
      }
    }
  }

  if (expiredEventNames.size === 0) {
    return NextResponse.json({
      success: true,
      deletedCount: 0,
      expiredEventsCount: 0,
      message: "No events have been completed for >= 7 days.",
    });
  }

  // Scan upi_webhook_logs (never touches verified_upi_payments or registrations)
  const logsSnap = await getDocs(query(collection(db, "upi_webhook_logs"), limit(500)));
  const docsToDelete: any[] = [];

  for (const logDoc of logsSnap.docs) {
    const logData = logDoc.data();
    const matchedEvt = String(logData?.matchedEventName || "").toLowerCase().trim();
    if (!matchedEvt || !expiredEventNames.has(matchedEvt)) continue;

    // Extra safety guard: signal itself must also be at least 7 days old
    const receivedMs = logData?.receivedAt ? new Date(logData.receivedAt).getTime() : 0;
    if (!receivedMs || isNaN(receivedMs) || nowMs - receivedMs < SEVEN_DAYS_MS) {
      continue;
    }

    docsToDelete.push(logDoc.ref);
  }

  let deletedCount = 0;
  for (let i = 0; i < docsToDelete.length; i += 400) {
    const chunk = docsToDelete.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
    deletedCount += chunk.length;
  }

  return NextResponse.json({
    success: true,
    deletedCount,
    expiredEventsCount: expiredEventsMeta.length,
    expiredEvents: expiredEventsMeta.map((e) => e.name),
  });
}

export async function GET(req: NextRequest) {
  if (!(await isAuthorizedCleanup(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return await runCleanup();
  } catch (err: any) {
    console.error("Cleanup signals GET error:", err);
    return NextResponse.json({ error: err?.message || "Cleanup failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await isAuthorizedCleanup(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return await runCleanup();
  } catch (err: any) {
    console.error("Cleanup signals POST error:", err);
    return NextResponse.json({ error: err?.message || "Cleanup failed" }, { status: 500 });
  }
}
