export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerAuth, checkRateLimit } from "@/lib/firebase/authServer";
import { db, doc, setDoc, serverTimestamp } from "@/lib/firebase/serverDb";
import { classifyTicketSubject, generateTicketCode, TicketMessage } from "@/types/support";

const PAYMENT_PASS_ISSUE_SUBJECT = "Payment Done, Pass Not Received";

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    const rate = checkRateLimit(`contact_post:${ip}`, 10, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many submissions. Please wait a minute before trying again." },
        { status: 429 }
      );
    }

    const body = await req.json();
    const name = String(body?.name || "").trim();
    const email = String(body?.email || "").trim().toLowerCase();
    const department = String(body?.department || "").trim();
    const subject = String(body?.subject || "").trim();
    const message = String(body?.message || "").trim();
    const eventId = String(body?.eventId || "").trim();
    const eventName = String(body?.eventName || "").trim();
    const organizerClubSlug = String(body?.organizerClubSlug || "").trim();
    const registrationId = String(body?.registrationId || "").trim();
    const utrNumber = String(body?.utrNumber || "").trim();
    const btId = String(body?.btId || "").trim().toUpperCase();
    const attachments: string[] = Array.isArray(body?.attachments)
      ? body.attachments.filter((u: unknown) => typeof u === "string" && u.startsWith("http")).slice(0, 2)
      : [];

    if (!name || !email || !subject || !message) {
      return NextResponse.json({ error: "Please fill in all required fields." }, { status: 400 });
    }

    if (message.length > 5000 || subject.length > 200) {
      return NextResponse.json({ error: "Subject or message exceeds maximum length." }, { status: 400 });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }

    if (subject === PAYMENT_PASS_ISSUE_SUBJECT && utrNumber.length !== 12) {
      return NextResponse.json(
        { error: "UTR / Transaction Reference Number must be exactly 12 characters." },
        { status: 400 }
      );
    }

    // Attach authenticated uid if user is signed in
    const authRes = await verifyCallerAuth(req).catch(() => ({ authenticated: false, uid: undefined }));
    const uid = authRes.authenticated ? authRes.uid : undefined;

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
      tenureId: String(body?.tenureId || "").trim() || "2026-2027",
      ...(uid ? { uid } : {}),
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
      deltaServerAt: serverTimestamp(),
      status: "new",
    };

    if (db) {
      await setDoc(doc(db, "support_tickets", submissionId), payload);
    }

    return NextResponse.json({
      success: true,
      id: submissionId,
      ticketCode,
      status: "new",
    });
  } catch (err: any) {
    console.error("[POST /api/contact] Error:", err?.message || err);
    return NextResponse.json({ error: "Failed to submit inquiry." }, { status: 500 });
  }
}
