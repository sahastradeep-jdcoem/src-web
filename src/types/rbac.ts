/**
 * Backward-compatible RBAC facade.
 * Canonical implementation lives in `src/lib/rbac/*`.
 */
export type {
  AccessLevel,
  AdminAccessRole,
  AdminCapability,
} from "@/lib/rbac/capabilities";

export {
  ADMIN_ROLE_LABELS,
  ADMIN_ROLE_CAPABILITIES,
  VALID_ADMIN_ROLES,
  getDefaultAdminRoute,
} from "@/lib/rbac/capabilities";

export type {
  AdminAccessClubScope,
  AccessControlAssignment,
  AccessControlDocument,
  AdminAccessAssignment,
  AuditLogAction,
  AdminAuditLogEntry,
} from "@/lib/rbac/roles";

export {
  normalizeBtId,
  adminRouteCapabilities,
  isEntityOwnedByClub,
} from "@/lib/rbac/scopeValidation";

export {
  deriveAccessLevel,
  derivePrimaryRole,
  getTrustedRolePermissions,
  resolveEffectivePermissions,
  toAdminAccessAssignment,
  isActiveAssignment,
  hasAdminCapability,
} from "@/lib/rbac/permissionResolver";
