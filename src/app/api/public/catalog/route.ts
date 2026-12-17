export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { db, collection, doc, getDoc, getDocs, query, where } from "@/lib/firebase/serverDb";
import {
  PUBLIC_CATALOG_TAG,
  PUBLIC_CATALOG_EVENTS_TAG,
  invalidatePublicCatalogTags,
} from "@/lib/publicCatalogTags";

type CatalogScope = "home" | "events" | "past_events" | "clubs" | "team" | "gallery" | "founding" | "all";

const inFlightBuilds = new Map<string, Promise<Record<string, any>>>();

async function readSiteContentDoc<T>(docId: string): Promise<T | null> {
  if (!db) return null;
  try {
    const snap = await getDoc(doc(db, "site_content", docId));
    if (snap.exists() && snap.data()?.payload !== undefined) {
      return snap.data().payload as T;
    }
  } catch {}
  return null;
}

async function fetchPublicEvents(tenureId?: string): Promise<any[]> {
  if (!db) return [];
  try {
    const eventsQuery = tenureId
      ? query(collection(db, "events"), where("tenureId", "==", tenureId))
      : collection(db, "events");
    const [eventsSnapRes, tombRes] = await Promise.allSettled([
      getDocs(eventsQuery),
      getDoc(doc(db, "site_content", "deleted_events_tombstones")),
    ]);

    const tombstones = new Set<string>();
    if (tombRes.status === "fulfilled" && tombRes.value.exists()) {
      const tData = tombRes.value.data();
      if (tData) {
        Object.keys(tData).forEach((k) => {
          if (tData[k] === true) tombstones.add(k.toLowerCase().trim());
        });
      }
    }

    if (eventsSnapRes.status !== "fulfilled") return [];
    const list: any[] = [];
    eventsSnapRes.value.docs.forEach((d) => {
      const docIdLower = d.id.toLowerCase().trim();
      if (tombstones.has(docIdLower)) return;
      const data = d.data();
      const name = typeof data?.name === "string" ? data.name.trim() : "";
      if (!name) return;
      const idKey = String(data.id || d.id).toLowerCase().trim();
      const slugKey = String(data.slug || "").toLowerCase().trim();
      if (tombstones.has(idKey) || (slugKey && tombstones.has(slugKey))) return;
      // Strict Draft Isolation (Directive #6)
      if (data.isLive === false || data.status === "draft") return;
      list.push({ id: d.id, ...data, name });
    });
    return list;
  } catch {
    return [];
  }
}

async function fetchPublicTenures(): Promise<any[]> {
  const raw = await readSiteContentDoc<any[]>("council_tenures");
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (t) =>
      t &&
      t.id !== "tenure-2024-25" &&
      !String(t.label || "").includes("2024") &&
      t.status !== "draft" &&
      t.isLive !== false
  );
}

async function fetchPublicClubs(includeLeaders = true): Promise<any[]> {
  const raw = await readSiteContentDoc<any[]>("clubs");
  if (!Array.isArray(raw) || raw.length === 0) return [];
  if (!includeLeaders) return raw;
  const leaderDocs = await Promise.allSettled(
    raw.map(async (c) => {
      const slug = c?.slug || c?.id;
      if (!slug) return null;
      return await readSiteContentDoc<any>(`club_leaders_${slug}`);
    })
  );
  return raw.map((club, idx) => {
    const res = leaderDocs[idx];
    const docData = res.status === "fulfilled" ? res.value : null;
    if (!docData) return club;
    return {
      ...club,
      ...(docData.head ? { head: docData.head } : {}),
      ...(docData.coHead ? { coHead: docData.coHead } : {}),
      ...(Array.isArray(docData.leaders) ? { leaders: docData.leaders } : {}),
    };
  });
}

