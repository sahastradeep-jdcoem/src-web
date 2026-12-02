import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveAccessLevel,
  derivePrimaryRole,
  getTrustedRolePermissions,
  resolveEffectivePermissions,
  toAdminAccessAssignment,
  hasAdminCapability,
} from "../src/lib/rbac/permissionResolver";
import { adminRouteCapabilities, isEntityOwnedByClub } from "../src/lib/rbac/scopeValidation";
import type { AccessControlDocument } from "../src/lib/rbac/roles";

test("RBAC: inactive access_control document fails closed", () => {
  const doc: AccessControlDocument = {
    uid: "user-1",
    active: false,
    accessLevel: "OWNER",
    assignments: [
      {
        role: "OWNER",
        active: true,
        permissions: ["all"],
        grantedBy: "owner-0",
        grantedAt: "2026-12-01T00:00:00Z",
      },
    ],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
    updatedBy: "owner-0",
    schemaVersion: 2,
  };

  const resolved = resolveEffectivePermissions(doc);
  assert.equal(resolved.active, false);
  assert.equal(resolved.capabilities.size, 0);
  assert.equal(toAdminAccessAssignment(doc), null);
});

test("RBAC: inactive assignment inside active document is ignored", () => {
  const doc: AccessControlDocument = {
    uid: "user-2",
    active: true,
    accessLevel: "POSITION_SPECIFIC",
    assignments: [
      {
        role: "TREASURER",
        active: false,
        permissions: ["payments"],
        grantedBy: "owner-0",
        grantedAt: "2026-12-01T00:00:00Z",
        revokedBy: "owner-0",
        revokedAt: "2026-12-02T00:00:00Z",
      },
    ],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
    updatedBy: "owner-0",
    schemaVersion: 2,
  };

  const resolved = resolveEffectivePermissions(doc);
  assert.equal(resolved.active, false);
  assert.equal(resolved.capabilities.has("payments"), false);
  assert.equal(toAdminAccessAssignment(doc), null);
});

test("RBAC: multi-assignment (TREASURER + CLUB_OWNER) merges capabilities without leaking club scope", () => {
  const doc: AccessControlDocument = {
    uid: "user-3",
    active: true,
    accessLevel: "CLUB_OWNER",
    assignments: [
      {
        role: "TREASURER",
        active: true,
        permissions: ["payments"],
        grantedBy: "owner-0",
        grantedAt: "2026-12-01T00:00:00Z",
      },
      {
        role: "CLUB_OWNER",
        active: true,
        permissions: [
          "club_manage",
          "events_manage",
          "engagement_manage",
          "club_registrations",
          "certificates_manage",
          "payments",
        ],
        clubs: [{ id: "music-1", slug: "music-club", name: "Music Club" }],
        clubIds: ["music-1"],
        clubSlugs: ["music-club"],
        clubNames: ["Music Club"],
        grantedBy: "owner-0",
        grantedAt: "2026-12-01T00:00:00Z",
      },
    ],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    updatedBy: "owner-0",
    schemaVersion: 2,
  };

  const projected = toAdminAccessAssignment(doc);
  assert.ok(projected);
  assert.equal(deriveAccessLevel(doc.assignments), "CLUB_OWNER");
  assert.equal(derivePrimaryRole(doc.assignments), "CLUB_OWNER");

  // Has global payments from TREASURER
  assert.equal(hasAdminCapability(projected, "payments"), true);
  // Can manage Music Club events
  assert.equal(hasAdminCapability(projected, "events_manage", { slug: "music-club" }), true);
  // CANNOT manage Dance Club events
  assert.equal(hasAdminCapability(projected, "events_manage", { slug: "dance-club" }), false);
  // CANNOT access users_manage or all
  assert.equal(hasAdminCapability(projected, "users_manage"), false);
  assert.equal(hasAdminCapability(projected, "all"), false);
});

test("RBAC: client-tampered permissions array is overridden by trusted server role definitions", () => {
  const doc: AccessControlDocument = {
    uid: "user-4",
    active: true,
    accessLevel: "POSITION_SPECIFIC",
    assignments: [
      {
        role: "CHIEF_EDITOR",
        active: true,
        // Tampered permissions attempting to sneak in "all" and "payments"
        permissions: ["all", "payments", "gallery_manage"],
        grantedBy: "owner-0",
        grantedAt: "2026-12-01T00:00:00Z",
      },
    ],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    updatedBy: "owner-0",
    schemaVersion: 2,
  };

  const resolved = resolveEffectivePermissions(doc);
  assert.equal(resolved.capabilities.has("gallery_manage"), true);
  assert.equal(resolved.capabilities.has("all"), false);
  assert.equal(resolved.capabilities.has("payments"), false);
  assert.deepEqual(getTrustedRolePermissions("CHIEF_EDITOR"), ["gallery_manage"]);
});

test("RBAC: route capabilities enforce PRO, Club Owner, and Owner-only boundaries", () => {
  assert.deepEqual(adminRouteCapabilities("/admin/roles"), ["all"]);
  assert.deepEqual(adminRouteCapabilities("/admin/inquiries"), ["inquiries_manage"]);
  assert.deepEqual(adminRouteCapabilities("/admin/certificates"), [
    "certificates_manage",
    "club_registrations",
    "events_manage",
  ]);
  assert.equal(
    isEntityOwnedByClub(
      { organizerClubSlug: "dance-club", organizer: "Dance Club" },
      { clubSlugs: ["music-club"], clubNames: ["Music Club"] }
    ),
    false
  );
});
