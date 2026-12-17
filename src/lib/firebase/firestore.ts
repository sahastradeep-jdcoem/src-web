import { 
  collection, 
  doc, 
  setDoc, 
  getDoc, 
  getDocs, 
  deleteDoc,
  query, 
  where, 
  limit,
  orderBy, 
  startAfter,
  QueryDocumentSnapshot,
  DocumentData,
  onSnapshot,
  Timestamp,
  updateDoc,
  serverTimestamp,
  deleteField,
  writeBatch,
  arrayUnion,
  getCountFromServer
} from "firebase/firestore";
import { db, auth } from "./config";
import { trackFirestoreOp } from "./devMetrics";
import { onAuthStateChanged } from "firebase/auth";
import { UserProfile } from "@/types/auth";
import { AdminAccessAssignment, AdminAccessRole, normalizeBtId } from "@/types/rbac";
import { EventItem } from "@/types";
import { safeStorageSet } from "@/lib/safeStorage";
import { getDeltaBucket, mergeDeltaDocs, reconcileFullSeedBucket, DELTA_OVERLAP_MS } from "@/lib/deltaCache";

const SOFT_DELETE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
function getPurgeAtTimestamp() {
  return Timestamp.fromMillis(Date.now() + SOFT_DELETE_TTL_MS);
}

export interface StudentRegistrationRecord {
  id: string; // Accreditation Registration ID (e.g. SRC-PRA-8291)
  eventId: string;
  eventSlug?: string;
  eventName?: string;
  eventTitle: string;
  teamType?: string;
  teamName?: string;
  leaderName: string;
  participantName?: string;
  ticketCode?: string;
  email: string;
  phone: string;
  college: string;
  department: string;
  year: string;
  btId?: string; // Replaced rollNo with btId
  teamSize: number;
  registeredAt?: string;
  deltaServerAt?: any;
  isDeleted?: boolean;
  members?: Array<{
    name: string;
    email?: string;
    phone?: string;
    role?: string;
    btId?: string;
    department?: string;
    year?: string;
  }>;
  teamMembers?: Array<{
    name: string;
    btId: string;
    department?: string;
    year?: string;
    email?: string;
    isLeader?: boolean;
  }>;
  allMemberEmails?: string[]; // All participant emails (leader + teammates) for targeted queries
  allMemberBtIds?: string[]; // All participant BT IDs (leader + teammates) for targeted queries
  status: "CONFIRMED" | "WAITLISTED" | "CHECKED_IN" | "CANCELLED";
  paymentStatus?: "FREE" | "PAID" | "PENDING" | "FAILED" | "REFUNDED";
  paymentId?: string; // Gateway Payment / Transaction ID
  orderId?: string; // Gateway Order ID
  amountPaid?: number; // In INR (e.g. 150)
  currency?: string; // e.g. "INR"
  paidAt?: string;
  tenureId?: string; // e.g. "tenure-2025-26"
  checkInTimestamp?: any;
  createdAt: any;
  qrPayload: string;
  collegeName?: string;
  city?: string;
  customBranch?: string;
  userType?: string;
  isCollegeStudent?: boolean;
  parentEventName?: string;
  parentEventId?: string;
  subEventBadge?: string;
  customAnswers?: Record<string, any>;
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  refundId?: string;
  refundStatus?: "INITIATED" | "PROCESSED" | "FAILED" | string;
  refundAmount?: number;
  refundArn?: string;
  refundNote?: string;
  refundInitiatedBy?: string;
  refundMode?: string;
  refundedAt?: string;
}

const REGISTRATIONS_COLLECTION = "registrations";
const ADMINS_COLLECTION = "admins";
const USERS_COLLECTION = "users";
export const ADMIN_ACCESS_COLLECTION = "admin_access";

/**
 * Resolves a student's BT ID from official rosters using their email address.
 * Matches across canonical council, council roster, hosting committee, spokespersons, and chartered clubs.
 */
export function findBtIdByEmailInRosters(email?: string | null): string {
  if (!email) return "";
  const cleanEmail = email.toLowerCase().trim();

  // 1. Canonical council JSON
  try {
    const canonical = require("@/data/canonicalCouncil.json");
    if (Array.isArray(canonical)) {
      const match = canonical.find((c: any) => c.email && c.email.toLowerCase().trim() === cleanEmail);
      if (match?.btId) return normalizeBtId(match.btId);
    }
  } catch {}

  // 2. Council store
  try {
    const { getStoredCouncilMembers, getStoredHostingCommittee, getStoredSpokespersons } = require("@/lib/councilStore");
    const members = [
      ...getStoredCouncilMembers(),
      ...getStoredHostingCommittee(),
      ...getStoredSpokespersons(),
    ];
    const match = members.find((m: any) => m.email && m.email.toLowerCase().trim() === cleanEmail);
    if (match?.btId) return normalizeBtId(match.btId);
  } catch {}

  // 3. Chartered Clubs
  try {
    const { getStoredClubs, getClubLeaders } = require("@/lib/councilStore");
    const clubs = getStoredClubs();
    for (const club of clubs) {
      const leaders = getClubLeaders(club);
      const lMatch = leaders.find((l: any) => l.email && l.email.toLowerCase().trim() === cleanEmail);
      if (lMatch?.btId) return normalizeBtId(lMatch.btId);
      if (Array.isArray(club.members)) {
        const mMatch = club.members.find((m: any) => m.email && m.email.toLowerCase().trim() === cleanEmail);
        if (mMatch?.btId) return normalizeBtId(mMatch.btId);
      }
    }
  } catch {}

  return "";
}

export async function getAdminAccessFromFirestore(
  uid?: string, 
  btId?: string, 
  email?: string
): Promise<AdminAccessAssignment | null> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return null;
  const cleanBt = normalizeBtId(btId);
  const cleanEmail = (email || "").toLowerCase().trim();
  try {
    if (uid) {
      const snapUid = await getDoc(doc(db, ADMIN_ACCESS_COLLECTION, uid));
      if (snapUid.exists()) {
        const data = snapUid.data() as AdminAccessAssignment;
        if (data.active !== false) {
          return { ...data, uid: data.uid || snapUid.id };
        }
      }
    }
    if (cleanBt) {
      const snapBt = await getDoc(doc(db, ADMIN_ACCESS_COLLECTION, cleanBt));
      if (snapBt.exists()) {
        const data = snapBt.data() as AdminAccessAssignment;
        if (data.active !== false) {
          return { ...data, uid: data.uid || snapBt.id };
        }
      }
    }
    if (cleanEmail) {
      const snapEmail = await getDoc(doc(db, ADMIN_ACCESS_COLLECTION, cleanEmail));
      if (snapEmail.exists()) {
        const data = snapEmail.data() as AdminAccessAssignment;
        if (data.active !== false) {
          return { ...data, uid: data.uid || snapEmail.id };
        }
      }
      try {
        const q = query(
          collection(db, ADMIN_ACCESS_COLLECTION),
          where("email", "==", cleanEmail)
        );
        const qSnap = await getDocs(q);
        if (!qSnap.empty) {
          const docActive = qSnap.docs.find((d) => (d.data() as AdminAccessAssignment).active !== false) || qSnap.docs[0];
          const docData = docActive.data() as AdminAccessAssignment;
          return { ...docData, uid: docData.uid || docActive.id };
        }
      } catch {}
    }
    return null;
  } catch (error) {
    console.warn("Firestore admin access fetch notice", error);
    return null;
  }
}

export async function getAllAdminAccessFromFirestore(): Promise<AdminAccessAssignment[]> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    try {
      const cached = localStorage.getItem("src_admin_access_cache");
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  }

  let result: AdminAccessAssignment[] = [];

  // 1. Primary: query /admin_access collection
  try {
    const snapshot = await getDocs(collection(db, ADMIN_ACCESS_COLLECTION));
    if (snapshot && !snapshot.empty) {
      const map = new Map<string, AdminAccessAssignment>();
      snapshot.docs.forEach((item) => {
        const data = item.data() as AdminAccessAssignment;
        const key = normalizeBtId(data.btId) || data.uid || item.id;
        if (!map.has(key) || (data.updatedAt && (!map.get(key)?.updatedAt || data.updatedAt > map.get(key)!.updatedAt))) {
          map.set(key, { ...data, uid: data.uid || item.id });
        }
      });
      result = Array.from(map.values());
    }
  } catch (error) {
    console.warn("Firestore admin_access collection notice (falling back to site_content backup):", error);
  }

  // 2. Cloud-authoritative dual fallback: query site_content/admin_access (publicly readable across all devices)
  if (result.length === 0) {
    try {
      const siteBackup = await getSiteContentFromFirestore<AdminAccessAssignment[]>("admin_access");
      if (Array.isArray(siteBackup) && siteBackup.length > 0) {
        result = siteBackup;
      }
    } catch (e) {
      console.warn("Notice reading site_content/admin_access backup:", e);
    }
  }

  // 3. If records exist from either cloud store, update local cache
  if (result.length > 0) {
    result.sort((a, b) => {
      const timeB = new Date(b.grantedAt || b.updatedAt || 0).getTime() || 0;
      const timeA = new Date(a.grantedAt || a.updatedAt || 0).getTime() || 0;
      return timeB - timeA;
    });
    safeStorageSet("src_admin_access_cache", result);
    return result;
  }

  // 4. Offline device cache fallback
  try {
    const cached = localStorage.getItem("src_admin_access_cache");
    if (cached) return JSON.parse(cached);
  } catch {}
  return [];
}

export function subscribeToAdminAccessFromFirestore(
  callback: (assignments: AdminAccessAssignment[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    try {
      const cached = localStorage.getItem("src_admin_access_cache");
      if (cached) callback(JSON.parse(cached));
    } catch {}
    return () => {};
  }

  let hasEmittedFromCollection = false;
  let siteContentUnsub: (() => void) | null = null;

  const hookSiteContentFallback = () => {
    if (siteContentUnsub) return;
    siteContentUnsub = subscribeToSiteContent<AdminAccessAssignment[]>("admin_access", (remote) => {
      if (!hasEmittedFromCollection && Array.isArray(remote) && remote.length > 0) {
        safeStorageSet("src_admin_access_cache", remote);
        callback(remote);
      }
    });
  };

  // Immediate read from cache or site_content so new devices render immediately without a 0-item blank flash
  try {
    const cached = localStorage.getItem("src_admin_access_cache");
    if (cached) {
      callback(JSON.parse(cached));
    } else {
      getSiteContentFromFirestore<AdminAccessAssignment[]>("admin_access").then((backup) => {
        if (!hasEmittedFromCollection && Array.isArray(backup) && backup.length > 0) {
          safeStorageSet("src_admin_access_cache", backup);
          callback(backup);
        }
      }).catch(() => {});
    }
  } catch {}

  try {
    const unsubCollection = onSnapshot(
      collection(db, ADMIN_ACCESS_COLLECTION),
      (snapshot) => {
        if (!snapshot.empty) {
          const map = new Map<string, AdminAccessAssignment>();
          snapshot.docs.forEach((item) => {
            const data = item.data() as AdminAccessAssignment;
            const key = normalizeBtId(data.btId) || data.uid || item.id;
            if (!map.has(key) || (data.updatedAt && (!map.get(key)?.updatedAt || data.updatedAt > map.get(key)!.updatedAt))) {
              map.set(key, { ...data, uid: data.uid || item.id });
            }
          });
          const result = Array.from(map.values());
          if (result.length > 0) {
            result.sort((a, b) => {
              const timeB = new Date(b.grantedAt || b.updatedAt || 0).getTime() || 0;
              const timeA = new Date(a.grantedAt || a.updatedAt || 0).getTime() || 0;
              return timeB - timeA;
            });
            hasEmittedFromCollection = true;
            safeStorageSet("src_admin_access_cache", result);
            callback(result);
            return;
          }
        }
        hookSiteContentFallback();
      },
      (error) => {
        console.warn("Firestore live admin_access collection notice (switching to site_content fallback):", error);
        hookSiteContentFallback();
      }
    );

    return () => {
      unsubCollection();
      if (siteContentUnsub) siteContentUnsub();
    };
  } catch (error) {
    console.warn("Firestore admin_access subscription error, using site_content fallback:", error);
    hookSiteContentFallback();
    return () => {
      if (siteContentUnsub) siteContentUnsub();
    };
  }
}

export function subscribeToAdminAccessForUser(
  uid: string,
  btId: string | undefined,
  callback: (assignment: AdminAccessAssignment | null) => void,
  email?: string | null
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return () => {};
  const cleanBt = normalizeBtId(btId);
  const cleanEmail = (email || "").toLowerCase().trim();
  const unsubs: (() => void)[] = [];
  let uidAssignment: AdminAccessAssignment | null = null;
  let btAssignment: AdminAccessAssignment | null = null;
  let emailAssignment: AdminAccessAssignment | null = null;

  const notify = () => {
    const active = (uidAssignment?.active !== false && uidAssignment) ||
                   (btAssignment?.active !== false && btAssignment) ||
                   (emailAssignment?.active !== false && emailAssignment) ||
                   uidAssignment ||
                   btAssignment ||
                   emailAssignment ||
                   null;
    callback(active);
  };

  try {
    if (uid) {
      unsubs.push(
        onSnapshot(
          doc(db, ADMIN_ACCESS_COLLECTION, uid),
          (snap) => {
            uidAssignment = snap.exists() ? ({ uid: snap.id, ...snap.data() } as AdminAccessAssignment) : null;
            notify();
          },
          (error) => console.warn("Firestore user admin access notice", error)
        )
      );
    }
    if (cleanBt) {
      unsubs.push(
        onSnapshot(
          doc(db, ADMIN_ACCESS_COLLECTION, cleanBt),
          (snap) => {
            btAssignment = snap.exists() ? ({ uid: snap.id, ...snap.data() } as AdminAccessAssignment) : null;
            notify();
          },
          (error) => console.warn("Firestore btId admin access notice", error)
        )
      );
    }
    if (cleanEmail) {
      unsubs.push(
        onSnapshot(
          doc(db, ADMIN_ACCESS_COLLECTION, cleanEmail),
          (snap) => {
            emailAssignment = snap.exists() ? ({ uid: snap.id, ...snap.data() } as AdminAccessAssignment) : null;
            notify();
          },
          (error) => console.warn("Firestore email admin access notice", error)
        )
      );
    }
    return () => unsubs.forEach((u) => u());
  } catch (error) {
    console.warn("Firestore user admin access subscription error", error);
    return () => {};
  }
}

export async function saveAdminAccessToFirestore(
  assignment: Omit<AdminAccessAssignment, "grantedAt" | "updatedAt"> & Partial<Pick<AdminAccessAssignment, "grantedAt" | "updatedAt">>
): Promise<void> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  const cleanBt = normalizeBtId(assignment.btId);
  if (!cleanBt && !assignment.uid && !assignment.email) return;
  const now = new Date().toISOString();
  const payload: AdminAccessAssignment = cleanUndefined({
    ...assignment,
    btId: cleanBt,
    active: assignment.active !== false,
    grantedAt: assignment.grantedAt || now,
    updatedAt: now,
  });

  const batchOps: Promise<any>[] = [];
  if (cleanBt) {
    batchOps.push(setDoc(doc(db, ADMIN_ACCESS_COLLECTION, cleanBt), payload, { merge: true }));
  }
  if (assignment.uid && assignment.uid !== cleanBt) {
    batchOps.push(setDoc(doc(db, ADMIN_ACCESS_COLLECTION, assignment.uid), payload, { merge: true }));
  }
  if (assignment.email) {
    const cleanEmail = assignment.email.toLowerCase().trim();
    if (cleanEmail && cleanEmail !== cleanBt && cleanEmail !== assignment.uid) {
      batchOps.push(setDoc(doc(db, ADMIN_ACCESS_COLLECTION, cleanEmail), payload, { merge: true }));
    }
  }

  // If granting OWNER role, also update root /admins/{email} and /users/{uid}
  if (assignment.email && assignment.role === "OWNER") {
    const cleanEmail = assignment.email.toLowerCase().trim();
    batchOps.push(saveAdminRecordToFirestore(cleanEmail, {
      role: "OWNER",
      uid: assignment.uid || "",
      active: assignment.active !== false,
    }));
  }
  if (assignment.uid && assignment.role === "OWNER") {
    batchOps.push(saveUserProfileToFirestore(assignment.uid, {
      role: "OWNER",
    }));
  }

  await Promise.all(batchOps);
}

