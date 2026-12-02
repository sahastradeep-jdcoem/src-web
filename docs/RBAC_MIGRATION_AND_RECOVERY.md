# SRC JDCOEM – RBAC Migration & Emergency Recovery Guide

## 1. Target Firestore Collections
- **`/users/{uid}`**: User identity & profile only (`uid`, `name`, `email`, `btId`, `userType`, `profileCompleted`). Never grants admin or owner privileges.
- **`/access_control/{uid}`**: Single source of truth for administrative authorization. One document per Firebase Auth UID (`schemaVersion: 2`), supporting multiple simultaneous assignments (`assignments[]`), `active`, `accessLevel` (`OWNER | ADMIN | CLUB_OWNER | POSITION_SPECIFIC`), and server-derived `permissions`, `clubIds`, `clubSlugs`, `eventIds`.
- **`/admin_audit_logs/{logId}`**: Append-only immutable audit trail written exclusively by Firebase Admin SDK.
- **`/breakglass_owners/{email}`**: Server-provisioned emergency recovery documents (client write: `false`).

## 2. Staged Migration Procedure
1. **Inventory**:
   `node scripts/rbac-migrate.mjs --stage=inventory`
   Review `backups/rbac-migration/inventory-report.json` and resolve any ambiguous/unmapped `exceptions`.
2. **Backup**:
   `node scripts/rbac-migrate.mjs --stage=backup`
   Exports `/admins`, `/admin_access`, `/site_content/admin_access`, and privileged `/users` to `backups/rbac-migration/backup-*.json`.
3. **Dry-Run & Apply**:
   `node scripts/rbac-migrate.mjs --stage=migrate --dry-run`
   `node scripts/rbac-migrate.mjs --stage=migrate --apply`
4. **Validate**:
   `node scripts/rbac-migrate.mjs --stage=validate`
   Confirm `missingUids: []` and zero unexplained discrepancies.
5. **Rules Deployment** (Manual, after validation):
   `firebase deploy --only firestore:rules --project src-jdcoem`

## 3. Rollback Procedure
- Legacy collections (`/admins`, `/admin_access`) are **not deleted** during migration.
- If rollback is required before retiring legacy collections, restore `firestore.rules` from the previous git commit (`git checkout <prev-sha> -- firestore.rules && firebase deploy --only firestore:rules`) and restore from `backups/rbac-migration/backup-*.json`.

## 4. Break-Glass Emergency Owner Recovery
1. Configure `SRC_BREAKGLASS_OWNER_EMAILS` (server-only env var, never `NEXT_PUBLIC_`) with comma-separated recovery emails.
2. Seed `/breakglass_owners/{email}` (`{ active: true, createdAt }`) via Firebase Admin SDK or Firebase Console.
3. Sign in with the recovery email and restore `/access_control/{uid}` via `/admin/roles`.
