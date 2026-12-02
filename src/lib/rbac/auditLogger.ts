import { getAdminDb } from "@/lib/firebase/admin";
import type { AdminAuditLogEntry } from "./roles";

export const ADMIN_AUDIT_LOGS_COLLECTION = "admin_audit_logs";

/**
 * Appends an immutable audit entry to `/admin_audit_logs/{logId}` using Firebase Admin SDK.
 * Client writes to this collection are strictly denied by firestore.rules.
 */
export async function writeAdminAuditLog(entry: Omit<AdminAuditLogEntry, "id" | "timestamp">): Promise<string | null> {
  if (typeof window !== "undefined") {
    throw new Error("writeAdminAuditLog can only run on the server");
  }
  const adminDb = getAdminDb();
  if (!adminDb) {
    console.warn("[AUDIT_LOGGER] Admin SDK unavailable; audit log not written:", entry.action);
    return null;
  }

  const ref = adminDb.collection(ADMIN_AUDIT_LOGS_COLLECTION).doc();
  const payload: AdminAuditLogEntry = {
    ...entry,
    id: ref.id,
    timestamp: new Date().toISOString(),
  };

  await ref.set(payload);
  return ref.id;
}
