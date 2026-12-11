import { NextRequest, NextResponse } from "next/server";
import { requireOwner } from "@/lib/rbac/authorization";
import { db, collection, doc, getDocs, writeBatch, serverTimestamp } from "@/lib/firebase/serverDb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TARGET_COLLECTIONS = [
  "registrations",
  "certificates",
  "events",
  "hub_responses",
  "support_tickets",
] as const;

/**
 * POST /api/admin/delta-backfill
 * Owner-only one-time utility to stamp `deltaServerAt: serverTimestamp()` on any legacy
 * documents missing `deltaServerAt` so they participate in Delta Sync queries.
 */
export async function POST(req: NextRequest) {
  const guard = await requireOwner(req);
  if (!guard.ok) return guard.response;

  if (!db) {
    return NextResponse.json({ success: false, error: "Firestore not configured." }, { status: 503 });
  }

  try {
    const summary: Record<string, { scanned: number; stamped: number }> = {};

    for (const colName of TARGET_COLLECTIONS) {
      const snap = await getDocs(collection(db, colName));
      const missingDocs = snap.docs.filter((d) => !d.data()?.deltaServerAt);

      let stamped = 0;
      for (let i = 0; i < missingDocs.length; i += 400) {
        const chunk = missingDocs.slice(i, i + 400);
        const batch = writeBatch(db) as any;
        for (const d of chunk) {
          batch.set(doc(db, colName, d.id), { deltaServerAt: serverTimestamp() }, { merge: true });
        }
        await batch.commit();
        stamped += chunk.length;
      }

      summary[colName] = { scanned: snap.size, stamped };
    }

    return NextResponse.json({ success: true, summary });
  } catch (err: any) {
    console.error("[/api/admin/delta-backfill] Error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Delta backfill failed." },
      { status: 500 }
    );
  }
}
