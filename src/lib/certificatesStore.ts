import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  writeBatch,
  limit,
  documentId,
  Timestamp,
  serverTimestamp,
} from "firebase/firestore";
import { db, auth } from "@/lib/firebase/config";
import { onAuthStateChanged } from "firebase/auth";
import { getDeltaBucket, mergeDeltaDocs, reconcileFullSeedBucket, DELTA_OVERLAP_MS } from "@/lib/deltaCache";
import {
  CertificateRecord,
  CertificateSettings,
  CertificateSignatory,
  CertificateType,
} from "@/types/certificates";
import {
  saveSiteContentToFirestore,
  getSiteContentFromFirestore,
  cleanUndefined,
} from "@/lib/firebase/firestore";
import { enqueueCloudWrite } from "./dataSyncEngine";
import { getStoredClubs, findClub } from "./councilStore";
import { getStoredEvents } from "./eventsStore";

const CERTIFICATES_COLLECTION = "certificates";
const SETTINGS_DOC_ID = "certificate_settings";
const REGISTRY_DOC_ID = "certificates_registry";
const LOCAL_STORAGE_KEY = "src_local_certificates_cache";

export const DEFAULT_INSTITUTIONAL_SIGNATORIES: CertificateSignatory[] = [
  {
    id: "sig-president",
    name: "President, SRC",
    designation: "President, SRC",
    organization: "Session 2026-27",
    signatureImageUrl: "",
  },
  {
    id: "sig-faculty-1",
    name: "Faculty Coordinator",
    designation: "Faculty Coordinator",
    organization: "SRC, JDCOEM",
    signatureImageUrl: "",
  },
  {
    id: "sig-faculty-2",
    name: "Faculty Coordinator",
    designation: "Faculty Coordinator",
    organization: "SRC, JDCOEM",
    signatureImageUrl: "",
  },
  {
    id: "sig-dean",
    name: "Dean",
    designation: "Dean",
    organization: "IQAC",
    signatureImageUrl: "",
  },
];

export const DEFAULT_CITATION_TEMPLATE =
  "In recognition of your enthusiastic participation in the {event}, showcasing dedication and a commendable commitment to excellence.";

export const OLD_DEFAULT_CITATION_TEMPLATE =
  "For outstanding performance in the {event}, in recognition of your outstanding performance, dedication, and technical skills.";

export const DEFAULT_ACHIEVEMENT_CITATION_TEMPLATE =
  "For securing {rank} position in {event}, in recognition of your outstanding performance, exceptional dedication, and meritorious achievement.";

export function getDefaultCitationForType(type: CertificateType): string {
  if (type === "ACHIEVEMENT") {
    return DEFAULT_ACHIEVEMENT_CITATION_TEMPLATE;
  }
  return DEFAULT_CITATION_TEMPLATE;
}

/**
 * Generates an official, tamper-evident certificate serial number
 * e.g. "SRC/2026-27/PRRM-8924"
 */
export function generateCertificateNumber(eventSlug: string, suffix?: string): string {
  const cleanEvent = (eventSlug || "EVENT").replace(/[^a-zA-Z0-9]/g, "").slice(0, 5).toUpperCase();
  const randomChars = Math.random().toString(36).substring(2, 6).toUpperCase();
  const cleanSuffix = (suffix || randomChars).replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase();
  return `SRC/2026-27/${cleanEvent}-${cleanSuffix}`;
}

/**
 * Generates a standard LinkedIn Add-to-Profile URL for a certificate
 */
export function generateLinkedInCertUrl(cert: CertificateRecord): string {
  const issueYear = cert.issueDate ? cert.issueDate.split("-")[0] : new Date().getFullYear().toString();
  const issueMonth = cert.issueDate ? parseInt(cert.issueDate.split("-")[1], 10).toString() : "1";
  const certName = encodeURIComponent(`${cert.title} - ${cert.eventName}`);
  const orgName = encodeURIComponent("Student Representation Council, JDCOEM Nagpur");
  const certUrl = encodeURIComponent(cert.verificationUrl);
  const certId = encodeURIComponent(cert.certificateNumber);

  return `https://www.linkedin.com/profile/add?startTask=CERTIFICATION_NAME&name=${certName}&organizationName=${orgName}&issueYear=${issueYear}&issueMonth=${issueMonth}&certUrl=${certUrl}&certId=${certId}`;
}

/**
 * Compacts a certificate record for the registry collection or fallback document.
 * Strips bulky base64 signature images and massive data URLs so the document
 * never exceeds Firestore's 1MB single-document limit or safe threshold (~732 KB).
 * Full institutional signatures are safely stored in certificate_settings and individual docs.
 */
export function compactCertificateForRegistry(cert: CertificateRecord): CertificateRecord {
  if (!cert) return cert;
  const clean = cleanUndefined(cert);

  const compactedSignatories = (clean.signatories || []).map((s) => ({
    id: s.id,
    name: s.name,
    designation: s.designation,
    organization: s.organization,
    // Strip bulky base64 data URLs (> 500 chars) from the registry index.
    // They are preserved in individual doc and centrally in certificate_settings.
    signatureImageUrl: s.signatureImageUrl && s.signatureImageUrl.length > 500 ? "" : (s.signatureImageUrl || ""),
  }));

  return {
    ...clean,
    recipientEmail: (clean.recipientEmail || "").trim().toLowerCase(),
    recipientBtId: (clean.recipientBtId || "").trim().toUpperCase(),
    signatories: compactedSignatories,
    posterUrl: clean.posterUrl && clean.posterUrl.length > 500 && clean.posterUrl.startsWith("data:") ? "" : (clean.posterUrl || ""),
    clubLogoUrl: clean.clubLogoUrl && clean.clubLogoUrl.length > 500 && clean.clubLogoUrl.startsWith("data:") ? "" : (clean.clubLogoUrl || ""),
  };
}

/**
 * Fetch any legacy partitioned certificate backups stored as site_content/cert_{certId}
 */
async function getPartitionedCertBackupsFromSiteContent(): Promise<CertificateRecord[]> {
  if (!db) return [];
  try {
    const colRef = collection(db, "site_content");
    const q = query(colRef, where(documentId(), ">=", "cert_"), where(documentId(), "<", "cert_\uf8ff"));
    const snap = await getDocs(q);
    const list: CertificateRecord[] = [];
    snap.forEach((docSnap) => {
      if (docSnap.id.startsWith("cert_logo_")) return;
      const payload = docSnap.data()?.payload as CertificateRecord | undefined;
      if (payload && payload.id && payload.id !== "preview-cert" && payload.certificateNumber) {
        list.push(payload);
      }
    });
    return list;
  } catch (err) {
    console.warn("Partitioned site_content cert backup fetch notice:", err);
    return [];
  }
}

/**
 * Count how many legacy partitioned cert_* docs still exist in site_content
 */
export async function getPartitionedCertBackupsCount(): Promise<number> {
  const list = await getPartitionedCertBackupsFromSiteContent();
  return list.length;
}

/**
 * Migrate all legacy site_content/cert_* backup certificates into the canonical
 * /certificates/{cert.id} collection (compacted to ~1.2 KB each) and clean up old backup docs.
 */
export async function migratePartitionedCertsToCollection(): Promise<{ migratedCount: number }> {
  if (!db) throw new Error("Database connection not established");
  const colRef = collection(db, "site_content");
  const q = query(colRef, where(documentId(), ">=", "cert_"), where(documentId(), "<", "cert_\uf8ff"));
  const snap = await getDocs(q);

  const certsToMigrate: CertificateRecord[] = [];
  const oldDocIds: string[] = [];

  snap.forEach((docSnap) => {
    if (docSnap.id.startsWith("cert_logo_")) return;
    const payload = docSnap.data()?.payload as CertificateRecord | undefined;
    if (payload && payload.id && payload.id !== "preview-cert" && payload.certificateNumber) {
      certsToMigrate.push(compactCertificateForRegistry(cleanUndefined(payload)));
      oldDocIds.push(docSnap.id);
    }
  });

  if (certsToMigrate.length === 0) return { migratedCount: 0 };

  // 1. Write all compacted certificates into canonical /certificates/{cert.id}
  const chunkSize = 400;
  const writePromises: Promise<void>[] = [];
  for (let i = 0; i < certsToMigrate.length; i += chunkSize) {
    const chunk = certsToMigrate.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((cert) => {
      batch.set(doc(db!, CERTIFICATES_COLLECTION, cert.id), cert, { merge: true });
    });
    writePromises.push(batch.commit());
  }
  await Promise.all(writePromises);

  // 2. Clean up migrated site_content/cert_* backup docs
  const deletePromises: Promise<void>[] = [];
  for (let i = 0; i < oldDocIds.length; i += chunkSize) {
    const chunk = oldDocIds.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((id) => {
      batch.delete(doc(db!, "site_content", id));
    });
    deletePromises.push(batch.commit());
  }
  await Promise.all(deletePromises).catch((err) => {
    console.warn("Cleanup of migrated site_content/cert_* docs notice:", err);
  });

  return { migratedCount: certsToMigrate.length };
}