export async function revokeAdminAccessFromFirestore(
  identifier: string,
  revokedBy: string,
  secondaryIdentifier?: string
): Promise<void> {
  if (!identifier || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  const now = new Date().toISOString();
  const payload = {
    active: false,
    revokedBy,
    updatedAt: now,
  };
  const batchOps = [setDoc(doc(db, ADMIN_ACCESS_COLLECTION, identifier), payload, { merge: true })];
  if (secondaryIdentifier && secondaryIdentifier !== identifier) {
    batchOps.push(setDoc(doc(db, ADMIN_ACCESS_COLLECTION, secondaryIdentifier), payload, { merge: true }));
  }
  await Promise.all(batchOps);
}

export async function deleteAdminAccessFromFirestore(
  identifier?: string,
  secondaryIdentifier?: string,
  email?: string
): Promise<void> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  const targets = new Set<string>();
  if (identifier && identifier.trim()) targets.add(identifier.trim());
  if (secondaryIdentifier && secondaryIdentifier.trim()) targets.add(secondaryIdentifier.trim());
  if (email && email.trim()) targets.add(email.trim().toLowerCase());

  if (targets.size === 0) return;

  const firestoreDb = db;
  const batchOps: Promise<any>[] = [];
  for (const key of targets) {
    batchOps.push(deleteDoc(doc(firestoreDb, ADMIN_ACCESS_COLLECTION, key)));
  }
  await Promise.all(batchOps);

  // Update local cache and dual-write deletion to site_content/admin_access
  try {
    const cached = localStorage.getItem("src_admin_access_cache");
    if (cached) {
      const parsed: AdminAccessAssignment[] = JSON.parse(cached);
      const filtered = parsed.filter(
        (a) =>
          !targets.has(a.btId) &&
          !targets.has(a.uid) &&
          (!a.email || !targets.has(a.email.toLowerCase().trim()))
      );
      safeStorageSet("src_admin_access_cache", filtered);
      await saveSiteContentToFirestore("admin_access", filtered);
    }
  } catch {}
}

/**
 * Check if an email or user UID has Council Admin privileges.
 * Authorizes:
 * 1. Hardcoded Council Administrators (shendeha@jdcoem.ac.in, studentrepresentcouncil@jdcoem.ac.in, etc.)
 * 2. Active records in `/admins/{normalizedEmail}`
 * 3. User records in `/users/{uid}` with role === "COUNCIL_ADMIN" (appointed from admin dashboard)
 */
export async function checkIsAdminInFirestore(email?: string | null, uid?: string | null): Promise<boolean> {
  const normalizedEmail = (email || "").toLowerCase().trim();

  // Legacy /admins & /users check (kept only for backward-compatibility helper; authoritative auth uses /access_control/{uid})
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      // 1. Check `/admins/{normalizedEmail}`
      if (normalizedEmail) {
        const docRef = doc(db, ADMINS_COLLECTION, normalizedEmail);
        const snapshot = await getDoc(docRef);
        if (snapshot.exists() && snapshot.data()?.active !== false) {
          return true;
        }
      }

      // 2. Check `/users/{uid}` for role === "COUNCIL_ADMIN" (appointed from dashboard)
      if (uid) {
        const userDocRef = doc(db, USERS_COLLECTION, uid);
        const userSnap = await getDoc(userDocRef);
        if (userSnap.exists()) {
          const uData = userSnap.data();
          if (uData?.role === "COUNCIL_ADMIN" || uData?.role === "OWNER" || uData?.adminAccess?.role === "OWNER") {
            return true;
          }
        }
      }
    }
  } catch (error) {
    console.warn("Firestore admin check notice", error);
  }

  return false;
}

/**
 * Add or activate an admin record in Firestore `/admins/{email}`
 */
export async function saveAdminRecordToFirestore(
  email: string,
  data?: { role?: string; uid?: string; appointedAt?: string; active?: boolean }
): Promise<boolean> {
  if (!email || !db) return false;
  const normalizedEmail = email.toLowerCase().trim();
  try {
    const docRef = doc(db, ADMINS_COLLECTION, normalizedEmail);
    await setDoc(
      docRef,
      {
        email: normalizedEmail,
        role: data?.role || "COUNCIL_ADMIN",
        uid: data?.uid || "",
        appointedAt: data?.appointedAt || new Date().toISOString(),
        active: data?.active !== false,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.error("Failed to save admin record to Firestore:", err);
    return false;
  }
}

/**
 * Deactivate or remove an admin record in Firestore `/admins/{email}`
 */
export async function removeAdminRecordFromFirestore(email: string): Promise<boolean> {
  if (!email || !db) return false;
  const normalizedEmail = email.toLowerCase().trim();
  try {
    const docRef = doc(db, ADMINS_COLLECTION, normalizedEmail);
    await setDoc(
      docRef,
      {
        email: normalizedEmail,
        active: false,
        demotedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.error("Failed to remove admin record from Firestore:", err);
    return false;
  }
}

/**
 * Fetch a student user profile from Firestore users collection
 */
export async function getUserProfileFromFirestore(uid: string): Promise<UserProfile | null> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, USERS_COLLECTION, uid);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return snapshot.data() as UserProfile;
      }
    }
  } catch (error) {
    console.warn("Firestore user profile fetch error", error);
  }
  return null;
}

/**
 * Look up a student profile directly by BT ID (1 targeted read with limit(1)).
 * Eliminates downloading the entire user collection on student devices.
 */
export async function getUserProfileByBtIdFromFirestore(btId: string): Promise<UserProfile | null> {
  if (!btId || !btId.trim() || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return null;
  const cleanBtId = btId.trim().toUpperCase();
  try {
    const q = query(collection(db, USERS_COLLECTION), where("btId", "==", cleanBtId), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const docSnap = snap.docs[0];
      return { uid: docSnap.id, ...docSnap.data() } as UserProfile;
    }
  } catch (error) {
    console.warn("Firestore lookup by BT ID error", error);
  }
  return null;
}

/**
 * Deeply strips undefined values from objects and arrays so Firestore setDoc / updateDoc never throws
 */
export function cleanUndefined<T>(obj: T): T {
  if (obj === null || obj === undefined) return null as unknown as T;
  if (typeof obj !== "object") return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => cleanUndefined(item)) as unknown as T;
  }
  const result: any = {};
  for (const key of Object.keys(obj as any)) {
    const val = (obj as any)[key];
    if (val !== undefined) {
      result[key] = typeof val === "object" && val !== null ? cleanUndefined(val) : val;
    }
  }
  return result;
}

/**
 * Save or update a student user profile in Firestore
 */
export async function saveUserProfileToFirestore(
  uid: string, 
  profileData: Partial<UserProfile>
): Promise<void> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const cleanProfile = cleanUndefined(profileData);
      const docRef = doc(db, USERS_COLLECTION, uid);
      await setDoc(docRef, {
        ...cleanProfile,
        updatedAt: serverTimestamp(),
      }, { merge: true });
    }
  } catch (error) {
    console.warn("Firestore user profile save error", error);
  }
}

/**
 * Permanently delete a user profile document from Firestore `/users/{uid}`
 */
export async function deleteUserProfileFromFirestore(uid: string): Promise<boolean> {
  if (!uid || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return false;
  try {
    const docRef = doc(db, USERS_COLLECTION, uid);
    await deleteDoc(docRef);
    return true;
  } catch (error) {
    console.error("Firestore user profile delete error:", error);
    return false;
  }
}

/**
 * Fetch all registered student users from Firestore
 */
export async function getAllUsersFromFirestore(): Promise<UserProfile[]> {
  if (usersMux?.unsubscriber && usersMux.lastEmittedUsers) {
    return usersMux.lastEmittedUsers;
  }
  if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    try {
      const usersRef = collection(db, USERS_COLLECTION);
      const snapshot = await getDocs(usersRef);

      // An empty successful query is an authoritative empty user dataset. It
      // must not fall through to stale localStorage and resurrect deletions.
      return snapshot.docs.map((d) => ({ uid: d.id, ...d.data() } as UserProfile));
    } catch (error) {
      console.warn("Could not fetch users from Firestore", error);
    }
  }

  // No configured Firestore or an actual read/offline failure: local cache is
  // a best-effort fallback for offline use only.
  if (typeof window !== "undefined") {
    try {
      const local = localStorage.getItem("src_registered_users");
      if (local) {
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
  }
  return [];
}

/**
 * Query Firestore to find if a student record exists with a matching BT ID
 */
export async function findUserByBtIdInFirestore(btId: string): Promise<UserProfile | null> {
  if (!db || !btId || !btId.trim() || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return null;
  }
  const cleanBtId = btId.trim().toUpperCase();
  try {
    const usersRef = collection(db, USERS_COLLECTION);
    const q = query(usersRef, where("btId", "==", cleanBtId));
    const snapshot = await getDocs(q);
    if (!snapshot.empty) {
      for (const d of snapshot.docs) {
        const data = d.data() as UserProfile;
        if (!data.isDeleted && data.status !== "deleted") {
          return { ...data, uid: data.uid || d.id };
        }
      }
    }
  } catch (error) {
    console.warn("Could not query user by BT ID in Firestore:", error);
  }
  return null;
}

/**
 * Query Firestore to find an active user profile matching a given email address.
 * Used for seamless account migration when an admin updates a student's email.
 */
export async function findUserByEmailInFirestore(email: string): Promise<(UserProfile & { uid: string }) | null> {
  if (!db || !email || !email.trim() || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return null;
  }
  const cleanEmail = email.trim().toLowerCase();
  try {
    const usersRef = collection(db, USERS_COLLECTION);
    const q = query(usersRef, where("email", "==", cleanEmail));
    const snapshot = await getDocs(q);
    if (!snapshot.empty) {
      for (const d of snapshot.docs) {
        const data = d.data() as UserProfile;
        if (!data.isDeleted && data.status !== "deleted") {
          return { ...data, uid: d.id };
        }
      }
    }
  } catch (error) {
    console.warn("Could not query user by email in Firestore:", error);
  }
  return null;
}

let usersMux: {
  subscribers: Set<(users: UserProfile[]) => void>;
  unsubscriber: (() => void) | null;
  lastEmittedUsers: UserProfile[] | null;
  teardownTimer: NodeJS.Timeout | null;
  retryTimer: NodeJS.Timeout | null;
  retryAttempt: number;
  attach: () => void;
} | null = null;

function ensureUsersMuxAttached() {
  if (!usersMux || usersMux.subscribers.size === 0 || usersMux.unsubscriber) return;
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  // Wait for Firebase Auth before attaching /users collection listener
  if (auth && !auth.currentUser) return;

  if (usersMux.retryTimer) {
    clearTimeout(usersMux.retryTimer);
    usersMux.retryTimer = null;
  }

  try {
    const usersRef = collection(db, USERS_COLLECTION);
    usersMux.unsubscriber = onSnapshot(
      usersRef,
      (snapshot) => {
        if (!usersMux) return;
        usersMux.retryAttempt = 0;
        const users = snapshot.docs.map((d) => ({ uid: d.id, ...d.data() } as UserProfile));
        usersMux.lastEmittedUsers = users;
        usersMux.subscribers.forEach((cb) => {
          try {
            cb(users);
          } catch (err) {
            console.warn("Notice in user subscriber callback:", err);
          }
        });
      },
      (error) => {
        console.warn("Firestore live users snapshot notice (will auto-recover):", error);
        if (!usersMux) return;
        // Clear dead unsubscriber so future subscribers / auth recovery can re-attach!
        usersMux.unsubscriber = null;
        if (usersMux.subscribers.size > 0 && !usersMux.retryTimer) {
          const delay = Math.min(30000, 2000 * Math.pow(2, usersMux.retryAttempt));
          usersMux.retryAttempt = Math.min(usersMux.retryAttempt + 1, 5);
          usersMux.retryTimer = setTimeout(() => {
            if (usersMux) {
              usersMux.retryTimer = null;
              ensureUsersMuxAttached();
            }
          }, delay);
        }
      }
    );
  } catch (e) {
    console.warn("Firestore subscription error", e);
    if (usersMux) usersMux.unsubscriber = null;
  }
}

export function hasUsersLiveSnapshot(): boolean {
  return Boolean(usersMux?.unsubscriber && usersMux.lastEmittedUsers !== null);
}

/**
 * Subscribe to real-time updates of all registered student users in Firestore.
 * Uses a singleton multiplexer with a 30s grace window across route transitions
 * to prevent duplicate full collection reads, and auto-recovers on auth/network changes.
 */
export function subscribeToUsersFromFirestore(callback: (users: UserProfile[]) => void): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  if (!usersMux) {
    usersMux = {
      subscribers: new Set(),
      unsubscriber: null,
      lastEmittedUsers: null,
      teardownTimer: null,
      retryTimer: null,
      retryAttempt: 0,
      attach: ensureUsersMuxAttached,
    };
  }

  if (usersMux.teardownTimer) {
    clearTimeout(usersMux.teardownTimer);
    usersMux.teardownTimer = null;
  }

  usersMux.subscribers.add(callback);

  // If fresh users are already cached in the multiplexer, emit immediately in 0ms
  if (usersMux.lastEmittedUsers && usersMux.lastEmittedUsers.length > 0) {
    try {
      callback(usersMux.lastEmittedUsers);
    } catch (e) {
      console.warn("Notice in immediate users callback:", e);
    }
  }

  ensureUsersMuxAttached();

  return () => {
    if (!usersMux) return;
    usersMux.subscribers.delete(callback);
    if (usersMux.subscribers.size === 0) {
      // 30-second grace window to preserve active listener across Next.js route transitions
      usersMux.teardownTimer = setTimeout(() => {
        if (usersMux && usersMux.subscribers.size === 0) {
          if (usersMux.retryTimer) clearTimeout(usersMux.retryTimer);
          if (usersMux.unsubscriber) usersMux.unsubscriber();
          usersMux = null;
        }
      }, 30000);
    }
  };
}

/**
 * Fetch a single paginated batch of user profiles from Firestore (one-time read, no live listener).
 * Uses document ID ordering so every user document is included even if createdAt is missing.
 */
export async function fetchUsersPageFromFirestore(options?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<{
  users: UserProfile[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const pageSize = Math.max(1, Math.min(options?.pageSize ?? 100, 500));
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return { users: [], lastDoc: null, hasMore: false };
  }

  try {
    const usersRef = collection(db, USERS_COLLECTION);
    const q = options?.cursor
      ? query(usersRef, orderBy("__name__"), startAfter(options.cursor), limit(pageSize + 1))
      : query(usersRef, orderBy("__name__"), limit(pageSize + 1));

    const snap = await getDocs(q);
    trackFirestoreOp("read", "users_page", snap.size);

    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const users = docs.map((d) => ({ uid: d.id, ...d.data() } as UserProfile));
    const lastDoc = docs.length > 0 ? docs[docs.length - 1] : null;
    return { users, lastDoc, hasMore };
  } catch (error) {
    console.warn("Could not fetch paginated users from Firestore:", error);
    return { users: [], lastDoc: null, hasMore: false };
  }
}

/**
 * Targeted single/small-batch user lookup by BT ID, email, or display name prefix.
 * Avoids scanning the entire /users collection when searching for a specific person.
 */
export async function searchUsersInFirestore(rawTerm: string): Promise<UserProfile[]> {
  const term = rawTerm.trim();
  if (!term || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return [];
  }

  const usersRef = collection(db, USERS_COLLECTION);
  const resultsMap = new Map<string, UserProfile>();

  const upperTerm = term.toUpperCase();
  const lowerTerm = term.toLowerCase();
  const titleTerm = term.charAt(0).toUpperCase() + term.slice(1);

  const queries = [
    query(usersRef, where("btId", "==", upperTerm), limit(10)),
    query(usersRef, where("email", "==", lowerTerm), limit(10)),
    query(usersRef, where("displayName", ">=", term), where("displayName", "<=", term + "\uf8ff"), limit(15)),
  ];

  if (titleTerm !== term) {
    queries.push(
      query(usersRef, where("displayName", ">=", titleTerm), where("displayName", "<=", titleTerm + "\uf8ff"), limit(15))
    );
  }

  try {
    const snaps = await Promise.allSettled(queries.map((q) => getDocs(q)));
    let totalReads = 0;
    snaps.forEach((res) => {
      if (res.status === "fulfilled") {
        totalReads += res.value.size;
        res.value.docs.forEach((d) => {
          resultsMap.set(d.id, { uid: d.id, ...d.data() } as UserProfile);
        });
      }
    });
    if (totalReads > 0) {
      trackFirestoreOp("read", "users_search", totalReads);
    }
  } catch (error) {
    console.warn("Could not search users in Firestore:", error);
  }

  return Array.from(resultsMap.values());
}

/**
 * Save a new event registration to Firestore with local fallback
 */
export async function saveRegistrationToFirestore(
  data: Omit<StudentRegistrationRecord, "createdAt" | "status">
): Promise<StudentRegistrationRecord> {
  const nowIso = new Date().toISOString();
  const cleanData = cleanUndefined(data);

  const rawMembers = Array.isArray(cleanData.teamMembers) 
    ? cleanData.teamMembers 
    : Array.isArray(cleanData.members) 
    ? cleanData.members 
    : [];

  const allMemberEmails = Array.from(new Set([
    cleanData.email ? String(cleanData.email).toLowerCase().trim() : null,
    ...rawMembers.map((m: any) => (m?.email ? String(m.email).toLowerCase().trim() : null)),
  ].filter(Boolean))) as string[];

  const allMemberBtIds = Array.from(new Set([
    cleanData.btId && cleanData.btId !== "STUDENT" ? String(cleanData.btId).toUpperCase().trim() : null,
    ...rawMembers.map((m: any) => (m?.btId && m.btId !== "STUDENT" ? String(m.btId).toUpperCase().trim() : null)),
  ].filter(Boolean))) as string[];

  const newRecord: StudentRegistrationRecord = {
    ...cleanData,
    allMemberEmails: allMemberEmails.length > 0 ? allMemberEmails : undefined,
    allMemberBtIds: allMemberBtIds.length > 0 ? allMemberBtIds : undefined,
    registeredAt: cleanData.registeredAt || nowIso,
    status: "CONFIRMED",
    createdAt: serverTimestamp(),
    deltaServerAt: serverTimestamp(),
  };

  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, REGISTRATIONS_COLLECTION, data.id);
      await setDoc(docRef, newRecord, { merge: true });
    }
  } catch (error) {
    console.warn("Firestore write skipped (saved to local cache):", error);
  }

  // Also persist in localStorage for instant offline access and demo reliability (deduplicated by id)
  try {
    const existing = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
    const deduped = Array.isArray(existing) ? existing.filter((r: any) => r?.id !== data.id) : [];
    const localRecord = {
      ...newRecord,
      createdAt: nowIso,
      registeredAt: cleanData.registeredAt || nowIso,
      paidAt: cleanData.paidAt || (cleanData.amountPaid && cleanData.amountPaid > 0 ? nowIso : undefined),
    };
    safeStorageSet("src_local_registrations", [localRecord, ...deduped]);
  } catch (e) {
    console.warn("LocalStorage save warning", e);
  }

  return newRecord;
}

