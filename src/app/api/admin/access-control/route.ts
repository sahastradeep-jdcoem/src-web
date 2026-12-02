import { NextRequest, NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import {
  ACCESS_CONTROL_COLLECTION,
  requireOwner,
} from "@/lib/rbac/authorization";
import { writeAdminAuditLog } from "@/lib/rbac/auditLogger";
import {
  VALID_ADMIN_ROLES,
  type AdminAccessRole,
} from "@/lib/rbac/capabilities";
import {
  deriveAccessLevel,
  getTrustedRolePermissions,
  resolveEffectivePermissions,
} from "@/lib/rbac/permissionResolver";
import { normalizeBtId } from "@/lib/rbac/scopeValidation";
import type {
  AccessControlAssignment,
  AdminAccessClubScope,
  AccessControlDocument,
  AuditLogAction,
} from "@/lib/rbac/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Resolve a target identifier (UID, BT ID, or Email) to a single verified Firebase Auth UID.
 * Rejects ambiguous or non-existent identities so BT ID spoofing cannot occur.
 */
async function resolveTargetIdentity(identifier: string): Promise<
  | { ok: true; uid: string; email: string; name: string; btId: string }
  | { ok: false; status: 400 | 404 | 409; error: string }
> {
  const adminDb = getAdminDb();
  const adminAuth = getAdminAuth();
  if (!adminDb || !adminAuth) {
    return { ok: false, status: 400, error: "Firebase Admin SDK is not configured on the server." };
  }

  const trimmed = identifier.trim();
  if (!trimmed) {
    return { ok: false, status: 400, error: "Target identifier (UID, BT ID, or Email) is required." };
  }

  // 1. Email lookup
  if (trimmed.includes("@")) {
    const cleanEmail = trimmed.toLowerCase();
    try {
      const authUser = await adminAuth.getUserByEmail(cleanEmail);
      const userSnap = await adminDb.collection("users").doc(authUser.uid).get();
      const uData = userSnap.exists ? userSnap.data() || {} : {};
      return {
        ok: true,
        uid: authUser.uid,
        email: (authUser.email || cleanEmail).toLowerCase(),
        name: uData.displayName || uData.name || authUser.displayName || "",
        btId: normalizeBtId(uData.btId || ""),
      };
    } catch {
      return {
        ok: false,
        status: 404,
        error: `No Firebase Auth account found for email '${cleanEmail}'. The user must sign in at least once first.`,
      };
    }
  }

  // 2. Direct UID lookup
  const directUserSnap = await adminDb.collection("users").doc(trimmed).get();
  if (directUserSnap.exists) {
    const uData = directUserSnap.data() || {};
    return {
      ok: true,
      uid: trimmed,
      email: (uData.email || "").toLowerCase(),
      name: uData.displayName || uData.name || "",
      btId: normalizeBtId(uData.btId || ""),
    };
  }

  // 3. BT ID / Employee ID lookup in /users (must be unique!)
  const cleanBt = normalizeBtId(trimmed);
  const btSnap = await adminDb.collection("users").where("btId", "==", cleanBt).get();
  if (btSnap.size > 1) {
    return {
      ok: false,
      status: 409,
      error: `Conflict: Multiple user accounts share BT ID '${cleanBt}'. Resolve duplicate accounts before granting access.`,
    };
  }
  if (btSnap.size === 1) {
    const docSnap = btSnap.docs[0];
    const uData = docSnap.data() || {};
    return {
      ok: true,
      uid: docSnap.id,
      email: (uData.email || "").toLowerCase(),
      name: uData.displayName || uData.name || "",
      btId: cleanBt,
    };
  }

  const empSnap = await adminDb.collection("users").where("employeeId", "==", cleanBt).get();
  if (empSnap.size === 1) {
    const docSnap = empSnap.docs[0];
    const uData = docSnap.data() || {};
    return {
      ok: true,
      uid: docSnap.id,
      email: (uData.email || "").toLowerCase(),
      name: uData.displayName || uData.name || "",
      btId: cleanBt,
    };
  }

  return {
    ok: false,
    status: 404,
    error: `No registered account found for '${trimmed}'. Ask the user to sign in and complete their profile first.`,
  };
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function buildFlattenedFields(doc: AccessControlDocument): AccessControlDocument {
  const resolved = resolveEffectivePermissions(doc);
  return stripUndefinedDeep({
    ...doc,
    accessLevel: resolved.active && resolved.accessLevel ? resolved.accessLevel : deriveAccessLevel(doc.assignments),
    permissions: resolved.active ? Array.from(resolved.capabilities) : [],
    clubIds: resolved.clubIds,
    clubSlugs: resolved.clubSlugs,
    clubNames: resolved.clubNames,
    eventIds: resolved.eventIds,
  });
}

export async function GET(req: NextRequest) {
  const guard = await requireOwner(req);
  if (!guard.ok) return guard.response;

  const adminDb = getAdminDb();
  if (!adminDb) {
    return NextResponse.json({ success: false, error: "Admin DB unavailable" }, { status: 503 });
  }

  const snap = await adminDb.collection(ACCESS_CONTROL_COLLECTION).get();
  const docs = snap.docs.map((d) => ({ ...(d.data() as AccessControlDocument), uid: d.id }));
  return NextResponse.json({ success: true, accessControl: docs });
}

export async function POST(req: NextRequest) {
  const guard = await requireOwner(req);
  if (!guard.ok) return guard.response;

  const { caller } = guard;
  const adminDb = getAdminDb();
  if (!adminDb) {
    return NextResponse.json({ success: false, error: "Admin DB unavailable" }, { status: 503 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const { operation, targetIdentifier, role, club, eventIds, title } = body as {
    operation?: string;
    targetIdentifier?: string;
    role?: AdminAccessRole;
    club?: AdminAccessClubScope;
    eventIds?: string[];
    title?: string;
  };

  if (!operation || !targetIdentifier) {
    return NextResponse.json(
      { success: false, error: "operation and targetIdentifier are required." },
      { status: 400 }
    );
  }

  if (role && !VALID_ADMIN_ROLES.has(role)) {
    return NextResponse.json({ success: false, error: `Invalid role '${role}'.` }, { status: 400 });
  }

  const target = await resolveTargetIdentity(targetIdentifier);
  if (!target.ok) {
    return NextResponse.json({ success: false, error: target.error }, { status: target.status });
  }

  const targetRef = adminDb.collection(ACCESS_CONTROL_COLLECTION).doc(target.uid);
  const now = new Date().toISOString();

  let previousDoc: AccessControlDocument | null = null;
  let updatedDoc: AccessControlDocument | null = null;
  let auditAction: AuditLogAction = "ACCESS_GRANTED";

  try {
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(targetRef);
      const existing = snap.exists ? (snap.data() as AccessControlDocument) : null;
      previousDoc = existing ? JSON.parse(JSON.stringify(existing)) : null;

      const assignments: AccessControlAssignment[] = Array.isArray(existing?.assignments)
        ? [...existing!.assignments]
        : [];

      if (operation === "GRANT_ASSIGNMENT") {
        if (!role) throw new Error("BAD_REQUEST: role is required for GRANT_ASSIGNMENT");
        const idx = assignments.findIndex((a) => a.role === role);
        const trustedPerms = getTrustedRolePermissions(role);

        if (role === "CLUB_OWNER" && club) {
          const prevClubs: AdminAccessClubScope[] = idx >= 0 && Array.isArray(assignments[idx].clubs)
            ? [...assignments[idx].clubs!]
            : [];
          const existsClub = prevClubs.some(
            (c) => (club.id && c.id === club.id) || (club.slug && c.slug === club.slug)
          );
          if (!existsClub) {
            prevClubs.push({ id: club.id, slug: club.slug, name: club.name });
          }
          const resolvedTitle = title || (idx >= 0 ? assignments[idx].title : undefined);
          const newEntry: AccessControlAssignment = {
            role: "CLUB_OWNER",
            active: true,
            permissions: trustedPerms,
            clubs: prevClubs,
            clubIds: prevClubs.map((c) => c.id).filter(Boolean),
            clubSlugs: prevClubs.map((c) => c.slug).filter(Boolean),
            clubNames: prevClubs.map((c) => c.name).filter(Boolean),
            ...(resolvedTitle ? { title: resolvedTitle } : {}),
            grantedBy: caller.uid,
            grantedAt: idx >= 0 ? assignments[idx].grantedAt : now,
          };
          if (idx >= 0) assignments[idx] = newEntry;
          else assignments.push(newEntry);
          auditAction = existsClub ? "ACCESS_GRANTED" : "CLUB_ADDED";
        } else {
          const prevEventIds = idx >= 0 && Array.isArray(assignments[idx].eventIds)
            ? [...assignments[idx].eventIds!]
            : [];
          const mergedEventIds = Array.from(new Set([...prevEventIds, ...(Array.isArray(eventIds) ? eventIds : [])]));
          const newEntry: AccessControlAssignment = {
            role,
            active: true,
            permissions: trustedPerms,
            ...(mergedEventIds.length > 0 ? { eventIds: mergedEventIds } : {}),
            ...(title ? { title } : {}),
            grantedBy: caller.uid,
            grantedAt: idx >= 0 ? assignments[idx].grantedAt : now,
          };
          if (idx >= 0) assignments[idx] = newEntry;
          else assignments.push(newEntry);
          auditAction = role === "OWNER" ? "OWNER_PROMOTED" : "ACCESS_GRANTED";
        }

        const nextDoc = buildFlattenedFields({
          uid: target.uid,
          active: true,
          accessLevel: deriveAccessLevel(assignments),
          assignments,
          email: target.email || existing?.email,
          name: target.name || existing?.name,
          btId: target.btId || existing?.btId,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          updatedBy: caller.uid,
          schemaVersion: 2,
        });
        tx.set(targetRef, nextDoc);
        updatedDoc = nextDoc;
      } else if (operation === "REMOVE_CLUB") {
        if (!club) throw new Error("BAD_REQUEST: club is required for REMOVE_CLUB");
        const targetKeys = new Set(
          [club.id, club.slug, club.name]
            .map((v) => String(v || "").trim().toLowerCase())
            .filter(Boolean)
        );
        const idx = assignments.findIndex((a) => a.role === "CLUB_OWNER");
        if (idx >= 0) {
          const remaining = (assignments[idx].clubs || []).filter((c) => {
            const cId = String(c.id || "").trim().toLowerCase();
            const cSlug = String(c.slug || "").trim().toLowerCase();
            const cName = String(c.name || "").trim().toLowerCase();
            return !targetKeys.has(cId) && !targetKeys.has(cSlug) && !targetKeys.has(cName);
          });
          if (remaining.length > 0) {
            assignments[idx] = {
              ...assignments[idx],
              clubs: remaining,
              clubIds: remaining.map((c) => c.id).filter(Boolean),
              clubSlugs: remaining.map((c) => c.slug).filter(Boolean),
              clubNames: remaining.map((c) => c.name).filter(Boolean),
            };
          } else {
            assignments[idx] = {
              ...assignments[idx],
              active: false,
              clubs: [],
              clubIds: [],
              clubSlugs: [],
              clubNames: [],
              revokedBy: caller.uid,
              revokedAt: now,
            };
          }
        }
        const anyActive = assignments.some((a) => a.active === true);
        const nextDoc = buildFlattenedFields({
          uid: target.uid,
          active: anyActive,
          accessLevel: deriveAccessLevel(assignments),
          assignments,
          email: target.email || existing?.email,
          name: target.name || existing?.name,
          btId: target.btId || existing?.btId,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          updatedBy: caller.uid,
          schemaVersion: 2,
        });
        tx.set(targetRef, nextDoc);
        updatedDoc = nextDoc;
        auditAction = "CLUB_REMOVED";
      } else if (operation === "REVOKE_ASSIGNMENT") {
        if (role) {
          const idx = assignments.findIndex((a) => a.role === role);
          if (idx >= 0) {
            assignments[idx] = {
              ...assignments[idx],
              active: false,
              revokedBy: caller.uid,
              revokedAt: now,
            };
          }
        } else {
          for (let i = 0; i < assignments.length; i++) {
            assignments[i] = {
              ...assignments[i],
              active: false,
              revokedBy: caller.uid,
              revokedAt: now,
            };
          }
        }
        const anyActive = assignments.some((a) => a.active === true);
        const nextDoc = buildFlattenedFields({
          uid: target.uid,
          active: anyActive,
          accessLevel: deriveAccessLevel(assignments),
          assignments,
          email: target.email || existing?.email,
          name: target.name || existing?.name,
          btId: target.btId || existing?.btId,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          updatedBy: caller.uid,
          schemaVersion: 2,
        });
        tx.set(targetRef, nextDoc);
        updatedDoc = nextDoc;
        auditAction = role === "OWNER" ? "OWNER_DEMOTED" : "ACCESS_REVOKED";
      } else if (operation === "DEACTIVATE_USER" || operation === "REACTIVATE_USER") {
        const nextActive = operation === "REACTIVATE_USER";
        if (nextActive && !assignments.some((a) => a.active === true)) {
          for (let i = 0; i < assignments.length; i++) {
            const entry = assignments[i];
            if (entry.role === "CLUB_OWNER" && (!Array.isArray(entry.clubs) || entry.clubs.length === 0)) {
              continue;
            }
            const { revokedBy: _rb, revokedAt: _ra, ...rest } = entry as AccessControlAssignment & {
              revokedBy?: string;
              revokedAt?: string;
            };
            assignments[i] = {
              ...rest,
              active: true,
              grantedBy: caller.uid,
              grantedAt: entry.grantedAt || now,
            };
          }
        }
        const nextDoc = buildFlattenedFields({
          uid: target.uid,
          active: nextActive,
          accessLevel: deriveAccessLevel(assignments),
          assignments,
          email: target.email || existing?.email,
          name: target.name || existing?.name,
          btId: target.btId || existing?.btId,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          updatedBy: caller.uid,
          schemaVersion: 2,
        });
        tx.set(targetRef, nextDoc);
        updatedDoc = nextDoc;
        auditAction = nextActive ? "ADMIN_REACTIVATED" : "ADMIN_DEACTIVATED";
      } else {
        throw new Error(`BAD_REQUEST: Unsupported operation '${operation}'`);
      }
    });
  } catch (err: any) {
    if (err?.message === "FORBIDDEN_OWNER_MODIFICATION") {
      return NextResponse.json(
        { success: false, error: "Forbidden: ADMIN cannot modify an OWNER assignment." },
        { status: 403 }
      );
    }
    if (err?.message?.startsWith("BAD_REQUEST:")) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    console.error("[ACCESS_CONTROL_API] Transaction failed:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update access control." },
      { status: 500 }
    );
  }

  await writeAdminAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetUid: target.uid,
    targetEmail: target.email,
    action: auditAction,
    previousAccess: previousDoc,
    newAccess: updatedDoc,
    requestSource: "/api/admin/access-control",
    metadata: { operation, role: role || null, club: club || null },
  }).catch((e) => console.warn("Audit log notice:", e));

  return NextResponse.json({
    success: true,
    message: `Access control updated (${auditAction}) for ${target.name || target.email || target.uid}.`,
    accessControl: updatedDoc,
  });
}