/**
 * Fetch all issued certificates from Firestore (with dual-store & local fallback)
 */
export async function getAllCertificatesFromFirestore(): Promise<CertificateRecord[]> {
  try {
    const map = new Map<string, CertificateRecord>();

    const [directRes, registryRes, partitionedRes] = await Promise.allSettled([
      db
        ? getDocs(query(collection(db, CERTIFICATES_COLLECTION), limit(1000)))
        : Promise.resolve(null),
      getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID),
      getPartitionedCertBackupsFromSiteContent(),
    ]);

    if (partitionedRes.status === "fulfilled" && Array.isArray(partitionedRes.value)) {
      partitionedRes.value.forEach((c) => {
        if (c && c.id && c.id !== "preview-cert") {
          map.set(c.id, c);
        }
      });
    }

    if (registryRes.status === "fulfilled" && Array.isArray(registryRes.value)) {
      registryRes.value.forEach((c) => {
        if (c && c.id && c.id !== "preview-cert") {
          map.set(c.id, c);
        }
      });
    }

    if (directRes.status === "fulfilled" && directRes.value && !directRes.value.empty) {
      directRes.value.forEach((docSnap) => {
        const data = docSnap.data() as CertificateRecord;
        if (data && data.id && data.id !== "preview-cert") {
          map.set(data.id, data);
        }
      });
    }

    if (map.size > 0) {
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime()
      );
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged.slice(0, 100)));
      } catch {}
      return merged;
    }

    const cached = typeof localStorage !== "undefined" ? localStorage.getItem(LOCAL_STORAGE_KEY) : null;
    return cached ? JSON.parse(cached) : [];
  } catch (error) {
    console.error("Error fetching all certificates from Firestore:", error);
    try {
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (cached) return JSON.parse(cached);
    } catch {
      // ignore
    }
    return [];
  }
}

/**
 * Fetch certificates for a specific event
 */
export async function getCertificatesByEvent(eventId: string): Promise<CertificateRecord[]> {
  const all = await getAllCertificatesFromFirestore();
  return all.filter((c) => c.eventId === eventId || c.eventSlug === eventId);
}

// In-memory cache & promise deduplication for administrative settings & logos to eliminate burst reads
let inMemoryCertificateSettings: CertificateSettings | null = null;
let settingsFetchPromise: Promise<CertificateSettings> | null = null;
const inMemoryEventLogos = new Map<string, string>();

export interface StudentCertificateQueryOptions {
  registrationIds?: string[];
  soloRegistrationIds?: string[];
  displayName?: string | null;
  onSettled?: () => void;
}

const isUniqueStudentBtId = (id: string) => {
  const clean = (id || "").trim().toUpperCase();
  return (
    clean.length >= 3 &&
    !/^(JDCOEM|JDCOEM\s*NAGPUR|JD\s*COLLEGE|NA|N\/A|NONE|-)$/.test(clean) &&
    !/COLLEGE\s+OF\s+ENGINEERING/i.test(clean)
  );
};

