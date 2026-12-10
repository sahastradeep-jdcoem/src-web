export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerAuth, checkRateLimit } from "@/lib/firebase/authServer";
import { db, collection, doc, getDoc, getDocs, limit, query, setDoc, updateDoc, where } from "@/lib/firebase/serverDb";
import { classifyTicketSubject, generateTicketCode, getDisplayTicketCode, TicketMessage } from "@/types/support";

export interface StudentTicketDTO {
  id: string;
  ticketCode?: string;
  subject: string;
  message: string;
  category?: string;
  priority?: string;
  eventId?: string;
  eventName?: string;
  utrNumber?: string;
  attachments?: string[];
  messages?: TicketMessage[];
  unreadByStudent?: boolean;
  submittedAt: string;
  lastMessageAt?: string;
  status: string;
  adminNotes?: string;
  updatedAt?: string;
}

function mapDocToStudentDTO(docId: string, data: Record<string, any>): StudentTicketDTO {
  const submittedAt =
    data.submittedAt ||
    (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : "");
  const updatedAt =
    typeof data.updatedAt === "string"
      ? data.updatedAt
      : data.updatedAt?.toDate
      ? data.updatedAt.toDate().toISOString()
      : "";

  // Strip internal-only admin notes from student-visible thread
  const rawMessages: TicketMessage[] = Array.isArray(data.messages)
    ? data.messages.filter((m: any) => !m?.internalOnly)
    : [];

  return {
    id: data.id || docId,
    ticketCode: getDisplayTicketCode(data.id || docId, data.ticketCode),
    subject: data.subject || "(No Subject)",
    message: data.message || "",
    category: data.category || "general",
    priority: data.priority || "normal",
    eventId: data.eventId || "",
    eventName: data.eventName || "",
    utrNumber: data.utrNumber || "",
    attachments: Array.isArray(data.attachments) ? data.attachments : [],
    messages: rawMessages,
    unreadByStudent: Boolean(data.unreadByStudent),
    submittedAt,
    lastMessageAt: data.lastMessageAt || updatedAt || submittedAt,
    status: data.status || "new",
    adminNotes: data.adminNotes || "",
    updatedAt,
  };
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
    const colRef = collection(db, "support_tickets");
    const legacyColRef = collection(db, "contact_submissions");

    const queries = [
      getDocs(query(colRef, where("email", "==", lowerEmail), limit(25))),
      getDocs(query(legacyColRef, where("email", "==", lowerEmail), limit(25))),
    ];
    if (rawEmail !== lowerEmail) {
      queries.push(getDocs(query(colRef, where("email", "==", rawEmail), limit(25))));
      queries.push(getDocs(query(legacyColRef, where("email", "==", rawEmail), limit(25))));
    }
    if (authRes.uid) {
      queries.push(getDocs(query(colRef, where("uid", "==", authRes.uid), limit(25))));
      queries.push(getDocs(query(legacyColRef, where("uid", "==", authRes.uid), limit(25))));
    }

    const results = await Promise.allSettled(queries);
    const ticketMap = new Map<string, StudentTicketDTO>();

    for (const res of results) {
      if (res.status !== "fulfilled" || !res.value?.docs) continue;
      for (const d of res.value.docs) {
        ticketMap.set(d.id, mapDocToStudentDTO(d.id, d.data() as Record<string, any>));
      }
    }

    const tickets = Array.from(ticketMap.values()).sort((a, b) => {
      const tA = (a.lastMessageAt || a.submittedAt) ? new Date(a.lastMessageAt || a.submittedAt).getTime() : 0;
      const tB = (b.lastMessageAt || b.submittedAt) ? new Date(b.lastMessageAt || b.submittedAt).getTime() : 0;
      return tB - tA;
    });

    return NextResponse.json({ tickets });
  } catch (err) {
    console.warn("[/api/student/tickets GET] Error:", err);
    return NextResponse.json({ error: "Failed to load tickets" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authRes = await verifyCallerAuth(req);
    if (!authRes.authenticated || !authRes.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = checkRateLimit(`student_ticket_create:${authRes.uid || authRes.email}`, 8, 60_000);
    if (!rate.allowed) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const body = await req.json();
    const name = String(body?.name || "Student").trim();
    const email = authRes.email.trim().toLowerCase();
    const department = String(body?.department || "").trim();
    const btId = String(body?.btId || "").trim().toUpperCase();
    const subject = String(body?.subject || "").trim();
    const message = String(body?.message || "").trim();
    const eventId = String(body?.eventId || "").trim();
    const eventName = String(body?.eventName || "").trim();
    const organizerClubSlug = String(body?.organizerClubSlug || "").trim();
    const registrationId = String(body?.registrationId || "").trim();
    const utrNumber = String(body?.utrNumber || "").trim();
    const attachments: string[] = Array.isArray(body?.attachments)
      ? body.attachments.filter((u: unknown) => typeof u === "string" && u.startsWith("http")).slice(0, 2)
      : [];

    if (!subject || !message) {
      return NextResponse.json({ error: "Subject and message are required." }, { status: 400 });
    }
    if (subject === "Payment Done, Pass Not Received" && utrNumber.length !== 12) {
      return NextResponse.json({ error: "UTR Number must be exactly 12 characters." }, { status: 400 });
    }

    const now = new Date().toISOString();
    const submissionId = `contact_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const ticketCode = generateTicketCode();
    const triage = classifyTicketSubject(subject);

    const initialMsg: TicketMessage = {
      id: `msg_${Date.now()}`,
      senderRole: "student",
      senderName: name,
      senderEmail: email,
      body: message,
      ...(attachments.length > 0 ? { attachments } : {}),
      createdAt: now,
    };

    const payload: Record<string, any> = {
      id: submissionId,
      ticketCode,
      uid: authRes.uid,
      ...(btId ? { btId } : {}),
      name,
      email,
      department,
      subject,
      message,
      category: triage.category,
      priority: triage.priority,
      assignedRole: triage.assignedRole,
      ...(eventId ? { eventId } : {}),
      ...(eventName ? { eventName } : {}),
      ...(organizerClubSlug ? { organizerClubSlug } : {}),
      ...(registrationId ? { registrationId } : {}),
      utrNumber,
      ...(attachments.length > 0 ? { attachments } : {}),
      messages: [initialMsg],
      unreadByAdmin: true,
      unreadByStudent: false,
      lastMessageAt: now,
      submittedAt: now,
      createdAt: new Date(),
      status: "new",
    };

    if (db) {
      await setDoc(doc(db, "support_tickets", submissionId), payload);
    }

    return NextResponse.json({
      success: true,
      ticket: mapDocToStudentDTO(submissionId, payload),
    });
  } catch (err) {
    console.warn("[/api/student/tickets POST] Error:", err);
    return NextResponse.json({ error: "Failed to create ticket" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const authRes = await verifyCallerAuth(req);
    if (!authRes.authenticated || !authRes.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = checkRateLimit(`student_ticket_patch:${authRes.uid || authRes.email}`, 25, 60_000);
    if (!rate.allowed) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    if (!db) {
      return NextResponse.json({ error: "Database unavailable" }, { status: 500 });
    }

    const body = await req.json();
    const ticketId = String(body?.ticketId || "").trim();
    const action = String(body?.action || "").trim();
    if (!ticketId || !action) {
      return NextResponse.json({ error: "Missing ticketId or action" }, { status: 400 });
    }

    let docRef = doc(db, "support_tickets", ticketId);
    let snap = await getDoc(docRef);
    if (!snap.exists()) {
      docRef = doc(db, "contact_submissions", ticketId);
      snap = await getDoc(docRef);
    }
    if (!snap.exists()) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const data = snap.data() as Record<string, any>;
    const lowerEmail = authRes.email.trim().toLowerCase();
    const isOwner =
      (data.uid && data.uid === authRes.uid) ||
      (data.email && String(data.email).trim().toLowerCase() === lowerEmail);

    if (!isOwner) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const now = new Date().toISOString();
    const existingMessages: TicketMessage[] = Array.isArray(data.messages) ? data.messages : [];

    if (action === "mark_read") {
      await updateDoc(docRef, { unreadByStudent: false });
      return NextResponse.json({ success: true });
    }

    if (action === "reply") {
      const replyBody = String(body?.body || "").trim();
      const attachments: string[] = Array.isArray(body?.attachments)
        ? body.attachments.filter((u: unknown) => typeof u === "string" && u.startsWith("http")).slice(0, 2)
        : [];
      if (!replyBody && attachments.length === 0) {
        return NextResponse.json({ error: "Reply message cannot be empty" }, { status: 400 });
      }
      if (replyBody.length > 4000) {
        return NextResponse.json({ error: "Reply too long" }, { status: 400 });
      }

      const newMsg: TicketMessage = {
        id: `msg_${Date.now()}`,
        senderRole: "student",
        senderName: String(body?.senderName || data.name || "Student").trim(),
        senderEmail: lowerEmail,
        body: replyBody || "(Attachment sent)",
        ...(attachments.length > 0 ? { attachments } : {}),
        createdAt: now,
      };

      const currentStatus = (data.status || "new").toLowerCase();
      const nextStatus =
        currentStatus === "awaiting_student" || currentStatus === "resolved" || currentStatus === "closed"
          ? "in_progress"
          : data.status || "new";

      await updateDoc(docRef, {
        messages: [...existingMessages, newMsg],
        status: nextStatus,
        unreadByAdmin: true,
        unreadByStudent: false,
        lastMessageAt: now,
        updatedAt: now,
      });

      const updatedSnap = await getDoc(docRef);
      return NextResponse.json({
        success: true,
        ticket: mapDocToStudentDTO(ticketId, updatedSnap.data() as Record<string, any>),
      });
    }

    if (action === "reopen" || action === "close") {
      const nextStatus = action === "reopen" ? "in_progress" : "closed";
      const sysMsg: TicketMessage = {
        id: `msg_${Date.now()}`,
        senderRole: "system",
        senderName: "System",
        body: action === "reopen" ? "Ticket reopened by student." : "Ticket closed by student.",
        createdAt: now,
      };
      await updateDoc(docRef, {
        messages: [...existingMessages, sysMsg],
        status: nextStatus,
        unreadByAdmin: action === "reopen",
        unreadByStudent: false,
        lastMessageAt: now,
        updatedAt: now,
      });

      const updatedSnap = await getDoc(docRef);
      return NextResponse.json({
        success: true,
        ticket: mapDocToStudentDTO(ticketId, updatedSnap.data() as Record<string, any>),
      });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    console.warn("[/api/student/tickets PATCH] Error:", err);
    return NextResponse.json({ error: "Failed to update ticket" }, { status: 500 });
  }
}
