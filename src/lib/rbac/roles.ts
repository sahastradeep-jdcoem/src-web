import type { AccessLevel, AdminAccessRole, AdminCapability } from "./capabilities";

export interface AdminAccessClubScope {
  id: string;
  slug: string;
  name: string;
}

/**
 * Individual role assignment inside `/access_control/{uid}.assignments[]`.
 */
export interface AccessControlAssignment {
  role: AdminAccessRole;
  active: boolean;
  permissions: AdminCapability[];
  clubIds?: string[];
  clubSlugs?: string[];
  clubNames?: string[];
  clubs?: AdminAccessClubScope[];
  eventIds?: string[];
  title?: string; // e.g. "Club Head" | "Club Co-Head"
  grantedBy: string;
  grantedAt: string;
  revokedBy?: string;
  revokedAt?: string;
}

/**
 * Canonical Firestore document stored at `/access_control/{uid}`.
 * Exactly ONE document per Firebase Auth UID.
 */
export interface AccessControlDocument {
  uid: string;
  active: boolean;
  accessLevel: AccessLevel;
  assignments: AccessControlAssignment[];
  /** Derived flattened fields for O(1) Firestore Security Rules evaluation (server-written only) */
  permissions?: AdminCapability[];
  clubIds?: string[];
  clubSlugs?: string[];
  clubNames?: string[];
  eventIds?: string[];
  /** Display metadata only (never used for identity resolution or authorization) */
  email?: string;
  name?: string;
  btId?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  schemaVersion: 2;
}

/**
 * Projected assignment view used by UI components and legacy consumers.
 * Always derived from `/access_control/{uid}` (never from client-editable fields).
 */
export interface AdminAccessAssignment {
  uid: string;
  btId: string;
  role: AdminAccessRole;
  accessLevel?: AccessLevel;
  assignments?: AccessControlAssignment[];
  permissions?: AdminCapability[];
  name?: string;
  email?: string;
  clubId?: string;
  clubSlug?: string;
  clubName?: string;
  clubIds?: string[];
  clubSlugs?: string[];
  clubNames?: string[];
  clubs?: AdminAccessClubScope[];
  eventIds?: string[];
  tenureId?: string;
  active: boolean;
  grantedBy: string;
  grantedAt: string;
  updatedAt: string;
  hasEventCoordinatorAccess?: boolean;
  isBreakGlassOwner?: boolean;
}

export type AuditLogAction =
  | "ACCESS_GRANTED"
  | "ACCESS_REVOKED"
  | "ROLE_CHANGED"
  | "CLUB_ADDED"
  | "CLUB_REMOVED"
  | "ADMIN_DEACTIVATED"
  | "ADMIN_REACTIVATED"
  | "OWNER_PROMOTED"
  | "OWNER_DEMOTED"
  | "TENURE_SWITCHED";

export interface AdminAuditLogEntry {
  id?: string;
  actorUid: string;
  actorEmail: string;
  targetUid: string;
  targetEmail: string;
  action: AuditLogAction;
  previousAccess: Partial<AccessControlDocument> | null;
  newAccess: Partial<AccessControlDocument> | null;
  timestamp: string;
  requestSource: string;
  metadata?: Record<string, unknown>;
}
