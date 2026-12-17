export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerAuth } from "@/lib/firebase/authServer";
import {
  buildPassConfirmedEmail,
  buildTicketReplyEmail,
  sendGmailNotification,
} from "@/lib/email/gmailSender";

export async function POST(req: NextRequest) {
  try {
    const authRes = await verifyCallerAuth(req);
    if (!authRes.authenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!authRes.isAdmin) {
      return NextResponse.json({ error: "Forbidden: Admin access required" }, { status: 403 });
    }

    const body = await req.json();
    const type = body?.type as "ticket_reply" | "pass_confirmed";
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "srcjdcoem.in";
    const proto = req.headers.get("x-forwarded-proto") || "https";
    const origin = `${proto}://${host}`;

    if (type === "ticket_reply") {
      const { to, studentName, ticketCode, subject, replyBody, statusLabel } = body;
      if (!to || !replyBody) {
        return NextResponse.json({ sent: false, reason: "missing_fields" }, { status: 400 });
      }
      const email = buildTicketReplyEmail({
        studentName: studentName || "Student",
        ticketCode: ticketCode || "TICKET",
        subject: subject || "Support Query",
        replyBody,
        statusLabel: statusLabel || "Updated",
        origin,
      });
      const result = await sendGmailNotification({ to, ...email });
      return NextResponse.json(result);
    }

    if (type === "pass_confirmed") {
      const { to, studentName, eventName, registrationId, ticketCode } = body;
      if (!to || !eventName || !registrationId) {
        return NextResponse.json({ sent: false, reason: "missing_fields" }, { status: 400 });
      }
      const email = buildPassConfirmedEmail({
        studentName: studentName || "Participant",
        eventName,
        registrationId,
        ticketCode,
        origin,
      });
      const result = await sendGmailNotification({ to, ...email });
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Unknown notification type" }, { status: 400 });
  } catch (err: any) {
    console.warn("[/api/admin/notifications/email] Error:", err?.message || err);
    return NextResponse.json({ sent: false, error: "Notification dispatch failed" }, { status: 500 });
  }
}
