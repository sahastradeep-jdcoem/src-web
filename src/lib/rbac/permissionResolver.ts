import {
  ADMIN_ROLE_CAPABILITIES,
  type AccessLevel,
  type AdminAccessRole,
  type AdminCapability,
} from "./capabilities";
import type {
  AccessControlAssignment,
  AccessControlDocument,
  AdminAccessAssignment,
  AdminAccessClubScope,
} from "./roles";
import { isEntityOwnedByClub } from "./scopeValidation";

export interface ResolvedPermissions {
  active: boolean;
  accessLevel: AccessLevel | null;
  primaryRole: AdminAccessRole | null;
  capabilities: Set<AdminCapability>;
  assignments: AccessControlAssignment[];
  clubs: AdminAccessClubScope[];
  clubIds: string[];
  clubSlugs: string[];
  clubNames: string[];
  eventIds: string[];
  hasEventCoordinatorAccess: boolean;
}

const ROLE_PRECEDENCE: AdminAccessRole[] = [
  "OWNER",
  "ADMIN",
  "CLUB_OWNER",
  "TREASURER",
  "PROTOCOL_OFFICER",
  "CHIEF_EDITOR",
  "PUBLIC_RELATIONS_OFFICER",
  "EVENT_COORDINATOR",
];

/**
 * Derive AccessLevel from active assignments using strict precedence:
 * OWNER > ADMIN > CLUB_OWNER > POSITION_SPECIFIC.
 */
export function deriveAccessLevel(assignments: AccessControlAssignment[]): AccessLevel {
  const active = assignments.filter((a) => a && a.active === true);
  if (active.some((a) => a.role === "OWNER")) return "OWNER";
  if (active.some((a) => a.role === "ADMIN")) return "ADMIN";
  if (active.some((a) => a.role === "CLUB_OWNER")) return "CLUB_OWNER";
  return "POSITION_SPECIFIC";
}

export function derivePrimaryRole(assignments: AccessControlAssignment[]): AdminAccessRole | null {
  const active = assignments.filter((a) => a && a.active === true);
  if (active.length === 0) return null;
  for (const candidate of ROLE_PRECEDENCE) {
    if (active.some((a) => a.role === candidate)) return candidate;
  }
  return active[0].role;
}

/**
 * Always derive permissions from trusted server role definitions (ADMIN_ROLE_CAPABILITIES),
 * never trusting client-submitted permissions arrays.
 */
export function getTrustedRolePermissions(role: AdminAccessRole): AdminCapability[] {
  return [...(ADMIN_ROLE_CAPABILITIES[role] || [])];
}

/**
 * Resolve effective permissions, scopes, and capabilities from an `/access_control/{uid}` doc.
 * Fails closed when doc is missing or `active !== true`.
 */
export function resolveEffectivePermissions(
  doc: AccessControlDocument | null | undefined
): ResolvedPermissions {
  if (!doc || doc.active !== true || !Array.isArray(doc.assignments)) {
    return {
      active: false,
      accessLevel: null,
      primaryRole: null,
      capabilities: new Set(),
      assignments: [],
      clubs: [],
      clubIds: [],
      clubSlugs: [],
      clubNames: [],
      eventIds: [],
      hasEventCoordinatorAccess: false,
    };
  }

  const activeAssignments = doc.assignments
    .filter((a) => a && a.active === true && a.role in ADMIN_ROLE_CAPABILITIES)
    .map((a) => ({
      ...a,
      permissions: getTrustedRolePermissions(a.role),
    }));

  if (activeAssignments.length === 0) {
    return {
      active: false,
      accessLevel: null,
      primaryRole: null,
      capabilities: new Set(),
      assignments: [],
      clubs: [],
      clubIds: [],
      clubSlugs: [],
      clubNames: [],
      eventIds: [],
      hasEventCoordinatorAccess: false,
    };
  }

  const capabilities = new Set<AdminCapability>();
  const clubsMap = new Map<string, AdminAccessClubScope>();
  const clubIdSet = new Set<string>();
  const clubSlugSet = new Set<string>();
  const clubNameSet = new Set<string>();
  const eventIdSet = new Set<string>();

  for (const a of activeAssignments) {
    for (const cap of a.permissions) {
      capabilities.add(cap);
    }
    if (Array.isArray(a.clubs)) {
      for (const c of a.clubs) {
        if (!c) continue;
        const key = (c.id || c.slug || c.name || "").toLowerCase();
        if (key && !clubsMap.has(key)) clubsMap.set(key, c);
        if (c.id) clubIdSet.add(c.id);
        if (c.slug) clubSlugSet.add(c.slug);
        if (c.name) clubNameSet.add(c.name);
      }
    }
    a.clubIds?.forEach((id) => id && clubIdSet.add(id));
    a.clubSlugs?.forEach((s) => s && clubSlugSet.add(s));
    a.clubNames?.forEach((n) => n && clubNameSet.add(n));
    a.eventIds?.forEach((eid) => eid && eventIdSet.add(eid));
  }

  const accessLevel = deriveAccessLevel(activeAssignments);
  const primaryRole = derivePrimaryRole(activeAssignments);

  return {
    active: true,
    accessLevel,
    primaryRole,
    capabilities,
    assignments: activeAssignments,
    clubs: Array.from(clubsMap.values()),
    clubIds: Array.from(clubIdSet),
    clubSlugs: Array.from(clubSlugSet),
    clubNames: Array.from(clubNameSet),
    eventIds: Array.from(eventIdSet),
    hasEventCoordinatorAccess: activeAssignments.some((a) => a.role === "EVENT_COORDINATOR"),
  };
}

