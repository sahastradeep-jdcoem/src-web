import type { AdminCapability } from "./capabilities";
import type { AdminAccessAssignment } from "./roles";

export function normalizeBtId(btId?: string | null): string {
  return (btId || "").trim().toUpperCase();
}

export function adminRouteCapabilities(pathname: string): AdminCapability[] {
  if (pathname === "/admin/mobile") {
    return ["club_registrations", "payments", "events_manage", "engagement_manage", "inquiries_manage"];
  }
  if (pathname.startsWith("/admin/mobile/registrations")) return ["club_registrations", "events_manage"];
  if (pathname.startsWith("/admin/mobile/payments")) return ["payments"];
  if (pathname.startsWith("/admin/mobile/events")) return ["events_manage"];
  if (pathname.startsWith("/admin/mobile/engagement")) return ["engagement_manage"];
  if (pathname.startsWith("/admin/mobile/tickets") || pathname.startsWith("/admin/mobile/inquiries")) return ["inquiries_manage"];
  if (pathname === "/admin" || pathname === "/admin/roles") {
    return ["all"];
  }
  if (pathname.startsWith("/admin/users")) return ["users_manage"];
  if (pathname.startsWith("/admin/gallery")) return ["gallery_manage"];
  if (pathname.startsWith("/admin/payments")) return ["payments"];
  if (pathname.startsWith("/admin/src-updates")) return ["src_operations"];
  if (pathname.startsWith("/admin/clubs")) return ["club_manage"];
  if (pathname.startsWith("/admin/events")) return ["events_manage"];
  if (pathname.startsWith("/admin/listings")) return ["engagement_manage"];
  if (pathname.startsWith("/admin/registrations")) return ["club_registrations", "events_manage"];
  if (pathname.startsWith("/admin/certificates")) return ["certificates_manage", "club_registrations", "events_manage"];
  if (pathname.startsWith("/admin/tickets") || pathname.startsWith("/admin/inquiries")) return ["inquiries_manage"];
  return ["all"];
}

/**
 * Strict Club Ownership Verification
 * Checks whether an event, listing, or registration record belongs to or is co-organized/collaborated by any of the assigned clubs.
 * Supports multiple clubs (clubIds, clubSlugs, clubNames, clubs).
 */