const normalizePersonName = (name: string) =>
  (name || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

const doesRegistrationCertBelongToStudent = (
  cert: CertificateRecord,
  normEmail: string,
  normBtId: string,
  normName: string,
  soloRegIdSet: Set<string>
): boolean => {
  if (cert.registrationId && soloRegIdSet.has(cert.registrationId)) return true;
  const certEmail = (cert.recipientEmail || "").trim().toLowerCase();
  const certBtId = (cert.recipientBtId || "").trim().toUpperCase();
  const certName = normalizePersonName(cert.recipientName || "");

  if (normEmail && certEmail && certEmail === normEmail) return true;
  if (isUniqueStudentBtId(normBtId) && certBtId && certBtId === normBtId) return true;
  if (normName && certName) {
    if (certName === normName) return true;
    const studentTokens = normName.split(" ").filter((t) => t.length > 1);
    const certTokens = certName.split(" ").filter((t) => t.length > 1);
    if (studentTokens.length >= 2 && certTokens.length >= 2) {
      const [shorter, longer] =
        studentTokens.length <= certTokens.length
          ? [studentTokens, new Set(certTokens)]
          : [certTokens, new Set(studentTokens)];
      if (shorter.every((t) => longer.has(t))) return true;
    }
  }
  return false;
};

/**
 * Fetch certificates issued to a specific student (by email, BT ID, or registration IDs)
 */
export async function getStudentCertificatesFromFirestore(
  email?: string | null,
  btId?: string | null,
  options?: StudentCertificateQueryOptions
): Promise<CertificateRecord[]> {
  const regIds = Array.from(new Set((options?.registrationIds || []).filter(Boolean)));
  if (!email && !btId && regIds.length === 0) return [];

  const resultsMap = new Map<string, CertificateRecord>();
  const normEmail = (email || "").trim().toLowerCase();
  const normBtId = (btId || "").trim().toUpperCase();
  const normName = normalizePersonName(options?.displayName || "");
  const soloRegIdSet = new Set((options?.soloRegistrationIds || []).filter(Boolean));

  const regChunks: string[][] = [];
  for (let i = 0; i < regIds.length; i += 30) {
    regChunks.push(regIds.slice(i, i + 30));
  }

  // Query /certificates by email, BT ID, and registrationId chunks, plus registry fallback
  const [emailSnapRes, btIdSnapRes, registryRes, ...regChunkResults] = await Promise.allSettled([
    db && normEmail
      ? getDocs(query(collection(db, CERTIFICATES_COLLECTION), where("recipientEmail", "==", normEmail), limit(50)))
      : Promise.resolve(null),
    db && normBtId
      ? getDocs(query(collection(db, CERTIFICATES_COLLECTION), where("recipientBtId", "==", normBtId), limit(50)))
      : Promise.resolve(null),
    getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID),
    ...regChunks.map((chunk) =>
      db
        ? getDocs(query(collection(db, CERTIFICATES_COLLECTION), where("registrationId", "in", chunk), limit(100)))
        : Promise.resolve(null)
    ),
  ]);

  if (registryRes.status === "fulfilled" && Array.isArray(registryRes.value)) {
    registryRes.value.forEach((cert) => {
      const matchEmail = normEmail && cert.recipientEmail?.trim().toLowerCase() === normEmail;
      const matchBtId = normBtId && cert.recipientBtId?.trim().toUpperCase() === normBtId;
      if ((matchEmail || matchBtId) && cert.id !== "preview-cert" && cert.status === "PUBLISHED") {
        resultsMap.set(cert.id, cert);
      }
    });
  }

  if (emailSnapRes.status === "fulfilled" && emailSnapRes.value) {
    emailSnapRes.value.forEach((d) => {
      const cert = d.data() as CertificateRecord;
      if (!(cert as any).isDeleted && cert.id !== "preview-cert" && cert.status === "PUBLISHED") {
        resultsMap.set(cert.id, cert);
      }
    });
  }

  if (btIdSnapRes.status === "fulfilled" && btIdSnapRes.value) {
    btIdSnapRes.value.forEach((d) => {
      const cert = d.data() as CertificateRecord;
      if (!(cert as any).isDeleted && cert.id !== "preview-cert" && cert.status === "PUBLISHED") {
        resultsMap.set(cert.id, cert);
      }
    });
  }

  regChunkResults.forEach((res) => {
    if (res.status === "fulfilled" && res.value) {
      res.value.forEach((d) => {
        const cert = d.data() as CertificateRecord;
        if (
          cert.id !== "preview-cert" &&
          cert.status === "PUBLISHED" &&
          doesRegistrationCertBelongToStudent(cert, normEmail, normBtId, normName, soloRegIdSet)
        ) {
          resultsMap.set(cert.id, cert);
        }
      });
    }
  });

  return Array.from(resultsMap.values()).sort(
    (a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime()
  );
}

/**
 * Real-time listener for a student's certificates
 */
export function subscribeToStudentCertificates(
  email: string | undefined | null,
  btId: string | undefined | null,
  callback: (certs: CertificateRecord[]) => void,
  options?: StudentCertificateQueryOptions
): () => void {
  const regIds = Array.from(new Set((options?.registrationIds || []).filter(Boolean)));
  if (!email && !btId && regIds.length === 0) {
    callback([]);
    options?.onSettled?.();
    return () => {};
  }

  const normEmail = (email || "").trim().toLowerCase();
  const normBtId = (btId || "").trim().toUpperCase();
  const normName = normalizePersonName(options?.displayName || "");
  const soloRegIdSet = new Set((options?.soloRegistrationIds || []).filter(Boolean));

  if (!db) {
    getStudentCertificatesFromFirestore(normEmail, normBtId, options)
      .then(callback)
      .finally(() => options?.onSettled?.());
    return () => {};
  }

  const colRef = collection(db, CERTIFICATES_COLLECTION);
  const emailMap = new Map<string, CertificateRecord>();
  const btIdMap = new Map<string, CertificateRecord>();
  const regIdMaps = new Map<number, Map<string, CertificateRecord>>();
  const fallbackMap = new Map<string, CertificateRecord>();

  let isDisposed = false;
  let bucketReady = false;
  let attachUnsub: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const scheduleRetry = () => {
    if (isDisposed || retryTimer) return;
    const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 5);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!isDisposed && (!auth || auth.currentUser)) {
        attachFirestoreListeners();
      }
    }, delay);
  };

  const attachFirestoreListeners = () => {
    if (isDisposed) return;
    if (auth && !auth.currentUser) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (attachUnsub) {
      attachUnsub();
      attachUnsub = null;
    }
    const localUnsubs: (() => void)[] = [];
    const regChunks: string[][] = [];
    for (let i = 0; i < regIds.length; i += 30) {
      regChunks.push(regIds.slice(i, i + 30));
    }

    const totalExpected = (normEmail ? 1 : 0) + (normBtId ? 1 : 0) + regChunks.length;
    const settledKeys = new Set<string>();
    let hasBatchError = false;

    const mergeAndNotify = () => {
      if (isDisposed) return;
      const mergedMap = new Map<string, CertificateRecord>();
      fallbackMap.forEach((v, k) => mergedMap.set(k, v));
      emailMap.forEach((v, k) => mergedMap.set(k, v));
      btIdMap.forEach((v, k) => mergedMap.set(k, v));
      regIdMaps.forEach((chunkMap) => {
        chunkMap.forEach((v, k) => mergedMap.set(k, v));
      });
      // Avoid flashing 0 while sibling listeners in the same batch are still resolving
      if (mergedMap.size === 0 && settledKeys.size < totalExpected) {
        return;
      }
      const list = Array.from(mergedMap.values());
      list.sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());
      callback(list);
    };

    const markSettled = (key: string) => {
      settledKeys.add(key);
      if (settledKeys.size >= totalExpected) {
        if (!hasBatchError) {
          retryAttempt = 0;
          fallbackMap.clear();
        }
        mergeAndNotify();
        options?.onSettled?.();
      }
    };

    const handleListenerError = (key: string, label: string, error: any) => {
      hasBatchError = true;
      console.warn(`Certificates ${label} subscription warning:`, error);
      getStudentCertificatesFromFirestore(normEmail, normBtId, options)
        .then((fallbackCerts) => {
          fallbackMap.clear();
          fallbackCerts.forEach((c) => fallbackMap.set(c.id, c));
          mergeAndNotify();
        })
        .catch(() => {})
        .finally(() => markSettled(key));
      if (error?.code !== "permission-denied") {
        scheduleRetry();
      }
    };

    if (totalExpected === 0) {
      callback([]);
      options?.onSettled?.();
      return;
    }

    if (normEmail) {
      const qEmail = query(colRef, where("recipientEmail", "==", normEmail), limit(50));
      localUnsubs.push(
        onSnapshot(
          qEmail,
          (snapshot) => {
            emailMap.clear();
            snapshot.forEach((docSnap) => {
              const cert = docSnap.data() as CertificateRecord;
              if (cert.id !== "preview-cert" && cert.status === "PUBLISHED") {
                emailMap.set(cert.id, cert);
              }
            });
            markSettled("email");
            mergeAndNotify();
          },
          (error) => handleListenerError("email", "email", error)
        )
      );
    }

    if (normBtId) {
      const qBtId = query(colRef, where("recipientBtId", "==", normBtId), limit(50));
      localUnsubs.push(
        onSnapshot(
          qBtId,
          (snapshot) => {
            btIdMap.clear();
            snapshot.forEach((docSnap) => {
              const cert = docSnap.data() as CertificateRecord;
              if (cert.id !== "preview-cert" && cert.status === "PUBLISHED") {
                btIdMap.set(cert.id, cert);
              }
            });
            markSettled("btId");
            mergeAndNotify();
          },
          (error) => handleListenerError("btId", "BT ID", error)
        )
      );
    }

    regChunks.forEach((chunk, idx) => {
      const qReg = query(colRef, where("registrationId", "in", chunk), limit(100));
      localUnsubs.push(
        onSnapshot(
          qReg,
          (snapshot) => {
            const chunkMap = new Map<string, CertificateRecord>();
            snapshot.forEach((docSnap) => {
              const cert = docSnap.data() as CertificateRecord;
              if (
                cert.id !== "preview-cert" &&
                cert.status === "PUBLISHED" &&
                doesRegistrationCertBelongToStudent(cert, normEmail, normBtId, normName, soloRegIdSet)
              ) {
                chunkMap.set(cert.id, cert);
              }
            });
            regIdMaps.set(idx, chunkMap);
            markSettled(`reg_${idx}`);
            mergeAndNotify();
          },
          (error) => handleListenerError(`reg_${idx}`, "registrationId", error)
        )
      );
    });

    attachUnsub = () => localUnsubs.forEach((u) => u());
  };

  const unsubs: (() => void)[] = [];

  const handleRecovery = () => {
    if (!isDisposed && (!auth || auth.currentUser)) {
      attachFirestoreListeners();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
    window.addEventListener("src_session_recovered", handleRecovery);
  }

  if (auth) {
    unsubs.push(
      onAuthStateChanged(auth, (fbUser) => {
        if (isDisposed) return;
        if (fbUser) {
          attachFirestoreListeners();
        } else if (attachUnsub) {
          attachUnsub();
          attachUnsub = null;
        }
      })
    );
  } else {
    attachFirestoreListeners();
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
      window.removeEventListener("src_session_recovered", handleRecovery);
    }
    if (attachUnsub) attachUnsub();
    unsubs.forEach((u) => u());
  };
}

/**
 * Single certificate lookup for the public verification gateway (/verify/certificate/[id])
 */