/**
 * Convert an `/access_control/{uid}` document into the projected `AdminAccessAssignment`
 * shape consumed by UI components (`AuthContext`, `AdminSidebar`, `canUserManageEvent`).
 */
export function toAdminAccessAssignment(
  doc: AccessControlDocument | null | undefined
): AdminAccessAssignment | null {
  const resolved = resolveEffectivePermissions(doc);
  if (!resolved.active || !resolved.primaryRole || !doc) return null;

  const firstClub = resolved.clubs[0];
  const latestGrant = resolved.assignments
    .map((a) => a.grantedAt)
    .filter(Boolean)
    .sort()[0] || doc.createdAt;

  return {
    uid: doc.uid,
    btId: doc.btId || "",
    role: resolved.primaryRole,
    accessLevel: resolved.accessLevel || undefined,
    assignments: resolved.assignments,
    permissions: Array.from(resolved.capabilities),
    name: doc.name,
    email: doc.email,
    clubId: firstClub?.id || resolved.clubIds[0],
    clubSlug: firstClub?.slug || resolved.clubSlugs[0],
    clubName: resolved.clubNames.join(", ") || firstClub?.name,
    clubIds: resolved.clubIds,
    clubSlugs: resolved.clubSlugs,
    clubNames: resolved.clubNames,
    clubs: resolved.clubs,
    eventIds: resolved.eventIds,
    active: true,
    grantedBy: doc.updatedBy || resolved.assignments[0]?.grantedBy || "system",
    grantedAt: latestGrant || doc.createdAt,
    updatedAt: doc.updatedAt,
    hasEventCoordinatorAccess: resolved.hasEventCoordinatorAccess,
  };
}

export function isActiveAssignment(
  assignment?: Partial<AdminAccessAssignment> | null
): assignment is AdminAccessAssignment {
  return Boolean(assignment?.active === true && assignment?.role && assignment?.uid);
}

/**
 * Check if an assignment grants `capability` (optionally scoped to `club`).
 * Supports multi-assignment users (e.g. TREASURER + CLUB_OWNER) without leaking global scope.
 */
export function hasAdminCapability(
  assignment: Partial<AdminAccessAssignment> | null | undefined,
  capability: AdminCapability,
  club?: { id?: string; slug?: string; name?: string }
): boolean {
  if (!isActiveAssignment(assignment)) return false;
  if (assignment.role === "OWNER" || assignment.accessLevel === "OWNER") return true;

  // Multi-assignment path (canonical v2)
  if (Array.isArray(assignment.assignments) && assignment.assignments.length > 0) {
    const activeList = assignment.assignments.filter((a) => a && a.active === true);
    if (activeList.length === 0) return false;

    for (const item of activeList) {
      const caps = getTrustedRolePermissions(item.role);
      if (caps.includes("all")) return true;
      if (!caps.includes(capability)) continue;

      if (item.role === "CLUB_OWNER" && club) {
        if (isEntityOwnedByClub(club, { ...assignment, ...item })) return true;
      } else {
        return true;
      }
    }
    return false;
  }

  // Fallback for single-role projected objects (e.g. synthetic EVENT_COORDINATOR)
  if (
    assignment.hasEventCoordinatorAccess &&
    ADMIN_ROLE_CAPABILITIES.EVENT_COORDINATOR.includes(capability) &&
    !club
  ) {
    return true;
  }
  const caps = getTrustedRolePermissions(assignment.role);
  if (caps.includes("all")) return true;
  if (!caps.includes(capability)) return false;
  if (assignment.role !== "CLUB_OWNER" || !club) return true;

  return isEntityOwnedByClub(club, assignment);
}