/**
 * Get registration details by ID
 */
export async function getRegistrationById(id: string): Promise<StudentRegistrationRecord | null> {
  if (!id || id.startsWith("hub_")) return null;
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, REGISTRATIONS_COLLECTION, id);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return snapshot.data() as StudentRegistrationRecord;
      }
    }
  } catch (error) {
    console.warn("Firestore read error, checking local store", error);
  }

  // Fallback to local store
  try {
    const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
    return local.find((r: StudentRegistrationRecord) => r.id === id) || null;
  } catch {
    return null;
  }
}

/**
 * Check if a student (by email or BT ID) has already registered for a specific event
 */
export async function checkExistingStudentRegistration(
  eventId: string,
  eventSlug: string,
  email?: string | null,
  btId?: string | null,
  eventName?: string | null
): Promise<StudentRegistrationRecord | null> {
  const cleanEmail = email?.trim().toLowerCase();
  const cleanBtId = btId?.trim().toUpperCase();
  const cleanEventId = (eventId || "").trim().toLowerCase();
  const cleanEventSlug = (eventSlug || "").trim().toLowerCase();
  const cleanEventName = (eventName || "").trim().toLowerCase();

  if (!cleanEmail && !cleanBtId) return null;

  const isHubFormSubmission = (r: any): boolean => {
    if (!r) return false;
    const id = String(r.id || r.registrationId || "").trim().toLowerCase();
    const eventId = String(r.eventId || "").trim().toLowerCase();
    const eventTitle = String(r.eventTitle || r.eventName || "").trim().toLowerCase();
    const paymentId = String(r.paymentId || "").trim();
    return Boolean(
      id.startsWith("hub_sub_") ||
      id.startsWith("hub_poll_") ||
      eventId.startsWith("hub_") ||
      eventTitle.startsWith("[hub]") ||
      paymentId === "FREE_HUB_SUBMISSION" ||
      r.customAnswers?.isHubSubmission === true
    );
  };

  const isEventMatch = (r: any): boolean => {
    if (!r || isHubFormSubmission(r)) return false;
    const rEventId = (r.eventId || "").trim().toLowerCase();
    const rEventSlug = (r.eventSlug || "").trim().toLowerCase();
    const rEventName = (r.eventName || r.eventTitle || "").trim().toLowerCase();

    // 1. Direct ID match
    if (cleanEventId && (rEventId === cleanEventId || rEventSlug === cleanEventId)) return true;

    // 2. Direct Slug match
    if (cleanEventSlug && (rEventSlug === cleanEventSlug || rEventId === cleanEventSlug)) return true;

    // 3. Direct Name match
    if (cleanEventName && rEventName) {
      if (rEventName === cleanEventName) return true;
      const stripped1 = cleanEventName.replace(/[^a-z0-9]/g, "");
      const stripped2 = rEventName.replace(/[^a-z0-9]/g, "");
      if (stripped1 && stripped2 && (stripped1 === stripped2 || stripped1.includes(stripped2) || stripped2.includes(stripped1))) {
        return true;
      }
    }

    // 4. If slug is derived from name or vice-versa
    if (cleanEventSlug && rEventName) {
      const slugFromName = rEventName.replace(/[^a-z0-9]+/g, "-");
      if (slugFromName === cleanEventSlug || cleanEventSlug.includes(slugFromName) || slugFromName.includes(cleanEventSlug)) {
        return true;
      }
    }

    return false;
  };

  const isStudentMatch = (r: any): boolean => {
    if (
      !r ||
      isHubFormSubmission(r) ||
      r.status === "CANCELLED" ||
      r.paymentStatus === "FAILED" ||
      r.paymentStatus === "REFUNDED" ||
      r.refundStatus === "PROCESSED"
    ) {
      return false;
    }

    const rEmail = (r.email || "").trim().toLowerCase();
    const rBtId = (r.btId || "").trim().toUpperCase();

    // Primary participant match
    if (cleanEmail && rEmail && rEmail === cleanEmail) return true;
    if (cleanBtId && rBtId && cleanBtId !== "STUDENT" && rBtId === cleanBtId) return true;

    // Team members match
    const members = Array.isArray(r.teamMembers) ? r.teamMembers : Array.isArray(r.members) ? r.members : [];
    return members.some((m: any) => {
      const mEmail = (m?.email || "").trim().toLowerCase();
      const mBtId = (m?.btId || "").trim().toUpperCase();
      if (cleanEmail && mEmail && mEmail === cleanEmail) return true;
      if (cleanBtId && mBtId && cleanBtId !== "STUDENT" && mBtId === cleanBtId) return true;
      return false;
    });
  };

  const isMatch = (r: any): boolean => isStudentMatch(r) && isEventMatch(r);

  // 1. Instant check in local cache
  try {
    const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
    if (Array.isArray(local)) {
      const match = local.find(isMatch);
      if (match) return match as StudentRegistrationRecord;
    }
  } catch {}

  const dupCheckCacheKey = `src_dup_chk_${cleanEventId || cleanEventSlug}_${cleanEmail || ""}_${cleanBtId || ""}`;
  if (typeof window !== "undefined") {
    try {
      const cachedNeg = sessionStorage.getItem(dupCheckCacheKey);
      if (cachedNeg) {
        const parsed = JSON.parse(cachedNeg);
        if (parsed && Date.now() - (parsed.ts || 0) < 60_000) {
          return parsed.record || null;
        }
      }
    } catch {}
  }

  // 2. Query Firestore strictly by STUDENT (email, BT ID, and team memberships)
  // Strictly targets this specific student to eliminate 100k+ unbounded full-event collection scans!
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const colRef = collection(db, REGISTRATIONS_COLLECTION);
      const candidates: any[] = [];
      const seenIds = new Set<string>();

      const addCandidates = (snap: any) => {
        if (!snap || !snap.docs) return;
        snap.docs.forEach((d: any) => {
          if (!seenIds.has(d.id)) {
            seenIds.add(d.id);
            candidates.push({ id: d.id, ...d.data() });
          }
        });
      };

      const queryPromises: Promise<any>[] = [];

      // Query by student email (primary & teammate)
      if (cleanEmail) {
        queryPromises.push(getDocs(query(colRef, where("email", "==", cleanEmail), limit(15))));
        queryPromises.push(getDocs(query(colRef, where("allMemberEmails", "array-contains", cleanEmail), limit(15))));
      }

      // Query by student BT ID (primary & teammate)
      if (cleanBtId && cleanBtId !== "STUDENT") {
        queryPromises.push(getDocs(query(colRef, where("btId", "==", cleanBtId), limit(15))));
        queryPromises.push(getDocs(query(colRef, where("allMemberBtIds", "array-contains", cleanBtId), limit(15))));
      }

      const results = await Promise.allSettled(queryPromises);
      results.forEach((res) => {
        if (res.status === "fulfilled") {
          addCandidates(res.value);
        }
      });

      // Search candidates
      const matched = candidates.find(isMatch);
      if (typeof window !== "undefined") {
        try {
          sessionStorage.setItem(dupCheckCacheKey, JSON.stringify({ ts: Date.now(), record: matched || null }));
        } catch {}
      }
      if (matched) {
        // Cache to local storage so subsequent renders are synchronous
        try {
          const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
          if (Array.isArray(local) && !local.some((l) => l.id === matched.id)) {
            localStorage.setItem("src_local_registrations", JSON.stringify([...local, matched]));
          }
        } catch {}
        return matched as StudentRegistrationRecord;
      }
    }
  } catch (error) {
    console.warn("Firestore registration check error:", error);
  }

  return null;
}

/**
 * Mark a student registration as CHECKED-IN during gate entry QR scanning
 */
export async function checkInStudentPass(id: string): Promise<boolean> {
  if (!id || id.startsWith("hub_") || id.includes("/")) return false;
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, REGISTRATIONS_COLLECTION, id);
      const snap = await getDoc(docRef);
      if (!snap.exists()) return false;
      const reg = snap.data();
      const paySt = String(reg?.paymentStatus || "").toUpperCase();
      const regSt = String(reg?.status || "").toUpperCase();
      const refSt = String(reg?.refundStatus || "").toUpperCase();
      if (
        regSt === "CANCELLED" ||
        paySt === "PENDING" ||
        paySt === "FAILED" ||
        paySt === "REFUNDED" ||
        refSt === "PROCESSED"
      ) {
        return false;
      }
      await updateDoc(docRef, {
        status: "CHECKED_IN",
        checkInTimestamp: serverTimestamp(),
        deltaServerAt: serverTimestamp(),
      });
    }

    // Update local storage too
    const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
    const updated = local.map((r: StudentRegistrationRecord) => 
      r.id === id ? { ...r, status: "CHECKED_IN", checkInTimestamp: new Date().toISOString() } : r
    );
    safeStorageSet("src_local_registrations", updated);
    return true;
  } catch (error) {
    console.error("Failed to check in student pass", error);
    return false;
  }
}

/**
 * Helper to identify synthetic probe or smoke-test registration passes (e.g. test_ping, test_rule_check)
 */
export function isTestPassRecord(r: any): boolean {
  if (!r) return true;
  if (r._isTestProbe === true || r.isMockProbe === true) return true;
  const id = String(typeof r === "string" ? r : (r.id || "")).toLowerCase().trim();
  const code = String(r.ticketCode || r.registrationCode || "").toLowerCase().trim();

  // Strictly target synthetic smoke-test / health-check probe documents created by test scripts
  if (
    id === "test" ||
    id.startsWith("test_ping") ||
    id.startsWith("test_rule") ||
    id.startsWith("smoke_test_") ||
    id.startsWith("health_check_") ||
    id === "test_probe"
  ) {
    return true;
  }
  if (
    code.startsWith("test_ping") ||
    code.startsWith("test_rule") ||
    code.startsWith("smoke_test_") ||
    code.startsWith("health_check_")
  ) {
    return true;
  }

  return false;
}

/**
 * Helper to identify Hub engagement records (polls, applications, grievances).
 * Hub records are NOT event passes, have no check-in tickets, and must never appear as event passes.
 */
export function isHubRecord(r: any): boolean {
  if (!r) return false;
  if (isTestPassRecord(r)) return true;
  const id = typeof r === "string" ? r : (r.id || "");
  if (typeof id === "string" && id.startsWith("hub_")) return true;
  if (r.customAnswers?.isHubBallot || r.customAnswers?.isHubSubmission) return true;
  if (typeof r.eventTitle === "string" && (r.eventTitle.startsWith("[HUB]") || r.eventTitle.startsWith("[POLL BALLOT]"))) return true;
  if (typeof r.eventName === "string" && (r.eventName.startsWith("[HUB]") || r.eventName.startsWith("[POLL BALLOT]"))) return true;
  return false;
}

/**
 * Fetch all registrations from Firestore (strictly excluding hub submissions & poll ballots)
 */
export async function getAllRegistrationsFromFirestore(): Promise<StudentRegistrationRecord[]> {
  if (registrationsMux?.unsubscriber && registrationsMux.lastEmittedRegs) {
    return registrationsMux.lastEmittedRegs;
  }
  if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    try {
      const colRef = collection(db, REGISTRATIONS_COLLECTION);
      const snapshot = await getDocs(colRef);
      // Preserve the successful [] result; local registrations are only an
      // offline/error fallback and must never resurrect deleted passes.
      return snapshot.docs
        .filter((d) => !isHubRecord({ id: d.id, ...d.data() }) && !isTestPassRecord({ id: d.id, ...d.data() }))
        .map((d) => ({ id: d.id, ...d.data() } as StudentRegistrationRecord));
    } catch (error) {
      console.warn("Could not fetch registrations from Firestore", error);
    }
  }

  if (typeof window !== "undefined") {
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      if (Array.isArray(local)) {
        return local.filter((r: any) => !isHubRecord(r) && !isTestPassRecord(r));
      }
    } catch {}
  }
  return [];
}

/**
 * Query student registrations strictly scoped to the student's email, BT ID, or UID.
 * Eliminates full-database download on student devices and protects student PII.
 */
export async function getStudentRegistrationsFromFirestore(
  email?: string | null,
  btId?: string | null,
  uid?: string | null
): Promise<StudentRegistrationRecord[]> {
  const recordsMap = new Map<string, StudentRegistrationRecord>();
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    if (typeof window !== "undefined") {
      try {
        const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
        if (Array.isArray(local)) return local.filter((r) => !isHubRecord(r) && !isTestPassRecord(r));
      } catch {}
    }
    return [];
  }

  const cleanEmail = (email || "").trim().toLowerCase();
  const cleanBt = (btId || "").trim().toUpperCase();
  const cleanUid = (uid || "").trim();

  try {
    const colRef = collection(db, REGISTRATIONS_COLLECTION);
    const promises: Promise<any>[] = [];

    if (cleanEmail) {
      promises.push(getDocs(query(colRef, where("email", "==", cleanEmail), limit(50))));
      promises.push(getDocs(query(colRef, where("allMemberEmails", "array-contains", cleanEmail), limit(50))));
    }
    if (cleanBt && cleanBt !== "STUDENT" && cleanBt !== "BT ID PENDING") {
      promises.push(getDocs(query(colRef, where("btId", "==", cleanBt), limit(50))));
      promises.push(getDocs(query(colRef, where("allMemberBtIds", "array-contains", cleanBt), limit(50))));
    }
    if (cleanUid) {
      promises.push(getDocs(query(colRef, where("userId", "==", cleanUid), limit(50))));
    }

    const results = await Promise.allSettled(promises);
    for (const res of results) {
      if (res.status === "fulfilled" && res.value?.docs) {
        for (const d of res.value.docs) {
          const data = { id: d.id, ...d.data() } as StudentRegistrationRecord;
          if (!(data as any).isDeleted && !isHubRecord(data) && !isTestPassRecord(data)) {
            recordsMap.set(d.id, data);
          }
        }
      }
    }
  } catch (err) {
    console.warn("Notice: could not query student registrations:", err);
  }

  return Array.from(recordsMap.values());
}