export async function getCertificateById(id: string): Promise<CertificateRecord | null> {
  const cleanId = (id || "").trim();
  if (!cleanId) return null;

  // 1. Direct document lookup by cert ID (only if valid single segment ID without slashes)
  if (!cleanId.includes("/") && db) {
    try {
      const docRef = doc(db, CERTIFICATES_COLLECTION, cleanId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        return snap.data() as CertificateRecord;
      }
    } catch (docErr) {
      console.warn("Direct document lookup failed, proceeding to query:", docErr);
    }
  }

  // 2. Query lookup by certificateNumber (e.g. SRC/2026-27/PRRM-8924)
  if (db) {
    try {
      const colRef = collection(db, CERTIFICATES_COLLECTION);
      const q = query(colRef, where("certificateNumber", "==", cleanId), limit(1));
      const querySnap = await getDocs(q);
      if (!querySnap.empty) {
        return querySnap.docs[0].data() as CertificateRecord;
      }

      // 3. Fallback: Query lookup by id field in document if cleanId contained slashes
      if (cleanId.includes("/")) {
        const qId = query(colRef, where("id", "==", cleanId), limit(1));
        const querySnapId = await getDocs(qId);
        if (!querySnapId.empty) {
          return querySnapId.docs[0].data() as CertificateRecord;
        }
      }
    } catch (queryErr) {
      console.warn("Firestore query lookup failed, checking site_content fallback:", queryErr);
    }
  }

  // 4. Fallback for legacy partitioned document in site_content (only if single segment)
  if (!cleanId.includes("/")) {
    try {
      const partitionedDocId = cleanId.startsWith("cert_") ? cleanId : `cert_${cleanId}`;
      const remoteDirect = await getSiteContentFromFirestore<CertificateRecord>(partitionedDocId);
      if (remoteDirect && remoteDirect.id) {
        return remoteDirect;
      }
    } catch (partErr) {
      console.warn("Partitioned site_content lookup notice:", partErr);
    }
  }

  // 5. Fallback: Lookup in site_content/certificates_registry or preview_certificate
  try {
    if (cleanId === "preview-cert") {
      const remotePreview = await getSiteContentFromFirestore<CertificateRecord>("preview_certificate");
      if (remotePreview) return remotePreview;
    }
    const remoteRegistry = await getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID);
    if (remoteRegistry && Array.isArray(remoteRegistry)) {
      const found = remoteRegistry.find((c) => c.id === cleanId || c.certificateNumber === cleanId);
      if (found) return found;
    }
  } catch {}

  // 5. Fallback: Local storage cache (for preview certificates or offline resilience)
  try {
    if (typeof window !== "undefined") {
      const preview = localStorage.getItem("src_preview_cert") || sessionStorage.getItem("src_preview_cert");
      if (preview) {
        const pCert = JSON.parse(preview) as CertificateRecord;
        if (
          pCert.id === cleanId ||
          pCert.certificateNumber === cleanId ||
          cleanId === "preview-cert"
        ) {
          return pCert;
        }
      }

      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (cached) {
        const list: CertificateRecord[] = JSON.parse(cached);
        const found = list.find((c) => c.id === cleanId || c.certificateNumber === cleanId);
        if (found) return found;
      }
    }
  } catch {
    // ignore
  }

  // 6. Resilient Fallback for live preview scans across devices
  if (cleanId === "preview-cert") {
    return {
      id: "preview-cert",
      certificateNumber: "SRC/2026-27/PRRM-8924",
      type: "PARTICIPATION",
      title: "CERTIFICATE OF PARTICIPATION",
      recipientName: "Harsh Shende",
      recipientEmail: "harshshende0718@gmail.com",
      recipientBtId: "BT22CS001",
      recipientDepartment: "Computer Science & Engineering",
      recipientYear: "3rd Year",
      recipientCollege: "JDCOEM Nagpur",
      registrationId: "reg-preview-001",
      ticketCode: "TCK-8924",
      eventId: "event-prarambh",
      eventSlug: "prarambh",
      eventName: "ProblemX",
      eventDate: "2026-27",
      organizerClub: "Student Representation Council",
      organizerClubSlug: "src",
      colorPalette: {
        primary: "#13384E",
        secondary: "#1E40AF",
        accent: "#F59E0B",
        pillBg: "#0F172A",
        pillText: "#FFFFFF",
      },
      citation:
        "In recognition of your enthusiastic participation in the ProblemX, showcasing dedication and a commendable commitment to excellence.",
      signatories: DEFAULT_INSTITUTIONAL_SIGNATORIES,
      issueDate: new Date().toISOString().split("T")[0],
      status: "PUBLISHED",
      verificationUrl: "https://srcjdcoem.in/verify/certificate/preview-cert",
      qrPayload: "https://srcjdcoem.in/verify/certificate/preview-cert",
      issuedBy: "SRC Council Authority",
      issuedAt: new Date().toISOString(),
    };
  }

  return null;
}

/**
 * Save an individual certificate to Firestore (with cleanUndefined & dual-store safety)
 */
export async function saveCertificateToFirestore(cert: CertificateRecord): Promise<void> {
  const cleanCert = cleanUndefined(cert);

  // Preview certificates are strictly ephemeral and must NEVER be published to the issued certificates collection or public registry
  if (cert.id === "preview-cert") {
    try {
      await saveSiteContentToFirestore("preview_certificate", compactCertificateForRegistry(cleanCert));
    } catch {}
    return;
  }

  let directWriteSucceeded = false;
  const compactCert = compactCertificateForRegistry(cleanCert);
  if (cleanCert.clubLogoUrl && cleanCert.clubLogoUrl.startsWith("data:") && (cleanCert.eventSlug || cleanCert.eventId)) {
    const logoUrl = cleanCert.clubLogoUrl.trim();
    if (cleanCert.eventSlug) {
      saveSiteContentToFirestore(`cert_logo_${cleanCert.eventSlug}`, { logoUrl }).catch(() => {});
    }
    if (cleanCert.eventId) {
      saveSiteContentToFirestore(`cert_logo_${cleanCert.eventId}`, { logoUrl }).catch(() => {});
    }
  }

  if (db) {
    try {
      const docRef = doc(db, CERTIFICATES_COLLECTION, cert.id);
      await setDoc(docRef, { ...compactCert, deltaServerAt: serverTimestamp() }, { merge: true });
      directWriteSucceeded = true;
    } catch (err) {
      console.warn("Direct save to /certificates failed, saving to site_content fallback:", err);
    }
  }

  // Only fallback to individual partitioned document & registry in site_content if primary collection write failed
  if (!directWriteSucceeded) {
    try {
      await saveSiteContentToFirestore(`cert_${cert.id}`, compactCert);
    } catch (partErr) {
      console.warn("Could not save partitioned cert document to site_content:", partErr);
    }

    try {
      const rawExisting = (await getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID)) || [];
      const map = new Map<string, CertificateRecord>();
      if (Array.isArray(rawExisting)) {
        rawExisting.forEach((c) => map.set(c.id, compactCertificateForRegistry(c)));
      }
      map.set(cert.id, compactCert);
      const combined = Array.from(map.values())
        .sort((a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime())
        .slice(0, 150);
      await saveSiteContentToFirestore(REGISTRY_DOC_ID, combined);
    } catch (dualErr) {
      console.warn("Dual-write certificate registry notice:", dualErr);
    }
  }
}

/**
 * Batch save certificates to Firestore
 * Guarantees zero-undefined-crash, chunked writeBatch, partitioned fallback, and compacted registry sync
 */
export async function batchSaveCertificatesToFirestore(
  certs: CertificateRecord[]
): Promise<{ success: boolean; count: number }> {
  if (!certs || certs.length === 0) return { success: true, count: 0 };
  if (!db) throw new Error("Database connection not established");

  const cleanedCerts = certs.map((c) => cleanUndefined(c));
  // Strip redundant base64 signature/logo/poster payloads (~600KB -> ~1.2KB per cert);
  // CertificateView & hydrateFullCertificate hydrate them from certificate_settings and cert_logo_{slug}.
  const compactCerts = cleanedCerts.map((c) => compactCertificateForRegistry(c));

  // 1. Direct write to /certificates/{cert.id} in parallel 400-doc batches
  let directWriteSucceeded = false;
  try {
    const chunkSize = 400;
    const commitPromises: Promise<void>[] = [];
    for (let i = 0; i < compactCerts.length; i += chunkSize) {
      const chunk = compactCerts.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (const cert of chunk) {
        const docRef = doc(db, CERTIFICATES_COLLECTION, cert.id);
        batch.set(docRef, { ...cert, deltaServerAt: serverTimestamp() }, { merge: true });
      }

      commitPromises.push(batch.commit());
    }
    await Promise.all(commitPromises);
    directWriteSucceeded = true;
  } catch (primaryErr) {
    console.warn("Direct /certificates batch write notice, executing dual-write registry backup:", primaryErr);
  }

  // 2. Individual document backup in site_content ONLY if direct write failed
  let individualWriteCount = 0;
  if (!directWriteSucceeded) {
    const fallbackResults = await Promise.allSettled(
      compactCerts.map((cert) => saveSiteContentToFirestore(`cert_${cert.id}`, cert))
    );
    individualWriteCount = fallbackResults.filter((r) => r.status === "fulfilled").length;
  }

  // Helper to persist event club logos ONCE per unique event in the batch
  const persistEventLogos = async () => {
    const uniqueLogos = new Map<string, { slug?: string; id?: string; url: string }>();
    for (const cert of cleanedCerts) {
      if (cert.clubLogoUrl && cert.clubLogoUrl.trim()) {
        const key = cert.eventSlug || cert.eventId || "";
        if (key && !uniqueLogos.has(key)) {
          uniqueLogos.set(key, { slug: cert.eventSlug, id: cert.eventId, url: cert.clubLogoUrl.trim() });
        }
      }
    }

    for (const [, item] of uniqueLogos) {
      try {
        if (typeof window !== "undefined") {
          if (item.slug) localStorage.setItem(`src_club_logo_${item.slug}`, item.url);
          if (item.id) localStorage.setItem(`src_club_logo_${item.id}`, item.url);
        }
        if (item.slug) {
          saveSiteContentToFirestore(`cert_logo_${item.slug}`, { logoUrl: item.url }).catch(() => {});
        }
        if (item.id) {
          saveSiteContentToFirestore(`cert_logo_${item.id}`, { logoUrl: item.url }).catch(() => {});
        }
      } catch {}
    }
  };

  if (directWriteSucceeded) {
    // Primary /certificates write succeeded; only persist club logos in background.
    // Do NOT overwrite site_content/certificates_registry (which has a 150-item cap and would evict older legacy certs).
    persistEventLogos().catch(console.warn);
  } else {
    // Fallback: write to site_content/certificates_registry ONLY if primary /certificates batch failed
    try {
      let existing: CertificateRecord[] = [];
      try {
        const rawExisting = await getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID);
        if (Array.isArray(rawExisting)) {
          existing = rawExisting.map((c) => compactCertificateForRegistry(c));
        }
      } catch {}

      const map = new Map<string, CertificateRecord>();
      existing.forEach((c) => map.set(c.id, c));
      compactCerts.forEach((c) => map.set(c.id, c));

      let combined = Array.from(map.values());
      combined.sort((a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime());
      if (combined.length > 150) {
        combined = combined.slice(0, 150);
      }

      await saveSiteContentToFirestore(REGISTRY_DOC_ID, combined);
    } catch (fallbackErr) {
      console.error("Dual-write registry fallback notice:", fallbackErr);
    }
    await persistEventLogos();
    if (individualWriteCount === 0) {
      throw new Error("Failed to write certificates to cloud. Please check your permissions or internet connection.");
    }
  }

  // 3. Local storage cache update & instant cross-tab notification (ONLY after cloud write succeeds)
  // Sort by issuedAt descending BEFORE slicing so newly published certificates are never truncated
  try {
    if (typeof window !== "undefined") {
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      const list: CertificateRecord[] = cached ? JSON.parse(cached) : [];
      const map = new Map(list.map((c) => [c.id, c]));
      compactCerts.forEach((c) => map.set(c.id, c));
      const sorted = Array.from(map.values()).sort(
        (a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime()
      );
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sorted.slice(0, 100)));
      window.dispatchEvent(new CustomEvent("src_certificates_updated", { detail: compactCerts }));
    }
  } catch (cacheErr) {
    console.warn("Could not cache certificates locally:", cacheErr);
  }

  return { success: true, count: certs.length };
}

