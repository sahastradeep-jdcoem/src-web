export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { verifyCallerAuth } from "@/lib/firebase/authServer";
import {
  buildCertificatePublishedEmail,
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
    const type = body?.type as "ticket_reply" | "pass_confirmed" | "certificates_published";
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

    if (type === "certificates_published") {
      const recipients = Array.isArray(body?.recipients) ? body.recipients : [];
      if (recipients.length === 0) {
        return NextResponse.json({ sentCount: 0, skippedCount: 0 });
      }

      // Cap single request at 100 emails and throttle ~450ms between sends to respect Gmail API limits
      const capped = recipients.slice(0, 100);
      let sentCount = 0;
      let skippedCount = 0;

      for (let i = 0; i < capped.length; i++) {
        const rec = capped[i];
        if (!rec?.email || !rec?.certificateId) {
          skippedCount++;
          continue;
        }
        const email = buildCertificatePublishedEmail({
          studentName: rec.name || "Participant",
          eventName: rec.eventName || "SRC Event",
          certificateId: rec.certificateId,
          origin,
        });
        const res = await sendGmailNotification({ to: rec.email, ...email });
        if (res.sent) {
          sentCount++;
        } else {
          skippedCount++;
          // If sender is not connected, stop early rather than retrying 100 times
          if (res.reason === "sender_not_connected") {
            skippedCount += capped.length - i - 1;
            return NextResponse.json({ sentCount, skippedCount, reason: res.reason });
          }
        }
        if (i < capped.length - 1) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }

      return NextResponse.json({ sentCount, skippedCount });
    }

    return NextResponse.json({ error: "Unknown notification type" }, { status: 400 });
  } catch (err: any) {
    console.warn("[/api/admin/notifications/email] Error:", err?.message || err);
    return NextResponse.json({ sent: false, error: "Notification dispatch failed" }, { status: 500 });
  }
}
