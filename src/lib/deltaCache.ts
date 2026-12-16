/**
 * IndexedDB-backed Delta Sync Cache for SRC JDCOEM Admin Consoles.
 * Stores per-scope document maps + confirmed server cursor (`lastSyncedMillis`)
 * without touching the 5MB localStorage quota.
 */

export interface DeltaBucket<T = Record<string, any>> {
  docsMap: Record<string, T>;
  lastSyncedMillis: number | null;
  keysHash?: string;
  savedAt: number;
}

const DB_NAME = "src_delta_sync_db";
const DB_VERSION = 1;
const STORE_NAME = "buckets";
const STALE_RESET_MS = 13 * 24 * 60 * 60 * 1000; // 13 days (< 14-day purgeAt TTL)
export const DELTA_OVERLAP_MS = 5_000; // 5-second safety overlap window

const memoryFallback = new Map<string, DeltaBucket<any>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDeltaDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export function extractTimestampMillis(val: any): number | null {
  if (!val) return null;
  if (typeof val === "number" && Number.isFinite(val) && val > 0) return val;
  if (typeof val?.toMillis === "function") {
    const ms = val.toMillis();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof val?.seconds === "number") {
    const ms = val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1_000_000);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof val === "string") {
    const ms = Date.parse(val);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  return null;
}

function sanitizeForIndexedDb<T>(doc: T): T {
  if (!doc || typeof doc !== "object") return doc;
  const copy: Record<string, any> = {};
  for (const [k, v] of Object.entries(doc as Record<string, any>)) {
    if (v === undefined || typeof v === "function") continue;
    if (v && typeof v === "object" && typeof (v as any).toMillis === "function") {
      copy[k] = (v as any).toMillis();
    } else {
      copy[k] = v;
    }
  }
  return copy as T;
}

export async function getDeltaBucket<T = Record<string, any>>(
  bucketKey: string,
  expectedKeysHash?: string
): Promise<DeltaBucket<T>> {
  const empty: DeltaBucket<T> = { docsMap: {}, lastSyncedMillis: null, keysHash: expectedKeysHash, savedAt: 0 };

  const validate = (raw: DeltaBucket<T> | undefined | null): DeltaBucket<T> => {
    if (!raw || typeof raw !== "object" || !raw.docsMap) return empty;
    if (expectedKeysHash && raw.keysHash && raw.keysHash !== expectedKeysHash) {
      return empty;
    }
    if (raw.lastSyncedMillis && Date.now() - raw.lastSyncedMillis > STALE_RESET_MS) {
      return empty;
    }
    return raw;
  };

  const idb = await openDeltaDb();
  if (!idb) {
    return validate(memoryFallback.get(bucketKey));
  }

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(bucketKey);
      req.onsuccess = () => resolve(validate(req.result as DeltaBucket<T>));
      req.onerror = () => resolve(validate(memoryFallback.get(bucketKey)));
    } catch {
      resolve(validate(memoryFallback.get(bucketKey)));
    }
  });
}