/**
 * Revoke a certificate in Firestore
 */
export async function revokeCertificateInFirestore(
  certId: string,
  reason: string
): Promise<boolean> {
  const now = new Date().toISOString();

  if (db) {
    try {
      const docRef = doc(db, CERTIFICATES_COLLECTION, certId);
      await updateDoc(docRef, {
        status: "REVOKED",
        revokedAt: now,
        revocationReason: reason || "Revoked by administrative authority",
        deltaServerAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn("Direct revoke failed, updating site_content registry fallback:", err);
    }
  }

  // Update partitioned document
  try {
    const partCert = await getSiteContentFromFirestore<CertificateRecord>(`cert_${certId}`);
    if (partCert) {
      await saveSiteContentToFirestore(`cert_${certId}`, {
        ...partCert,
        status: "REVOKED",
        revokedAt: now,
        revocationReason: reason || "Revoked by administrative authority",
      });
    }
  } catch {}

  // Update site_content registry
  try {
    const registry = await getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID);
    if (registry && Array.isArray(registry)) {
      const updated = registry.map((c) =>
        c.id === certId
          ? { ...c, status: "REVOKED" as const, revokedAt: now, revocationReason: reason }
          : compactCertificateForRegistry(c)
      );
      await saveSiteContentToFirestore(REGISTRY_DOC_ID, updated);
      enqueueCloudWrite(REGISTRY_DOC_ID, updated, `Revoke Cert: ${certId}`);
    }
    return true;
  } catch (err) {
    console.error("Error revoking in registry:", err);
    return false;
  }
}

/**
 * Delete a certificate from Firestore
 */
export async function deleteCertificateFromFirestore(certId: string): Promise<boolean> {
  if (db) {
    try {
      const docRef = doc(db, CERTIFICATES_COLLECTION, certId);
      await setDoc(
        docRef,
        {
          isDeleted: true,
          status: "DELETED",
          deltaServerAt: serverTimestamp(),
          purgeAt: Timestamp.fromMillis(Date.now() + 14 * 24 * 60 * 60 * 1000),
        },
        { merge: true }
      );
    } catch (error) {
      console.warn(`Direct delete failed for ${certId}, updating registry fallback:`, error);
    }
  }

  // Delete partitioned document
  if (db) {
    try {
      const partDocRef = doc(db, "site_content", `cert_${certId}`);
      await deleteDoc(partDocRef);
    } catch {}
  }

  try {
    const registry = await getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID);
    if (registry && Array.isArray(registry)) {
      const updated = registry
        .filter((c) => c.id !== certId)
        .map((c) => compactCertificateForRegistry(c));
      await saveSiteContentToFirestore(REGISTRY_DOC_ID, updated);
      enqueueCloudWrite(REGISTRY_DOC_ID, updated, `Delete Cert: ${certId}`);
    }
    return true;
  } catch (err) {
    console.error(`Error deleting certificate ${certId} from registry:`, err);
    return false;
  }
}

/**
 * Real-time listener for all certificates (for Admin console)
 */
export function subscribeToCertificates(
  callback: (certs: CertificateRecord[]) => void
): () => void {
  if (!db) {
    getAllCertificatesFromFirestore().then(callback);
    return () => {};
  }

  let latestDirectList: CertificateRecord[] = [];
  let latestRegistryList: CertificateRecord[] = [];
  let latestPartitionedList: CertificateRecord[] = [];
  let hasRegistryLoaded = false;

  const emitMerged = (fromServerSnapshot: boolean) => {
    const map = new Map<string, CertificateRecord>();
    latestPartitionedList.forEach((c) => {
      if (c && c.id && c.id !== "preview-cert") map.set(c.id, c);
    });
    latestRegistryList.forEach((c) => {
      if (c && c.id && c.id !== "preview-cert") map.set(c.id, c);
    });
    latestDirectList.forEach((c) => {
      if (c && c.id && c.id !== "preview-cert") map.set(c.id, c);
    });
    const merged = Array.from(map.values()).sort(
      (a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime()
    );
    if (fromServerSnapshot && hasRegistryLoaded && typeof window !== "undefined") {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged.slice(0, 100)));
      } catch {}
    }
    callback(merged);
  };

  Promise.allSettled([
    getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID),
    getPartitionedCertBackupsFromSiteContent(),
  ])
    .then(([regRes, partRes]) => {
      hasRegistryLoaded = true;
      if (regRes.status === "fulfilled" && Array.isArray(regRes.value)) {
        latestRegistryList = regRes.value.filter((c) => c && c.id !== "preview-cert");
      }
      if (partRes.status === "fulfilled" && Array.isArray(partRes.value)) {
        latestPartitionedList = partRes.value;
      }
      if (latestRegistryList.length > 0 || latestPartitionedList.length > 0) {
        emitMerged(false);
      }
    })
    .catch(() => {
      hasRegistryLoaded = true;
    });

  const colRef = collection(db, CERTIFICATES_COLLECTION);
  const q = query(colRef, limit(1000));

  let isDisposed = false;
  let snapshotUnsub: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const scheduleRetry = () => {
    if (isDisposed || retryTimer) return;
    const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 5);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!isDisposed && (!auth || auth.currentUser)) {
        attachSnapshot();
      }
    }, delay);
  };

  const attachSnapshot = () => {
    if (isDisposed) return;
    if (auth && !auth.currentUser) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (snapshotUnsub) {
      snapshotUnsub();
      snapshotUnsub = null;
    }
    snapshotUnsub = onSnapshot(
      q,
      (snapshot) => {
        retryAttempt = 0;
        const list: CertificateRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as CertificateRecord;
          if (data && data.id !== "preview-cert") {
            list.push(data);
          }
        });
        latestDirectList = list;
        emitMerged(!snapshot.metadata.fromCache);
      },
      (error) => {
        console.warn("Certificates stream error (will auto-recover), falling back to site_content registry:", error);
        snapshotUnsub = null;
        getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID).then((remote) => {
          hasRegistryLoaded = true;
          if (remote && Array.isArray(remote)) {
            latestRegistryList = remote.filter((c) => c && c.id !== "preview-cert");
            emitMerged(false);
          }
        }).catch(() => {});
        scheduleRetry();
      }
    );
  };

  const handleRecovery = () => {
    if (!isDisposed && !snapshotUnsub && (!auth || auth.currentUser)) {
      attachSnapshot();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
    window.addEventListener("src_session_recovered", handleRecovery);
  }

  if (auth) {
    const authUnsub = onAuthStateChanged(auth, (fbUser) => {
      if (isDisposed) return;
      if (fbUser) {
        attachSnapshot();
      } else if (snapshotUnsub) {
        snapshotUnsub();
        snapshotUnsub = null;
      }
    });
    return () => {
      isDisposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleRecovery);
        window.removeEventListener("src_session_recovered", handleRecovery);
      }
      authUnsub();
      if (snapshotUnsub) snapshotUnsub();
    };
  }

  attachSnapshot();
  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
      window.removeEventListener("src_session_recovered", handleRecovery);
    }
    if (snapshotUnsub) snapshotUnsub();
  };
}