export function isEntityOwnedByClub(
  entity: {
    organizerClubSlug?: string;
    organizer?: string;
    clubId?: string;
    clubSlug?: string;
    clubName?: string;
    id?: string;
    slug?: string;
    name?: string;
    collaboratingClubs?: { id?: string; name?: string; slug?: string }[];
    coOrganizers?: string[];
  } | null | undefined,
  assignedClub?: (Partial<AdminAccessAssignment> & { clubId?: string; clubSlug?: string; clubName?: string }) | null
): boolean {
  if (!entity || !assignedClub) return false;

  const targetSlugs = new Set<string>();
  const targetIds = new Set<string>();
  const targetNames = new Set<string>();

  if (assignedClub.clubSlug) targetSlugs.add(assignedClub.clubSlug.toLowerCase().trim());
  if (assignedClub.clubSlugs && Array.isArray(assignedClub.clubSlugs)) {
    assignedClub.clubSlugs.forEach((s) => s && targetSlugs.add(s.toLowerCase().trim()));
  }

  if (assignedClub.clubId) targetIds.add(assignedClub.clubId.toLowerCase().trim());
  if (assignedClub.clubIds && Array.isArray(assignedClub.clubIds)) {
    assignedClub.clubIds.forEach((i) => i && targetIds.add(i.toLowerCase().trim()));
  }

  if (assignedClub.clubName) targetNames.add(assignedClub.clubName.toLowerCase().trim());
  if (assignedClub.clubNames && Array.isArray(assignedClub.clubNames)) {
    assignedClub.clubNames.forEach((n) => n && targetNames.add(n.toLowerCase().trim()));
  }

  if (assignedClub.clubs && Array.isArray(assignedClub.clubs)) {
    assignedClub.clubs.forEach((c) => {
      if (c.slug) targetSlugs.add(c.slug.toLowerCase().trim());
      if (c.id) targetIds.add(c.id.toLowerCase().trim());
      if (c.name) targetNames.add(c.name.toLowerCase().trim());
    });
  }

  // Also inspect nested CLUB_OWNER assignments if present
  if (Array.isArray(assignedClub.assignments)) {
    assignedClub.assignments.forEach((a) => {
      if (!a || a.active === false) return;
      a.clubSlugs?.forEach((s) => s && targetSlugs.add(s.toLowerCase().trim()));
      a.clubIds?.forEach((i) => i && targetIds.add(i.toLowerCase().trim()));
      a.clubNames?.forEach((n) => n && targetNames.add(n.toLowerCase().trim()));
      a.clubs?.forEach((c) => {
        if (c.slug) targetSlugs.add(c.slug.toLowerCase().trim());
        if (c.id) targetIds.add(c.id.toLowerCase().trim());
        if (c.name) targetNames.add(c.name.toLowerCase().trim());
      });
    });
  }

  if (targetSlugs.size === 0 && targetIds.size === 0 && targetNames.size === 0) return false;

  const matchSingle = (slugVal?: string, idVal?: string, nameVal?: string): boolean => {
    const s = (slugVal || "").toLowerCase().trim();
    const id = (idVal || "").toLowerCase().trim();
    const n = (nameVal || "").toLowerCase().trim();

    if (s) {
      if (targetSlugs.has(s) || targetIds.has(s)) return true;
      const cleanS = s.replace(/^club-/, "").replace(/-club$/, "");
      for (const ts of targetSlugs) {
        const cleanTarget = ts.replace(/^club-/, "").replace(/-club$/, "");
        if (cleanTarget && cleanS && cleanTarget === cleanS) return true;
      }
    }

    if (id) {
      if (targetIds.has(id) || targetSlugs.has(id)) return true;
      const cleanId = id.replace(/^club-/, "").replace(/-club$/, "");
      for (const ti of targetIds) {
        const cleanTarget = ti.replace(/^club-/, "").replace(/-club$/, "");
        if (cleanTarget && cleanId && cleanTarget === cleanId) return true;
      }
    }

    if (n) {
      if (targetNames.has(n) || targetSlugs.has(n)) return true;
      const cleanN = n.replace(/^src\s+/i, "").replace(/\s+club$/i, "").trim();
      for (const tn of targetNames) {
        if (n === `src ${tn}` || tn === `src ${n}`) return true;
        const cleanTarget = tn.replace(/^src\s+/i, "").replace(/\s+club$/i, "").trim();
        if (cleanN && cleanTarget && cleanN === cleanTarget) return true;
      }
      const parts = n.split(/[,&/]|(?:\s+and\s+)|\s+x\s+/i).map((p) => p && p.trim()).filter(Boolean);
      if (parts.length > 1) {
        for (const p of parts) {
          if (targetNames.has(p) || targetSlugs.has(p)) return true;
          const cleanPart = p.replace(/^src\s+/i, "").replace(/\s+club$/i, "").trim();
          for (const tn of targetNames) {
            const cleanTarget = tn.replace(/^src\s+/i, "").replace(/\s+club$/i, "").trim();
            if (cleanPart && cleanTarget && cleanPart === cleanTarget) return true;
          }
        }
      }
    }

    return false;
  };

  const evSlug = (entity.organizerClubSlug || entity.clubSlug || entity.slug || "").toLowerCase().trim();
  const evId = (entity.clubId || entity.id || "").toLowerCase().trim();
  const evOrg = (entity.organizer || entity.clubName || entity.name || "").toLowerCase().trim();

  if (matchSingle(evSlug, evId, evOrg)) return true;

  if (Array.isArray(entity.collaboratingClubs) && entity.collaboratingClubs.length > 0) {
    for (const collab of entity.collaboratingClubs) {
      if (!collab) continue;
      if (matchSingle(collab.slug, collab.id, collab.name)) return true;
    }
  }

  if (Array.isArray(entity.coOrganizers) && entity.coOrganizers.length > 0) {
    for (const co of entity.coOrganizers) {
      if (!co || typeof co !== "string") continue;
      if (matchSingle(co, undefined, co)) return true;
    }
  }

  return false;
}
