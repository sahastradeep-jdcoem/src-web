import {
  getFreshAccessToken,
  getGmailOAuthConfig,
  getStoredGmailSenderConnection,
  saveGmailSenderConnection,
} from "@/lib/payments/gmailOAuth";

export interface SendGmailPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendGmailResult {
  sent: boolean;
  reason?: string;
  messageId?: string;
}

function toBase64Url(input: string): string {
  return Buffer.from(input, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function escapeHtml(str: string): string {
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildBrandedHtml(title: string, badge: string, bodyHtml: string, ctaLabel?: string, ctaUrl?: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;">
    <div style="background:#17458F;padding:20px 24px;color:#FFFFFF;">
      <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#FDBA74;">${escapeHtml(badge)}</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px;">${escapeHtml(title)}</div>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;color:#334155;">
      ${bodyHtml}
      ${
        ctaLabel && ctaUrl
          ? `<div style="margin-top:24px;">
               <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#E78023;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:13px;padding:12px 22px;border-radius:10px;">
                 ${escapeHtml(ctaLabel)}
               </a>
             </div>`
          : ""
      }
    </div>
    <div style="padding:16px 24px;background:#F8FAFC;border-top:1px solid #E2E8F0;font-size:11px;color:#64748B;">
      SAHASTRADEEP • Student Representative Council (SRC), JDCOEM Nagpur<br/>
      Sent from official SRC Desk (<a href="https://srcjdcoem.in" style="color:#17458F;">srcjdcoem.in</a>)
    </div>
  </div>
</body>
</html>`;
}

async function getValidSenderAccessToken(): Promise<{ token: string; fromEmail: string } | null> {
  const conn = await getStoredGmailSenderConnection();
  if (!conn || conn.connected === false) return null;

  const fromEmail = conn.email || "srcjdcoem@gmail.com";
  const now = Date.now();
  if (conn.accessToken && conn.expiresAt && conn.expiresAt > now + 60_000) {
    return { token: conn.accessToken, fromEmail };
  }

  if (!conn.refreshToken) return null;
  const config = await getGmailOAuthConfig();
  if (!config) return null;

  const refreshed = await getFreshAccessToken(conn.refreshToken, config);
  if (!refreshed) return null;

  await saveGmailSenderConnection({
    ...conn,
    accessToken: refreshed,
    expiresAt: now + 3500 * 1000,
  }).catch(() => {});

  return { token: refreshed, fromEmail };
}

export async function sendGmailNotification(payload: SendGmailPayload): Promise<SendGmailResult> {
  try {
    if (!payload.to || !payload.to.includes("@")) {
      return { sent: false, reason: "invalid_recipient" };
    }

    const auth = await getValidSenderAccessToken();
    if (!auth) {
      return { sent: false, reason: "sender_not_connected" };
    }

    const boundary = `src_boundary_${Date.now()}`;
    const mimeLines = [
      `From: SRC JDCOEM <${auth.fromEmail}>`,
      `To: ${payload.to.trim()}`,
      `Subject: =?UTF-8?B?${Buffer.from(payload.subject, "utf-8").toString("base64")}?=`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: 7bit",
      "",
      payload.text,
      "",
      `--${boundary}`,
      "Content-Type: text/html; charset=UTF-8",
      "Content-Transfer-Encoding: 7bit",
      "",
      payload.html,
      "",
      `--${boundary}--`,
    ];

    const raw = toBase64Url(mimeLines.join("\r\n"));
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn(`[gmailSender] send failed (${res.status}):`, errText.slice(0, 200));
      return { sent: false, reason: `gmail_api_${res.status}` };
    }

    const data = await res.json();
    return { sent: true, messageId: data.id };
  } catch (err: any) {
    console.warn("[gmailSender] unexpected error:", err?.message || err);
    return { sent: false, reason: "unexpected_error" };
  }
}

export function buildTicketReplyEmail(params: {
  studentName: string;
  ticketCode: string;
  subject: string;
  replyBody: string;
  statusLabel: string;
  origin?: string;
}): { subject: string; text: string; html: string } {
  const base = params.origin || "https://srcjdcoem.in";
  const trackUrl = `${base}/dashboard?tab=tickets`;
  const emailSubject = `[${params.ticketCode}] Update on your SRC Support Ticket: ${params.subject}`;
  const text = [
    `Hi ${params.studentName || "Student"},`,
    "",
    `The SRC Council has updated your support ticket (${params.ticketCode}).`,
    `Status: ${params.statusLabel}`,
    "",
    "Response:",
    params.replyBody,
    "",
    `Track or reply in your Student Dashboard: ${trackUrl}`,
  ].join("\n");

  const html = buildBrandedHtml(
    `Support Ticket ${params.ticketCode}`,
    `Status: ${params.statusLabel}`,
    `<p>Hi <strong>${escapeHtml(params.studentName || "Student")}</strong>,</p>
     <p>There is a new update on your support ticket <strong>${escapeHtml(params.subject)}</strong>:</p>
     <div style="margin:16px 0;padding:14px 16px;background:#F8FAFC;border-left:4px solid #17458F;border-radius:8px;white-space:pre-line;">${escapeHtml(params.replyBody)}</div>
     <p style="font-size:13px;color:#64748B;">You can reply directly or attach screenshots from your Student Dashboard.</p>`,
    "View & Reply in Dashboard",
    trackUrl
  );

  return { subject: emailSubject, text, html };
}

export function buildPassConfirmedEmail(params: {
  studentName: string;
  eventName: string;
  registrationId: string;
  ticketCode?: string;
  origin?: string;
}): { subject: string; text: string; html: string } {
  const base = params.origin || "https://srcjdcoem.in";
  const passUrl = `${base}/dashboard?tab=passes`;
  const emailSubject = `Pass Confirmed: ${params.eventName} (${params.registrationId})`;
  const text = [
    `Hi ${params.studentName || "Participant"},`,
    "",
    `Your payment has been verified and your Digital Delegate Pass for ${params.eventName} is now confirmed!`,
    `Registration ID: ${params.registrationId}`,
    params.ticketCode ? `Ticket Code: ${params.ticketCode}` : "",
    "",
    `View & download your QR pass: ${passUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  const html = buildBrandedHtml(
    "Your Event Pass is Confirmed!",
    "Official Delegate Accreditation",
    `<p>Hi <strong>${escapeHtml(params.studentName || "Participant")}</strong>,</p>
     <p>Your payment has been verified and your registration for <strong>${escapeHtml(params.eventName)}</strong> is now confirmed.</p>
     <div style="margin:16px 0;padding:14px 16px;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;color:#065F46;">
       <div><strong>Registration ID:</strong> ${escapeHtml(params.registrationId)}</div>
       ${params.ticketCode ? `<div style="margin-top:4px;"><strong>Ticket Code:</strong> ${escapeHtml(params.ticketCode)}</div>` : ""}
     </div>
     <p>Present your QR Digital Pass at the event check-in desk.</p>`,
    "Open My QR Pass",
    passUrl
  );

  return { subject: emailSubject, text, html };
}

export function buildCertificatePublishedEmail(params: {
  studentName: string;
  eventName: string;
  certificateId: string;
  origin?: string;
}): { subject: string; text: string; html: string } {
  const base = params.origin || "https://srcjdcoem.in";
  const certUrl = `${base}/verify/certificate/${encodeURIComponent(params.certificateId)}`;
  const dashUrl = `${base}/dashboard?tab=certificates`;
  const emailSubject = `Certificate Published: ${params.eventName} (${params.certificateId})`;
  const text = [
    `Congratulations ${params.studentName || "Participant"}!`,
    "",
    `Your official SRC certificate for ${params.eventName} has been published.`,
    `Certificate ID: ${params.certificateId}`,
    `Verify / View Certificate: ${certUrl}`,
    `Download from Dashboard: ${dashUrl}`,
  ].join("\n");

  const html = buildBrandedHtml(
    "Your Official Certificate is Ready!",
    "SRC Verified Credential",
    `<p>Congratulations <strong>${escapeHtml(params.studentName || "Participant")}</strong>!</p>
     <p>Your official certificate for <strong>${escapeHtml(params.eventName)}</strong> has been published.</p>
     <div style="margin:16px 0;padding:14px 16px;background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;color:#1E3A8A;">
       <div><strong>Certificate ID:</strong> ${escapeHtml(params.certificateId)}</div>
     </div>
     <p>You can download your high-resolution certificate from your Student Dashboard or share the public verification link.</p>`,
    "View Certificate",
    certUrl
  );

  return { subject: emailSubject, text, html };
}
