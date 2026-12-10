export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerAuth, checkRateLimit } from "@/lib/firebase/authServer";
import { db, collection, getDocs, limit, query, where } from "@/lib/firebase/serverDb";

export interface StudentTicketDTO {
  id: string;
  subject: string;
  message: string;
  eventName?: string;
  utrNumber?: string;
  submittedAt: string;
  status: string;
  adminNotes?: string;
  updatedAt?: string;
}

export async function GET(req: NextRequest) {
  try {
    const authRes = await verifyCallerAuth(req);
    if (!authRes.authenticated || !authRes.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateKey = `student_tickets:${authRes.uid || authRes.email}`;
    const rate = checkRateLimit(rateKey, 20, 60_000);
    if (!rate.allowed) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    if (!db) {
      return NextResponse.json({ tickets: [] });
    }

    const rawEmail = authRes.email.trim();
    const lowerEmail = rawEmail.toLowerCase();
    const colRef = collection(db, "contact_submissions");

    const queries = [getDocs(query(colRef, where("email", "==", lowerEmail), limit(25)))];
    if (rawEmail !== lowerEmail) {
      queries.push(getDocs(query(colRef, where("email", "==", rawEmail), limit(25))));
    }

    const results = await Promise.allSettled(queries);
    const ticketMap = new Map<string, StudentTicketDTO>();

    for (const res of results) {
      if (res.status !== "fulfilled" || !res.value?.docs) continue;
      for (const d of res.value.docs) {
        const data = d.data() as Record<string, any>;
        const submittedAt =
          data.submittedAt ||
          (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : "");
        const updatedAt =
          data.updatedAt ||
          (data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : "");

        ticketMap.set(d.id, {
          id: data.id || d.id,
          subject: data.subject || "(No Subject)",
          message: data.message || "",
          eventName: data.eventName || "",
          utrNumber: data.utrNumber || "",
          submittedAt,
          status: data.status || "new",
          adminNotes: data.adminNotes || "",
          updatedAt: typeof updatedAt === "string" ? updatedAt : "",
        });
      }
    }

    const tickets = Array.from(ticketMap.values()).sort((a, b) => {
      const tA = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
      const tB = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
      return tB - tA;
    });

    return NextResponse.json({ tickets });
  } catch (err) {
    console.warn("[/api/student/tickets] Error:", err);
    return NextResponse.json({ error: "Failed to load tickets" }, { status: 500 });
  }
}