/**
 * Subscribe to real-time updates of event registrations strictly scoped to a single student.
 * Drops reads from N (entire collection) to 1-2 docs per student!
 */
export function subscribeToStudentRegistrationsFromFirestore(
  email: string | null | undefined,
  btId: string | null | undefined,
  uid: string | null | undefined,
  callback: (regs: StudentRegistrationRecord[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  const cleanEmail = (email || "").trim().toLowerCase();
  const cleanBt = (btId || "").trim().toUpperCase();
  const cleanUid = (uid || "").trim();

  if (!cleanEmail && (!cleanBt || cleanBt === "STUDENT" || cleanBt === "BT ID PENDING") && !cleanUid) {
    return () => {};
  }

  const colRef = collection(db, REGISTRATIONS_COLLECTION);
  const unsubs: (() => void)[] = [];
  const studentRecordsMap = new Map<string, StudentRegistrationRecord>();

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const emitResults = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const records = Array.from(studentRecordsMap.values()).filter(
        (r) => !isHubRecord(r) && !isTestPassRecord(r)
      );
      callback(records);
    }, 40);
  };

  let isDisposed = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const attachAll = () => {
    if (isDisposed) return;
    if (auth && !auth.currentUser) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    while (unsubs.length > 0) {
      const u = unsubs.pop();
      if (u) u();
    }

    const attachListener = (q: any) => {
      try {
        const unsub = onSnapshot(
          q,
          (snap: any) => {
            retryAttempt = 0;
            snap.docChanges().forEach((change: any) => {
              if (change.type === "removed") {
                studentRecordsMap.delete(change.doc.id);
              } else {
                studentRecordsMap.set(change.doc.id, { id: change.doc.id, ...change.doc.data() } as StudentRegistrationRecord);
              }
            });
            emitResults();
          },
          (err: any) => {
            console.warn("Student registration listener notice (will auto-recover):", err);
            if (!isDisposed && !retryTimer) {
              const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
              retryAttempt = Math.min(retryAttempt + 1, 5);
              retryTimer = setTimeout(() => {
                retryTimer = null;
                attachAll();
              }, delay);
            }
          }
        );
        unsubs.push(unsub);
      } catch (e) {
        console.warn("Could not attach student registration listener:", e);
      }
    };

    if (cleanEmail) {
      attachListener(query(colRef, where("email", "==", cleanEmail)));
      attachListener(query(colRef, where("allMemberEmails", "array-contains", cleanEmail)));
    }

    if (cleanBt && cleanBt !== "STUDENT" && cleanBt !== "BT ID PENDING") {
      attachListener(query(colRef, where("btId", "==", cleanBt)));
      attachListener(query(colRef, where("allMemberBtIds", "array-contains", cleanBt)));
    }

    if (cleanUid) {
      attachListener(query(colRef, where("userId", "==", cleanUid)));
    }
  };

  attachAll();

  const handleRecovery = () => {
    if (!isDisposed && unsubs.length === 0) {
      attachAll();
    }
  };
  const authUnsub = auth ? onAuthStateChanged(auth, (fbUser) => {
    if (fbUser && !isDisposed) attachAll();
  }) : () => {};

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
    window.addEventListener("src_session_recovered", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    if (retryTimer) clearTimeout(retryTimer);
    authUnsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
      window.removeEventListener("src_session_recovered", handleRecovery);
    }
    unsubs.forEach((u) => u());
  };
}

let registrationsMux: {
  subscribers: Set<(regs: StudentRegistrationRecord[]) => void>;
  unsubscriber: (() => void) | null;
  lastEmittedRegs: StudentRegistrationRecord[] | null;
  teardownTimer: NodeJS.Timeout | null;
  retryTimer: NodeJS.Timeout | null;
  retryAttempt: number;
  attach: () => void;
} | null = null;

function ensureRegistrationsMuxAttached() {
  if (!registrationsMux || registrationsMux.subscribers.size === 0 || registrationsMux.unsubscriber) return;
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  // Wait for Firebase Auth before attaching /registrations collection listener
  if (auth && !auth.currentUser) return;

  if (registrationsMux.retryTimer) {
    clearTimeout(registrationsMux.retryTimer);
    registrationsMux.retryTimer = null;
  }

  try {
    const colRef = collection(db, REGISTRATIONS_COLLECTION);
    registrationsMux.unsubscriber = onSnapshot(
      colRef,
      (snapshot) => {
        if (!registrationsMux) return;
        registrationsMux.retryAttempt = 0;
        const list = snapshot.docs
          .filter((d) => !isHubRecord({ id: d.id, ...d.data() }) && !isTestPassRecord({ id: d.id, ...d.data() }))
          .map((d) => ({ id: d.id, ...d.data() } as StudentRegistrationRecord));
        registrationsMux.lastEmittedRegs = list;
        registrationsMux.subscribers.forEach((cb) => {
          try {
            cb(list);
          } catch (err) {
            console.warn("Notice in registrations subscriber callback:", err);
          }
        });
      },
      (error) => {
        console.warn("Firestore live registrations notice (will auto-recover):", error);
        if (!registrationsMux) return;
        // Clear dead unsubscriber so future subscribers / auth recovery can re-attach!
        registrationsMux.unsubscriber = null;
        if (registrationsMux.subscribers.size > 0 && !registrationsMux.retryTimer) {
          const delay = Math.min(30000, 2000 * Math.pow(2, registrationsMux.retryAttempt));
          registrationsMux.retryAttempt = Math.min(registrationsMux.retryAttempt + 1, 5);
          registrationsMux.retryTimer = setTimeout(() => {
            if (registrationsMux) {
              registrationsMux.retryTimer = null;
              ensureRegistrationsMuxAttached();
            }
          }, delay);
        }
      }
    );
  } catch (e) {
    console.warn("Firestore subscription error for registrations", e);
    if (registrationsMux) registrationsMux.unsubscriber = null;
  }
}

export function hasRegistrationsLiveSnapshot(): boolean {
  return Boolean(registrationsMux?.unsubscriber && registrationsMux.lastEmittedRegs !== null);
}

/**
 * Subscribe to real-time updates of event registrations in Firestore (strictly excluding hub submissions & poll ballots).
 * Uses a singleton multiplexer with a 30s grace window across route transitions
 * to prevent duplicate full collection reads, and auto-recovers on auth/network changes.
 */
export function subscribeToRegistrationsFromFirestore(
  callback: (regs: StudentRegistrationRecord[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  if (!registrationsMux) {
    registrationsMux = {
      subscribers: new Set(),
      unsubscriber: null,
      lastEmittedRegs: null,
      teardownTimer: null,
      retryTimer: null,
      retryAttempt: 0,
      attach: ensureRegistrationsMuxAttached,
    };
  }

  if (registrationsMux.teardownTimer) {
    clearTimeout(registrationsMux.teardownTimer);
    registrationsMux.teardownTimer = null;
  }

  registrationsMux.subscribers.add(callback);

  // If fresh registrations are already cached in the multiplexer, emit immediately in 0ms
  if (registrationsMux.lastEmittedRegs && registrationsMux.lastEmittedRegs.length > 0) {
    try {
      callback(registrationsMux.lastEmittedRegs);
    } catch (e) {
      console.warn("Notice in immediate registrations callback:", e);
    }
  }

  ensureRegistrationsMuxAttached();

  return () => {
    if (!registrationsMux) return;
    registrationsMux.subscribers.delete(callback);
    if (registrationsMux.subscribers.size === 0) {
      // 30-second grace window to preserve active listener across Next.js route transitions
      registrationsMux.teardownTimer = setTimeout(() => {
        if (registrationsMux && registrationsMux.subscribers.size === 0) {
          if (registrationsMux.retryTimer) clearTimeout(registrationsMux.retryTimer);
          if (registrationsMux.unsubscriber) registrationsMux.unsubscriber();
          registrationsMux = null;
        }
      }, 30000);
    }
  };
}

/**
 * Subscribe to real-time updates of registrations scoped strictly to the specified event IDs/slugs.
 * Supports umbrella fests by accepting multiple IDs/slugs (parent + child sub-events).
 * Returns a no-op if no IDs or slugs are provided (0 Firestore reads).
 */
export function subscribeToEventRegistrationsFromFirestore(
  eventKeys: { ids?: string[]; slugs?: string[] },
  callback: (regs: StudentRegistrationRecord[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  const uniqueIds = Array.from(
    new Set((eventKeys.ids || []).map((v) => String(v || "").trim()).filter(Boolean))
  );
  const uniqueSlugs = Array.from(
    new Set((eventKeys.slugs || []).map((v) => String(v || "").trim()).filter(Boolean))
  );

  if (uniqueIds.length === 0 && uniqueSlugs.length === 0) {
    return () => {};
  }

  const chunkArray = <T,>(arr: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  };

  const colRef = collection(db, REGISTRATIONS_COLLECTION);
  const idChunks = chunkArray(uniqueIds, 30);
  const slugChunks = chunkArray(uniqueSlugs, 30);
  const keysHash = `${[...uniqueIds].sort().join(",")}::${[...uniqueSlugs].sort().join(",")}`;
  const deltaBucketKey = `regs:event:${keysHash}`;

  const bucketDocs = new Map<string, Map<string, StudentRegistrationRecord>>();
  let cachedDocsMap: Record<string, StudentRegistrationRecord> = {};
  let lastSyncedMillis: number | null = null;
  let deltaFallback = false;
  let bucketReady = false;
  let isDisposed = false;
  let unsubs: (() => void)[] = [];
  let retryTimer: NodeJS.Timeout | null = null;
  let retryAttempt = 0;

  const emitMerged = (docsOverride?: StudentRegistrationRecord[]) => {
    if (isDisposed) return;
    if (docsOverride) {
      callback(docsOverride);
      return;
    }
    const merged = new Map<string, StudentRegistrationRecord>();
    bucketDocs.forEach((docsMap) => {
      docsMap.forEach((docItem, docId) => {
        if (!(docItem as any).isDeleted) merged.set(docId, docItem);
      });
    });
    callback(Array.from(merged.values()));
  };

  const attachAll = () => {
    unsubs.forEach((u) => u());
    unsubs = [];
    if (isDisposed || !db) return;
    if (auth && !auth.currentUser) return;

    const useDelta = !deltaFallback && lastSyncedMillis !== null && Object.keys(cachedDocsMap).length > 0;
    const cursorTs = useDelta
      ? Timestamp.fromMillis(Math.max(0, lastSyncedMillis! - DELTA_OVERLAP_MS))
      : null;
    const totalExpectedBuckets = idChunks.length + slugChunks.length;
    const initialSeedCompleted = new Set<string>();
    const initialSeedSeenIds = new Set<string>();

    const attachBucket = (bucketKey: string, q: ReturnType<typeof query>) => {
      const unsub = onSnapshot(
        q,
        async (snapshot) => {
          retryAttempt = 0;
          const rawItems: StudentRegistrationRecord[] = [];
          const activeMap = new Map<string, StudentRegistrationRecord>();

          snapshot.docs.forEach((d) => {
            const item = { id: d.id, ...(d.data() as Record<string, any>) } as StudentRegistrationRecord;
            if (!isHubRecord(item) && !isTestPassRecord(item)) {
              rawItems.push(item);
              if (!(item as any).isDeleted) {
                activeMap.set(d.id, item);
              }
            }
          });

          trackFirestoreOp("read", useDelta ? "event_regs_delta" : "event_registrations_snapshot", snapshot.size);

          if (!deltaFallback) {
            const isSingleFullSeed = !useDelta && totalExpectedBuckets === 1 && !snapshot.metadata.fromCache;
            const mergedRes = await mergeDeltaDocs(deltaBucketKey, rawItems, {
              isConfirmedServer: !snapshot.metadata.hasPendingWrites && !snapshot.metadata.fromCache,
              isFullSeed: isSingleFullSeed,
              keysHash,
              currentDocsMap: cachedDocsMap,
              currentLastSyncedMillis: lastSyncedMillis,
            });
            cachedDocsMap = mergedRes.docsMap;
            lastSyncedMillis = mergedRes.lastSyncedMillis;

            if (!useDelta && totalExpectedBuckets > 1 && !snapshot.metadata.fromCache) {
              rawItems.forEach((it) => {
                if (it?.id && !(it as any).isDeleted) initialSeedSeenIds.add(it.id);
              });
              initialSeedCompleted.add(bucketKey);
              if (initialSeedCompleted.size >= totalExpectedBuckets) {
                const reconciled = await reconcileFullSeedBucket<StudentRegistrationRecord>(
                  deltaBucketKey,
                  initialSeedSeenIds,
                  keysHash
                );
                cachedDocsMap = reconciled.docsMap;
                lastSyncedMillis = reconciled.lastSyncedMillis;
                emitMerged(reconciled.docs);
                return;
              }
            }
            emitMerged(mergedRes.docs);
          } else {
            bucketDocs.set(bucketKey, activeMap);
            emitMerged();
          }
        },
        (error: any) => {
          if (useDelta && (error?.code === "failed-precondition" || String(error?.message || "").includes("index"))) {
            console.warn("Delta index missing for registrations, falling back to full scoped query.");
            deltaFallback = true;
            attachAll();
            return;
          }
          console.warn(`Scoped registrations listener notice (${bucketKey}):`, error);
          if (!isDisposed && !retryTimer) {
            const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
            retryAttempt = Math.min(retryAttempt + 1, 5);
            retryTimer = setTimeout(() => {
              retryTimer = null;
              attachAll();
            }, delay);
          }
        }
      );
      unsubs.push(unsub);
    };

    idChunks.forEach((chunk, idx) => {
      const q = cursorTs
        ? query(colRef, where("eventId", "in", chunk), where("deltaServerAt", ">", cursorTs))
        : query(colRef, where("eventId", "in", chunk));
      attachBucket(`id_${idx}`, q);
    });
    slugChunks.forEach((chunk, idx) => {
      const q = cursorTs
        ? query(colRef, where("eventSlug", "in", chunk), where("deltaServerAt", ">", cursorTs))
        : query(colRef, where("eventSlug", "in", chunk));
      attachBucket(`slug_${idx}`, q);
    });
  };

  void (async () => {
    const bucket = await getDeltaBucket<StudentRegistrationRecord>(deltaBucketKey, keysHash);
    if (isDisposed) return;
    cachedDocsMap = bucket.docsMap;
    lastSyncedMillis = bucket.lastSyncedMillis;
    bucketReady = true;
    const initialDocs = Object.values(cachedDocsMap).filter((d: any) => d && d.isDeleted !== true);
    if (initialDocs.length > 0) {
      callback(initialDocs);
    }
    attachAll();
  })();

  const authUnsub = auth
    ? onAuthStateChanged(auth, (fbUser) => {
        if (fbUser && !isDisposed && bucketReady && unsubs.length === 0) attachAll();
      })
    : () => {};

  const handleRecovery = () => {
    if (!isDisposed && bucketReady) attachAll();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    authUnsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
    }
    unsubs.forEach((u) => u());
  };
}

/**
 * Subscribe to real-time updates ONLY for registrations with paymentStatus == "PENDING".
 * Used by Payments Consoles for "All Pending Approvals" without scanning historical PAID records.
 */
export function subscribeToPendingRegistrationsFromFirestore(
  callback: (regs: StudentRegistrationRecord[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  let isDisposed = false;
  let unsub: (() => void) | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let retryAttempt = 0;

  const attach = () => {
    if (unsub) {
      unsub();
      unsub = null;
    }
    if (isDisposed || !db) return;
    if (auth && !auth.currentUser) return;

    const q = query(collection(db, REGISTRATIONS_COLLECTION), where("paymentStatus", "==", "PENDING"));
    unsub = onSnapshot(
      q,
      (snapshot) => {
        retryAttempt = 0;
        const list = snapshot.docs
          .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) } as StudentRegistrationRecord))
          .filter((item) => !(item as any).isDeleted && !isHubRecord(item) && !isTestPassRecord(item));
        trackFirestoreOp("read", "pending_registrations_snapshot", snapshot.size);
        callback(list);
      },
      (error) => {
        console.warn("Pending registrations listener notice:", error);
        unsub = null;
        if (!isDisposed && !retryTimer) {
          const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
          retryAttempt = Math.min(retryAttempt + 1, 5);
          retryTimer = setTimeout(() => {
            retryTimer = null;
            attach();
          }, delay);
        }
      }
    );
  };

  attach();

  const authUnsub = auth
    ? onAuthStateChanged(auth, (fbUser) => {
        if (fbUser && !isDisposed && !unsub) attach();
      })
    : () => {};

  const handleRecovery = () => {
    if (!isDisposed) attach();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    authUnsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
    }
    if (unsub) unsub();
  };
}

