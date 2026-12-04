"use client";

import { 
  saveSiteContentToFirestore, 
  getSiteContentFromFirestore, 
  cleanUndefined,
  saveEventToFirestore,
  getDocumentUpdatedAtMs
} from "./firebase/firestore";

const QUEUE_STORAGE_KEY = "src_pending_cloud_sync_queue";
const BACKUP_HISTORY_KEY = "src_rolling_snapshot_history";
const MAX_HISTORY_SNAPSHOTS = 3;

export interface PendingSyncItem {
  id: string;
  docId: string;
  payload: any;
  timestamp: number;
  retryCount: number;
}

// -------------------------------------------------------------
// 0. BASE64 IMAGE SANITIZER & AUTO-COMPACTOR
// -------------------------------------------------------------
export const BASE64_PREFIX = "data:image/";
export const MAX_SAFE_BASE64_LENGTH = 350000; // ~250 KB max per individual image

/**
 * Downscales a base64 image data-url using HTML5 canvas
 * Ensures circle logos are ~5-8KB so Firestore documents never exceed 100KB total.
 */
export async function compactBase64Image(dataUrl: string, maxDim = 1200, quality = 0.88): Promise<string> {
  if (typeof window === "undefined" || !dataUrl.startsWith("data:image/")) return dataUrl;
  // If image is already moderately sized (< 150KB), preserve its full fidelity on Blaze
  if (dataUrl.length < 150000) return dataUrl;

  try {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(dataUrl), 2000); // 2s safety timeout
      const img = new Image();
      img.onload = () => {
        clearTimeout(timer);
        let w = img.width;
        let h = img.height;
        if (w > h) {
          if (w > maxDim) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          }
        } else {
          if (h > maxDim) {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(dataUrl);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, w, h);
        const compactUrl = canvas.toDataURL("image/webp", quality);
        resolve(compactUrl);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(dataUrl);
      };
      img.src = dataUrl;
    });
  } catch {
    return dataUrl;
  }
}

/**
 * Recursively compacts any oversized base64 images in a club dataset
 */
export async function compactClubDataset<T extends {
  logoImage?: string;
  cardImage?: string;
  headerImage?: string;
  galleryImages?: string[];
  lead?: any;
  coLead?: any;
  coLeads?: any[];
  leaders?: any[];
}>(
  clubs: T[]
): Promise<T[]> {
  if (!Array.isArray(clubs)) return clubs;

  // Memoize avatar compaction by data URL so duplicate references to the same avatar only compress once
  const avatarCache = new Map<string, Promise<string>>();
  const compactAvatar = (avatar?: string): Promise<string> => {
    // Cloud Storage URLs and reasonably sized images bypass compaction entirely
    if (!avatar || !avatar.startsWith("data:image/") || avatar.length <= 250000) {
      return Promise.resolve(avatar || "");
    }
    if (avatarCache.has(avatar)) {
      return avatarCache.get(avatar)!;
    }
    // High-resolution Retina portraits at 800px width with 0.88 quality
    const p = compactBase64Image(avatar, 800, 0.88);
    avatarCache.set(avatar, p);
    return p;
  };

  const processed = await Promise.all(
    clubs.map(async (c) => {
      let logo = c.logoImage;
      let card = c.cardImage;
      let header = c.headerImage;
      let hero = (c as any).heroImage;

      if (logo && logo.startsWith("data:image/") && logo.length > 50000) {
        logo = await compactBase64Image(logo, 800, 0.92);
      }
      if (card && card.startsWith("data:image/") && card.length > 100000) {
        card = await compactBase64Image(card, 1200, 0.88);
      }
      if (header && header.startsWith("data:image/") && header.length > 120000) {
        header = await compactBase64Image(header, 1600, 0.88);
      }
      if (hero && hero.startsWith("data:image/")) {
        if (header && (hero === header || hero.slice(0, 100) === header.slice(0, 100))) {
          hero = ""; // Deduplicate duplicate hero image
        } else if (hero.length > 120000) {
          hero = await compactBase64Image(hero, 1600, 0.88);
        }
      }

      let galleryImages = c.galleryImages;
      if (Array.isArray(galleryImages)) {
        galleryImages = await Promise.all(
          galleryImages.map(async (g) => {
            if (g && g.startsWith("data:image/") && g.length > 150000) {
              return await compactBase64Image(g, 1600, 0.88);
            }
            return g;
          })
        );
      }

      let lead = c.lead;
      if (lead?.avatar) {
        lead = { ...lead, avatar: await compactAvatar(lead.avatar) };
      }

      let coLead = c.coLead;
      if (coLead?.avatar) {
        coLead = { ...coLead, avatar: await compactAvatar(coLead.avatar) };
      }

      let coLeads = c.coLeads;
      if (Array.isArray(coLeads)) {
        coLeads = await Promise.all(
          coLeads.map(async (cl) => {
            if (cl?.avatar) {
              return { ...cl, avatar: await compactAvatar(cl.avatar) };
            }
            return cl;
          })
        );
      }

      let leaders = c.leaders;
      if (Array.isArray(leaders)) {
        leaders = await Promise.all(
          leaders.map(async (l) => {
            if (l?.avatar) {
              return { ...l, avatar: await compactAvatar(l.avatar) };
            }
            return l;
          })
        );
      }

      return {
        ...c,
        logoImage: logo,
        cardImage: card,
        headerImage: header,
        heroImage: hero,
        galleryImages,
        lead,
        coLead,
        coLeads,
        leaders,
      };
    })
  );
  return processed;
}

