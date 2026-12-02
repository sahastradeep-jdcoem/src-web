import { db } from "@/lib/firebase/config";
import { getCurrentIdToken } from "@/lib/firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  limit,
  query,
} from "firebase/firestore";
import type { AccessControlDocument, AdminAccessClubScope, AdminAuditLogEntry } from "./roles";
import type { AdminAccessRole } from "./capabilities";

export const ACCESS_CONTROL_COLLECTION = "access_control";
export const BREAKGLASS_OWNERS_COLLECTION = "breakglass_owners";
export const ADMIN_AUDIT_LOGS_COLLECTION = "admin_audit_logs";

/**
 * Fetch the current user's `/access_control/{uid}` document directly from Firestore.
 */
export async function getAccessControlForUid(uid: string): Promise<AccessControlDocument | null> {
  if (!uid || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return null;
  try {
    const snap = await getDoc(doc(db, ACCESS_CONTROL_COLLECTION, uid));
    if (!snap.exists()) return null;
    const data = snap.data() as AccessControlDocument;
    if (data.active !== true) return null;
    return { ...data, uid: data.uid || snap.id };
  } catch (err) {
    console.warn("[ACCESS_CONTROL] Failed to read access_control:", err);
    return null;
  }
}

/**
 * Check if the authenticated user's email has a server-provisioned break-glass owner doc.
 */
export async function checkBreakGlassOwnerDoc(email?: string | null): Promise<boolean> {
  if (!email || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return false;
  try {
    const snap = await getDoc(doc(db, BREAKGLASS_OWNERS_COLLECTION, email.toLowerCase().trim()));
    return snap.exists() && snap.data()?.active !== false;
  } catch {
    return false;
  }
}

/**
 * Real-time listener on `/access_control/{uid}`.
 * Fails closed (`null`) if the document is missing, deactivated (`active !== true`), or on listener error.
 */
export function subscribeToAccessControlForUid(
  uid: string,
  callback: (doc: AccessControlDocument | null) => void
): () => void {
  if (!uid || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }
  return onSnapshot(
    doc(db, ACCESS_CONTROL_COLLECTION, uid),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      const data = snap.data() as AccessControlDocument;
      if (data.active !== true) {
        callback(null);
        return;
      }
      callback({ ...data, uid: data.uid || snap.id });
    },
    (err) => {
      console.warn("[ACCESS_CONTROL] Listener error (failing closed):", err);
      callback(null);
    }
  );
}

/**
 * Admin-only: Fetch all `/access_control` documents (for `/admin/roles`).
 */
export async function getAllAccessControlDocs(): Promise<AccessControlDocument[]> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return [];
  try {
    const snap = await getDocs(collection(db, ACCESS_CONTROL_COLLECTION));
    return snap.docs.map((d) => ({ ...(d.data() as AccessControlDocument), uid: d.id }));
  } catch (err) {
    console.warn("[ACCESS_CONTROL] Failed to list access_control docs:", err);
    return [];
  }
}

export function subscribeToAllAccessControlDocs(
  callback: (docs: AccessControlDocument[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return () => {};
  return onSnapshot(
    collection(db, ACCESS_CONTROL_COLLECTION),
    (snap) => {
      const list = snap.docs.map((d) => ({ ...(d.data() as AccessControlDocument), uid: d.id }));
      callback(list);
    },
    (err) => {
      console.warn("[ACCESS_CONTROL] Collection listener error:", err);
    }
  );
}

export async function getRecentAuditLogs(maxCount = 50): Promise<AdminAuditLogEntry[]> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return [];
  try {
    const q = query(
      collection(db, ADMIN_AUDIT_LOGS_COLLECTION),
      orderBy("timestamp", "desc"),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as AdminAuditLogEntry), id: d.id }));
  } catch (err) {
    console.warn("[AUDIT_LOGS] Failed to fetch audit logs:", err);
    return [];
  }
}

export function subscribeToRecentAuditLogs(
  callback: (logs: AdminAuditLogEntry[]) => void,
  maxCount = 50
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return () => {};
  const q = query(
    collection(db, ADMIN_AUDIT_LOGS_COLLECTION),
    orderBy("timestamp", "desc"),
    limit(maxCount)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ ...(d.data() as AdminAuditLogEntry), id: d.id }));
      callback(list);
    },
    (err) => {
      console.warn("[AUDIT_LOGS] Listener error:", err);
    }
  );
}

export interface AccessControlMutationRequest {
  operation:
    | "GRANT_ASSIGNMENT"
    | "REVOKE_ASSIGNMENT"
    | "REMOVE_CLUB"
    | "DEACTIVATE_USER"
    | "REACTIVATE_USER";
  targetIdentifier: string; // UID, BT ID, or Email
  role?: AdminAccessRole;
  club?: AdminAccessClubScope;
  eventIds?: string[];
  title?: string;
}

export async function mutateAccessControlViaApi(
  payload: AccessControlMutationRequest
): Promise<{ success: boolean; message?: string; error?: string; accessControl?: AccessControlDocument | null }> {
  const token = await getCurrentIdToken(true);
  if (!token) {
    throw new Error("Authentication session expired. Please sign in again.");
  }
  const res = await fetch("/api/admin/access-control", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Access control update failed (${res.status})`);
  }
  return data;
}