/**
 * Returns the count of active (non-cancelled, non-test, non-hub) registrations for a given event.
 */
export async function getEventActiveRegistrationCount(
  eventId?: string,
  eventSlug?: string
): Promise<number> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return 0;
  const cleanSlug = (eventSlug || "").trim();
  const cleanId = (eventId || "").trim();
  if (!cleanSlug && !cleanId) return 0;

  try {
    const colRef = collection(db, REGISTRATIONS_COLLECTION);
    const q = cleanSlug
      ? query(colRef, where("eventSlug", "==", cleanSlug))
      : query(colRef, where("eventId", "==", cleanId));
    const snapshot = await getDocs(q);
    return snapshot.docs.filter((d) => {
      const data = { id: d.id, ...d.data() } as any;
      return !isHubRecord(data) && !isTestPassRecord(data) && data.status !== "CANCELLED";
    }).length;
  } catch (error) {
    console.warn("Could not query event registration count:", error);
    return 0;
  }
}

/**
 * Real-time listener for the active (non-cancelled) registration count of an event.
 */
export function subscribeToEventRegistrationCount(
  eventSlug: string,
  eventId: string | undefined,
  onCount: (count: number) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return () => {};
  const cleanSlug = (eventSlug || "").trim();
  const cleanId = (eventId || "").trim();
  if (!cleanSlug && !cleanId) return () => {};

  try {
    const colRef = collection(db, REGISTRATIONS_COLLECTION);
    const q = cleanSlug
      ? query(colRef, where("eventSlug", "==", cleanSlug))
      : query(colRef, where("eventId", "==", cleanId));
    return onSnapshot(
      q,
      (snapshot) => {
        const count = snapshot.docs.filter((d) => {
          const data = { id: d.id, ...d.data() } as any;
          return !isHubRecord(data) && !isTestPassRecord(data) && data.status !== "CANCELLED";
        }).length;
        onCount(count);
      },
      () => {
        // Ignore permission errors for unauthenticated public visitors
      }
    );
  } catch {
    return () => {};
  }
}

/**
 * Cancel an existing event registration (strictly for free events only).
 * Requires a mandatory non-empty cancellation reason.
 */
export async function cancelRegistrationInFirestore(
  id: string,
  reason: string,
  cancelledBy?: string
): Promise<{ success: boolean; error?: string }> {
  if (!id) return { success: false, error: "Invalid registration ID." };
  const cleanReason = (reason || "").trim();
  if (!cleanReason || cleanReason.length < 5) {
    return {
      success: false,
      error: "Please provide a valid cancellation reason (minimum 5 characters).",
    };
  }

  // Verify registration exists and is free
  let existing: StudentRegistrationRecord | null = await getRegistrationById(id);
  if (!existing) {
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      existing = local.find((r: any) => r.id === id) || null;
    } catch {}
  }

  if (existing) {
    if (existing.status === "CHECKED_IN") {
      return {
        success: false,
        error: "Cannot cancel a pass that has already been verified and checked in at the venue.",
      };
    }
    const isPaid = (existing.amountPaid && existing.amountPaid > 0) || existing.paymentStatus === "PAID";
    if (isPaid) {
      return {
        success: false,
        error: "Paid event registrations cannot be cancelled online. Please contact the event coordinator directly.",
      };
    }
  }

  const nowIso = new Date().toISOString();

  // 1. Update in Firestore
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, REGISTRATIONS_COLLECTION, id);
      await updateDoc(docRef, {
        status: "CANCELLED",
        cancellationReason: cleanReason,
        cancelledAt: serverTimestamp(),
        ...(cancelledBy ? { cancelledBy } : {}),
      });
    }
  } catch (error) {
    console.warn("Firestore cancellation update warning:", error);
  }

  // 2. Update local storage cache and broadcast cross-tab event
  if (typeof window !== "undefined") {
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      const updated = local.map((r: any) =>
        r.id === id
          ? {
              ...r,
              status: "CANCELLED",
              cancellationReason: cleanReason,
              cancelledAt: nowIso,
              ...(cancelledBy ? { cancelledBy } : {}),
            }
          : r
      );
      safeStorageSet("src_local_registrations", updated);
      window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
    } catch (e) {
      console.warn("Local storage update warning on cancel registration:", e);
    }
  }

  return { success: true };
}

/**
 * Permanently delete a single registration from Firestore and local storage
 */
export async function deleteRegistrationFromFirestore(id: string): Promise<boolean> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, REGISTRATIONS_COLLECTION, id);
      let linkedOrderId: string | null = null;
      try {
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          linkedOrderId = snap.data()?.orderId || null;
        }
      } catch {}
      const softDeletePayload = {
        isDeleted: true,
        status: "CANCELLED",
        paymentStatus: "DELETED",
        deltaServerAt: serverTimestamp(),
        purgeAt: getPurgeAtTimestamp(),
      };
      await setDoc(docRef, softDeletePayload, { merge: true });
      await setDoc(doc(db, "student_registrations", id), softDeletePayload, { merge: true }).catch(() => {});
      if (linkedOrderId) {
        await deleteDoc(doc(db, "active_checkout_sessions", linkedOrderId)).catch(() => {});
      }
    }
  } catch (error) {
    console.warn("Firestore delete error for registration:", id, error);
  }

  if (typeof window !== "undefined") {
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      const updated = local.filter((r: any) => r.id !== id);
      safeStorageSet("src_local_registrations", updated);
      window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
    } catch {}
  }
  return true;
}

/**
 * Cascade-delete all registrations belonging to a deleted event
 */
export async function deleteRegistrationsForEvent(
  eventId: string, 
  eventSlug?: string, 
  eventName?: string
): Promise<number> {
  let deletedCount = 0;

  // 1. Query (scoped) and batch-delete from Firestore (primary registrations + legacy student_registrations mirror)
  if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    for (const collectionName of [REGISTRATIONS_COLLECTION, "student_registrations"]) {
      try {
        const colRef = collection(db, collectionName);
        const queries: Promise<any>[] = [];
        if (eventId) queries.push(getDocs(query(colRef, where("eventId", "==", eventId))));
        if (eventSlug) {
          queries.push(getDocs(query(colRef, where("eventSlug", "==", eventSlug))));
          queries.push(getDocs(query(colRef, where("eventId", "==", eventSlug))));
        }
        if (eventName) {
          queries.push(getDocs(query(colRef, where("eventTitle", "==", eventName))));
        }

        const results = await Promise.allSettled(queries);
        const docMap = new Map<string, any>();
        results.forEach((res) => {
          if (res.status === "fulfilled" && res.value?.docs) {
            res.value.docs.forEach((d: any) => docMap.set(d.id, d));
          }
        });

        const docsToDelete = Array.from(docMap.values());
        const nowIso = new Date().toISOString();
        for (let i = 0; i < docsToDelete.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = docsToDelete.slice(i, i + 400);
          chunk.forEach((d) =>
            batch.set(
              doc(db!, collectionName, d.id),
              {
                isDeleted: true,
                deletedAt: nowIso,
                deltaServerAt: serverTimestamp(),
                purgeAt: getPurgeAtTimestamp(),
              },
              { merge: true }
            )
          );
          await batch.commit();
          trackFirestoreOp("delete", `batch:${collectionName}`);
          if (collectionName === REGISTRATIONS_COLLECTION) {
            deletedCount += chunk.length;
          }
        }
      } catch (error) {
        console.warn(`Firestore cascade delete error for ${collectionName}:`, error);
      }
    }
  }

  // 2. Clean up local storage
  if (typeof window !== "undefined") {
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      const updated = local.filter((r: any) => {
        const matchesEvent =
          r.id.toLowerCase().includes(eventId.toLowerCase()) ||
          (r.eventId && (r.eventId === eventId || (eventSlug && r.eventId === eventSlug))) ||
          (r.eventTitle && eventName && r.eventTitle.toLowerCase().trim() === eventName.toLowerCase().trim()) ||
          (r.eventTitle && eventName && r.eventTitle.toLowerCase().includes(eventName.toLowerCase())) ||
          (eventSlug && r.id.toLowerCase().includes(eventSlug.toLowerCase()));
        return !matchesEvent;
      });

      safeStorageSet("src_local_registrations", updated);
      window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
    } catch {}
  }

  return deletedCount;
}

/**
 * Delete all active checkout sessions for an event from Firestore
 */
export async function deleteActiveCheckoutSessionsForEvent(
  eventId: string,
  eventSlug?: string,
  eventName?: string
): Promise<number> {
  let deletedCount = 0;
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const colRef = collection(db, "active_checkout_sessions");
      const queries: Promise<any>[] = [];
      if (eventId) queries.push(getDocs(query(colRef, where("eventId", "==", eventId))));
      if (eventSlug) {
        queries.push(getDocs(query(colRef, where("eventSlug", "==", eventSlug))));
        queries.push(getDocs(query(colRef, where("eventId", "==", eventSlug))));
      }
      if (eventName) {
        queries.push(getDocs(query(colRef, where("eventTitle", "==", eventName))));
      }

      const results = await Promise.allSettled(queries);
      const docMap = new Map<string, any>();
      results.forEach((res) => {
        if (res.status === "fulfilled" && res.value?.docs) {
          res.value.docs.forEach((d: any) => docMap.set(d.id, d));
        }
      });

      const docsToDelete = Array.from(docMap.values());
      for (let i = 0; i < docsToDelete.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = docsToDelete.slice(i, i + 400);
        chunk.forEach((d) => batch.delete(doc(db!, "active_checkout_sessions", d.id)));
        await batch.commit();
        trackFirestoreOp("delete", "batch:active_checkout_sessions");
        deletedCount += chunk.length;
      }
    }
  } catch (error) {
    console.warn("Firestore deleteActiveCheckoutSessionsForEvent error:", error);
  }
  return deletedCount;
}

/**
 * Bulk-cancel all active registrations belonging to an event cancelled by SRC.
 * Updates registrations to CANCELLED and assigns cancellation reason & timestamp.
 */
export async function cancelEventRegistrations(
  eventId: string,
  eventSlug?: string,
  eventName?: string,
  cancellationNotice?: string,
  options?: { excludePaid?: boolean }
): Promise<number> {
  let cancelledCount = 0;
  const reasonText = cancellationNotice
    ? `Event cancelled by SRC: ${cancellationNotice.trim()}`
    : "Event cancelled by SRC Council administration.";
  const nowIso = new Date().toISOString();

  // 1. Update in Firestore (scoped + batched)
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const colRef = collection(db, REGISTRATIONS_COLLECTION);
      const queries: Promise<any>[] = [];
      if (eventId) queries.push(getDocs(query(colRef, where("eventId", "==", eventId))));
      if (eventSlug) {
        queries.push(getDocs(query(colRef, where("eventSlug", "==", eventSlug))));
        queries.push(getDocs(query(colRef, where("eventId", "==", eventSlug))));
      }
      if (eventName) {
        queries.push(getDocs(query(colRef, where("eventTitle", "==", eventName))));
      }

      const results = await Promise.allSettled(queries);
      const docMap = new Map<string, any>();
      results.forEach((res) => {
        if (res.status === "fulfilled" && res.value?.docs) {
          res.value.docs.forEach((d: any) => docMap.set(d.id, d));
        }
      });

      const toCancel = Array.from(docMap.values()).filter((d) => {
        const data = d.data();
        if (data.status === "CANCELLED") return false;
        if (options?.excludePaid && data.paymentStatus === "PAID") return false;
        return true;
      });

      for (let i = 0; i < toCancel.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = toCancel.slice(i, i + 400);
        chunk.forEach((d) => {
          batch.update(doc(db!, REGISTRATIONS_COLLECTION, d.id), {
            status: "CANCELLED",
            cancellationReason: reasonText,
            cancelledAt: serverTimestamp(),
            cancelledBy: "SRC Council Administration",
            deltaServerAt: serverTimestamp(),
          });
        });
        await batch.commit();
        trackFirestoreOp("write", "batch:cancelEventRegistrations");
        cancelledCount += chunk.length;
      }
    }
  } catch (error) {
    console.warn("Firestore bulk cancellation error for event registrations:", error);
  }

  // 2. Update local storage
  if (typeof window !== "undefined") {
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      const updated = local.map((r: any) => {
        const matchesEvent =
          r.id.toLowerCase().includes(eventId.toLowerCase()) ||
          (r.eventId && (r.eventId === eventId || (eventSlug && r.eventId === eventSlug))) ||
          (r.eventTitle && eventName && r.eventTitle.toLowerCase().trim() === eventName.toLowerCase().trim()) ||
          (r.eventTitle && eventName && r.eventTitle.toLowerCase().includes(eventName.toLowerCase())) ||
          (eventSlug && r.id.toLowerCase().includes(eventSlug.toLowerCase()));

        if (matchesEvent && r.status !== "CANCELLED") {
          return {
            ...r,
            status: "CANCELLED",
            cancellationReason: reasonText,
            cancelledAt: nowIso,
            cancelledBy: "SRC Council Administration",
          };
        }
        return r;
      });

      safeStorageSet("src_local_registrations", updated);
      window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
    } catch (e) {
      console.warn("Local storage update warning during bulk event cancellation:", e);
    }
  }

  return cancelledCount;
}

/**
 * Restore bulk-cancelled delegate passes when an event is uncancelled.
 * Only restores passes cancelled by "SRC Council Administration" that have not been refunded.
 */
export async function restoreEventRegistrations(
  eventId: string,
  eventSlug?: string,
  eventName?: string
): Promise<number> {
  let restoredCount = 0;

  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const colRef = collection(db, REGISTRATIONS_COLLECTION);
      const queries: Promise<any>[] = [];
      if (eventId) queries.push(getDocs(query(colRef, where("eventId", "==", eventId), where("status", "==", "CANCELLED"))));
      if (eventSlug) {
        queries.push(getDocs(query(colRef, where("eventSlug", "==", eventSlug), where("status", "==", "CANCELLED"))));
      }
      if (eventName) {
        queries.push(getDocs(query(colRef, where("eventTitle", "==", eventName), where("status", "==", "CANCELLED"))));
      }

      const results = await Promise.allSettled(queries);
      const docMap = new Map<string, any>();
      results.forEach((res) => {
        if (res.status === "fulfilled" && res.value?.docs) {
          res.value.docs.forEach((d: any) => docMap.set(d.id, d));
        }
      });

      const toRestore = Array.from(docMap.values()).filter((d) => {
        const data = d.data();
        return (
          data.status === "CANCELLED" &&
          data.cancelledBy === "SRC Council Administration" &&
          !data.refundStatus &&
          data.paymentStatus !== "REFUNDED"
        );
      });

      for (let i = 0; i < toRestore.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = toRestore.slice(i, i + 400);
        chunk.forEach((d) => {
          batch.update(doc(db!, REGISTRATIONS_COLLECTION, d.id), {
            status: "CONFIRMED",
            cancellationReason: deleteField(),
            cancelledAt: deleteField(),
            cancelledBy: deleteField(),
          });
        });
        await batch.commit();
        trackFirestoreOp("write", "batch:restoreEventRegistrations");
        restoredCount += chunk.length;
      }
    }
  } catch (error) {
    console.warn("Firestore restore error for uncancelled event registrations:", error);
  }

  if (typeof window !== "undefined") {
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      const updated = local.map((r: any) => {
        const matchesEvent =
          r.id.toLowerCase().includes(eventId.toLowerCase()) ||
          (r.eventId && (r.eventId === eventId || (eventSlug && r.eventId === eventSlug))) ||
          (r.eventTitle && eventName && r.eventTitle.toLowerCase().trim() === eventName.toLowerCase().trim()) ||
          (r.eventTitle && eventName && r.eventTitle.toLowerCase().includes(eventName.toLowerCase())) ||
          (eventSlug && r.id.toLowerCase().includes(eventSlug.toLowerCase()));

        if (
          matchesEvent &&
          r.status === "CANCELLED" &&
          r.cancelledBy === "SRC Council Administration" &&
          !r.refundStatus &&
          r.paymentStatus !== "REFUNDED"
        ) {
          const copy = { ...r, status: "CONFIRMED" };
          delete copy.cancellationReason;
          delete copy.cancelledAt;
          delete copy.cancelledBy;
          return copy;
        }
        return r;
      });

      safeStorageSet("src_local_registrations", updated);
      window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
    } catch (e) {
      console.warn("Local storage update warning during event restore:", e);
    }
  }

  return restoredCount;
}

