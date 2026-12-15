import { safeStorageSet } from "@/lib/safeStorage";
import { markSessionSynced } from "@/lib/dataSyncEngine";

export type PublicCatalogScope = "home" | "events" | "past_events" | "clubs" | "team" | "gallery" | "founding" | "all";

export interface PublicCatalogPayload {
  hero?: any;
  events?: any[];
  tenures?: any[];
  clubs?: any[];
  council?: any[];
  hosting?: any[];
  spokespersons?: any[];
  pillars?: any[];
  gallery?: any[];
  founding?: any[];
}

const clientInFlight = new Map<string, Promise<PublicCatalogPayload>>();
const clientMemoryCache = new Map<string, { data: PublicCatalogPayload; expiresAt: number }>();
const CLIENT_TTL_MS = 300_000;
const LIVE_EVENTS_CLIENT_TTL_MS = 5_000;

function persistCatalogToLocalStorage(data: PublicCatalogPayload, options?: { skipEventsPersist?: boolean }) {
  if (typeof window === "undefined" || !data) return;

  if (data.hero && typeof data.hero === "object") {
    try {
      localStorage.setItem("src_hero_settings", JSON.stringify(data.hero));
      markSessionSynced("hero_settings");
      window.dispatchEvent(new CustomEvent("src_hero_updated", { detail: data.hero }));
    } catch {}
  }

  if (!options?.skipEventsPersist && Array.isArray(data.events)) {
    try {
      safeStorageSet("src_events", data.events);
      markSessionSynced("events");
      window.dispatchEvent(new CustomEvent("src_events_updated", { detail: data.events }));
    } catch {}
  }

  if (Array.isArray(data.tenures) && data.tenures.length > 0) {
    try {
      safeStorageSet("src_council_tenures", data.tenures);
      markSessionSynced("council_tenures");
      window.dispatchEvent(new CustomEvent("src_tenures_updated", { detail: data.tenures }));
    } catch {}
  }

  if (Array.isArray(data.clubs) && data.clubs.length > 0) {
    try {
      safeStorageSet("src_clubs", data.clubs);
      markSessionSynced("clubs");
      window.dispatchEvent(new CustomEvent("src_clubs_updated", { detail: data.clubs }));
    } catch {}
  }

  if (Array.isArray(data.council)) {
    try {
      safeStorageSet("src_council_team", data.council);
      markSessionSynced("council_team");
      window.dispatchEvent(new CustomEvent("src_council_team_updated", { detail: data.council }));
    } catch {}
  }

  if (Array.isArray(data.hosting)) {
    try {
      safeStorageSet("src_hosting_committee", data.hosting);
      markSessionSynced("hosting_committee");
      window.dispatchEvent(new CustomEvent("src_hosting_updated", { detail: data.hosting }));
    } catch {}
  }

  if (Array.isArray(data.spokespersons)) {
    try {
      safeStorageSet("src_spokespersons", data.spokespersons);
      markSessionSynced("spokespersons");
      window.dispatchEvent(new CustomEvent("src_spokespersons_updated", { detail: data.spokespersons }));
    } catch {}
  }

  if (Array.isArray(data.pillars)) {
    try {
      safeStorageSet("src_pillars_of_strength", data.pillars);
      markSessionSynced("pillars_of_strength");
      window.dispatchEvent(new CustomEvent("src_pillars_updated", { detail: data.pillars }));
    } catch {}
  }

  if (Array.isArray(data.gallery)) {
    try {
      safeStorageSet("src_gallery_photos", data.gallery);
      markSessionSynced("gallery_photos");
      window.dispatchEvent(new CustomEvent("src_gallery_updated", { detail: data.gallery }));
    } catch {}
  }

  if (Array.isArray(data.founding)) {
    try {
      safeStorageSet("src_founding_members", data.founding);
      markSessionSynced("founding_members");
      window.dispatchEvent(new CustomEvent("src_founding_members_updated", { detail: data.founding }));
    } catch {}
  }
}

/**
 * Fetches public catalog data from the server-cached `/api/public/catalog` endpoint.
 * Deduplicates concurrent calls from sibling components on the same page (e.g. Hero + Events + Clubs on `/`).
 */
export async function fetchPublicCatalog(
  scope: PublicCatalogScope = "all",
  options?: { tenureId?: string; force?: boolean }
): Promise<PublicCatalogPayload> {
  const tenureId = options?.tenureId?.trim() || "";
  const cacheKey = `${scope}:${tenureId}`;
  const isLiveEventsScope = scope === "events" || scope === "home";
  const now = Date.now();
  if (!options?.force) {
    const cached = clientMemoryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    // If "all" is cached, reuse it for static narrower scopes (never for live events/home or past_events)
    if (scope !== "past_events" && !isLiveEventsScope) {
      const allCached = clientMemoryCache.get("all:");
      if (allCached && allCached.expiresAt > now) {
        return allCached.data;
      }
    }
  }

  if (clientInFlight.has(cacheKey)) {
    return clientInFlight.get(cacheKey)!;
  }

  const promise = (async () => {
    try {
      const qs = new URLSearchParams({ scope });
      if (tenureId) qs.set("tenureId", tenureId);
      const res = await fetch(`/api/public/catalog?${qs.toString()}`, {
        cache: isLiveEventsScope ? "no-store" : "default",
      });
      if (!res.ok) return {};
      const json = (await res.json()) as PublicCatalogPayload;
      const ttl = isLiveEventsScope ? LIVE_EVENTS_CLIENT_TTL_MS : CLIENT_TTL_MS;
      clientMemoryCache.set(cacheKey, { data: json, expiresAt: Date.now() + ttl });
      persistCatalogToLocalStorage(json, { skipEventsPersist: scope === "past_events" });
      return json;
    } catch {
      return {};
    } finally {
      clientInFlight.delete(cacheKey);
    }
  })();

  clientInFlight.set(cacheKey, promise);
  return promise;
}

/**
 * Invalidates the server-side public catalog cache after an admin save.
 * Awaits the POST (with a 2s timeout) so an immediate page refresh sees fresh data.
 */
export async function invalidatePublicCatalogOnServer(scope: "events" | "all" = "all"): Promise<void> {
  if (scope === "events") {
    for (const key of Array.from(clientMemoryCache.keys())) {
      if (key.startsWith("events:") || key.startsWith("home:") || key === "all:") {
        clientMemoryCache.delete(key);
      }
    }
  } else {
    clientMemoryCache.clear();
  }
  if (typeof window === "undefined") return;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 2000) : null;
  try {
    await fetch("/api/public/catalog", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope }),
      signal: controller?.signal,
    });
  } catch {
    // Best-effort invalidation (may abort on offline/timeout)
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
