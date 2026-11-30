import { NextRequest } from "next/server";
import { getAdminAuth, getAdminDb, isAdminSdkConfigured } from "./admin";
import { verifyAdminRequest } from "@/lib/serverAuth";
import type { DecodedIdToken } from "firebase-admin/auth";

export interface AuthVerificationResult {
  authenticated: boolean;
  uid?: string;
  email?: string;
  isAdmin: boolean;
  role?: string;
  token?: DecodedIdToken;
  error?: string;
}

const PRIVILEGED_ROLES = new Set(["COUNCIL_ADMIN", "SUPER_ADMIN", "TREASURER", "OWNER"]);

/**
 * Verifies a Firebase ID Token from the Authorization: Bearer <token> header
 * and resolves whether the caller holds an active privileged admin/treasurer role.
 * Never treats a regular authenticated student login as an admin.
 */
export async function verifyCallerAuth(req: NextRequest): Promise<AuthVerificationResult> {
  const authHeader = req.headers.get("authorization") || "";
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!idToken) {
    return { authenticated: false, isAdmin: false, error: "Missing Bearer ID token" };
  }

  if (!isAdminSdkConfigured()) {
    // Fallback to Google Identity Toolkit + serverAuth when FIREBASE_SERVICE_ACCOUNT_KEY is not yet configured
    const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
    if (!apiKey) {
      return { authenticated: false, isAdmin: false, error: "Firebase auth config missing" };
    }
    try {
      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!verifyRes.ok) {
        return { authenticated: false, isAdmin: false, error: "Invalid or expired ID token" };
      }
      const data = await verifyRes.json();
      const user = data.users?.[0];
      if (!user || !user.email) {
        return { authenticated: false, isAdmin: false, error: "Identity could not be resolved" };
      }
      const adminRes = await verifyAdminRequest(req);
      return {
        authenticated: true,
        uid: user.localId,
        email: user.email.toLowerCase().trim(),
        isAdmin: adminRes.authorized,
        role: adminRes.role || "STUDENT",
      };
    } catch (err: any) {
      return { authenticated: false, isAdmin: false, error: err?.message || "Token verification failed" };
    }
  }

  const adminAuth = getAdminAuth();
  const adminDb = getAdminDb();
  if (!adminAuth || !adminDb) {
    return { authenticated: false, isAdmin: false, error: "Admin auth/db unavailable" };
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || "").toLowerCase().trim();
    const uid = decoded.uid;

    let isAdmin = false;
    let role = "STUDENT";

    const userSnap = await adminDb.collection("users").doc(uid).get();
    if (userSnap.exists) {
      const uData = userSnap.data() || {};
      if (uData.active !== false && typeof uData.role === "string") {
        role = uData.role;
        if (PRIVILEGED_ROLES.has(uData.role)) {
          isAdmin = true;
        }
      }
    }

    if (!isAdmin && email) {
      const accessSnap = await adminDb.collection("admin_access").doc(email).get();
      if (accessSnap.exists) {
        const aData = accessSnap.data() || {};
        if (aData.active !== false && typeof aData.role === "string" && PRIVILEGED_ROLES.has(aData.role)) {
          isAdmin = true;
          role = aData.role;
        }
      }
    }

    return {
      authenticated: true,
      uid,
      email,
      isAdmin,
      role,
      token: decoded,
    };
  } catch (err: any) {
    return {
      authenticated: false,
      isAdmin: false,
      error: err?.message || "Invalid or expired ID token",
    };
  }
}

/**
 * Simple in-memory sliding-window rate limiter per serverless instance.
 */
const rateLimitStore = new Map<string, number[]>();

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const timestamps = (rateLimitStore.get(key) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    rateLimitStore.set(key, timestamps);
    return { allowed: false, remaining: 0 };
  }
  timestamps.push(now);
  rateLimitStore.set(key, timestamps);
  if (rateLimitStore.size > 2000) {
    for (const [k, list] of rateLimitStore.entries()) {
      if (list.every((t) => now - t >= windowMs)) rateLimitStore.delete(k);
    }
  }
  return { allowed: true, remaining: maxRequests - timestamps.length };
}