/**
 * Real-time listener scoped strictly to a specific event (by eventId & eventSlug).
 * Bypasses global limit(500) so events scale cleanly even with 10,000+ total certificates.
 */
export function subscribeToEventCertificates(
  eventId: string | undefined | null,
  eventSlug: string | undefined | null,
  callback: (certs: CertificateRecord[]) => void
): () => void {
  const cleanId = (eventId || "").trim();
  const cleanSlug = (eventSlug || "").trim();
  if (!cleanId && !cleanSlug) {
    callback([]);
    return () => {};
  }

  if (!db) {
    getAllCertificatesFromFirestore().then((all) => {
      callback(
        all.filter(
          (c) =>
            (cleanId && (c.eventId === cleanId || c.eventSlug === cleanId)) ||
            (cleanSlug && (c.eventSlug === cleanSlug || c.eventId === cleanSlug))
        )
      );
    });
    return () => {};
  }

  const colRef = collection(db, CERTIFICATES_COLLECTION);
  const keysHash = `${cleanId}::${cleanSlug}`;
  const deltaBucketKey = `certs:event:${keysHash}`;
  let cachedDocsMap: Record<string, CertificateRecord> = {};
  let lastSyncedMillis: number | null = null;
  let deltaFallback = false;
  const idMap = new Map<string, CertificateRecord>();
  const slugMap = new Map<string, CertificateRecord>();
  const registryMap = new Map<string, CertificateRecord>();
  const partitionedMap = new Map<string, CertificateRecord>();

  const emitMerged = (deltaDocsOverride?: CertificateRecord[]) => {
    const merged = new Map<string, CertificateRecord>();
    partitionedMap.forEach((v, k) => {
      if (!(v as any).isDeleted) merged.set(k, v);
    });
    registryMap.forEach((v, k) => {
      if (!(v as any).isDeleted) merged.set(k, v);
    });
    if (deltaDocsOverride) {
      deltaDocsOverride.forEach((v) => {
        if (v && v.id !== "preview-cert" && !(v as any).isDeleted) merged.set(v.id, v);
      });
    } else {
      idMap.forEach((v, k) => {
        if (!(v as any).isDeleted) merged.set(k, v);
      });
      slugMap.forEach((v, k) => {
        if (!(v as any).isDeleted) merged.set(k, v);
      });
    }
    const list = Array.from(merged.values()).sort(
      (a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime()
    );
    callback(list);
  };

  Promise.allSettled([
    getSiteContentFromFirestore<CertificateRecord[]>(REGISTRY_DOC_ID),
    getPartitionedCertBackupsFromSiteContent(),
  ])
    .then(([regRes, partRes]) => {
      if (regRes.status === "fulfilled" && Array.isArray(regRes.value)) {
        registryMap.clear();
        regRes.value.forEach((c) => {
          if (!c || c.id === "preview-cert") return;
          const matchesEvent =
            (cleanId && (c.eventId === cleanId || c.eventSlug === cleanId)) ||
            (cleanSlug && (c.eventSlug === cleanSlug || c.eventId === cleanSlug));
          if (matchesEvent) {
            registryMap.set(c.id, c);
          }
        });
      }
      if (partRes.status === "fulfilled" && Array.isArray(partRes.value)) {
        partitionedMap.clear();
        partRes.value.forEach((c) => {
          const matchesEvent =
            (cleanId && (c.eventId === cleanId || c.eventSlug === cleanId)) ||
            (cleanSlug && (c.eventSlug === cleanSlug || c.eventId === cleanSlug));
          if (matchesEvent) {
            partitionedMap.set(c.id, c);
          }
        });
      }
      if (registryMap.size > 0 || partitionedMap.size > 0) {
        emitMerged();
      }
    })
    .catch(() => {});

  let isDisposed = false;
  let bucketReady = false;
  let attachUnsub: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const scheduleRetry = () => {
    if (isDisposed || retryTimer) return;
    const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 5);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!isDisposed && (!auth || auth.currentUser)) {
        attachEventListeners();
      }
    }, delay);
  };

  const attachEventListeners = () => {
    if (isDisposed) return;
    if (auth && !auth.currentUser) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (attachUnsub) {
      attachUnsub();
      attachUnsub = null;
    }
    const localUnsubs: (() => void)[] = [];

    const useDelta = !deltaFallback && lastSyncedMillis !== null && Object.keys(cachedDocsMap).length > 0;
    const cursorTs = useDelta
      ? Timestamp.fromMillis(Math.max(0, lastSyncedMillis! - DELTA_OVERLAP_MS))
      : null;
    const totalExpectedBuckets = (cleanId ? 1 : 0) + (cleanSlug && cleanSlug !== cleanId ? 1 : 0);
    const initialSeedCompleted = new Set<string>();
    const initialSeedSeenIds = new Set<string>();

    const handleSnapshot = async (snapshot: any, targetMap: Map<string, CertificateRecord>, bucketKey: string) => {
      retryAttempt = 0;
      const rawItems: CertificateRecord[] = [];
      targetMap.clear();
      snapshot.forEach((docSnap: any) => {
        const data = { id: docSnap.id, ...(docSnap.data() as Record<string, any>) } as CertificateRecord;
        if (data && data.id !== "preview-cert") {
          rawItems.push(data);
          if (!(data as any).isDeleted) {
            targetMap.set(data.id, data);
          }
        }
      });

      if (!deltaFallback) {
        const isSingleFullSeed = !useDelta && totalExpectedBuckets === 1 && !snapshot.metadata.fromCache;
        const res = await mergeDeltaDocs(deltaBucketKey, rawItems, {
          isConfirmedServer: !snapshot.metadata.hasPendingWrites && !snapshot.metadata.fromCache,
          isFullSeed: isSingleFullSeed,
          keysHash,
          currentDocsMap: cachedDocsMap,
          currentLastSyncedMillis: lastSyncedMillis,
        });
        cachedDocsMap = res.docsMap;
        lastSyncedMillis = res.lastSyncedMillis;

        if (!useDelta && totalExpectedBuckets > 1 && !snapshot.metadata.fromCache) {
          rawItems.forEach((it) => {
            if (it?.id && !(it as any).isDeleted) initialSeedSeenIds.add(it.id);
          });
          initialSeedCompleted.add(bucketKey);
          if (initialSeedCompleted.size >= totalExpectedBuckets) {
            const reconciled = await reconcileFullSeedBucket<CertificateRecord>(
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
        emitMerged(res.docs);
      } else {
        emitMerged();
      }
    };

    const handleErr = (err: any, label: string) => {
      if (useDelta && (err?.code === "failed-precondition" || String(err?.message || "").includes("index"))) {
        console.warn("Delta index missing for certificates, falling back to full scoped query.");
        deltaFallback = true;
        attachEventListeners();
        return;
      }
      console.warn(`Event certificates (${label}) stream notice (will auto-recover):`, err);
      scheduleRetry();
    };

    if (cleanId) {
      const qId = cursorTs
        ? query(colRef, where("eventId", "==", cleanId), where("deltaServerAt", ">", cursorTs))
        : query(colRef, where("eventId", "==", cleanId));
      localUnsubs.push(
        onSnapshot(
          qId,
          (snapshot) => void handleSnapshot(snapshot, idMap, "eventId"),
          (err) => handleErr(err, "eventId")
        )
      );
    }

    if (cleanSlug && cleanSlug !== cleanId) {
      const qSlug = cursorTs
        ? query(colRef, where("eventSlug", "==", cleanSlug), where("deltaServerAt", ">", cursorTs))
        : query(colRef, where("eventSlug", "==", cleanSlug));
      localUnsubs.push(
        onSnapshot(
          qSlug,
          (snapshot) => void handleSnapshot(snapshot, slugMap, "eventSlug"),
          (err) => handleErr(err, "eventSlug")
        )
      );
    }

    attachUnsub = () => localUnsubs.forEach((u) => u());
  };

  void (async () => {
    const bucket = await getDeltaBucket<CertificateRecord>(deltaBucketKey, keysHash);
    if (isDisposed) return;
    cachedDocsMap = bucket.docsMap;
    lastSyncedMillis = bucket.lastSyncedMillis;
    bucketReady = true;
    const initialDocs = Object.values(cachedDocsMap).filter((d: any) => d && d.isDeleted !== true);
    if (initialDocs.length > 0) {
      emitMerged(initialDocs);
    }
    if (!auth || auth.currentUser) {
      attachEventListeners();
    }
  })();

  const handleRecovery = () => {
    if (!isDisposed && bucketReady && (!auth || auth.currentUser)) {
      attachEventListeners();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
    window.addEventListener("src_session_recovered", handleRecovery);
  }

  if (auth) {
    const authUnsub = onAuthStateChanged(auth, (fbUser) => {
      if (isDisposed) return;
      if (fbUser) {
        if (bucketReady) attachEventListeners();
      } else if (attachUnsub) {
        attachUnsub();
        attachUnsub = null;
      }
    });
    return () => {
      isDisposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleRecovery);
        window.removeEventListener("src_session_recovered", handleRecovery);
      }
      authUnsub();
      if (attachUnsub) attachUnsub();
    };
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
      window.removeEventListener("src_session_recovered", handleRecovery);
    }
    if (attachUnsub) attachUnsub();
  };
}

