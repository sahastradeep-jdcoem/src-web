import { NextRequest, NextResponse } from "next/server";
import { getAdminAuth, getAdminDb, isAdminSdkConfigured } from "@/lib/firebase/admin";
import type { AccessLevel, AdminAccessRole, AdminCapability } from "./capabilities";
import type { AccessControlDocument } from "./roles";
import { resolveEffectivePermissions, type ResolvedPermissions } from "./permissionResolver";
import { isEntityOwnedByClub } from "./scopeValidation";
import { isServerBreakGlassOwnerEmail } from "./serverOwnerConfig";

export const ACCESS_CONTROL_COLLECTION = "access_control";
export const BREAKGLASS_OWNERS_COLLECTION = "breakglass_owners";

export interface ServerCallerContext {
  authenticated: boolean;
  uid: string;
  email: string;
  accessControl: AccessControlDocument | null;
  resolved: ResolvedPermissions;
  isBreakGlassOwner: boolean;
  isOwner: boolean;
  isAdmin: boolean; // OWNER or ADMIN
}

export type AuthGuardSuccess = {
  ok: true;
  caller: ServerCallerContext;
};

export type AuthGuardFailure = {
  ok: false;
  status: 401 | 403 | 503;
  error: string;
  response: NextResponse;
};

export type AuthGuardResult = AuthGuardSuccess | AuthGuardFailure;

function fail(status: 401 | 403 | 503, error: string): AuthGuardFailure {
  return {
    ok: false,
    status,
    error,
    response: NextResponse.json({ success: false, error }, { status }),
  };
}

/**
 * Cryptographically verifies Firebase ID token and resolves `/access_control/{uid}`
 * plus server-side break-glass recovery status. Never trusts client-provided roles.
 */
export async function verifyCallerSession(req: NextRequest): Promise<
  | { ok: true; caller: ServerCallerContext }
  | { ok: false; status: 401 | 503; error: string }
> {
  const authHeader = req.headers.get("authorization") || req.headers.get("x-admin-token") || "";
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : authHeader.trim();

  if (!idToken) {
    return { ok: false, status: 401, error: "Authorization required. Missing Bearer ID token." };
  }

  let uid = "";
  let email = "";

  if (isAdminSdkConfigured()) {
    const adminAuth = getAdminAuth();
    if (!adminAuth) {
      return { ok: false, status: 503, error: "Firebase Admin Auth unavailable." };
    }
    try {
      const decoded = await adminAuth.verifyIdToken(idToken, true);
      uid = decoded.uid;
      email = (decoded.email || "").toLowerCase().trim();
    } catch (err: any) {
      return { ok: false, status: 401, error: err?.message || "Invalid, expired, or revoked ID token." };
    }
  } else {
    const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
    if (!apiKey) {
      return { ok: false, status: 503, error: "Firebase authentication configuration missing." };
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
        return { ok: false, status: 401, error: "Invalid or expired Firebase ID token." };
      }
      const data = await verifyRes.json();
      const fbUser = data.users?.[0];
      if (!fbUser?.localId || !fbUser?.email) {
        return { ok: false, status: 401, error: "Caller identity could not be resolved." };
      }
      uid = fbUser.localId;
      email = fbUser.email.toLowerCase().trim();
    } catch {
      return { ok: false, status: 401, error: "Failed to verify Firebase ID token." };
    }
  }

  let accessControl: AccessControlDocument | null = null;
  let isBreakGlassDoc = false;

  const adminDb = getAdminDb();
  if (adminDb) {
    const acSnap = await adminDb.collection(ACCESS_CONTROL_COLLECTION).doc(uid).get();
    if (acSnap.exists) {
      accessControl = acSnap.data() as AccessControlDocument;
    }
    if (email) {
      const bgSnap = await adminDb.collection(BREAKGLASS_OWNERS_COLLECTION).doc(email).get();
      if (bgSnap.exists && bgSnap.data()?.active !== false) {
        isBreakGlassDoc = true;
      }
    }
  }

  const isBreakGlassOwner = isBreakGlassDoc || isServerBreakGlassOwnerEmail(email);

  // Break-glass owner always has synthetic OWNER permissions even if access_control doc is absent
  if (isBreakGlassOwner && (!accessControl || accessControl.active !== true || accessControl.accessLevel !== "OWNER")) {
    const now = new Date(0).toISOString();
    const syntheticOwnerDoc: AccessControlDocument = {
      uid,
      active: true,
      accessLevel: "OWNER",
      assignments: [
        {
          role: "OWNER",
          active: true,
          permissions: ["all"],
          grantedBy: "breakglass",
          grantedAt: now,
        },
      ],
      permissions: ["all"],
      email,
      createdAt: now,
      updatedAt: now,
      updatedBy: "breakglass",
      schemaVersion: 2,
    };
    const resolved = resolveEffectivePermissions(syntheticOwnerDoc);
    return {
      ok: true,
      caller: {
        authenticated: true,
        uid,
        email,
        accessControl: accessControl || syntheticOwnerDoc,
        resolved,
        isBreakGlassOwner: true,
        isOwner: true,
        isAdmin: true,
      },
    };
  }

  const resolved = resolveEffectivePermissions(accessControl);
  const isOwner = resolved.active && resolved.accessLevel === "OWNER";
  const isAdmin = isOwner || (resolved.active && resolved.accessLevel === "ADMIN");

  return {
    ok: true,
    caller: {
      authenticated: true,
      uid,
      email,
      accessControl,
      resolved,
      isBreakGlassOwner: false,
      isOwner,
      isAdmin,
    },
  };
}