async function buildScopePayload(scope: CatalogScope, tenureId?: string): Promise<Record<string, any>> {
  const out: Record<string, any> = {};

  if (scope === "home") {
    const tenures = await fetchPublicTenures();
    const currentTenure = tenures.find((t) => t.isCurrent) || tenures.find((t) => t.status === "active") || tenures[0];
    const [hero, events, clubs] = await Promise.all([
      readSiteContentDoc("hero_settings"),
      fetchPublicEvents(currentTenure?.id),
      fetchPublicClubs(false),
    ]);
    if (hero) out.hero = hero;
    out.events = events;
    out.tenures = tenures;
    out.clubs = clubs;
    return out;
  }

  if (scope === "events") {
    const tenures = await fetchPublicTenures();
    const currentTenure = tenures.find((t) => t.isCurrent) || tenures.find((t) => t.status === "active") || tenures[0];
    const events = await fetchPublicEvents(currentTenure?.id);
    out.events = events;
    out.tenures = tenures;
    return out;
  }

  if (scope === "past_events") {
    const tenures = await fetchPublicTenures();
    out.tenures = tenures;
    if (tenureId) {
      out.events = await fetchPublicEvents(tenureId);
    } else {
      out.events = [];
    }
    return out;
  }

  if (scope === "clubs") {
    const tenures = await fetchPublicTenures();
    const currentTenure = tenures.find((t) => t.isCurrent) || tenures.find((t) => t.status === "active") || tenures[0];
    const [clubs, hosting, events] = await Promise.all([
      fetchPublicClubs(),
      readSiteContentDoc<any[]>("hosting_committee"),
      fetchPublicEvents(currentTenure?.id),
    ]);
    out.clubs = clubs;
    out.tenures = tenures;
    if (Array.isArray(hosting)) out.hosting = hosting;
    out.events = events;
    return out;
  }

  if (scope === "team") {
    const [council, hosting, spokespersons, pillars, clubs, tenures] = await Promise.all([
      readSiteContentDoc<any[]>("council_team"),
      readSiteContentDoc<any[]>("hosting_committee"),
      readSiteContentDoc<any[]>("spokespersons"),
      readSiteContentDoc<any[]>("pillars_of_strength"),
      fetchPublicClubs(),
      fetchPublicTenures(),
    ]);
    if (Array.isArray(council)) out.council = council;
    if (Array.isArray(hosting)) out.hosting = hosting;
    if (Array.isArray(spokespersons)) out.spokespersons = spokespersons;
    if (Array.isArray(pillars)) out.pillars = pillars;
    out.clubs = clubs;
    out.tenures = tenures;
    return out;
  }

  if (scope === "gallery") {
    const gallery = await readSiteContentDoc<any[]>("gallery_photos");
    if (Array.isArray(gallery)) out.gallery = gallery;
    return out;
  }

  if (scope === "founding") {
    const founding = await readSiteContentDoc<any[]>("founding_members");
    if (Array.isArray(founding)) out.founding = founding;
    return out;
  }

  // "all"
  const [hero, events, tenures, clubs, council, hosting, spokespersons, pillars] = await Promise.all([
    readSiteContentDoc("hero_settings"),
    fetchPublicEvents(),
    fetchPublicTenures(),
    fetchPublicClubs(),
    readSiteContentDoc<any[]>("council_team"),
    readSiteContentDoc<any[]>("hosting_committee"),
    readSiteContentDoc<any[]>("spokespersons"),
    readSiteContentDoc<any[]>("pillars_of_strength"),
  ]);
  if (hero) out.hero = hero;
  out.events = events;
  out.tenures = tenures;
  out.clubs = clubs;
  if (Array.isArray(council)) out.council = council;
  if (Array.isArray(hosting)) out.hosting = hosting;
  if (Array.isArray(spokespersons)) out.spokespersons = spokespersons;
  if (Array.isArray(pillars)) out.pillars = pillars;
  return out;
}

const getCachedLiveEventsScope = unstable_cache(
  async (scope: "home" | "events") => buildScopePayload(scope),
  ["public-catalog-events-v2"],
  { revalidate: 900, tags: [PUBLIC_CATALOG_TAG, PUBLIC_CATALOG_EVENTS_TAG] }
);

const getCachedStaticScope = unstable_cache(
  async (scope: CatalogScope, tenureId?: string) => buildScopePayload(scope, tenureId),
  ["public-catalog-v2"],
  { revalidate: 300, tags: [PUBLIC_CATALOG_TAG] }
);

export async function GET(req: NextRequest) {
  try {
    const scopeParam = (req.nextUrl.searchParams.get("scope") || "all").toLowerCase();
    const tenureIdParam = (req.nextUrl.searchParams.get("tenureId") || "").trim() || undefined;
    const scope: CatalogScope =
      scopeParam === "home" ||
      scopeParam === "events" ||
      scopeParam === "past_events" ||
      scopeParam === "clubs" ||
      scopeParam === "team" ||
      scopeParam === "gallery" ||
      scopeParam === "founding"
        ? scopeParam
        : "all";

    const isLiveEventsScope = scope === "events" || scope === "home";
    const cacheKey = `${scope}:${tenureIdParam || ""}`;

    let pending = inFlightBuilds.get(cacheKey);
    if (!pending) {
      pending = (
        isLiveEventsScope
          ? getCachedLiveEventsScope(scope)
          : getCachedStaticScope(scope, tenureIdParam)
      ).finally(() => {
        inFlightBuilds.delete(cacheKey);
      });
      inFlightBuilds.set(cacheKey, pending);
    }

    const data = await pending;

    return NextResponse.json(data, {
      headers: {
        "Cache-Control": isLiveEventsScope
          ? "no-store"
          : "public, s-maxage=300, stale-while-revalidate=3600",
      },
    });
  } catch (err) {
    console.warn("[/api/public/catalog] Error:", err);
    return NextResponse.json({}, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  let scope: "events" | "all" = "all";
  try {
    const body = await req.json();
    if (body?.scope === "events") {
      scope = "events";
    }
  } catch {
    // Empty or non-JSON body defaults to "all"
  }
  invalidatePublicCatalogTags(scope);
  return NextResponse.json({ ok: true, invalidated: scope });
}