/**
 * Get persistent administrative certificate settings (signatories, default citations, club emblems)
 * Features in-memory caching and promise deduplication to eliminate burst Firestore reads.
 */
export async function getCertificateSettings(forceRefresh = false): Promise<CertificateSettings> {
  if (!forceRefresh && inMemoryCertificateSettings) {
    return inMemoryCertificateSettings;
  }
  if (!forceRefresh && settingsFetchPromise) {
    return settingsFetchPromise;
  }

  settingsFetchPromise = (async () => {
    try {
      const remote = await getSiteContentFromFirestore<CertificateSettings>(SETTINGS_DOC_ID);
      if (remote) {
        const resolvedCitation =
          remote.defaultCitationTemplate && remote.defaultCitationTemplate !== OLD_DEFAULT_CITATION_TEMPLATE
            ? remote.defaultCitationTemplate
            : DEFAULT_CITATION_TEMPLATE;

        const merged: CertificateSettings = {
          defaultSignatories: remote.defaultSignatories?.length > 0 ? remote.defaultSignatories : DEFAULT_INSTITUTIONAL_SIGNATORIES,
          defaultCitationTemplate: resolvedCitation,
          defaultClubLogoUrl: remote.defaultClubLogoUrl || "",
          clubLogosByEvent: remote.clubLogosByEvent || {},
          updatedAt: remote.updatedAt,
          updatedBy: remote.updatedBy,
        };
        inMemoryCertificateSettings = merged;
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem("src_certificate_settings", JSON.stringify(merged));
          } catch {}
        }
        return merged;
      }
    } catch (e) {
      console.warn("Could not fetch remote certificate settings:", e);
    } finally {
      settingsFetchPromise = null;
    }

    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem("src_certificate_settings");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed.defaultCitationTemplate === OLD_DEFAULT_CITATION_TEMPLATE || !parsed.defaultCitationTemplate) {
            parsed.defaultCitationTemplate = DEFAULT_CITATION_TEMPLATE;
          }
          inMemoryCertificateSettings = parsed;
          return parsed;
        }
      } catch {}
    }

    const fallback: CertificateSettings = {
      defaultSignatories: DEFAULT_INSTITUTIONAL_SIGNATORIES,
      defaultCitationTemplate: DEFAULT_CITATION_TEMPLATE,
      defaultClubLogoUrl: "",
      clubLogosByEvent: {},
    };
    inMemoryCertificateSettings = fallback;
    return fallback;
  })();

  return settingsFetchPromise;
}

/**
 * Save persistent administrative certificate settings to Firestore
 */
export async function saveCertificateSettings(settings: Partial<CertificateSettings>): Promise<void> {
  let existing: CertificateSettings | null = null;
  try {
    existing = await getCertificateSettings();
  } catch {}

  const mergedClubLogos = {
    ...(existing?.clubLogosByEvent || {}),
    ...(settings.clubLogosByEvent || {}),
  };

  const cleanSettings = cleanUndefined({
    defaultSignatories: settings.defaultSignatories || existing?.defaultSignatories || DEFAULT_INSTITUTIONAL_SIGNATORIES,
    defaultCitationTemplate: settings.defaultCitationTemplate || existing?.defaultCitationTemplate || DEFAULT_CITATION_TEMPLATE,
    defaultClubLogoUrl: settings.defaultClubLogoUrl || "",
    clubLogosByEvent: mergedClubLogos,
    updatedAt: new Date().toISOString(),
    updatedBy: settings.updatedBy || existing?.updatedBy,
  });

  inMemoryCertificateSettings = cleanSettings as CertificateSettings;

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem("src_certificate_settings", JSON.stringify(cleanSettings));
    } catch {}
  }

  await saveSiteContentToFirestore(SETTINGS_DOC_ID, cleanSettings);
}

/**
 * Determines whether a certificate or event is centralised / organized directly by SRC JDCOEM.
 * Centralised events are organized by the Central Student Representative Council,
 * NOT an individual student club, and therefore must NEVER display a center club emblem.
 */
export function isCentralizedCertificate(cert?: Partial<CertificateRecord> | null): boolean {
  if (!cert) return true;

  const rawOrg = cert.organizerClub || "";
  const rawSlug = cert.organizerClubSlug || "";

  // 1. Check if the certificate explicitly matches a chartered student club
  try {
    const clubs = getStoredClubs();
    if (rawSlug || rawOrg) {
      const clubMatch = findClub(clubs, rawSlug || rawOrg);
      if (clubMatch) {
        return false;
      }
    }
  } catch {}

  // 2. Cross-reference with stored events if eventId / eventSlug / eventName is provided
  try {
    const events = getStoredEvents();
    const matched = events.find(
      (e) =>
        (cert.eventId && e.id === cert.eventId) ||
        (cert.eventSlug && e.slug === cert.eventSlug) ||
        (cert.eventName && (e.name === cert.eventName || (e as any).title === cert.eventName))
    );
    if (matched) {
      if (matched.isParentFest) return true;
      const evOrg = (matched.organizer || "").toLowerCase().trim();
      const evSlug = (matched.organizerClubSlug || "").toLowerCase().trim();
      if (
        evSlug === "src-council" ||
        evSlug === "src" ||
        evOrg === "src jdcoem" ||
        evOrg === "src, jdcoem" ||
        evOrg.includes("src jdcoem") ||
        evOrg === "student representative council" ||
        evOrg === "student representation council" ||
        evOrg.includes("council")
      ) {
        return true;
      }

      // Check if the matched event is organized by a chartered student club
      const clubs = getStoredClubs();
      const eventClub = findClub(clubs, matched.organizerClubSlug || matched.organizer || "");
      if (eventClub) {
        return false;
      }
    }
  } catch {}

  // 3. Check explicit SRC / Central Council slugs
  const slug = rawSlug.toLowerCase().trim();
  if (
    slug === "src-council" ||
    slug === "src" ||
    slug === "central" ||
    slug === "centralised" ||
    slug === "centralized" ||
    slug === "council"
  ) {
    return true;
  }

  // 4. Check explicit SRC / Central Council organizer names
  const org = rawOrg.toLowerCase().trim();
  if (
    !org ||
    org === "src" ||
    org === "src jdcoem" ||
    org === "src, jdcoem" ||
    org === "src council" ||
    org === "student representative council" ||
    org === "student representation council" ||
    org === "central student council" ||
    org === "centralised" ||
    org === "centralized" ||
    org.includes("src jdcoem") ||
    org.includes("centralised") ||
    org.includes("centralized")
  ) {
    return true;
  }

  return false;
}

/**
 * Synchronously resolves the organizing club logo for a certificate record:
 * 1. Guarantees empty string for centralised SRC JDCOEM events (no club logo).
 * 2. Certificate's own non-empty clubLogoUrl
 * 3. System Clubs roster (`getStoredClubs()`) matched by organizerClubSlug or organizerClub
 * 4. Events catalog (`getStoredEvents()`) matched by eventId, eventSlug, or eventName
 * 5. LocalStorage event-specific caches (`src_club_logo_*`)
 */
const isClubBannerFallback = (url: string | undefined, club: any): boolean => {
  const clean = (url || "").trim();
  if (!clean || !club) return false;
  const logo = (club.logoImage || "").trim();
  if (logo && clean === logo) return false;
  return clean === (club.cardImage || "").trim() || clean === (club.heroImage || "").trim();
};

