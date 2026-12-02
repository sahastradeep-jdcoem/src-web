import { NextRequest } from "next/server";
import { verifyCallerSession } from "@/lib/rbac/authorization";

export interface VerifiedAdminResult {
  authorized: boolean;
  email?: string;
  uid?: string;
  role?: string;
  error?: string;
}

/**
 * Authoritatively verifies that an incoming API request originates from an
 * authenticated global administrator (OWNER or ADMIN) via `/access_control/{uid}`.
 * Never trusts client-provided roles or legacy collections.
 */
export async function verifyAdminRequest(req: NextRequest): Promise<VerifiedAdminResult> {
  const session = await verifyCallerSession(req);
  if (!session.ok) {
    return { authorized: false, error: session.error };
  }
  const { caller } = session;
  if (!caller.isAdmin) {
    return {
      authorized: false,
      email: caller.email,
      uid: caller.uid,
      error: `Forbidden: User ${caller.email} does not hold global OWNER or ADMIN clearance.`,
    };
  }
  return {
    authorized: true,
    email: caller.email,
    uid: caller.uid,
    role: caller.resolved.accessLevel || "ADMIN",
  };
}