/**
 * Recursively compacts any oversized base64 images in an event dataset
 */
export async function compactEventDataset<T extends { poster?: string; cardImage?: string; posterImage?: string; headerImage?: string }>(
  events: T[]
): Promise<T[]> {
  if (!Array.isArray(events)) return events;
  const processed = await Promise.all(
    events.map(async (e) => {
      let poster = e.poster;
      let card = e.cardImage;
      let posterImg = e.posterImage;
      let header = e.headerImage;

      // On Blaze, each event has its own dedicated document (1 Event = 1 Document)
      // Remote Cloud Storage CDN URLs pass through untouched with 0 byte overhead.
      if (poster && poster.startsWith("data:image/") && poster.length > 150000) {
        poster = await compactBase64Image(poster, 1440, 0.90);
      }
      if (card && (card === e.poster || card === poster)) {
        card = poster;
      } else if (card && card.startsWith("data:image/") && card.length > 100000) {
        card = await compactBase64Image(card, 1200, 0.88);
      }
      if (posterImg && (posterImg === e.poster || posterImg === e.cardImage || posterImg === poster || posterImg === card)) {
        posterImg = poster || card;
      } else if (posterImg && posterImg.startsWith("data:image/") && posterImg.length > 150000) {
        posterImg = await compactBase64Image(posterImg, 1440, 0.90);
      }
      if (header && (header === e.poster || header === e.cardImage || header === e.posterImage || header === poster)) {
        header = poster || card || posterImg;
      } else if (header && header.startsWith("data:image/") && header.length > 150000) {
        header = await compactBase64Image(header, 1600, 0.88);
      }

      return {
        ...e,
        poster,
        cardImage: card,
        posterImage: posterImg,
        headerImage: header,
      };
    })
  );
  return processed;
}

/**
 * Recursively compacts any oversized base64 avatars in a council/team dataset
 */
export async function compactCouncilDataset<T extends { avatar?: string }>(
  members: T[]
): Promise<T[]> {
  if (!Array.isArray(members)) return members;
  const processed = await Promise.all(
    members.map(async (m) => {
      let av = m.avatar;
      // High-density Retina WebP avatars from UniversalImageUploader are already optimized.
      // Only compact if truly raw / oversized (> 250,000 bytes) down to crisp 640x800 at quality 0.86.
      if (av && av.startsWith("data:image/") && av.length > 250000) {
        av = await compactBase64Image(av, 800, 0.86);
      }
      return {
        ...m,
        avatar: av,
      };
    })
  );
  return processed;
}

/**
 * Recursively compacts any oversized base64 avatars in the institutional pillars dataset
 */
export async function compactPillarsDataset<T extends { avatar?: string }>(
  pillars: T[]
): Promise<T[]> {
  if (!Array.isArray(pillars)) return pillars;
  const processed = await Promise.all(
    pillars.map(async (p) => {
      let av = p.avatar;
      // Only compact if truly raw / oversized (> 250,000 bytes) down to crisp 640x800 at quality 0.86.
      if (av && av.startsWith("data:image/") && av.length > 250000) {
        av = await compactBase64Image(av, 800, 0.86);
      }
      return {
        ...p,
        avatar: av,
      };
    })
  );
  return processed;
}

/**
 * Sanitizes an object while strictly preserving valid user images.
 * Never silently strips or wipes images.
 */
export function stripBase64Images<T>(obj: T): T {
  return obj;
}

const localWriteTimestamps = new Map<string, number>();

/**
 * Record that a local write has been made for a docId.
 */
export function markLocalWrite(docId: string): void {
  if (typeof window === "undefined") return;
  const now = Date.now();
  localWriteTimestamps.set(docId, now);
  try {
    localStorage.setItem(`src_last_write_${docId}`, String(now));
    sessionStorage.setItem(`src_last_write_${docId}`, String(now));
  } catch {}
}

/**
 * Clear local write timestamps for a docId after a successful DELETE operation.
 * This allows the real-time subscription to immediately accept the empty remote state
 * without being blocked by the "recent local write" guard.
 * Called after a successful Firestore delete to prevent resurrection of deleted items.
 */
export function markLocalDelete(docId: string): void {
  if (typeof window === "undefined") return;
  localWriteTimestamps.delete(docId);
  try {
    localStorage.removeItem(`src_last_write_${docId}`);
    sessionStorage.removeItem(`src_last_write_${docId}`);
  } catch {}
}

/**
 * Get the timestamp (in ms) of the most recent local write for a docId.
 */
export function getLastLocalWriteTime(docId: string): number {
  if (typeof window === "undefined") return 0;
  const inMemory = localWriteTimestamps.get(docId) || 0;
  let fromLocal = 0;
  let fromSession = 0;
  try {
    const rawLocal = localStorage.getItem(`src_last_write_${docId}`);
    if (rawLocal) fromLocal = parseInt(rawLocal, 10) || 0;
  } catch {}
  try {
    const rawSession = sessionStorage.getItem(`src_last_write_${docId}`);
    if (rawSession) fromSession = parseInt(rawSession, 10) || 0;
  } catch {}
  return Math.max(inMemory, fromLocal, fromSession);
}

