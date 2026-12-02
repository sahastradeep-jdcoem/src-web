import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { verifyCallerSession, type ServerCallerContext } from "@/lib/rbac/authorization";

export interface AuthVerificationResult {
  authenticated: boolean;
  uid?: string;
  email?: string;
  isAdmin: boolean;
  role?: string;
  caller?: ServerCallerContext;
  token?: DecodedIdToken;
  error?: string;
}

/**
 * Verifies a Firebase ID Token from the Authorization: Bearer <token> header
 * and resolves whether the caller holds active global ADMIN/OWNER or `payments` capability
 * via `/access_control/{uid}`.
 */
export async function verifyCallerAuth(req: NextRequest): Promise<AuthVerificationResult> {
  const session = await verifyCallerSession(req);
  if (!session.ok) {
    return { authenticated: false, isAdmin: false, error: session.error };
  }

  const { caller } = session;
  const hasFinancialOrAdminAccess =
    caller.isAdmin ||
    (caller.resolved.active &&
      (caller.resolved.capabilities.has("all") || caller.resolved.capabilities.has("payments")));

  return {
    authenticated: true,
    uid: caller.uid,
    email: caller.email,
    isAdmin: hasFinancialOrAdminAccess,
    role: caller.resolved.primaryRole || "STUDENT",
    caller,
  };
}

/**
 * Simple in-memory sliding-window rate limiter per serverless instance.
 */
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(
  key: string,
  maxRequests = 30,
  windowMs = 60_000
): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1 };
  }
  if (bucket.count >= maxRequests) {
    return { allowed: false, remaining: 0 };
  }
  bucket.count += 1;
  return { allowed: true, remaining: Math.max(0, maxRequests - bucket.count) };
}