/**
 * Record a refund for a registration in Firestore and local storage
 */
export async function updateRegistrationRefundInFirestore(
  registrationId: string,
  refundDetails: {
    refundId: string;
    refundStatus: "INITIATED" | "PROCESSED" | "FAILED" | string;
    refundAmount: number;
    refundedAt?: string;
    refundArn?: string;
    refundNote?: string;
    refundInitiatedBy?: string;
    refundMode?: string;
    cancellationReason?: string;
    cancelledBy?: string;
  }
): Promise<boolean> {
  if (!registrationId) return false;

  const finalRefundedAt = refundDetails.refundedAt || new Date().toISOString();
  const cancellationReason = refundDetails.cancellationReason || `Refund processed (ID: ${refundDetails.refundId})`;
  const cancelledBy = refundDetails.cancelledBy || "SRC Admin / Treasurer";

  const refundPayload: Record<string, any> = {
    refundId: refundDetails.refundId,
    refundStatus: refundDetails.refundStatus,
    refundAmount: refundDetails.refundAmount,
    refundedAt: finalRefundedAt,
    status: "CANCELLED",
    paymentStatus: "REFUNDED",
    cancellationReason,
    cancelledAt: finalRefundedAt,
    cancelledBy,
    deltaServerAt: serverTimestamp(),
  };

  if (refundDetails.refundArn) refundPayload.refundArn = refundDetails.refundArn;
  if (refundDetails.refundNote) refundPayload.refundNote = refundDetails.refundNote;
  if (refundDetails.refundInitiatedBy) refundPayload.refundInitiatedBy = refundDetails.refundInitiatedBy;
  if (refundDetails.refundMode) refundPayload.refundMode = refundDetails.refundMode;

  // 1. Update in Firestore
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, REGISTRATIONS_COLLECTION, registrationId);
      await updateDoc(docRef, refundPayload);
    }
  } catch (error) {
    console.warn("Firestore refund update error for registration:", registrationId, error);
  }

  // 2. Update local storage and dispatch cross-tab event
  invalidatePendingPaymentsCountCache();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("src_pending_payments_updated"));
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      const updated = local.map((r: any) =>
        r.id === registrationId || r.registrationId === registrationId
          ? {
              ...r,
              ...refundPayload,
            }
          : r
      );
      safeStorageSet("src_local_registrations", updated);
      window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
    } catch (e) {
      console.warn("Local storage refund update error:", e);
    }
  }

  return true;
}

/**
 * Admin / Treasurer 1-Tap Approval for UPI UTR Registrations
 * Transitions a registration from PENDING to PAID (or FAILED)
 */
export async function updateRegistrationPaymentStatus(
  registrationId: string,
  paymentStatus: "PAID" | "PENDING" | "FAILED",
  verifiedBy: string = "Admin / Treasurer",
  amountPaid?: number
): Promise<boolean> {
  if (!registrationId) return false;

  const now = new Date().toISOString();

  // 1. Update in Firestore
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, REGISTRATIONS_COLLECTION, registrationId);
      const updateData: Record<string, any> = {
        paymentStatus,
        "paymentDetails.paymentStatus": paymentStatus,
        paidAt: paymentStatus === "PAID" ? now : null,
        verifiedBy,
        verifiedAt: now,
        deltaServerAt: serverTimestamp(),
      };
      if (paymentStatus === "PAID") {
        updateData.status = "CONFIRMED";
      }
      if (typeof amountPaid === "number" && amountPaid > 0) {
        updateData.amountPaid = amountPaid;
        updateData["paymentDetails.amount"] = amountPaid;
      }
      await updateDoc(docRef, updateData);
    }
  } catch (error) {
    console.warn("Firestore payment status update error for registration:", registrationId, error);
  }

  // 2. Update local storage and dispatch cross-tab event
  invalidatePendingPaymentsCountCache();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("src_pending_payments_updated"));
    try {
      const local = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
      const updated = local.map((r: any) =>
        r.id === registrationId || r.registrationId === registrationId
          ? {
              ...r,
              ...(paymentStatus === "PAID" ? { status: "CONFIRMED" } : {}),
              paymentStatus,
              paidAt: paymentStatus === "PAID" ? now : null,
              amountPaid: typeof amountPaid === "number" && amountPaid > 0 ? amountPaid : r.amountPaid,
              verifiedBy,
              verifiedAt: now,
            }
          : r
      );
      safeStorageSet("src_local_registrations", updated);
      window.dispatchEvent(new CustomEvent("src_registrations_updated", { detail: updated }));
    } catch (e) {
      console.warn("Local storage update error for payment status:", e);
    }
  }

  return true;
}

const SITE_CONTENT_COLLECTION = "site_content";

/**
 * Conservative Firestore document size threshold (750 KB).
 * Hard Firestore limit is 1,048,576 bytes (1 MB).
 * Enforcing 750 KB leaves ample safety margin for metadata, indexing overhead,
 * and eliminates silent data destruction / truncation.
 */
export const FIRESTORE_DOC_SAFE_MAX_BYTES = 750_000;

/**
 * Save site content document (e.g. events, clubs, team, hero) to Firestore.
 * Strictly guarantees that valid image data is never silently wiped or degraded.
 */
export async function saveSiteContentToFirestore<T>(docId: string, data: T): Promise<void> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const sanitized = cleanUndefined(data);

      // Conservative Firestore document size safety check
      const jsonStr = JSON.stringify(sanitized);
      const payloadSize = new Blob([jsonStr]).size;

      if (payloadSize > FIRESTORE_DOC_SAFE_MAX_BYTES) {
        const sizeKb = Math.round(payloadSize / 1024);
        const maxKb = Math.round(FIRESTORE_DOC_SAFE_MAX_BYTES / 1024);
        const errorMsg = `[Firestore] Document [${docId}] payload (${sizeKb} KB) exceeds the safe threshold (${maxKb} KB). Write rejected to prevent data truncation. Structure datasets into partitioned documents or enable Cloud Storage mode.`;
        console.error(errorMsg);
        throw new Error(errorMsg);
      }

      const docRef = doc(db, SITE_CONTENT_COLLECTION, docId);
      trackFirestoreOp("write", `site_content:${docId}`);
      await setDoc(docRef, { payload: sanitized, updatedAt: serverTimestamp() });
      if (
        typeof window !== "undefined" &&
        (docId === "hero_settings" ||
          docId === "council_tenures" ||
          docId === "clubs" ||
          docId === "council_team" ||
          docId === "hosting_committee" ||
          docId === "spokespersons" ||
          docId === "pillars_of_strength" ||
          docId === "gallery_photos" ||
          docId === "founding_members" ||
          docId.startsWith("club_leaders_"))
      ) {
        fetch("/api/public/catalog", { method: "POST" }).catch(() => {});
      }
    }
  } catch (error: any) {
    console.error(`Firestore saveSiteContent error [${docId}]:`, error?.code || "", error?.message || error);
    throw error; // Re-throw so enqueueCloudWrite can catch and queue for retry
  }
}

/**
 * Get site content document from Firestore
 */
export async function getSiteContentFromFirestore<T>(docId: string): Promise<T | null> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, SITE_CONTENT_COLLECTION, docId);
      trackFirestoreOp("read", `site_content:${docId}`);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists() && snapshot.data()?.payload !== undefined) {
        return snapshot.data()?.payload as T;
      }
    }
  } catch (error) {
    console.warn(`Firestore getSiteContent error [${docId}]`, error);
  }
  return null;
}

/**
 * Get the updatedAt timestamp (as epoch ms) for a site_content document.
 * Returns null if the document doesn't exist or has no updatedAt field.
 */
export async function getDocumentUpdatedAtMs(docId: string): Promise<number | null> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docRef = doc(db, SITE_CONTENT_COLLECTION, docId);
      trackFirestoreOp("read", `site_content:${docId}`);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        const updatedAt = snapshot.data()?.updatedAt;
        if (updatedAt && typeof updatedAt.toMillis === "function") {
          return updatedAt.toMillis();
        }
      }
    }
  } catch (error) {
    console.warn(`Firestore getDocumentUpdatedAt error [${docId}]`, error);
  }
  return null;
}

interface SiteContentMultiplexer {
  subscribers: Set<(data: any) => void>;
  unsubFirestore: (() => void) | null;
  lastData: any;
  teardownTimer: ReturnType<typeof setTimeout> | null;
  retryTimer?: ReturnType<typeof setTimeout> | null;
  retryAttempt?: number;
}
const siteContentMultiplexers = new Map<string, SiteContentMultiplexer>();

function ensureSiteContentMuxAttached(docId: string) {
  const mux = siteContentMultiplexers.get(docId);
  if (!mux || mux.subscribers.size === 0 || mux.unsubFirestore) return;
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;

  if (mux.retryTimer) {
    clearTimeout(mux.retryTimer);
    mux.retryTimer = null;
  }

  try {
    const docRef = doc(db, SITE_CONTENT_COLLECTION, docId);
    mux.unsubFirestore = onSnapshot(
      docRef,
      (snapshot) => {
        const currentMux = siteContentMultiplexers.get(docId);
        if (!currentMux) return;
        currentMux.retryAttempt = 0;
        if (snapshot.exists() && snapshot.data()?.payload !== undefined) {
          const payload = snapshot.data()?.payload;
          currentMux.lastData = payload;
          currentMux.subscribers.forEach((cb) => {
            try {
              cb(payload);
            } catch (err) {
              console.warn(`Error in siteContent subscriber callback [${docId}]`, err);
            }
          });
        }
      },
      (error) => {
        console.warn(`Firestore subscribeToSiteContent notice [${docId}] (will auto-recover):`, error);
        const currentMux = siteContentMultiplexers.get(docId);
        if (!currentMux) return;
        currentMux.unsubFirestore = null;
        if (currentMux.subscribers.size > 0 && !currentMux.retryTimer) {
          const attempt = currentMux.retryAttempt || 0;
          const delay = Math.min(30000, 2000 * Math.pow(2, attempt));
          currentMux.retryAttempt = Math.min(attempt + 1, 5);
          currentMux.retryTimer = setTimeout(() => {
            const m = siteContentMultiplexers.get(docId);
            if (m) {
              m.retryTimer = null;
              ensureSiteContentMuxAttached(docId);
            }
          }, delay);
        }
      }
    );
  } catch (e) {
    console.warn(`Firestore subscription setup notice [${docId}]`, e);
    const currentMux = siteContentMultiplexers.get(docId);
    if (currentMux) currentMux.unsubFirestore = null;
  }
}

export function hasActiveSiteContentListener(docId: string): boolean {
  const mux = siteContentMultiplexers.get(docId);
  return Boolean(mux?.unsubFirestore && mux.lastData !== undefined);
}

/**
 * Subscribe to real-time changes of site content document with multiplexed single-listener sharing
 */
export function subscribeToSiteContent<T>(docId: string, callback: (data: T) => void): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  let mux = siteContentMultiplexers.get(docId);
  if (!mux) {
    mux = {
      subscribers: new Set(),
      unsubFirestore: null,
      lastData: undefined,
      teardownTimer: null,
      retryTimer: null,
      retryAttempt: 0,
    };
    siteContentMultiplexers.set(docId, mux);
  }

  if (mux.teardownTimer) {
    clearTimeout(mux.teardownTimer);
    mux.teardownTimer = null;
  }

  mux.subscribers.add(callback as (data: any) => void);

  // Emit last cached payload immediately to new subscriber without hitting Firestore
  if (mux.lastData !== undefined) {
    try {
      callback(mux.lastData as T);
    } catch (e) {
      console.warn(`Error in siteContent immediate callback [${docId}]`, e);
    }
  }

  ensureSiteContentMuxAttached(docId);

  return () => {
    const currentMux = siteContentMultiplexers.get(docId);
    if (!currentMux) return;
    currentMux.subscribers.delete(callback as (data: any) => void);
    if (currentMux.subscribers.size === 0) {
      // 30-second grace window to preserve active listener across Next.js route transitions
      currentMux.teardownTimer = setTimeout(() => {
        if (currentMux.subscribers.size === 0) {
          if (currentMux.retryTimer) {
            clearTimeout(currentMux.retryTimer);
            currentMux.retryTimer = null;
          }
          if (currentMux.unsubFirestore) {
            currentMux.unsubFirestore();
            currentMux.unsubFirestore = null;
          }
          siteContentMultiplexers.delete(docId);
        }
      }, 30000);
    }
  };
}

import {
  generateTicketCode,
  getDisplayTicketCode,
  type TicketCategory,
  type TicketMessage,
  type TicketPriority,
  type TicketStatus,
} from "@/types/support";

// -----------------------------------------------------------------------------
// CONTACT FORM SUBMISSIONS & SUPPORT TICKETS
// -----------------------------------------------------------------------------
export const CONTACT_SUBMISSIONS_COLLECTION = "support_tickets";

export type ContactSubmissionStatus = TicketStatus;

export interface ContactSubmissionRecord {
  id: string;
  ticketCode?: string;
  tenureId?: string;
  uid?: string;
  btId?: string;
  name: string;
  email: string;
  department?: string;
  subject: string;
  message: string;
  category?: TicketCategory | string;
  priority?: TicketPriority | string;
  assignedTo?: string;
  assignedRole?: string;
  eventId?: string;
  eventName?: string;
  organizerClubSlug?: string;
  registrationId?: string;
  utrNumber: string;
  attachments?: string[];
  messages?: TicketMessage[];
  unreadByStudent?: boolean;
  unreadByAdmin?: boolean;
  lastMessageAt?: string;
  resolvedAt?: string;
  submittedAt: string;
  status: ContactSubmissionStatus | string;
  adminNotes?: string;
  updatedAt?: string;
  updatedBy?: string;
}

function mapContactSubmissionDoc(docId: string, data: Record<string, any>): ContactSubmissionRecord {
  const submittedAt =
    data.submittedAt || (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : "");
  return {
    id: data.id || docId,
    ticketCode: getDisplayTicketCode(data.id || docId, data.ticketCode),
    tenureId: data.tenureId || "",
    uid: data.uid || "",
    btId: data.btId || "",
    name: data.name || "Unknown",
    email: data.email || "",
    department: data.department || "",
    subject: data.subject || "(No Subject)",
    message: data.message || "",
    category: data.category || "general",
    priority: data.priority || "normal",
    assignedTo: data.assignedTo || "",
    assignedRole: data.assignedRole || "",
    eventId: data.eventId || "",
    eventName: data.eventName || "",
    organizerClubSlug: data.organizerClubSlug || "",
    registrationId: data.registrationId || "",
    utrNumber: data.utrNumber || "",
    attachments: Array.isArray(data.attachments) ? data.attachments : [],
    messages: Array.isArray(data.messages) ? data.messages : [],
    unreadByStudent: Boolean(data.unreadByStudent),
    unreadByAdmin: data.unreadByAdmin !== undefined ? Boolean(data.unreadByAdmin) : (data.status || "new") === "new",
    lastMessageAt: data.lastMessageAt || submittedAt,
    resolvedAt: data.resolvedAt || "",
    submittedAt,
    status: data.status || "new",
    adminNotes: data.adminNotes || "",
    updatedAt: data.updatedAt || "",
    updatedBy: data.updatedBy || "",
  };
}

function sortContactSubmissionsDesc(items: ContactSubmissionRecord[]): ContactSubmissionRecord[] {
  return [...items].sort((a, b) => {
    const timeA = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
    const timeB = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
    return timeB - timeA;
  });
}

export async function submitContactFormToFirestore(submission: {
  id: string;
  name: string;
  email: string;
  department?: string;
  subject: string;
  message: string;
  eventId?: string;
  eventName?: string;
  utrNumber: string;
  submittedAt: string;
  status?: string;
}): Promise<void> {
  if (submission.subject === "Payment Done, Pass Not Received" && submission.utrNumber.trim().length !== 12) {
    throw new Error("A 12-character UTR Number is required for payment/pass inquiries.");
  }
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const sanitized = cleanUndefined({
        ...submission,
        ticketCode: (submission as any).ticketCode || generateTicketCode(),
      });
      const docRef = doc(db, CONTACT_SUBMISSIONS_COLLECTION, submission.id);
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error: any) {
    console.error(`Firestore submitContactForm error [${submission.id}]:`, error?.code || "", error?.message || error);
    throw error;
  }
}