async function putDeltaBucket<T>(bucketKey: string, bucket: DeltaBucket<T>): Promise<void> {
  memoryFallback.set(bucketKey, bucket);
  const idb = await openDeltaDb();
  if (!idb) return;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(bucket, bucketKey);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearDeltaBucket(bucketKey: string): Promise<void> {
  memoryFallback.delete(bucketKey);
  const idb = await openDeltaDb();
  if (!idb) return;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(bucketKey);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

const bucketLocks = new Map<string, Promise<unknown>>();

function withBucketLock<R>(bucketKey: string, fn: () => Promise<R>): Promise<R> {
  const prev = bucketLocks.get(bucketKey) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(
    () => {
      if (bucketLocks.get(bucketKey) === cleanup) bucketLocks.delete(bucketKey);
    },
    () => {
      if (bucketLocks.get(bucketKey) === cleanup) bucketLocks.delete(bucketKey);
    }
  );
  bucketLocks.set(bucketKey, cleanup);
  return next;
}

export async function mergeDeltaDocs<T extends Record<string, any>>(
  bucketKey: string,
  incomingDocs: T[],
  options: {
    isConfirmedServer: boolean;
    isFullSeed?: boolean;
    keysHash?: string;
    currentDocsMap?: Record<string, T>;
    currentLastSyncedMillis?: number | null;
  }
): Promise<{ docs: T[]; docsMap: Record<string, T>; lastSyncedMillis: number | null }> {
  return withBucketLock(bucketKey, async () => {
    const existing = await getDeltaBucket<T>(bucketKey, options.keysHash);
    const hasExistingCache = existing.savedAt > 0 || Object.keys(existing.docsMap).length > 0;
    const baseMap = hasExistingCache ? existing.docsMap : (options.currentDocsMap || existing.docsMap);
    let maxMillis = hasExistingCache
      ? existing.lastSyncedMillis
      : (options.currentLastSyncedMillis ?? existing.lastSyncedMillis ?? null);

    // Protect seeded cache from being wiped by an unconfirmed/offline empty snapshot
    const shouldReplaceAll = Boolean(
      options.isFullSeed && (incomingDocs.length > 0 || options.isConfirmedServer)
    );
    const nextMap: Record<string, T> = shouldReplaceAll ? {} : { ...baseMap };

    for (const rawDoc of incomingDocs) {
      const id = String(rawDoc?.id || "").trim();
      if (!id) continue;

      if (rawDoc.isDeleted === true) {
        delete nextMap[id];
      } else {
        nextMap[id] = sanitizeForIndexedDb(rawDoc);
      }

      if (options.isConfirmedServer) {
        const docMs = extractTimestampMillis(rawDoc.deltaServerAt);
        if (docMs !== null && (maxMillis === null || docMs > maxMillis)) {
          maxMillis = docMs;
        }
      }
    }

    // Never anchor a delta cursor on an empty bucket — an empty cache must always do a full scoped seed
    if (Object.keys(nextMap).length === 0) {
      maxMillis = null;
    } else if (options.isConfirmedServer && options.isFullSeed && maxMillis === null) {
      maxMillis = Date.now();
    }

    const nextBucket: DeltaBucket<T> = {
      docsMap: nextMap,
      lastSyncedMillis: maxMillis,
      keysHash: options.keysHash,
      savedAt: Date.now(),
    };

    // Await IndexedDB persistence so immediate page refreshes never read a stale bucket
    await putDeltaBucket(bucketKey, nextBucket);

    const activeDocs = Object.values(nextMap).filter((d: any) => d && d.isDeleted !== true) as T[];
    return { docs: activeDocs, docsMap: nextMap, lastSyncedMillis: maxMillis };
  });
}

/**
 * Prunes any stale cached documents that were hard-deleted on the server,
 * called only after all queries of a multi-query initial (!useDelta) seed complete.
 */
export async function reconcileFullSeedBucket<T extends Record<string, any>>(
  bucketKey: string,
  seenIds: Set<string>,
  keysHash?: string
): Promise<{ docs: T[]; docsMap: Record<string, T>; lastSyncedMillis: number | null }> {
  return withBucketLock(bucketKey, async () => {
    const existing = await getDeltaBucket<T>(bucketKey, keysHash);
    const nextMap: Record<string, T> = {};
    for (const [id, docItem] of Object.entries(existing.docsMap)) {
      if (seenIds.has(id) && (docItem as any)?.isDeleted !== true) {
        nextMap[id] = docItem;
      }
    }
    const maxMillis = Object.keys(nextMap).length === 0 ? null : existing.lastSyncedMillis;
    await putDeltaBucket(bucketKey, {
      docsMap: nextMap,
      lastSyncedMillis: maxMillis,
      keysHash: keysHash ?? existing.keysHash,
      savedAt: Date.now(),
    });
    const activeDocs = Object.values(nextMap) as T[];
    return { docs: activeDocs, docsMap: nextMap, lastSyncedMillis: maxMillis };
  });
}

/**
 * Immediately upserts or removes a confirmed cloud-written document in an existing
 * IndexedDB delta bucket so refreshes never flash stale IndexedDB data.
 */
export async function upsertDocInDeltaBucket<T extends Record<string, any>>(
  bucketKey: string,
  docItem: T,
  options?: { remove?: boolean }
): Promise<void> {
  const id = String(docItem?.id || "").trim();
  if (!id) return;
  await withBucketLock(bucketKey, async () => {
    try {
      const existing = await getDeltaBucket<T>(bucketKey);
      const nextMap: Record<string, T> = { ...existing.docsMap };
      if (options?.remove || docItem?.isDeleted === true) {
        delete nextMap[id];
      } else {
        nextMap[id] = sanitizeForIndexedDb(docItem);
      }
      await putDeltaBucket(bucketKey, {
        docsMap: nextMap,
        lastSyncedMillis: Object.keys(nextMap).length === 0 ? null : existing.lastSyncedMillis,
        keysHash: existing.keysHash,
        savedAt: Date.now(),
      });
    } catch {
      // Best-effort cache update
    }
  });
}