/**
 * Check if a local write was made within the last `withinMs` milliseconds (defaults to 5s).
 */
export function isLocalWriteRecent(docId: string, withinMs = 5000): boolean {
  const last = getLastLocalWriteTime(docId);
  if (!last) return false;
  return Date.now() - last < withinMs;
}

/**
 * Check if there are pending (un-flushed) cloud writes for a given docId.
 * Used by realtime subscribers to skip reconciliation when local data is newer.
 */
export function hasPendingWritesFor(docId: string): boolean {
  if (typeof window === "undefined") return false;
  if (isLocalWriteRecent(docId, 4000)) return true;
  const queue = getPendingQueue();
  return queue.some((item) => item.docId === docId);
}

const sessionSyncTimestamps = new Map<string, number>();

/**
 * Returns true if `docId` was already synced in the current browser session within `ttlMs`
 * and has no pending local writes. Prevents redundant Firestore reads across route transitions.
 */
export function isSessionSyncFresh(docId: string, ttlMs = 60_000): boolean {
  if (typeof window === "undefined") return false;
  if (hasPendingWritesFor(docId)) return false;
  const now = Date.now();
  const memTime = sessionSyncTimestamps.get(docId) || 0;
  if (memTime && now - memTime < ttlMs) return true;
  try {
    const raw = sessionStorage.getItem(`src_sync_ts_${docId}`);
    if (raw) {
      const ts = parseInt(raw, 10) || 0;
      if (ts && now - ts < ttlMs) {
        sessionSyncTimestamps.set(docId, ts);
        return true;
      }
    }
  } catch {}
  return false;
}

/**
 * Records that `docId` was freshly synced from Firestore in this browser session.
 */
export function markSessionSynced(docId: string): void {
  const now = Date.now();
  sessionSyncTimestamps.set(docId, now);
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(`src_sync_ts_${docId}`, String(now));
  } catch {}
}

export interface RollingSnapshot {
  id: string;
  timestamp: string;
  label: string;
  docId: string;
  itemCount: number;
  data: any;
}

// -------------------------------------------------------------
// 1. ROLLING AUDIT & RECOVERY SNAPSHOT RECORDER
// -------------------------------------------------------------
export function recordRollingSnapshot(docId: string, label: string, data: any): void {
  if (typeof window === "undefined") return;
  try {
    const existing: RollingSnapshot[] = JSON.parse(localStorage.getItem(BACKUP_HISTORY_KEY) || "[]");
    const newSnapshot: RollingSnapshot = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      label,
      docId,
      itemCount: Array.isArray(data) ? data.length : 1,
      data: cleanUndefined(data),
    };

    const updated = [newSnapshot, ...existing].slice(0, MAX_HISTORY_SNAPSHOTS);
    try {
      localStorage.setItem(BACKUP_HISTORY_KEY, JSON.stringify(updated));
    } catch (quotaErr) {
      // If quota exceeded, store only the single most recent snapshot
      try {
        localStorage.setItem(BACKUP_HISTORY_KEY, JSON.stringify([newSnapshot]));
      } catch {}
    }
    window.dispatchEvent(new CustomEvent("src_snapshot_history_updated", { detail: updated }));
  } catch (e) {
    console.warn("Snapshot record notice:", e);
  }
}