export async function getContactSubmissionsFromFirestore(options?: {
  statuses?: string[];
  maxLimit?: number;
}): Promise<ContactSubmissionRecord[]> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return [];
  trackFirestoreOp("read", "contact_submissions:list");
  const colRef = collection(db, CONTACT_SUBMISSIONS_COLLECTION);
  const q =
    options?.statuses && options.statuses.length > 0
      ? query(colRef, where("status", "in", options.statuses))
      : options?.maxLimit
      ? query(colRef, orderBy("createdAt", "desc"), limit(options.maxLimit))
      : query(colRef, orderBy("createdAt", "desc"));
  const snap = await getDocs(q);
  const items = snap.docs
    .map((d): Record<string, any> => ({ id: d.id, ...(d.data() as Record<string, any>) }))
    .filter((d) => d && d.isDeleted !== true && d.status !== "deleted")
    .map((d) => mapContactSubmissionDoc(d.id, d));
  return sortContactSubmissionsDesc(items);
}

export function subscribeToContactSubmissionsFromFirestore(
  callback: (items: ContactSubmissionRecord[]) => void,
  onError?: (error: Error) => void,
  options?: number | { statuses?: string[]; maxLimit?: number }
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }
  const opts = typeof options === "number" ? { maxLimit: options } : options || {};
  const colRef = collection(db, CONTACT_SUBMISSIONS_COLLECTION);
  let isDisposed = false;
  let activeUnsub: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const attach = () => {
    if (isDisposed || activeUnsub || !db) return;
    if (auth && !auth.currentUser) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }

    const colQuery =
      opts.statuses && opts.statuses.length > 0
        ? query(colRef, where("status", "in", opts.statuses))
        : opts.maxLimit
        ? query(colRef, orderBy("createdAt", "desc"), limit(opts.maxLimit))
        : query(colRef, orderBy("createdAt", "desc"));

    trackFirestoreOp("listener_attach", "contact_submissions");
    activeUnsub = onSnapshot(
      colQuery,
      (snap) => {
        retryAttempt = 0;
        trackFirestoreOp("listener_emit", "contact_submissions", snap.docs.length);
        const mapped = snap.docs
          .map((d): Record<string, any> => ({ id: d.id, ...(d.data() as Record<string, any>) }))
          .filter((d) => d && d.isDeleted !== true && d.status !== "deleted")
          .map((d) => mapContactSubmissionDoc(d.id, d));
        callback(sortContactSubmissionsDesc(mapped));
      },
      (error: any) => {
        console.error("Firestore subscribeToContactSubmissions error (will auto-recover):", error);
        activeUnsub = null;
        onError?.(error);
        if (!isDisposed && !retryTimer) {
          const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
          retryAttempt = Math.min(retryAttempt + 1, 5);
          retryTimer = setTimeout(() => {
            retryTimer = null;
            attach();
          }, delay);
        }
      }
    );
  };

  attach();

  const authUnsub = auth
    ? onAuthStateChanged(auth, (fbUser) => {
        if (fbUser && !isDisposed) attach();
      })
    : () => {};

  const handleRecovery = () => {
    if (!isDisposed) attach();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
    window.addEventListener("src_session_recovered", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (activeUnsub) activeUnsub();
    authUnsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
      window.removeEventListener("src_session_recovered", handleRecovery);
    }
  };
}

export async function updateContactSubmissionInFirestore(
  id: string,
  updates: Partial<ContactSubmissionRecord>
): Promise<void> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  const docRef = doc(db, CONTACT_SUBMISSIONS_COLLECTION, id);
  const sanitized = cleanUndefined({
    ...updates,
    updatedAt: new Date().toISOString(),
    deltaServerAt: serverTimestamp(),
  });
  await updateDoc(docRef, sanitized);
}

export async function appendTicketMessageInFirestore(
  id: string,
  message: TicketMessage,
  updates?: Partial<ContactSubmissionRecord>
): Promise<void> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  const docRef = doc(db, CONTACT_SUBMISSIONS_COLLECTION, id);
  const now = new Date().toISOString();
  const sanitizedUpdates = cleanUndefined({
    ...(updates || {}),
    lastMessageAt: now,
    updatedAt: now,
    deltaServerAt: serverTimestamp(),
  });
  await updateDoc(docRef, {
    ...sanitizedUpdates,
    messages: arrayUnion(cleanUndefined(message)),
  });
}

export async function deleteContactSubmissionFromFirestore(id: string): Promise<void> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
  const docRef = doc(db, CONTACT_SUBMISSIONS_COLLECTION, id);
  await setDoc(
    docRef,
    {
      isDeleted: true,
      status: "deleted",
      deltaServerAt: serverTimestamp(),
      purgeAt: getPurgeAtTimestamp(),
    },
    { merge: true }
  );
}

let cachedActiveTicketsCount: number | null = null;
let cachedActiveTicketsAt = 0;
let inFlightActiveTicketsPromise: Promise<number | null> | null = null;
const ACTIVE_TICKETS_CACHE_TTL_MS = 30_000;

export function setCachedActiveSupportTicketsCount(count: number): void {
  cachedActiveTicketsCount = count;
  cachedActiveTicketsAt = Date.now();
}

/**
 * Fetches the active support ticket count using a single deduplicated getCountFromServer read.
 * Shared between AdminSidebar and AdminOverviewPage to avoid duplicate reads on mount.
 */
export async function getActiveSupportTicketsCount(force = false): Promise<number | null> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return null;

  if (!force && cachedActiveTicketsCount !== null && Date.now() - cachedActiveTicketsAt < ACTIVE_TICKETS_CACHE_TTL_MS) {
    return cachedActiveTicketsCount;
  }

  if (inFlightActiveTicketsPromise) {
    return inFlightActiveTicketsPromise;
  }

  const q = query(
    collection(db, CONTACT_SUBMISSIONS_COLLECTION),
    where("status", "in", ["new", "in_progress", "awaiting_student"])
  );

  inFlightActiveTicketsPromise = getCountFromServer(q)
    .then((snap) => {
      const count = snap.data().count;
      cachedActiveTicketsCount = count;
      cachedActiveTicketsAt = Date.now();
      return count;
    })
    .catch(() => cachedActiveTicketsCount)
    .finally(() => {
      inFlightActiveTicketsPromise = null;
    });

  return inFlightActiveTicketsPromise;
}

let cachedPendingPaymentsCount: number | null = null;
let cachedPendingPaymentsAt = 0;
let inFlightPendingPaymentsPromise: Promise<number | null> | null = null;
const PENDING_PAYMENTS_CACHE_TTL_MS = 30_000;

export function setCachedPendingPaymentsCount(count: number): void {
  cachedPendingPaymentsCount = count;
  cachedPendingPaymentsAt = Date.now();
}

export function invalidatePendingPaymentsCountCache(): void {
  cachedPendingPaymentsCount = null;
  cachedPendingPaymentsAt = 0;
}

/**
 * Fetches the active pending payment count using a single deduplicated getCountFromServer read.
 * Shared between AdminSidebar and AdminOverviewPage to avoid duplicate reads on mount.
 */
export async function getPendingPaymentsCount(force = false): Promise<number | null> {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return null;

  if (!force && cachedPendingPaymentsCount !== null && Date.now() - cachedPendingPaymentsAt < PENDING_PAYMENTS_CACHE_TTL_MS) {
    return cachedPendingPaymentsCount;
  }

  if (inFlightPendingPaymentsPromise) {
    return inFlightPendingPaymentsPromise;
  }

  const q = query(
    collection(db, REGISTRATIONS_COLLECTION),
    where("paymentStatus", "==", "PENDING")
  );

  inFlightPendingPaymentsPromise = getCountFromServer(q)
    .then((snap) => {
      const count = snap.data().count;
      cachedPendingPaymentsCount = count;
      cachedPendingPaymentsAt = Date.now();
      return count;
    })
    .catch(() => cachedPendingPaymentsCount)
    .finally(() => {
      inFlightPendingPaymentsPromise = null;
    });

  return inFlightPendingPaymentsPromise;
}

// -----------------------------------------------------------------------------
// INDIVIDUAL EVENT DOCUMENT MANAGEMENT (1 Event = 1 Document Invariant)
// -----------------------------------------------------------------------------
export const EVENTS_COLLECTION = "events";

export function getEventDocId(event: Partial<EventItem> | string): string {
  if (typeof event === "string") {
    return event.trim();
  }
  return (event.id || event.slug || "").trim() || `evt-${Date.now()}`;
}

/**
 * Save an individual event directly to its authoritative top-level document.
 *
 * `/events/{eventId}` is the only active event data store.  The former
 * `site_content/event_{eventId}` and `site_content/events` writes are purposely
 * gone: dual-writing those legacy locations allowed stale catalog data to win
 * during a later read and made deletion resurrection possible.
 */
export async function saveEventToFirestore(event: EventItem): Promise<void> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const docId = getEventDocId(event);
      const sanitized = cleanUndefined({
        ...event,
        id: event.id || docId,
        slug: event.slug || docId,
        gateCheckInBtIds: Array.isArray(event.gateCheckInBtIds) ? event.gateCheckInBtIds : [],
        eventAccessBtIds: Array.isArray(event.eventAccessBtIds) ? event.eventAccessBtIds : [],
      });

      // Individual event document safety check (750 KB safe limit per event)
      const jsonStr = JSON.stringify(sanitized);
      const payloadSize = new Blob([jsonStr]).size;

      if (payloadSize > FIRESTORE_DOC_SAFE_MAX_BYTES) {
        const sizeKb = Math.round(payloadSize / 1024);
        const maxKb = Math.round(FIRESTORE_DOC_SAFE_MAX_BYTES / 1024);
        const errorMsg = `[Firestore] Event document [${docId}] payload (${sizeKb} KB) exceeds the safe threshold (${maxKb} KB). Write rejected to prevent truncation.`;
        console.error(errorMsg);
        throw new Error(errorMsg);
      }

      // 1 Event = 1 Document: the top-level event document is authoritative.
      // Do not swallow permission errors here; callers enqueue the complete
      // event payload and surface an expired-admin-session error when needed.
      const firestorePayload: Record<string, any> = {
        ...sanitized,
        updatedAt: serverTimestamp(),
        deltaServerAt: serverTimestamp(),
      };

      // Explicitly delete stale team/fee fields in Firestore when switched to Individual, Umbrella, or Free
      if (event.teamType === "Individual" || event.isParentFest) {
        firestorePayload.minTeamSize = deleteField();
        firestorePayload.maxTeamSize = deleteField();
        firestorePayload.teamFeeAmount = deleteField();
      }
      if (!event.isPaid || event.noRegistrationRequired || event.isParentFest) {
        firestorePayload.teamFeeAmount = deleteField();
        firestorePayload.feePricingModel = deleteField();
      } else if (event.teamType === "Individual" || event.feePricingModel !== "per_team") {
        firestorePayload.teamFeeAmount = deleteField();
      }
      if (!event.maxRegistrations || event.maxRegistrations <= 0 || event.noRegistrationRequired || event.isParentFest) {
        firestorePayload.maxRegistrations = deleteField();
      }
      if (!event.registrationCloseTime || event.noRegistrationRequired || event.isParentFest) {
        firestorePayload.registrationCloseTime = deleteField();
      }
      if (!event.isCancelled && event.status !== "Cancelled") {
        firestorePayload.isCancelled = deleteField();
        firestorePayload.cancelledAt = deleteField();
        firestorePayload.cancellationNotice = deleteField();
      }

      const eventDocRef = doc(db, EVENTS_COLLECTION, docId);
      await setDoc(eventDocRef, firestorePayload, { merge: true });
      if (typeof window !== "undefined") {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timeoutId = controller ? setTimeout(() => controller.abort(), 2000) : null;
        try {
          await fetch("/api/public/catalog", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ scope: "events" }),
            signal: controller?.signal,
          });
        } catch {
          // Best-effort cache invalidation
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
        }
      }
    }
  } catch (error: any) {
    console.error(`Firestore saveEventToFirestore error [${event.id || event.slug}]:`, error?.code || "", error?.message || error);
    throw error;
  }
}

/**
 * Delete an individual event and all associated records permanently from Firestore.
 * Invariant: Deletion is permanent, atomic, and prevents all resurrection.
 */
export async function deleteEventPermanentlyFromFirestore(
  eventId: string,
  eventSlug?: string,
  eventName?: string
): Promise<void> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const cleanId = (eventId || "").trim();
      const cleanSlug = (eventSlug || "").trim();
      const cleanName = (eventName || "").trim();

      const targetKeys = new Set<string>();
      if (cleanId) {
        targetKeys.add(cleanId);
        targetKeys.add(getEventDocId(cleanId));
      }
      if (cleanSlug) {
        targetKeys.add(cleanSlug);
        targetKeys.add(getEventDocId(cleanSlug));
      }

      // Record the tombstone before deleting the document. This closes the
      // delete/write race: a stale client or offline queue can no longer make
      // the just-deleted event visible if the delete acknowledgement is late.
      const tombstoneRef = doc(db, SITE_CONTENT_COLLECTION, "deleted_events_tombstones");
      const tombstoneData: Record<string, any> = {
        lastPurgedAt: serverTimestamp(),
      };
      if (cleanId) tombstoneData[cleanId.toLowerCase()] = true;
      if (cleanSlug) tombstoneData[cleanSlug.toLowerCase()] = true;
      await setDoc(tombstoneRef, tombstoneData, { merge: true });

      // Delete all individual documents in the authoritative /events collection.
      for (const k of targetKeys) {
        try {
          await deleteDoc(doc(db, EVENTS_COLLECTION, k));
        } catch {}
      }

      // Scoped queries on /events to catch any doc where id or slug matches
      try {
        const eventsCol = collection(db, EVENTS_COLLECTION);
        const eventQueries: Promise<any>[] = [];
        if (cleanId) {
          eventQueries.push(getDocs(query(eventsCol, where("id", "==", cleanId), limit(5))));
          eventQueries.push(getDocs(query(eventsCol, where("slug", "==", cleanId), limit(5))));
        }
        if (cleanSlug) {
          eventQueries.push(getDocs(query(eventsCol, where("id", "==", cleanSlug), limit(5))));
          eventQueries.push(getDocs(query(eventsCol, where("slug", "==", cleanSlug), limit(5))));
        }
        const results = await Promise.allSettled(eventQueries);
        const toDelete = new Map<string, any>();
        results.forEach((res) => {
          if (res.status === "fulfilled" && res.value?.docs) {
            res.value.docs.forEach((d: any) => toDelete.set(d.id, d));
          }
        });
        if (toDelete.size > 0) {
          const batch = writeBatch(db);
          toDelete.forEach((_, docId) => batch.delete(doc(db!, EVENTS_COLLECTION, docId)));
          await batch.commit();
          trackFirestoreOp("delete", "batch:events");
        }
      } catch (err) {
        console.warn("Notice querying /events for deletion:", err);
      }

      // Legacy site_content event documents are intentionally not read or
      // written anymore. They can be cleaned by a separately authorized
      // migration after all clients have moved to /events.

      // Cascade-delete all registrations & passes
      try {
        await deleteRegistrationsForEvent(cleanId, cleanSlug, cleanName);
      } catch (err) {
        console.warn("Notice cascade-deleting registrations:", err);
      }

      // Cascade-delete active checkout sessions
      try {
        await deleteActiveCheckoutSessionsForEvent(cleanId, cleanSlug, cleanName);
      } catch (err) {
        console.warn("Notice cascade-deleting checkout sessions:", err);
      }

      if (typeof window !== "undefined") {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timeoutId = controller ? setTimeout(() => controller.abort(), 2000) : null;
        try {
          await fetch("/api/public/catalog", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ scope: "events" }),
            signal: controller?.signal,
          });
        } catch {
          // Best-effort cache invalidation
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
        }
      }
    }
  } catch (error) {
    console.error(`Firestore deleteEventPermanentlyFromFirestore error [${eventId}]:`, error);
    throw error;
  }
}

/**
 * Delete an individual event document from Firestore (backward-compatible wrapper)
 */
export async function deleteEventFromFirestore(eventIdOrSlug: string, eventSlug?: string, eventName?: string): Promise<void> {
  return deleteEventPermanentlyFromFirestore(eventIdOrSlug, eventSlug, eventName);
}