export async function requireOwner(req: NextRequest): Promise<AuthGuardResult> {
  const session = await verifyCallerSession(req);
  if (!session.ok) return fail(session.status, session.error);
  if (!session.caller.isOwner) {
    return fail(403, "Forbidden: OWNER clearance is required for this operation.");
  }
  return { ok: true, caller: session.caller };
}

export async function requireAdmin(req: NextRequest): Promise<AuthGuardResult> {
  const session = await verifyCallerSession(req);
  if (!session.ok) return fail(session.status, session.error);
  if (!session.caller.isAdmin) {
    return fail(403, "Forbidden: Global OWNER or ADMIN clearance is required.");
  }
  return { ok: true, caller: session.caller };
}

export async function requireCapability(
  req: NextRequest,
  capability: AdminCapability
): Promise<AuthGuardResult> {
  const session = await verifyCallerSession(req);
  if (!session.ok) return fail(session.status, session.error);
  const { caller } = session;
  if (caller.isAdmin) return { ok: true, caller };
  if (!caller.resolved.active || (!caller.resolved.capabilities.has("all") && !caller.resolved.capabilities.has(capability))) {
    return fail(403, `Forbidden: Missing required capability '${capability}'.`);
  }
  return { ok: true, caller };
}

export async function requireClubAccess(
  req: NextRequest,
  club: { id?: string; slug?: string; name?: string }
): Promise<AuthGuardResult> {
  const session = await verifyCallerSession(req);
  if (!session.ok) return fail(session.status, session.error);
  const { caller } = session;
  if (caller.isAdmin) return { ok: true, caller };

  if (!caller.resolved.active) {
    return fail(403, "Forbidden: No active administrative assignment.");
  }

  const ownsClub = isEntityOwnedByClub(club, {
    uid: caller.uid,
    clubs: caller.resolved.clubs,
    clubIds: caller.resolved.clubIds,
    clubSlugs: caller.resolved.clubSlugs,
    clubNames: caller.resolved.clubNames,
    assignments: caller.resolved.assignments,
  });

  if (!ownsClub) {
    return fail(403, "Forbidden: Caller does not have ownership clearance for this club.");
  }
  return { ok: true, caller };
}

export async function requireEventAccess(
  req: NextRequest,
  eventId: string
): Promise<AuthGuardResult> {
  const session = await verifyCallerSession(req);
  if (!session.ok) return fail(session.status, session.error);
  const { caller } = session;
  if (caller.isAdmin) return { ok: true, caller };
  if (!caller.resolved.active) {
    return fail(403, "Forbidden: No active administrative assignment.");
  }

  const adminDb = getAdminDb();
  if (!adminDb) {
    return fail(503, "Database unavailable for event scope validation.");
  }

  const eventSnap = await adminDb.collection("events").doc(eventId).get();
  if (!eventSnap.exists) {
    return fail(403, "Forbidden: Target event does not exist or access denied.");
  }
  const eventData = eventSnap.data() || {};

  const ownsViaClub = isEntityOwnedByClub(eventData as any, {
    uid: caller.uid,
    clubs: caller.resolved.clubs,
    clubIds: caller.resolved.clubIds,
    clubSlugs: caller.resolved.clubSlugs,
    clubNames: caller.resolved.clubNames,
    assignments: caller.resolved.assignments,
  });

  const ownsViaCoordinator =
    caller.resolved.eventIds.includes(eventId) ||
    (eventData.id && caller.resolved.eventIds.includes(eventData.id)) ||
    (eventData.slug && caller.resolved.eventIds.includes(eventData.slug));

  if (!ownsViaClub && !ownsViaCoordinator) {
    return fail(403, "Forbidden: Caller is not authorized to manage this event.");
  }
  return { ok: true, caller };
}

export type { AccessLevel, AdminAccessRole, AdminCapability };
