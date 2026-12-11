/**
 * Centralized RBAC Capabilities & Role Definitions
 *
 * Single source of truth for administrative capabilities, role labels,
 * capability mappings, and default landing routes.
 */

export type AccessLevel =
  | "OWNER"
  | "ADMIN"
  | "CLUB_OWNER"
  | "POSITION_SPECIFIC";

export type AdminAccessRole =
  | "OWNER"
  | "ADMIN"
  | "TREASURER"
  | "PROTOCOL_OFFICER"
  | "CHIEF_EDITOR"
  | "PUBLIC_RELATIONS_OFFICER"
  | "CLUB_OWNER"
  | "EVENT_COORDINATOR";

export type AdminCapability =
  | "all"
  | "payments"
  | "src_operations"
  | "gallery_manage"
  | "users_manage"
  | "club_manage"
  | "events_manage"
  | "engagement_manage"
  | "club_registrations"
  | "certificates_manage"
  | "inquiries_manage";

export const ADMIN_ROLE_LABELS: Record<AdminAccessRole, string> = {
  OWNER: "Owner",
  ADMIN: "Council Admin",
  TREASURER: "Treasurer",
  PROTOCOL_OFFICER: "Protocol Officer",
  CHIEF_EDITOR: "Chief Editor",
  PUBLIC_RELATIONS_OFFICER: "Public Relations Officer",
  CLUB_OWNER: "Club Owner",
  EVENT_COORDINATOR: "Event Coordinator",
};

/**
 * Authoritative capability matrix per role.
 * Never trust permissions submitted by the client; always derive from this map.
 */
export const ADMIN_ROLE_CAPABILITIES: Record<AdminAccessRole, AdminCapability[]> = {
  OWNER: ["all"],
  ADMIN: [
    "payments",
    "src_operations",
    "gallery_manage",
    "users_manage",
    "club_manage",
    "events_manage",
    "engagement_manage",
    "club_registrations",
    "certificates_manage",
    "inquiries_manage",
  ],
  TREASURER: ["payments", "club_registrations", "inquiries_manage"],
  PROTOCOL_OFFICER: ["src_operations"],
  CHIEF_EDITOR: ["gallery_manage"],
  PUBLIC_RELATIONS_OFFICER: ["users_manage", "inquiries_manage"],
  CLUB_OWNER: [
    "club_manage",
    "events_manage",
    "engagement_manage",
    "club_registrations",
    "certificates_manage",
    "payments",
    "inquiries_manage",
  ],
  EVENT_COORDINATOR: [
    "events_manage",
    "club_registrations",
    "certificates_manage",
    "payments",
    "inquiries_manage",
  ],
};

export const VALID_ADMIN_ROLES = new Set<AdminAccessRole>([
  "OWNER",
  "ADMIN",
  "TREASURER",
  "PROTOCOL_OFFICER",
  "CHIEF_EDITOR",
  "PUBLIC_RELATIONS_OFFICER",
  "CLUB_OWNER",
  "EVENT_COORDINATOR",
]);

export function getDefaultAdminRoute(role?: AdminAccessRole | null): string {
  switch (role) {
    case "TREASURER":
      return "/admin/payments";
    case "PROTOCOL_OFFICER":
      return "/admin/src-updates";
    case "CHIEF_EDITOR":
      return "/admin/gallery";
    case "PUBLIC_RELATIONS_OFFICER":
      return "/admin/users";
    case "CLUB_OWNER":
      return "/admin/clubs";
    case "EVENT_COORDINATOR":
      return "/admin/events";
    case "OWNER":
    case "ADMIN":
    default:
      return "/admin";
  }
}