/**
 * Fetch all individual event documents from Firestore (1 event = 1 document)
 * Queries only the authoritative /events collection plus the tombstone
 * document. Legacy site_content event documents/catalogs are not read.
 * Filtering tombstones here guarantees zero resurrection from stale snapshots.
 */
export async function getAllEventsFromFirestore(): Promise<EventItem[]> {
  if (eventsMux && eventsMux.unsubscribers.length > 0 && eventsMux.lastEmittedEvents) {
    return eventsMux.lastEmittedEvents;
  }
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      const mergedMap = new Map<string, EventItem>();
      const tombstones = new Set<string>();

      // Target /events collection and the single tombstone doc in parallel (<150ms total)
      const [eventsSnapResult, tombstonesSnapResult] = await Promise.allSettled([
        getDocs(collection(db, EVENTS_COLLECTION)),
        getDoc(doc(db, SITE_CONTENT_COLLECTION, "deleted_events_tombstones")),
      ]);

      // 1. Process tombstones
      if (tombstonesSnapResult.status === "fulfilled" && tombstonesSnapResult.value.exists()) {
        const data = tombstonesSnapResult.value.data();
        if (data) {
          Object.keys(data).forEach((k) => {
            if (data[k] === true) tombstones.add(k.toLowerCase().trim());
          });
        }
      }

      // 2. Process top-level /events collection (authoritative primary)
      if (eventsSnapResult.status === "fulfilled") {
        eventsSnapResult.value.docs.forEach((d) => {
          const docIdLower = d.id.toLowerCase().trim();
          if (tombstones.has(docIdLower)) return; // Tombstoned!

          const data = d.data();
          // STRICT VALIDATION: Require a valid non-empty name to prevent ghost/blank items
          const name = typeof data?.name === "string" ? data.name.trim() : "";
          if (!name) return;

          const evt = { id: d.id, ...data, name } as EventItem;
          const idKey = (evt.id || "").toLowerCase().trim();
          const slugKey = (evt.slug || "").toLowerCase().trim();
          if (tombstones.has(idKey) || tombstones.has(slugKey)) return; // Tombstoned!

          const key = evt.id || evt.slug || d.id;
          mergedMap.set(key, evt);
        });
      }

      return Array.from(mergedMap.values());
    }
  } catch (error) {
    console.warn("Could not fetch events from Firestore:", error);
  }
  return [];
}

let tombstonesCache: { data: Record<string, any> | undefined; expiresAt: number } | null = null;
async function getCachedTombstonesData(): Promise<Record<string, any> | undefined> {
  if (tombstonesCache && tombstonesCache.expiresAt > Date.now()) {
    return tombstonesCache.data;
  }
  if (!db) return undefined;
  trackFirestoreOp("read", "site_content:deleted_events_tombstones");
  const tombstones = await getDoc(doc(db, SITE_CONTENT_COLLECTION, "deleted_events_tombstones"));
  const data = tombstones.exists() ? tombstones.data() : undefined;
  tombstonesCache = { data, expiresAt: Date.now() + 60_000 };
  return data;
}

/**
 * Fetch an individual event document directly from Firestore (1 Event = 1 Document)
 */
export async function getEventFromFirestore(eventIdOrSlug: string): Promise<EventItem | null> {
  try {
    if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY && eventIdOrSlug) {
      const docId = getEventDocId(eventIdOrSlug);

      // Check the authoritative /events/{docId} document.
      try {
        const docRef = doc(db, EVENTS_COLLECTION, docId);
        trackFirestoreOp("read", `events:${docId}`);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const data = snap.data();
          const tombstoneData = await getCachedTombstonesData();
          const idKey = (data.id || snap.id).toLowerCase().trim();
          const slugKey = (data.slug || "").toLowerCase().trim();
          if (tombstoneData?.[idKey] === true || (slugKey && tombstoneData?.[slugKey] === true)) {
            return null;
          }
          return { id: snap.id, ...data } as EventItem;
        }
      } catch {}

      // Lookup by slug in the same authoritative /events collection.
      try {
        const slugQuery = query(collection(db, EVENTS_COLLECTION), where("slug", "==", eventIdOrSlug), limit(1));
        trackFirestoreOp("read", `events:slug:${eventIdOrSlug}`);
        const slugSnap = await getDocs(slugQuery);
        if (!slugSnap.empty) {
          const firstDoc = slugSnap.docs[0];
          const data = firstDoc.data();
          const tombstoneData = await getCachedTombstonesData();
          const idKey = (data.id || firstDoc.id).toLowerCase().trim();
          const slugKey = (data.slug || "").toLowerCase().trim();
          if (tombstoneData?.[idKey] === true || (slugKey && tombstoneData?.[slugKey] === true)) {
            return null;
          }
          return { id: firstDoc.id, ...data } as EventItem;
        }
      } catch {}
    }
  } catch (error) {
    console.warn(`Firestore getEventFromFirestore notice [${eventIdOrSlug}]:`, error);
  }
  return null;
}

/**
 * Subscribe to real-time updates of events across all storage locations.
 *
 * IMPORTANT: Firestore onSnapshot fires from the LOCAL CACHE first (~10ms) before
 * the SERVER response (~500ms). The cache often has only partial data (e.g. 1 event
 * that was saved to /events collection). If we emit from cache, the subscription
 * overwrites localStorage and inMemoryEvents with that 1 event, causing a stale-data
 * flash on the public /events page.
 *
 * To prevent this, we use snapshot.metadata.fromCache to skip pure-cache emissions.
 * We only emit after at least one SERVER snapshot has arrived from each collection.
 * A 3-second fallback timer ensures offline users still see cached data.
 */
interface EventsMultiplexer {
  subscribers: Set<(events: EventItem[]) => void>;
  unsubscribers: (() => void)[];
  lastEmittedEvents: EventItem[] | null;
  teardownTimer: ReturnType<typeof setTimeout> | null;
  offlineFallbackTimer: ReturnType<typeof setTimeout> | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
}

let eventsMux: EventsMultiplexer | null = null;

/**
 * Subscribe to real-time updates of events directly from the top-level /events collection.
 * Uses a single multiplexed listener with a 30s navigation grace window to eliminate duplicate reads across pages.
 * Strictly guarantees that any item without a valid name is rejected.
 */
export function subscribeToEventsFromFirestore(
  callback: (events: EventItem[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  if (!eventsMux) {
    eventsMux = {
      subscribers: new Set(),
      unsubscribers: [],
      lastEmittedEvents: null,
      teardownTimer: null,
      offlineFallbackTimer: null,
      debounceTimer: null,
    };
  }

  if (eventsMux.teardownTimer) {
    clearTimeout(eventsMux.teardownTimer);
    eventsMux.teardownTimer = null;
  }

  eventsMux.subscribers.add(callback);

  // If we already have fresh events in the multiplexer, emit immediately to the new subscriber
  if (eventsMux.lastEmittedEvents && eventsMux.lastEmittedEvents.length > 0) {
    try {
      callback(eventsMux.lastEmittedEvents);
    } catch (e) {
      console.warn("Notice in immediate events callback:", e);
    }
  }

  // If no underlying listeners active, start them
  if (eventsMux.unsubscribers.length === 0) {
    const collectionEventsMap = new Map<string, EventItem>();
    const tombstonesMap = new Map<string, boolean>();

    let hasReceivedServerSnapshot = false;
    let hasReceivedAnySnapshot = false;

    const emitMerged = () => {
      if (!hasReceivedServerSnapshot && collectionEventsMap.size === 0) {
        return;
      }

      const validEvents: EventItem[] = [];
      collectionEventsMap.forEach((evt, key) => {
        const idKey = (evt.id || "").toLowerCase().trim();
        const slugKey = (evt.slug || "").toLowerCase().trim();
        const nameKey = (evt.name || "").toLowerCase().trim();

        if (
          nameKey.length > 0 &&
          !tombstonesMap.has(idKey) &&
          !tombstonesMap.has(slugKey) &&
          !tombstonesMap.has(key.toLowerCase().trim())
        ) {
          validEvents.push(evt);
        }
      });

      if (eventsMux) {
        eventsMux.lastEmittedEvents = validEvents;
        eventsMux.subscribers.forEach((cb) => {
          try {
            cb(validEvents);
          } catch (err) {
            console.warn("Notice in events subscriber callback:", err);
          }
        });
      }
    };

    const scheduleEmit = () => {
      if (!eventsMux) return;
      if (eventsMux.debounceTimer) clearTimeout(eventsMux.debounceTimer);
      eventsMux.debounceTimer = setTimeout(() => {
        emitMerged();
      }, 40);
    };

    // Offline fallback
    eventsMux.offlineFallbackTimer = setTimeout(() => {
      if (!hasReceivedServerSnapshot && hasReceivedAnySnapshot) {
        hasReceivedServerSnapshot = true;
        emitMerged();
      }
    }, 3500);

    // 1. Subscribe to tombstone document
    try {
      const tombstoneDocRef = doc(db, SITE_CONTENT_COLLECTION, "deleted_events_tombstones");
      const unsubTombstone = onSnapshot(
        tombstoneDocRef,
        (docSnap) => {
          tombstonesMap.clear();
          if (docSnap.exists()) {
            const data = docSnap.data();
            if (data) {
              Object.keys(data).forEach((k) => {
                if (data[k] === true) tombstonesMap.set(k.toLowerCase().trim(), true);
              });
            }
          }
          scheduleEmit();
        },
        (error) => {
          console.warn("Tombstone listener notice:", error);
        }
      );
      eventsMux.unsubscribers.push(unsubTombstone);
    } catch (e) {
      console.warn("Could not subscribe to event tombstones:", e);
    }

    // 2. Subscribe to top-level /events collection (Directive #13: 1 Event = 1 Document)
    try {
      const colRef = collection(db, EVENTS_COLLECTION);
      const unsubEvents = onSnapshot(
        colRef,
        (snapshot) => {
          collectionEventsMap.clear();
          snapshot.docs.forEach((d) => {
            const docIdLower = d.id.toLowerCase().trim();
            if (tombstonesMap.has(docIdLower)) return;

            const data = d.data();
            const name = typeof data?.name === "string" ? data.name.trim() : "";
            if (!name) return; // Discard corrupt/ghost items lacking title

            const evt = { id: d.id, ...data, name } as EventItem;
            const idKey = (evt.id || "").toLowerCase().trim();
            const slugKey = (evt.slug || "").toLowerCase().trim();
            if (tombstonesMap.has(idKey) || tombstonesMap.has(slugKey)) return;

            const key = evt.id || evt.slug || d.id;
            collectionEventsMap.set(key, evt);
          });

          hasReceivedAnySnapshot = true;
          if (!snapshot.metadata.fromCache) {
            hasReceivedServerSnapshot = true;
          }
          scheduleEmit();
        },
        (error) => {
          if (error?.code !== "permission-denied" && !error?.message?.includes("Missing or insufficient permissions")) {
            console.warn("Firestore live events collection notice:", error);
          }
          hasReceivedServerSnapshot = true;
          scheduleEmit();
        }
      );
      eventsMux.unsubscribers.push(unsubEvents);
    } catch (e) {
      console.warn("Firestore subscription error for events collection:", e);
      hasReceivedServerSnapshot = true;
    }
  }

  return () => {
    if (!eventsMux) return;
    eventsMux.subscribers.delete(callback);
    if (eventsMux.subscribers.size === 0) {
      // 30-second grace window to preserve active listener across Next.js route transitions
      eventsMux.teardownTimer = setTimeout(() => {
        if (eventsMux && eventsMux.subscribers.size === 0) {
          if (eventsMux.offlineFallbackTimer) clearTimeout(eventsMux.offlineFallbackTimer);
          if (eventsMux.debounceTimer) clearTimeout(eventsMux.debounceTimer);
          eventsMux.unsubscribers.forEach((fn) => fn());
          eventsMux = null;
        }
      }, 30000);
    }
  };
}

/**
 * Subscribe to real-time updates of events scoped to a single tenureId (`where("tenureId", "==", tenureId)`).
 * Falls back to full `subscribeToEventsFromFirestore` only if `tenureId === "all"`.
 */
export function subscribeToTenureEventsFromFirestore(
  tenureId: string,
  callback: (events: EventItem[]) => void
): () => void {
  const cleanTenureId = String(tenureId || "").trim();
  if (!cleanTenureId || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }
  if (cleanTenureId === "all") {
    return subscribeToEventsFromFirestore(callback);
  }

  let isDisposed = false;
  let unsub: (() => void) | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let retryAttempt = 0;

  const attach = async () => {
    if (unsub) {
      unsub();
      unsub = null;
    }
    if (isDisposed || !db) return;
    if (auth && !auth.currentUser) return;

    const tombstones = new Set<string>();
    try {
      const tombSnap = await getDoc(doc(db, SITE_CONTENT_COLLECTION, "deleted_events_tombstones"));
      if (tombSnap.exists()) {
        const tData = tombSnap.data();
        if (tData) {
          Object.keys(tData).forEach((k) => {
            if (tData[k] === true) tombstones.add(k.toLowerCase().trim());
          });
        }
      }
    } catch {
      // Non-blocking: proceed even if tombstone read fails offline
    }
    if (isDisposed || !db) return;

    const q = query(collection(db, EVENTS_COLLECTION), where("tenureId", "==", cleanTenureId));

    unsub = onSnapshot(
      q,
      (snapshot) => {
        retryAttempt = 0;
        const list: EventItem[] = [];
        snapshot.docs.forEach((d) => {
          const docIdLower = d.id.toLowerCase().trim();
          if (tombstones.has(docIdLower)) return;
          const data = d.data();
          const name = typeof data?.name === "string" ? data.name.trim() : "";
          if (!name) return;
          const idKey = String(data.id || d.id).toLowerCase().trim();
          const slugKey = String(data.slug || "").toLowerCase().trim();
          if (tombstones.has(idKey) || (slugKey && tombstones.has(slugKey))) return;
          list.push({ id: d.id, ...data, name } as EventItem);
        });
        trackFirestoreOp("read", "tenure_events_snapshot", snapshot.size);
        callback(list);
      },
      (error: any) => {
        console.warn(`Tenure events listener notice (${cleanTenureId}):`, error);
        unsub = null;
        if (!isDisposed && !retryTimer) {
          const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
          retryAttempt = Math.min(retryAttempt + 1, 5);
          retryTimer = setTimeout(() => {
            retryTimer = null;
            attach();
          }, delay);
        }
      }
    );
  };

  attach();

  const authUnsub = auth
    ? onAuthStateChanged(auth, (fbUser) => {
        if (fbUser && !isDisposed && !unsub) attach();
      })
    : () => {};

  const handleRecovery = () => {
    if (!isDisposed) attach();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    authUnsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
    }
    if (unsub) unsub();
  };
}

// -----------------------------------------------------------------------------
// GLOBAL AUTH & NETWORK RECOVERY FOR MULTIPLEXED LISTENERS
// -----------------------------------------------------------------------------
if (typeof window !== "undefined") {
  const recoverAllMultiplexers = () => {
    ensureUsersMuxAttached();
    ensureRegistrationsMuxAttached();
    siteContentMultiplexers.forEach((_mux, docId) => {
      ensureSiteContentMuxAttached(docId);
    });
  };

  const resetAuthenticatedMultiplexers = () => {
    if (usersMux) {
      if (usersMux.retryTimer) {
        clearTimeout(usersMux.retryTimer);
        usersMux.retryTimer = null;
      }
      if (usersMux.unsubscriber) {
        usersMux.unsubscriber();
        usersMux.unsubscriber = null;
      }
      usersMux.lastEmittedUsers = null;
      usersMux.retryAttempt = 0;
    }
    if (registrationsMux) {
      if (registrationsMux.retryTimer) {
        clearTimeout(registrationsMux.retryTimer);
        registrationsMux.retryTimer = null;
      }
      if (registrationsMux.unsubscriber) {
        registrationsMux.unsubscriber();
        registrationsMux.unsubscriber = null;
      }
      registrationsMux.lastEmittedRegs = null;
      registrationsMux.retryAttempt = 0;
    }
  };

  if (auth) {
    onAuthStateChanged(auth, (fbUser) => {
      if (fbUser) {
        recoverAllMultiplexers();
      } else {
        resetAuthenticatedMultiplexers();
      }
    });
  }

  window.addEventListener("online", recoverAllMultiplexers);
  window.addEventListener("src_session_recovered", recoverAllMultiplexers);
}
