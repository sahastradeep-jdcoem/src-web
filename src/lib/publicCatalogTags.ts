import { revalidateTag } from "next/cache";

export const PUBLIC_CATALOG_TAG = "public-catalog";
export const PUBLIC_CATALOG_EVENTS_TAG = "public-catalog-events";

/**
 * Invalidates the shared Next.js Data Cache for the public catalog across all
 * serverless instances. Use `scope: "events"` for event/capacity mutations so
 * static scopes (`clubs`, `team`, `gallery`, `past_events`, `founding`) stay warm.
 */
export function invalidatePublicCatalogTags(scope: "events" | "all" = "all"): void {
  try {
    revalidateTag(PUBLIC_CATALOG_EVENTS_TAG);
    if (scope === "all") {
      revalidateTag(PUBLIC_CATALOG_TAG);
    }
  } catch {
    // No-op outside Next.js request/server lifecycle
  }
}