export function getRollingSnapshots(): RollingSnapshot[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(BACKUP_HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
}

// -------------------------------------------------------------
// 2. WRITE-AHEAD PERSISTENCE QUEUE & AUTOMATIC CLOUD FLUSH
// -------------------------------------------------------------
export function getPendingQueue(): PendingSyncItem[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(QUEUE_STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function savePendingQueue(queue: PendingSyncItem[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    window.dispatchEvent(new CustomEvent("src_pending_queue_updated", { detail: queue }));
  } catch {}
}

export async function enqueueCloudWrite<T>(docId: string, data: T, label = "Data Update"): Promise<boolean> {
  markLocalWrite(docId);
  // Always record rolling backup snapshot first (Zero Data Loss guarantee)
  recordRollingSnapshot(docId, label, data);

  const cleanData = cleanUndefined(data);
  const queue = getPendingQueue();
  const existingIdx = queue.findIndex((item) => item.docId === docId);

  const item: PendingSyncItem = {
    id: `queue-${Date.now()}-${docId}`,
    docId,
    payload: cleanData,
    timestamp: Date.now(),
    retryCount: 0,
  };

  if (existingIdx >= 0) {
    queue[existingIdx] = item;
  } else {
    queue.push(item);
  }
  savePendingQueue(queue);

  // Attempt direct write immediately
  return processQueue();
}

let isProcessingQueue = false;

export async function processQueue(): Promise<boolean> {
  if (isProcessingQueue || typeof window === "undefined") return false;
  isProcessingQueue = true;
  let allSuccess = true;
  const QUEUE_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes — reject stale queue items

  try {
    while (true) {
      const currentQueue = getPendingQueue();
      if (currentQueue.length === 0) break;

      const item = currentQueue[0];

      // GUARD 1: Queue age limit — reject items older than 5 minutes
      // This prevents stale Chrome profiles from flushing outdated data to Firestore.
      if (Date.now() - item.timestamp > QUEUE_MAX_AGE_MS) {
        console.warn(`[SyncEngine] Dropping stale queue item for ${item.docId} (age: ${Math.round((Date.now() - item.timestamp) / 1000)}s)`);
        const latestQueue = getPendingQueue();
        const updatedQueue = latestQueue.filter((q) => q.id !== item.id && q.docId !== item.docId);
        savePendingQueue(updatedQueue);
        continue;
      }

      // Phase 3: event data is top-level /events/{id} only. Drop any queue
      // entries created by the retired site_content event catalog instead of
      // allowing an offline browser to write legacy data back after migration.
      if (item.docId === "events" || item.docId === "site_content_events") {
        const latestQueue = getPendingQueue();
        savePendingQueue(latestQueue.filter((q) => q.id !== item.id && q.docId !== item.docId));
        continue;
      }

      try {
        // GUARD 2: Version check — for non-event site_content docs, verify the
        // Firestore document hasn't been updated AFTER this queue item was created.
        // If it has, the queue item is stale and would overwrite newer data.
        if (!item.docId.startsWith("event_") && !item.docId.startsWith("events/")) {
          const remoteUpdatedAt = await getDocumentUpdatedAtMs(item.docId);
          if (remoteUpdatedAt && remoteUpdatedAt > item.timestamp) {
            console.warn(`[SyncEngine] Dropping stale queue item for ${item.docId}: Firestore doc is newer (remote: ${new Date(remoteUpdatedAt).toISOString()}, queue: ${new Date(item.timestamp).toISOString()})`);
            const latestQueue = getPendingQueue();
            const updatedQueue = latestQueue.filter((q) => q.id !== item.id && q.docId !== item.docId);
            savePendingQueue(updatedQueue);
            continue;
          }
        }

        if (item.docId.startsWith("event_") || item.docId.startsWith("events/")) {
          await saveEventToFirestore(item.payload);
        } else {
          await saveSiteContentToFirestore(item.docId, item.payload);
        }
        // Atomically remove this processed item from the latest queue
        const latestQueue = getPendingQueue();
        const updatedQueue = latestQueue.filter((q) => q.id !== item.id && q.docId !== item.docId);
        savePendingQueue(updatedQueue);
      } catch (err: any) {
        console.warn(`[SyncEngine] Firestore write failed for ${item.docId}, queued for auto-retry`, err);
        allSuccess = false;
        // On error, increment retry count and stop current loop (will auto-retry on reconnect)
        const latestQueue = getPendingQueue();
        const itemIdx = latestQueue.findIndex((q) => q.id === item.id);
        if (itemIdx >= 0) {
          latestQueue[itemIdx].retryCount = (latestQueue[itemIdx].retryCount || 0) + 1;
          const errMsg = err?.message || String(err);
          const isSizeError = errMsg.includes("exceeds maximum allowed size") || errMsg.includes("too large") || errMsg.includes("exceeds the safe threshold");
          if (latestQueue[itemIdx].retryCount >= 3 || isSizeError) {
            console.error(`[SyncEngine] Dropping unrecoverable queue item for ${item.docId} after ${latestQueue[itemIdx].retryCount} attempts:`, errMsg);
            latestQueue.splice(itemIdx, 1);
          }
          savePendingQueue(latestQueue);
        }
        break;
      }
    }
  } finally {
    isProcessingQueue = false;
  }

  return allSuccess;
}

/**
 * Purge all pending sync queue writes and write timestamps for specified docIds.
 * Ensures deleted entities can never be resurrected by an offline queue flush or stale timestamp.
 */
export function purgePendingQueueFor(docIds: string[]): void {
  if (typeof window === "undefined" || !Array.isArray(docIds) || docIds.length === 0) return;
  const targetDocIds = new Set(docIds.map((d) => d.toLowerCase().trim()).filter(Boolean));

  targetDocIds.forEach((id) => {
    localWriteTimestamps.delete(id);
    try {
      localStorage.removeItem(`src_last_write_${id}`);
      sessionStorage.removeItem(`src_last_write_${id}`);
    } catch {}
  });

  try {
    const queue = getPendingQueue();
    const updated = queue.filter((item) => {
      const itemDoc = (item.docId || "").toLowerCase().trim();
      if (targetDocIds.has(itemDoc)) return false;
      for (const t of targetDocIds) {
        if (itemDoc.includes(t)) return false;
      }
      return true;
    });

    // Also clean any retired event-catalog queue items and event payloads.
    updated.forEach((item) => {
      if ((item.docId === "events" || item.docId === "site_content_events") && Array.isArray(item.payload)) {
        item.payload = item.payload.filter((p: any) => {
          const pId = (p?.id || "").toLowerCase().trim();
          const pSlug = (p?.slug || "").toLowerCase().trim();
          return !targetDocIds.has(pId) && !targetDocIds.has(pSlug);
        });
      }
    });

    savePendingQueue(updated);
  } catch {}
}

// -------------------------------------------------------------
// 3. SMART CONFLICT-FREE RECONCILIATION & MERGE ENGINE
// -------------------------------------------------------------
export function reconcileArrayDatasets<T extends { id?: string; slug?: string }>(
  localList: T[],
  remoteList: T[]
): T[] {
  if (!Array.isArray(remoteList)) {
    return Array.isArray(localList) ? localList : [];
  }
  if (remoteList.length === 0) {
    // Cloud-Authoritative Dataset Invariant (Directive #9)
    // Remote Firestore state is strictly authoritative. If remote is empty [],
    // zero items remain and local items must not be resurrected.
    //
    // EXCEPTION: If a local write is actively in-flight (within 15s window),
    // an empty remote snapshot is a transient state (Firestore writes haven't
    // propagated yet), NOT an intentional deletion. Preserve local data.
    if (
      Array.isArray(localList) && localList.length > 0 && (
        isLocalWriteRecent("events", 15000) ||
        isLocalWriteRecent("council_team", 15000) ||
        isLocalWriteRecent("clubs", 15000) ||
        isLocalWriteRecent("council_tenures", 15000) ||
        isLocalWriteRecent("founding_members", 15000) ||
        isLocalWriteRecent("hosting_committee", 15000) ||
        hasPendingWritesFor("events") ||
        hasPendingWritesFor("council_team") ||
        hasPendingWritesFor("clubs") ||
        hasPendingWritesFor("council_tenures") ||
        hasPendingWritesFor("founding_members") ||
        hasPendingWritesFor("hosting_committee")
      )
    ) {
      return localList;
    }
    return [];
  }
  if (!Array.isArray(localList) || localList.length === 0) {
    return remoteList;
  }

  // If the arrays themselves are primitive arrays (e.g. string[], number[]), deduplicate and return
  const isPrimitiveArray =
    (localList.length > 0 && typeof localList[0] !== "object") ||
    (remoteList.length > 0 && typeof remoteList[0] !== "object");

  if (isPrimitiveArray) {
    const chosen = remoteList.length > 0 ? remoteList : localList;
    return Array.from(new Set(chosen.filter((item) => item !== undefined && item !== null && String(item).trim() !== ""))) as T[];
  }

  const isGenericPlaceholder = (text?: string): boolean => {
    if (!text || typeof text !== "string") return true;
    const t = text.trim().toLowerCase();
    if (t.length <= 2) return true;
    return (
      t.includes("placeholder") ||
      t.includes("untitled") ||
      t === "faculty coordinator" ||
      t === "tbd"
    );
  };

  const getCleanBaseId = (id?: string): string => {
    if (!id || typeof id !== "string") return "";
    return id.replace(/^(admin|council-admin|founder|member|club|evt|list|gal|host|spoke|pillar)-/i, "").toLowerCase().trim();
  };

  // Create isolated, deterministic lookup maps for local items
  const idMap = new Map<string, T>();
  const baseIdMap = new Map<string, T>();
  const slugMap = new Map<string, T>();
  const btIdMap = new Map<string, T>();
  const emailMap = new Map<string, T>();

  localList.forEach((item) => {
    if (!item || typeof item !== "object") return;
    if (item.id) {
      const cleanId = item.id.toLowerCase().trim();
      idMap.set(cleanId, item);
      const base = getCleanBaseId(cleanId);
      if (base && !baseIdMap.has(base) && !isGenericPlaceholder(base)) {
        baseIdMap.set(base, item);
      }
    }
    if (item.slug && !isGenericPlaceholder(item.slug)) {
      slugMap.set(item.slug.toLowerCase().trim(), item);
    }
    if ((item as any).btId && typeof (item as any).btId === "string") {
      const b = (item as any).btId.trim().toUpperCase();
      if (b.length > 3 && b !== "000000" && !b.includes("PLACEHOLDER")) {
        btIdMap.set(b, item);
      }
    }
    const email = typeof (item as any).email === "string"
      ? (item as any).email.trim().toLowerCase()
      : "";
    const emailVerified = (item as any).emailVerified !== false && (item as any).isEmailVerified !== false;
    if (emailVerified && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.includes("placeholder")) {
      emailMap.set(email, item);
    }
  });

  const findMatchingLocal = (remoteItem: T): T | undefined => {
    if (!remoteItem || typeof remoteItem !== "object") return undefined;

    // 1. Direct ID match (highest priority, strictly unique)
    if (remoteItem.id) {
      const cleanRemoteId = remoteItem.id.toLowerCase().trim();
      if (idMap.has(cleanRemoteId)) {
        return idMap.get(cleanRemoteId);
      }
      // Base ID match (e.g. member-1788159155799 <-> founder-1788159155799)
      const remoteBase = getCleanBaseId(cleanRemoteId);
      if (remoteBase && baseIdMap.has(remoteBase)) {
        return baseIdMap.get(remoteBase);
      }
    }

    // 2. Slug match (for clubs, events, listings)
    if (remoteItem.slug) {
      const cleanSlug = remoteItem.slug.toLowerCase().trim();
      if (slugMap.has(cleanSlug)) {
        return slugMap.get(cleanSlug);
      }
    }

    // 3. Verified BT ID match (for student council members)
    if ((remoteItem as any).btId && typeof (remoteItem as any).btId === "string") {
      const b = (remoteItem as any).btId.trim().toUpperCase();
      if (btIdMap.has(b)) {
        return btIdMap.get(b);
      }
    }

    // 4. Verified email match. Names are intentionally not a fallback:
    // same-name students must remain separate roster records.
    const email = typeof (remoteItem as any).email === "string"
      ? (remoteItem as any).email.trim().toLowerCase()
      : "";
    const emailVerified = (remoteItem as any).emailVerified !== false && (remoteItem as any).isEmailVerified !== false;
    if (emailVerified && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && emailMap.has(email)) {
      return emailMap.get(email);
    }

    return undefined;
  };

  // Merge remote items with local items
  const merged = remoteList.map((remoteItem) => {
    const localItem = findMatchingLocal(remoteItem);
    if (!localItem) return remoteItem;

    // Remote is the authoritative cloud data source
    const result: any = { ...remoteItem };

    const allKeys = new Set([...Object.keys(localItem as any), ...Object.keys(remoteItem as any)]);
    for (const k of allKeys) {
      const localVal = (localItem as any)[k];
      const remoteVal = (remoteItem as any)[k];

      const isImageField = [
        "logoImage",
        "cardImage",
        "headerImage",
        "heroImage",
        "poster",
        "posterImage",
        "avatar",
        "imageUrl"
      ].includes(k);

      if (isImageField) {
        const isLocalValid = localVal && typeof localVal === "string" && localVal.trim() !== "";
        const isRemoteValid = remoteVal && typeof remoteVal === "string" && remoteVal.trim() !== "";

        if (!isRemoteValid && isLocalValid) {
          // If this is a club item or leader item, remoteVal in site_content/clubs is intentionally stripped
          // to keep the master catalog under 1MB. Local/dedicated documents hold the real avatars and MUST NOT be wiped!
          const isClubContext = (remoteItem as any)?.clubId || (remoteItem as any)?.clubSlug || (localItem as any)?.clubId || (localItem as any)?.clubSlug || (remoteItem as any)?.memberCount !== undefined || (localItem as any)?.memberCount !== undefined;
          if (isClubContext) {
            result[k] = localVal;
            continue;
          }

          // Directive #9: Remote Firestore state is strictly authoritative for deletions.
          // Never resurrect an image deleted by admin from localStorage unless THIS device
          // has an active in-flight or recent local write.
          const hasRecentWrite = (
            isLocalWriteRecent("council_team", 30000) || 
            isLocalWriteRecent("clubs", 30000) || 
            isLocalWriteRecent("events", 30000) ||
            hasPendingWritesFor("council_team") || 
            hasPendingWritesFor("clubs") || 
            hasPendingWritesFor("events")
          );

          if (hasRecentWrite) {
            result[k] = localVal;
          } else {
            result[k] = "";
          }
          continue;
        }

        if (!isLocalValid && isRemoteValid) {
          // Do NOT resurrect stock Unsplash model photos onto real student positions (Directive #4)
          const isRemoteUnsplash = remoteVal.includes("images.unsplash.com");
          if (isRemoteUnsplash && (remoteItem as any)?.name && !isGenericPlaceholder((remoteItem as any).name)) {
            result[k] = "";
          } else {
            result[k] = remoteVal;
          }
          continue;
        }

        if (isLocalValid && isRemoteValid) {
          const isRemoteUnsplash = remoteVal.includes("images.unsplash.com");
          const isLocalCustom = !localVal.includes("images.unsplash.com");

          // If local has a custom user-uploaded image but remote still has stock unsplash placeholder, keep local!
          if (isLocalCustom && isRemoteUnsplash) {
            result[k] = localVal;
            continue;
          }

          if (
            isLocalWriteRecent("clubs", 30000) || 
            isLocalWriteRecent("council_team", 30000) || 
            hasPendingWritesFor("clubs") || 
            hasPendingWritesFor("council_team")
          ) {
            result[k] = localVal;
            continue;
          }

          // Otherwise remote is authoritative
          result[k] = remoteVal;
          continue;
        }

        result[k] = "";
        continue;
      }

      // For leader object fields (lead, coLead)
      if ((k === "lead" || k === "coLead") && ((localVal && typeof localVal === "object") || (remoteVal && typeof remoteVal === "object"))) {
        const localObj = (localVal && typeof localVal === "object") ? localVal : {};
        const remoteObj = (remoteVal && typeof remoteVal === "object") ? remoteVal : {};

        const isLocalPlaceholder = isGenericPlaceholder(localObj.name);
        const isRemotePlaceholder = isGenericPlaceholder(remoteObj.name);

        if (isRemotePlaceholder && isLocalPlaceholder) {
          result[k] = undefined;
          continue;
        }

        let mergedObj: any;
        if (isRemotePlaceholder && !isLocalPlaceholder) {
          // Directive #9: Remote is strictly authoritative for deletions.
          // If remote does NOT have this leader (deleted in remote), only keep localObj if this device has an active in-flight or recent write!
          const hasRecentWrite = isLocalWriteRecent("clubs", 15000) || hasPendingWritesFor("clubs");
          if (hasRecentWrite) {
            mergedObj = { ...remoteObj, ...localObj };
          } else {
            result[k] = undefined;
            continue;
          }
        } else if (isLocalPlaceholder && !isRemotePlaceholder) {
          // If local was cleared/deleted and local write is recent or pending, do not resurrect!
          if (isLocalWriteRecent("clubs", 30000) || hasPendingWritesFor("clubs")) {
            result[k] = undefined;
            continue;
          }
          // Remote has actual student leader, local is a placeholder -> remote takes precedence
          mergedObj = { ...localObj, ...remoteObj };
        } else {
          mergedObj = { ...localObj, ...remoteObj };
        }

        if (!mergedObj || isGenericPlaceholder(mergedObj.name)) {
          result[k] = undefined;
          continue;
        }

        const isLocalAvatarValid = localObj.avatar && typeof localObj.avatar === "string" && localObj.avatar.trim() !== "" && !localObj.avatar.includes("images.unsplash.com");
        const isRemoteAvatarValid = remoteObj.avatar && typeof remoteObj.avatar === "string" && remoteObj.avatar.trim() !== "" && !remoteObj.avatar.includes("images.unsplash.com");

        if (isLocalAvatarValid && !isRemoteAvatarValid) {
          // For clubs, remoteObj.avatar in site_content/clubs is intentionally stripped to keep the master catalog under 1MB.
          // The true avatar lives in the local/dedicated document, so preserve localObj.avatar!
          mergedObj.avatar = localObj.avatar;
        } else if (!isLocalAvatarValid && isRemoteAvatarValid) {
          mergedObj.avatar = remoteObj.avatar;
        } else if (isLocalAvatarValid && isRemoteAvatarValid) {
          const isRemoteUnsplash = remoteObj.avatar.includes("images.unsplash.com");
          const isLocalCustom = !localObj.avatar.includes("images.unsplash.com");
          if (isLocalCustom && isRemoteUnsplash) {
            mergedObj.avatar = localObj.avatar;
          } else if (isLocalWriteRecent("clubs", 30000) || hasPendingWritesFor("clubs")) {
            mergedObj.avatar = localObj.avatar;
          } else {
            mergedObj.avatar = remoteObj.avatar;
          }
        } else if (remoteObj.avatar && remoteObj.avatar.includes("images.unsplash.com") && !isGenericPlaceholder(mergedObj.name)) {
          // Don't inject unsplash mock faces onto real named students
          mergedObj.avatar = localObj.avatar && !localObj.avatar.includes("images.unsplash.com") ? localObj.avatar : "";
        }

        result[k] = mergedObj;
        continue;
      }

      // For nested array fields (e.g. whatToExpect, rules, adminCouncil, schedule, prizes, events):
      if (Array.isArray(localVal) || Array.isArray(remoteVal)) {
        const localArr = Array.isArray(localVal) ? localVal : [];
        const remoteArr = Array.isArray(remoteVal) ? remoteVal : [];

        // 1. Primitive arrays (like string[]: whatToExpect, rules, tags, perks, requirements, etc.)
        const isPrimitiveSubArray =
          (localArr.length > 0 && typeof localArr[0] !== "object") ||
          (remoteArr.length > 0 && typeof remoteArr[0] !== "object");

        if (isPrimitiveSubArray) {
          // Directive #9 & Access Scoping:
          // For authorization arrays (eventAccessBtIds, gateCheckInBtIds), remote Firestore is strictly authoritative.
          // Never resurrect deleted coordinator or gatekeeper IDs from local storage unless THIS device has an active in-flight write.
          if (k === "eventAccessBtIds" || k === "gateCheckInBtIds") {
            const hasRecentWrite = isLocalWriteRecent("events", 15000) || hasPendingWritesFor("events");
            if (remoteArr.length === 0 && !hasRecentWrite) {
              result[k] = [];
            } else {
              result[k] = remoteArr.length > 0 ? Array.from(new Set(remoteArr.filter(Boolean))) : (hasRecentWrite ? Array.from(new Set(localArr.filter(Boolean))) : []);
            }
            continue;
          }

          // Never recurse with reconcileArrayDatasets on primitive string arrays, as it causes unbounded multiplication!
          // Filter non-empty items
          const cleanRemote = remoteArr.filter((item: any) => item !== undefined && item !== null && String(item).trim() !== "");
          const cleanLocal = localArr.filter((item: any) => item !== undefined && item !== null && String(item).trim() !== "");

          // Directive #4 (No Silent Data Stripping):
          // If remote has empty array (e.g. from an incomplete remote snapshot or fallback catalog)
          // but local has rich user-authored items (rules, whatToExpect), DO NOT WIPE LOCAL!
          const chosen = cleanRemote.length > 0 ? cleanRemote : cleanLocal;
          result[k] = Array.from(new Set(chosen));
          continue;
        }

        // 2. Object arrays
        // Dedicated handling for event schedule & prizes (objects without unique ID fields)
        if (k === "schedule" || k === "prizes") {
          const validRemote = remoteArr.filter((item: any) => item && typeof item === "object");
          const validLocal = localArr.filter((item: any) => item && typeof item === "object");
          if (validRemote.length > 0) {
            result[k] = validRemote;
          } else if (validLocal.length > 0) {
            result[k] = validLocal;
          } else {
            result[k] = [];
          }
          continue;
        }

        // For draft tenure sessions (!isCurrent): only preserve local draft array if this device has an active in-flight write
        const isDraftTenure = (remoteItem as any)?.isCurrent === false || (localItem as any)?.isCurrent === false;
        const hasRecentDraftWrite = isDraftTenure && (isLocalWriteRecent("council_tenures", 15000) || hasPendingWritesFor("council_tenures"));
        if (hasRecentDraftWrite && localArr.length > 0) {
          result[k] = localArr;
          continue;
        }

        if (localArr.length > 0 && remoteArr.length === 0) {
          // Directive #9: Remote is authoritative for deletions.
          // Only preserve local sub-array if a very recent local write is in-flight.
          const hasRecentWrite =
            isLocalWriteRecent("clubs", 15000) ||
            isLocalWriteRecent("council_team", 15000) ||
            isLocalWriteRecent("council_tenures", 15000) ||
            hasPendingWritesFor("clubs") ||
            hasPendingWritesFor("council_team") ||
            hasPendingWritesFor("council_tenures");
          result[k] = hasRecentWrite ? localArr : [];
          continue;
        }
        if (remoteArr.length > 0 && localArr.length === 0) {
          result[k] = remoteArr;
          continue;
        }

        const isLeaderOrClubSubArray = k === "leaders" || k === "coLeads" || k === "clubs";
        const hasRecentSubArrayWrites =
          isLocalWriteRecent("clubs", 30000) ||
          isLocalWriteRecent("council_tenures", 30000) ||
          hasPendingWritesFor("clubs") ||
          hasPendingWritesFor("council_tenures");

        if (isLeaderOrClubSubArray && hasRecentSubArrayWrites) {
          // Recent local writes: reconcile per-field values but do NOT append local-only items.
          // Remote is authoritative for which items exist (Directive #9).
          result[k] = reconcileArrayDatasets(localArr, remoteArr);
          continue;
        }

        result[k] = reconcileArrayDatasets(localArr, remoteArr);
        continue;
      }

      // For draft sessions: only preserve local edits if this device has an active in-flight write
      const isDraftSession = (remoteItem as any)?.isCurrent === false || (localItem as any)?.isCurrent === false;
      const hasRecentDraftSessionWrite = isDraftSession && (isLocalWriteRecent("council_tenures", 15000) || hasPendingWritesFor("council_tenures"));
      if (hasRecentDraftSessionWrite && localVal !== undefined && localVal !== null && localVal !== "") {
        result[k] = localVal;
        continue;
      }

      // Safeguard boolean flags against uninitialized/omitted remote downgrades
      if ((k === "hasSchedule" || k === "hasPrizes" || k === "isPaid") && localVal === true && remoteVal === undefined) {
        result[k] = true;
        continue;
      }

      // For standard text/number fields:
      // Remote is authoritative if the field is defined on remote.
      // Directive #4 (No Silent Data Stripping): If remote has empty string "" or undefined,
      // but local has non-empty text (e.g. description, about, organizer, posterImage, headerImage),
      // preserve local data if local write was recent, pending, or remote property was omitted!
      if (remoteVal !== undefined && remoteVal !== null) {
        const isLocalNonEmptyString = typeof localVal === "string" && localVal.trim() !== "";
        const isRemoteEmptyString = typeof remoteVal === "string" && remoteVal.trim() === "";
        if (isLocalNonEmptyString && isRemoteEmptyString) {
          if (isLocalWriteRecent("events", 60000) || hasPendingWritesFor("events") || !(k in (remoteItem as any))) {
            result[k] = localVal;
            continue;
          }
        }
        result[k] = remoteVal;
      } else if (localVal !== undefined && localVal !== null) {
        result[k] = localVal;
      }
    }
    return result as T;
  });

  // IMPORTANT: Do NOT append "local-only" items that aren't in the remote list.
  // Previously this block resurrected deleted items from stale localStorage.
  // Firestore is the single authoritative source of truth for the item set.
  // Items deleted in Firestore must stay deleted on all devices.
  // The per-field merge above already preserves local image uploads and
  // non-empty local values for items that DO exist in both local and remote.

  return merged;
}

// -------------------------------------------------------------
// 4. AUTO-RECOVERY ON NETWORK RECONNECTION
// -------------------------------------------------------------
if (typeof window !== "undefined") {
  // Purge stale queue items on module load to prevent old Chrome profiles
  // from flushing outdated data to Firestore (Root Cause: multi-profile stale queue flush)
  const QUEUE_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes
  try {
    const bootQueue = getPendingQueue();
    if (bootQueue.length > 0) {
      const now = Date.now();
      const freshItems = bootQueue.filter((item) => (now - item.timestamp) < QUEUE_MAX_AGE_MS);
      const staleCount = bootQueue.length - freshItems.length;
      if (staleCount > 0) {
        console.warn(`[SyncEngine] Purged ${staleCount} stale queue item(s) older than ${QUEUE_MAX_AGE_MS / 1000}s on boot.`);
        savePendingQueue(freshItems);
      }
    }
  } catch {}

  window.addEventListener("online", () => {
    console.info("[SyncEngine] Device back online. Flushing pending cloud writes...");
    processQueue();
  });
}