export function resolveCertificateClubLogoSync(cert: Partial<CertificateRecord>): string {
  if (!cert) return "";
  if (isCentralizedCertificate(cert)) return "";

  let matchedClub: any = null;
  try {
    const clubs = getStoredClubs();
    matchedClub = findClub(clubs, cert.organizerClubSlug || cert.organizerClub || "");
  } catch {}

  if (cert.clubLogoUrl && cert.clubLogoUrl.trim() && !isClubBannerFallback(cert.clubLogoUrl, matchedClub)) {
    return cert.clubLogoUrl.trim();
  }

  // 1. Try clubs roster by organizerClubSlug or organizerClub (strictly logoImage, never cardImage/heroImage)
  if (matchedClub?.logoImage && matchedClub.logoImage.trim()) {
    return matchedClub.logoImage.trim();
  }

  // 2. Try events roster by eventId, eventSlug, or eventName
  try {
    const events = getStoredEvents();
    const matchedEv = events.find(
      (e) =>
        (cert.eventId && e.id === cert.eventId) ||
        (cert.eventSlug && e.slug === cert.eventSlug) ||
        (cert.eventName && (e.name === cert.eventName || (e as any).title === cert.eventName))
    );
    if (matchedEv) {
      if (matchedEv.isParentFest) return "";
      const evOrg = (matchedEv.organizer || "").toLowerCase().trim();
      const evSlug = (matchedEv.organizerClubSlug || "").toLowerCase().trim();
      if (evSlug === "src-council" || evOrg === "src jdcoem" || evOrg.includes("council")) return "";

      const clubs = getStoredClubs();
      const matched = findClub(clubs, matchedEv.organizerClubSlug || matchedEv.organizer || "");
      const evClubLogo = (matchedEv as any).clubLogoUrl;
      if (evClubLogo && !isClubBannerFallback(evClubLogo, matched)) return evClubLogo;
      const logo = matched?.logoImage;
      if (logo && logo.trim()) return logo.trim();
    }
  } catch {}

  // 3. Try cached certificate settings in localStorage (strictly matching event slug/id)
  if (typeof window !== "undefined") {
    try {
      const cachedSettings = localStorage.getItem("src_certificate_settings");
      if (cachedSettings) {
        const parsed = JSON.parse(cachedSettings) as CertificateSettings;
        const slug = cert.eventSlug || "";
        const id = cert.eventId || "";
        const byEvent = (slug && parsed.clubLogosByEvent?.[slug]) || (id && parsed.clubLogosByEvent?.[id]);
        if (byEvent && byEvent.trim()) return byEvent.trim();
      }
    } catch {}

    // 4. Try localStorage direct event logo keys (strictly matching current event)
    try {
      if (cert.eventSlug) {
        const cachedBySlug = localStorage.getItem(`src_club_logo_${cert.eventSlug}`);
        if (cachedBySlug && cachedBySlug.trim()) return cachedBySlug.trim();
      }

      if (cert.eventId) {
        const cachedById = localStorage.getItem(`src_club_logo_${cert.eventId}`);
        if (cachedById && cachedById.trim()) return cachedById.trim();
      }
    } catch {}
  }

  return "";
}

/**
 * Asynchronously resolves the organizing club logo for a certificate record:
 * Runs synchronous resolution first, then checks Firestore certificate_settings,
 * partitioned document site_content/cert_${cert.id}, and site_content/cert_logo_${slug}.
 */
export async function resolveCertificateClubLogoAsync(cert: CertificateRecord): Promise<string> {
  if (!cert) return "";
  if (isCentralizedCertificate(cert)) return "";

  const syncLogo = resolveCertificateClubLogoSync(cert);
  if (syncLogo) return syncLogo;

  const cacheKey = cert.eventSlug || cert.eventId || "";
  if (cacheKey && inMemoryEventLogos.has(cacheKey)) {
    return inMemoryEventLogos.get(cacheKey)!;
  }

  // 1. Fetch remote certificate settings (in-memory cached, strictly matching this event)
  try {
    const settings = await getCertificateSettings();
    if (settings) {
      const slug = cert.eventSlug || "";
      const id = cert.eventId || "";
      const byEvent = (slug && settings.clubLogosByEvent?.[slug]) || (id && settings.clubLogosByEvent?.[id]);
      if (byEvent && byEvent.trim()) {
        if (cacheKey) inMemoryEventLogos.set(cacheKey, byEvent.trim());
        return byEvent.trim();
      }
    }
  } catch {}

  // 2. Fetch dedicated site_content logo doc
  if (cert.eventSlug) {
    try {
      const doc = await getSiteContentFromFirestore<{ logoUrl?: string }>(`cert_logo_${cert.eventSlug}`);
      if (doc?.logoUrl && doc.logoUrl.trim()) {
        if (cacheKey) inMemoryEventLogos.set(cacheKey, doc.logoUrl.trim());
        return doc.logoUrl.trim();
      }
    } catch {}
  }

  return "";
}

/**
 * Fully hydrates a certificate record with uncompacted signatures and club logo before export or rendering:
 * 1. Checks if signatures or club logo are missing (e.g. from registry compaction).
 * 2. Fetches the uncompacted document from Firestore partition `site_content/cert_${cert.id}` or `/certificates/${cert.id}`.
 * 3. Fetches `certificate_settings` to ensure all 4 default signatures are populated with 100% accuracy.
 * 4. Resolves the club logo through all available fallbacks (settings, preview cert, event logo, clubs roster).
 * 5. Returns a complete, fully-hydrated CertificateRecord ready for instant, artifact-free 300 DPI PNG export.
 */
export async function hydrateFullCertificate(cert: CertificateRecord): Promise<CertificateRecord> {
  if (!cert) return cert;
  let hydrated: CertificateRecord = { ...cert };

  // 1. Fetch uncompacted individual document partition if cert has an ID
  if (cert.id) {
    try {
      const fullDoc = await getCertificateById(cert.id);
      if (fullDoc) {
        if (fullDoc.clubLogoUrl && fullDoc.clubLogoUrl.trim()) {
          hydrated.clubLogoUrl = fullDoc.clubLogoUrl.trim();
        }
        if (Array.isArray(fullDoc.signatories) && fullDoc.signatories.length > 0 && fullDoc.signatories.some((s) => s.signatureImageUrl)) {
          hydrated.signatories = fullDoc.signatories;
        }
      }
    } catch (e) {
      console.warn("Could not fetch full cert doc for hydration:", e);
    }
  }

  // 2. Fetch persistent certificate settings (signatories and default club logo)
  let settings: CertificateSettings | null = null;
  try {
    settings = await getCertificateSettings();
  } catch {}

  // 3. Hydrate signatures by slot index if any signatory is missing signatureImageUrl
  const hasMissingSig = !hydrated.signatories || hydrated.signatories.length === 0 || hydrated.signatories.some((s) => !s.signatureImageUrl);
  if (hasMissingSig && settings?.defaultSignatories && settings.defaultSignatories.length > 0) {
    const baseSignatories = (hydrated.signatories && hydrated.signatories.length > 0)
      ? hydrated.signatories
      : DEFAULT_INSTITUTIONAL_SIGNATORIES;

    hydrated.signatories = baseSignatories.slice(0, 4).map((sig, idx) => {
      if (sig.signatureImageUrl && sig.signatureImageUrl.trim()) return sig;
      const fallback = settings!.defaultSignatories[idx] || settings!.defaultSignatories.find((d) => d.id === sig.id);
      return {
        ...sig,
        signatureImageUrl: fallback?.signatureImageUrl || sig.signatureImageUrl || "",
      };
    });
  }

  // 4. Hydrate club logo if missing or if it was accidentally saved as a club banner (cardImage/heroImage)
  if (isCentralizedCertificate(hydrated)) {
    hydrated.clubLogoUrl = "";
  } else {
    let isBanner = false;
    try {
      const clubs = getStoredClubs();
      const matched = findClub(clubs, hydrated.organizerClubSlug || hydrated.organizerClub || "");
      isBanner = isClubBannerFallback(hydrated.clubLogoUrl, matched);
      if (isBanner) {
        hydrated.clubLogoUrl = matched?.logoImage?.trim() || "";
      }
    } catch {}
    if (!hydrated.clubLogoUrl || !hydrated.clubLogoUrl.trim()) {
      try {
        const logo = await resolveCertificateClubLogoAsync(hydrated);
        if (logo && logo.trim()) {
          hydrated.clubLogoUrl = logo.trim();
        }
      } catch {}
    }
  }

  return hydrated;
}

/**
 * Hydrates a certificate with its organizing club logo before export or rendering
 */
export async function hydrateCertificateClubLogo(cert: CertificateRecord): Promise<CertificateRecord> {
  if (isCentralizedCertificate(cert)) {
    return { ...cert, clubLogoUrl: "" };
  }
  try {
    const clubs = getStoredClubs();
    const matched = findClub(clubs, cert.organizerClubSlug || cert.organizerClub || "");
    if (isClubBannerFallback(cert.clubLogoUrl, matched)) {
      return { ...cert, clubLogoUrl: matched?.logoImage?.trim() || "" };
    }
  } catch {}
  if (cert.clubLogoUrl && cert.clubLogoUrl.trim()) return cert;
  const logo = await resolveCertificateClubLogoAsync(cert);
  if (logo) {
    return {
      ...cert,
      clubLogoUrl: logo,
    };
  }
  return cert;
}
