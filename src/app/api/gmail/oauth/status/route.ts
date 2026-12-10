import { NextRequest, NextResponse } from "next/server";
import {
  clearGmailSenderConnection,
  getGmailOAuthConfig,
  getStoredGmailConnection,
  getStoredGmailSenderConnection,
  saveGmailOAuthConfig,
} from "@/lib/payments/gmailOAuth";

declare global {
  var _latestGmailAuthToken: any;
}

export async function GET(req: NextRequest) {
  try {
    const purpose = req.nextUrl.searchParams.get("purpose");
    const config = await getGmailOAuthConfig();

    if (purpose === "sender") {
      const senderConn = await getStoredGmailSenderConnection();
      const connected = Boolean(
        senderConn?.connected &&
          (senderConn.accessToken || senderConn.refreshToken)
      );
      return NextResponse.json({
        success: true,
        hasCredentials: Boolean(config?.clientId && config?.clientSecret),
        connection: {
          connected,
          email: connected ? senderConn?.email || null : null,
          name: connected ? senderConn?.name || null : null,
          connectedAt: connected ? senderConn?.connectedAt || null : null,
          hasTokens: Boolean(senderConn?.accessToken || senderConn?.refreshToken),
        },
      });
    }

    const connection = await getStoredGmailConnection();

    const cookieConnected =
      req.cookies.get("src_gmail_connected")?.value === "true" ||
      req.cookies.get("src_gmail_connected_shared")?.value === "true";
    const cookieEmail =
      req.cookies.get("src_gmail_email")?.value ||
      req.cookies.get("src_gmail_email_shared")?.value;

    const pending = typeof global !== "undefined" ? (global as any)._latestGmailAuthToken : null;

    let isConnected = false;
    if (connection && connection.connected === false) {
      isConnected = false;
    } else if (connection?.connected && (connection?.email || connection?.accessToken || connection?.refreshToken)) {
      isConnected = true;
    } else if (pending?.connected && (pending?.email || pending?.accessToken)) {
      isConnected = true;
    } else if (cookieConnected && cookieEmail) {
      isConnected = true;
    }

    const activeEmail = connection?.connected !== false ? (connection?.email || pending?.email || cookieEmail || null) : null;

    return NextResponse.json({
      success: true,
      hasCredentials: Boolean(config?.clientId && config?.clientSecret),
      clientId: config?.clientId ? `${config.clientId.slice(0, 12)}...` : null,
      connection: {
        connected: isConnected,
        email: activeEmail,
        name: isConnected ? (connection?.name || pending?.name || null) : null,
        avatar: isConnected ? (connection?.avatar || pending?.avatar || null) : null,
        connectedAt: isConnected ? (connection?.connectedAt || pending?.connectedAt || null) : null,
        lastSyncedAt: isConnected ? (connection?.lastSyncedAt || null) : null,
        tenureId: isConnected ? (connection?.tenureId || "2026-2027") : null,
        hasTokens: Boolean(connection?.accessToken || connection?.refreshToken || pending?.accessToken)
      }
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { clientId, clientSecret } = body;

    if (!clientId || !clientSecret) {
      return NextResponse.json({ success: false, error: "Missing Client ID or Client Secret" }, { status: 400 });
    }

    const result = await saveGmailOAuthConfig(clientId, clientSecret);
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || "Failed to persist credentials" }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const purpose = req.nextUrl.searchParams.get("purpose");
    if (purpose === "sender") {
      await clearGmailSenderConnection();
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ success: false, error: "Unsupported disconnect target" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
