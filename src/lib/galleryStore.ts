import { GalleryPhoto } from "@/types";
import { mockGalleryPhotos as initialPhotos } from "@/data/gallery";
import { 
  getSiteContentFromFirestore, 
  subscribeToSiteContent,
  cleanUndefined,
  saveSiteContentToFirestore
} from "./firebase/firestore";
import { enqueueCloudWrite, hasPendingWritesFor, reconcileArrayDatasets, isSessionSyncFresh, markSessionSynced } from "./dataSyncEngine";

const GALLERY_STORAGE_KEY = "src_gallery_photos";

export function getStoredGalleryPhotos(): GalleryPhoto[] {
  if (typeof window === "undefined") return initialPhotos;
  try {
    const stored = localStorage.getItem(GALLERY_STORAGE_KEY);
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.warn("Could not read gallery photos from storage", e);
  }
  return initialPhotos;
}

export async function saveStoredGalleryPhotos(photos: GalleryPhoto[]): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const sanitized = cleanUndefined(photos);
    try { localStorage.setItem(GALLERY_STORAGE_KEY, JSON.stringify(sanitized)); } catch {}
    window.dispatchEvent(new CustomEvent("src_gallery_updated", { detail: sanitized }));
    
    let cloudWriteError: any = null;
    try {
      await saveSiteContentToFirestore("gallery_photos", sanitized);
    } catch (err) {
      console.warn("Firestore direct write for gallery photos failed, enqueuing:", err);
      cloudWriteError = err;
    }
    enqueueCloudWrite("gallery_photos", sanitized, `Gallery Photos (${photos.length} Photos)`);

    if (cloudWriteError) {
      throw cloudWriteError;
    }
  } catch (e) {
    console.error("Could not save gallery photos to storage", e);
    throw e;
  }
}

export async function syncGalleryFromFirestore(): Promise<GalleryPhoto[]> {
  try {
    if (isSessionSyncFresh("gallery_photos", 60_000)) {
      const cached = getStoredGalleryPhotos();
      if (cached.length > 0) return cached;
    }
    const remote = await getSiteContentFromFirestore<GalleryPhoto[]>("gallery_photos");
    if (remote !== null && Array.isArray(remote)) {
      markSessionSynced("gallery_photos");
      // Remote Firestore state is strictly authoritative for items & deletions (Directive #9)
      const current = getStoredGalleryPhotos();
      const merged = reconcileArrayDatasets(current, remote);
      if (typeof window !== "undefined") {
        try { localStorage.setItem(GALLERY_STORAGE_KEY, JSON.stringify(merged)); } catch {}
        window.dispatchEvent(new CustomEvent("src_gallery_updated", { detail: merged }));
      }
      return merged;
    }
  } catch (e) {
    console.warn("Could not sync gallery from Firestore", e);
  }
  return getStoredGalleryPhotos();
}

export function subscribeToGallery(callback: (photos: GalleryPhoto[]) => void): () => void {
  return subscribeToSiteContent<GalleryPhoto[]>("gallery_photos", (remote) => {
    if (remote !== null && Array.isArray(remote)) {
      if (hasPendingWritesFor("gallery_photos")) return;
      const current = getStoredGalleryPhotos();
      const merged = reconcileArrayDatasets(current, remote);
      if (typeof window !== "undefined") {
        try { localStorage.setItem(GALLERY_STORAGE_KEY, JSON.stringify(merged)); } catch {}
        window.dispatchEvent(new CustomEvent("src_gallery_updated", { detail: merged }));
      }
      callback(merged);
    }
  });
}

export function resetGalleryToDefaults(): GalleryPhoto[] {
  saveStoredGalleryPhotos(initialPhotos);
  return initialPhotos;
}
