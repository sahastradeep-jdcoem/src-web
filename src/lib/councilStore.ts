import { TeamMember, ClubItem, ClubLeader, ClubMember, InstitutionalPillar } from "@/types";
import { 
  adminCouncilMembers as initialAdminCouncil, 
  hostingCommitteeMembers as initialHosting, 
  spokespersonMembers as initialSpokespersons,
  foundingMembers as initialFoundingMembers,
  institutionalPillars as initialPillars
} from "@/data/team";
import { mockClubs as initialClubs, HOSTING_COMMITTEE_CLUB } from "@/data/clubs";
import { 
  getSiteContentFromFirestore, 
  saveSiteContentToFirestore,
  subscribeToSiteContent,
  cleanUndefined
} from "./firebase/firestore";
import { 
  enqueueCloudWrite, 
  reconcileArrayDatasets, 
  hasPendingWritesFor, 
  compactClubDataset, 
  compactCouncilDataset, 
  compactPillarsDataset,
  markLocalWrite,
  getLastLocalWriteTime,
  isLocalWriteRecent,
  isSessionSyncFresh,
  markSessionSynced
} from "./dataSyncEngine";
import { formatLinkedinUrl } from "@/lib/utils";

export function isCharteredClub(club?: Partial<ClubItem> | null): boolean {
  if (!club) return false;
  return !club.isCommittee && club.slug !== "hosting-committee" && club.id !== "club-hosting-committee";
}

export function withHostingCommitteeClub(clubs: ClubItem[]): ClubItem[] {
  if (!Array.isArray(clubs)) return [HOSTING_COMMITTEE_CLUB];
  const exists = clubs.some(
    (c) => c?.isCommittee || c?.slug === "hosting-committee" || c?.id === "club-hosting-committee"
  );
  return exists ? clubs : [...clubs, HOSTING_COMMITTEE_CLUB];
}

export function mapHostingMembersToClubLeaders(members: TeamMember[]): ClubLeader[] {
  if (!Array.isArray(members)) return [];
  return members
    .filter((m) => m && m.name && !isPlaceholderLeaderName(m.name))
    .map((m, i) => ({
      id: m.id || `hosting-member-${i}`,
      name: m.name,
      role: m.role || m.designation || "Spokesperson",
      roleType: "lead" as const,
      department: m.department || "JDCOEM Nagpur",
      year: m.year || "",
      avatar: m.avatar || "",
      btId: m.btId,
      bio: m.bio,
      email: m.email,
      linkedin: m.linkedin ? formatLinkedinUrl(m.linkedin) : "",
      clubId: HOSTING_COMMITTEE_CLUB.id,
      clubSlug: HOSTING_COMMITTEE_CLUB.slug,
      clubName: HOSTING_COMMITTEE_CLUB.name,
    }));
}

export function isPlaceholderLeaderName(name?: string): boolean {
  if (!name || typeof name !== "string") return true;
  const n = name.trim().toLowerCase();
  if (n.length === 0) return true;
  return (
    n.includes("placeholder") ||
    n === "tba" ||
    n === "tbd" ||
    n === "club head" ||
    n === "club co-head" ||
    n === "name" ||
    n === "name placeholder"
  );
}

export interface ClubLeadersDocument {
  clubId: string;
  clubSlug: string;
  clubName: string;
  lead?: ClubLeader;
  coLead?: ClubLeader;
  coLeads?: ClubLeader[];
  leaders?: ClubLeader[];
  members?: ClubMember[];
  updatedAt?: number;
}

/**
 * Normalizes club slug / ID into the dedicated Firestore document ID.
 * Each of the 12 clubs gets its own 1MB document (e.g. `club_leaders_coding`, `club_leaders_robotics`).
 */
export function getClubLeadersDocId(slugOrId: string): string {
  let clean = (slugOrId || "").toLowerCase().trim();
  clean = clean.replace(/^club-/, "");
  return `club_leaders_${clean}`;
}

/**
 * Directly persists a club's Head, Co-Head, and Leaders into its dedicated 1MB Firestore document.
 * 12 Clubs = 12 Isolated Documents, providing massive headroom for high-res Retina portraits.
 */
export async function saveClubLeadersDocument(
  slugOrId: string,
  payload: Partial<ClubLeadersDocument>
): Promise<void> {
  const docId = getClubLeadersDocId(slugOrId);

  // Normalization: Ensure leaders array holds canonical avatars, avoiding duplicate base64 in lead/coLead
  const rawLeaders = Array.isArray(payload.leaders) ? [...payload.leaders] : [];
  const leaderAvatars = new Set<string>();
  rawLeaders.forEach((l) => {
    if (l?.avatar && typeof l.avatar === "string") {
      leaderAvatars.add(l.avatar.slice(0, 100));
    }
  });

  // Directive #9: Remote Firestore & dedicated documents must never hold zombie lead/coLead when leaders is empty!
  const hasLeaders = rawLeaders.length > 0;

  const normalizedLead = hasLeaders && payload.lead && payload.lead.name && !isPlaceholderLeaderName(payload.lead.name)
    ? {
        ...payload.lead,
        avatar:
          payload.lead.avatar && leaderAvatars.has(payload.lead.avatar.slice(0, 100))
            ? ""
            : payload.lead.avatar || "",
      }
    : null;

  const normalizedCoLead = hasLeaders && payload.coLead && payload.coLead.name && !isPlaceholderLeaderName(payload.coLead.name)
    ? {
        ...payload.coLead,
        avatar:
          payload.coLead.avatar && leaderAvatars.has(payload.coLead.avatar.slice(0, 100))
            ? ""
            : payload.coLead.avatar || "",
      }
    : null;

  const rawMembers = Array.isArray(payload.members) ? payload.members : [];

  const sanitized = cleanUndefined({
    ...payload,
    lead: normalizedLead,
    coLead: normalizedCoLead,
    coLeads: hasLeaders && Array.isArray(payload.coLeads) ? payload.coLeads : [],
    leaders: rawLeaders,
    members: rawMembers,
    updatedAt: Date.now(),
  });
  markLocalWrite(docId);

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(`src_${docId}`, JSON.stringify(sanitized));
    } catch {}
  }
  try {
    await saveSiteContentToFirestore(docId, sanitized);
  } catch (err) {
    console.warn(`Firestore direct write for club leaders [${docId}] failed, enqueuing:`, err);
  }
  enqueueCloudWrite(docId, sanitized, `Club Leaders (${payload.clubName || slugOrId})`);
}

/**
 * Fetches the dedicated 1MB leaders document for a specific club from Firestore.
 */
export async function getClubLeadersDocument(slugOrId: string): Promise<ClubLeadersDocument | null> {
  const docId = getClubLeadersDocId(slugOrId);

  try {
    const remote = await getSiteContentFromFirestore<ClubLeadersDocument>(docId);
    if (remote !== null && typeof remote === "object") {
      return remote;
    }
  } catch (err) {
    console.warn(`Could not fetch [${docId}] from Firestore:`, err);
  }
  if (typeof window !== "undefined") {
    try {
      const cached = localStorage.getItem(`src_${docId}`);
      if (cached) return JSON.parse(cached);
    } catch {}
  }
  return null;
}

export function getClubLeaders(club: ClubItem): ClubLeader[] {
  if (!club) return [];

  // Helper to filter out stock Unsplash photos from named humans
  const sanitizeAvatar = (av?: string): string => {
    if (!av || typeof av !== "string") return "";
    if (av.includes("images.unsplash.com")) return "";
    return av;
  };

  if (Array.isArray(club.leaders) && club.leaders.length > 0) {
    const validLeaders = club.leaders
      .filter((l) => l && l.name && !isPlaceholderLeaderName(l.name))
      .map((l, i) => {
        const isCoLead = l.roleType === "coLead" || (l.role && l.role.toLowerCase().includes("co-head"));
        const fallbackAvatar = isCoLead ? (club.coLead?.avatar || "") : (club.lead?.avatar || "");
        const rawAvatar = l.avatar !== undefined ? l.avatar : (fallbackAvatar || "");
        const roleType = l.roleType || (isCoLead ? "coLead" : "lead");
        const defaultId = `${club.id || club.slug}-${roleType === "coLead" ? "colead" : "lead"}-${i}`;
        return {
          ...l,
          id: l.id || defaultId,
          roleType,
          avatar: sanitizeAvatar(rawAvatar),
          linkedin: l.linkedin ? formatLinkedinUrl(l.linkedin) : "",
        };
      });
    if (validLeaders.length > 0) {
      return validLeaders;
    }
  }

  const list: ClubLeader[] = [];
  if (club.lead && club.lead.name && !isPlaceholderLeaderName(club.lead.name)) {
    list.push({
      ...club.lead,
      id: club.lead.id || `${club.id || club.slug}-lead-0`,
      roleType: "lead",
      avatar: sanitizeAvatar(club.lead.avatar),
      linkedin: club.lead.linkedin ? formatLinkedinUrl(club.lead.linkedin) : "",
    });
  }

  if (Array.isArray(club.coLeads) && club.coLeads.length > 0) {
    club.coLeads.forEach((cl, i) => {
      if (cl && cl.name && !isPlaceholderLeaderName(cl.name)) {
        list.push({
          ...cl,
          id: cl.id || `${club.id || club.slug}-colead-${i}`,
          roleType: "coLead",
          avatar: sanitizeAvatar(cl.avatar || club.coLead?.avatar),
          linkedin: cl.linkedin || club.coLead?.linkedin ? formatLinkedinUrl(cl.linkedin || club.coLead?.linkedin) : "",
        });
      }
    });
  } else if (club.coLead && club.coLead.name && !isPlaceholderLeaderName(club.coLead.name)) {
    list.push({
      ...club.coLead,
      id: club.coLead.id || `${club.id || club.slug}-colead-0`,
      roleType: "coLead",
      avatar: sanitizeAvatar(club.coLead.avatar),
      linkedin: club.coLead.linkedin ? formatLinkedinUrl(club.coLead.linkedin) : "",
    });
  }

  return list;
}

/**
 * Hydrates avatars from the canonical `leaders` array into `lead`, `coLead`, and `coLeads`.
 * Also ensures any Unsplash stock photos are cleanly stripped from named students.
 * Guarantees a single source of truth (`leaders`) with seamless backward compatibility.
 */
export function hydrateClubAvatars(clubs: ClubItem[]): ClubItem[] {
  if (!Array.isArray(clubs)) return [];

  const sanitizeAvatar = (av?: string): string => {
    if (!av || typeof av !== "string") return "";
    if (av.includes("images.unsplash.com")) return "";
    return av;
  };

  // Cross-club avatar catalog keyed only by stable identity fields. Names are
  // intentionally excluded: two students can share a name, while an ID/BT ID
  // or verified email is an explicit identity assertion.
  const knownAvatars = new Map<string, string>();
  for (const c of clubs) {
    const allPersons = [
      ...(Array.isArray(c?.leaders) ? c.leaders : []),
      c?.lead,
      c?.coLead,
      ...(Array.isArray(c?.coLeads) ? c.coLeads : []),
    ];
    for (const p of allPersons) {
      if (!p) continue;
      const av = sanitizeAvatar(p.avatar);
      if (av) {
        getRosterIdentityKeys(p).forEach((identityKey) => {
          if (!knownAvatars.has(identityKey)) knownAvatars.set(identityKey, av);
        });
      }
    }
  }

  return clubs.map((c) => {
    const rawLeaders = Array.isArray(c.leaders) ? [...c.leaders] : [];
    // Filter out any dummy / placeholder leaders
    const leaders = rawLeaders.filter((l) => l && l.name && !isPlaceholderLeaderName(l.name));

    const resolveAvatar = (person?: any): string => {
      if (!person) return "";
      if (person.avatar === "") return ""; // Explicitly deleted avatar must stay deleted
      const direct = sanitizeAvatar(person.avatar);
      if (direct) return direct;
      if (person.avatar !== undefined) return "";
      for (const identityKey of getRosterIdentityKeys(person)) {
        if (knownAvatars.has(identityKey)) return knownAvatars.get(identityKey)!;
      }
      return "";
    };

    // Directive #9: Remote & local empty leaders array is authoritative.
    // If leaders is an explicit empty array or all leaders were deleted, do NOT resurrect lead/coLead!
    const hasExplicitEmptyLeaders = Array.isArray(c.leaders) && c.leaders.length === 0;

    // Find primary lead & coLead avatars from leaders
    const leadLeader = hasExplicitEmptyLeaders
      ? undefined
      : leaders.find(
          (l) => (l.roleType === "lead" || (l.role && !l.role.toLowerCase().includes("co-head"))) && resolveAvatar(l)
        ) || leaders.find((l) => (l.roleType === "lead" || (l.role && !l.role.toLowerCase().includes("co-head")))) || leaders[0];

    const coLeadLeader = hasExplicitEmptyLeaders
      ? undefined
      : leaders.find(
          (l) => (l.roleType === "coLead" || (l.role && l.role.toLowerCase().includes("co-head"))) && resolveAvatar(l)
        ) || leaders.find((l) => (l.roleType === "coLead" || (l.role && l.role.toLowerCase().includes("co-head"))));

    const rawLead = !hasExplicitEmptyLeaders && c.lead && !isPlaceholderLeaderName(c.lead.name) ? c.lead : undefined;
    const rawCoLead = !hasExplicitEmptyLeaders && c.coLead && !isPlaceholderLeaderName(c.coLead.name) ? c.coLead : undefined;

    const leadAvatar = resolveAvatar(leadLeader) || resolveAvatar(rawLead);
    const coLeadAvatar = resolveAvatar(coLeadLeader) || resolveAvatar(rawCoLead);

    let lead: any = undefined;
    if (leadLeader) {
      const cleanRaw: any = rawLead && rawLead.name?.trim() ? { ...rawLead } : {};
      delete cleanRaw.avatar; // Never allow stripped rawLead avatar to overwrite real avatar
      const finalLeadAvatar = leadAvatar || resolveAvatar(leadLeader) || sanitizeAvatar(rawLead?.avatar) || "";
      lead = {
        ...leadLeader,
        ...cleanRaw,
        roleType: "lead" as const,
        avatar: finalLeadAvatar,
        name: (rawLead && rawLead.name?.trim()) ? rawLead.name.trim() : (leadLeader.name || ""),
      };
    } else if (rawLead && !Array.isArray(c.leaders)) {
      // Only permit legacy rawLead fallback if c.leaders was uninitialized/undefined
      lead = {
        ...rawLead,
        avatar: resolveAvatar(rawLead) || leadAvatar || sanitizeAvatar(rawLead.avatar) || "",
      };
    }

    let coLead: any = undefined;
    if (coLeadLeader) {
      const cleanRaw: any = rawCoLead && rawCoLead.name?.trim() ? { ...rawCoLead } : {};
      delete cleanRaw.avatar; // Never allow stripped rawCoLead avatar to overwrite real avatar
      const finalCoLeadAvatar = coLeadAvatar || resolveAvatar(coLeadLeader) || sanitizeAvatar(rawCoLead?.avatar) || "";
      coLead = {
        ...coLeadLeader,
        ...cleanRaw,
        roleType: "coLead" as const,
        avatar: finalCoLeadAvatar,
        name: (rawCoLead && rawCoLead.name?.trim()) ? rawCoLead.name.trim() : (coLeadLeader.name || ""),
      };
    } else if (rawCoLead && !Array.isArray(c.leaders)) {
      // Only permit legacy rawCoLead fallback if c.leaders was uninitialized/undefined
      coLead = {
        ...rawCoLead,
        avatar: resolveAvatar(rawCoLead) || coLeadAvatar || sanitizeAvatar(rawCoLead.avatar) || "",
      };
    }

    const rawCoLeads = !hasExplicitEmptyLeaders && Array.isArray(c.coLeads)
      ? c.coLeads.filter((cl) => cl && !isPlaceholderLeaderName(cl.name))
      : [];

    const coLeads = rawCoLeads.length > 0
      ? rawCoLeads.map((cl, i) => {
          const matchingLeader = leaders.find(
            (l) => rosterIdentitiesMatch(l, cl)
          );
          const avatar = resolveAvatar(matchingLeader) || resolveAvatar(cl) || coLeadAvatar || sanitizeAvatar(cl.avatar) || "";
          return {
            ...cl,
            avatar,
            name: (cl.name && cl.name.trim()) ? cl.name.trim() : (matchingLeader?.name || ""),
          };
        })
      : (coLead ? [coLead] : []);

    // Ensure leaders array is properly populated with canonical avatars and deterministic IDs
    let finalLeaders = leaders.map((l, i) => {
      const isCoLead = l.roleType === "coLead" || (l.role && l.role.toLowerCase().includes("co-head"));
      const fallback = isCoLead ? coLead?.avatar : lead?.avatar;
      const safeAvatar = l.avatar !== undefined ? sanitizeAvatar(l.avatar) : (resolveAvatar(l) || fallback || "");
      const roleType = l.roleType || (isCoLead ? "coLead" : "lead");
      const defaultId = `${c.id || c.slug}-${roleType === "coLead" ? "colead" : "lead"}-${i}`;
      return {
        ...l,
        id: l.id || defaultId,
        roleType,
        avatar: safeAvatar,
        linkedin: l.linkedin ? formatLinkedinUrl(l.linkedin) : "",
      };
    });

    // Zero-Resurrection Guarantee: If finalLeaders is empty, do NOT resurrect leaders from lead/coLead!

    // Dynamically resolve slug: Agentic AI -> "agentic-ai", Robotics -> "robotics"
    let slug = c.slug;
    const lowerName = (c.name || "").toLowerCase().trim();
    if (lowerName.includes("agentic")) {
      slug = "agentic-ai";
    } else if (lowerName.includes("robotics")) {
      slug = "robotics";
    } else if (!slug || slug.trim() === "" || slug.startsWith("club-")) {
      slug = lowerName.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || c.id;
    }

    // Hydrate heroImage: fallback to headerImage or cardImage if empty
    const heroImage = (c as any).heroImage || c.headerImage || c.cardImage || "";

    const isCommittee =
      Boolean(c.isCommittee) ||
      c.slug === "hosting-committee" ||
      c.id === "club-hosting-committee";

    return {
      ...c,
      heroImage,
      slug,
      isCommittee: isCommittee || undefined,
      lead: lead || undefined,
      coLead: coLead || undefined,
      coLeads,
      leaders: finalLeaders,
    };
  });
}

/**
 * Strips duplicate base64 strings from `lead.avatar`, `coLead.avatar`, `coLeads[i].avatar`,
 * and identical `heroImage` / duplicate cross-club leader avatars prior to uploading to Firestore.
 * The single source of truth remains `leaders[i].avatar`.
 * This drops `site_content/clubs` document size by over 550KB (~55%), keeping it safely under 500KB.
 */
export function deduplicateClubAvatarsForCloud(clubs: ClubItem[]): ClubItem[] {
  if (!Array.isArray(clubs)) return [];
  const seenLeaderAvatars = new Set<string>();

  return clubs.map((c) => {
    // 1. Ensure leaders has the avatars first
    const hydrated = hydrateClubAvatars([c])[0];
    const rawLeaders = hydrated.leaders || [];

    // Deduplicate heroImage if it duplicates headerImage or cardImage
    let heroImage = (c as any).heroImage;
    if (heroImage && typeof heroImage === "string") {
      const headerPrefix = c.headerImage ? c.headerImage.slice(0, 100) : "";
      const cardPrefix = c.cardImage ? c.cardImage.slice(0, 100) : "";
      if (
        heroImage === c.headerImage ||
        heroImage === c.cardImage ||
        (headerPrefix && heroImage.startsWith(headerPrefix)) ||
        (cardPrefix && heroImage.startsWith(cardPrefix))
      ) {
        heroImage = "";
      }
    }

    // Deduplicate cross-club leader avatars if the exact same base64 is already present in another club
    const leaders = rawLeaders.map((l) => {
      if (!l.avatar || !l.avatar.startsWith("data:image/")) {
        return l;
      }
      const avatarSig = `${l.avatar.slice(0, 80)}_${l.avatar.length}`;
      if (seenLeaderAvatars.has(avatarSig)) {
        return {
          ...l,
          avatar: "", // Stripped for cloud payload; cross-hydrated by hydrateClubAvatars
        };
      }
      seenLeaderAvatars.add(avatarSig);
      return l;
    });

    // 2. Strip duplicate base64 from lead (preserved in leaders)
    const lead = hydrated.lead ? {
      ...hydrated.lead,
      avatar: (hydrated.lead.avatar && hydrated.lead.avatar.startsWith("data:image/"))
        ? "" // Stripped for Firestore document limit; hydrated in-memory on client
        : (hydrated.lead.avatar || ""),
    } : hydrated.lead;

    // 3. Strip duplicate base64 from coLead
    const coLead = hydrated.coLead ? {
      ...hydrated.coLead,
      avatar: (hydrated.coLead.avatar && hydrated.coLead.avatar.startsWith("data:image/"))
        ? ""
        : (hydrated.coLead.avatar || ""),
    } : hydrated.coLead;

    // 4. Strip duplicate base64 from coLeads
    const coLeads = Array.isArray(hydrated.coLeads)
      ? hydrated.coLeads.map((cl) => ({
          ...cl,
          avatar: (cl.avatar && cl.avatar.startsWith("data:image/")) ? "" : (cl.avatar || ""),
        }))
      : hydrated.coLeads;

    return {
      ...c,
      heroImage,
      lead,
      coLead,
      coLeads,
      leaders, // leaders retains all avatars as the single canonical source of truth!
    };
  });
}

export const KNOWN_HARDCODED_BIO_SNIPPETS = [
  "Pioneered the founding architecture",
  "Led the inaugural foundation assembly",
  "Directing campus digital infrastructure",
  "Presiding over the entire Student Representative Council",
  "Assisting executive governance",
  "Heading administrative records",
  "Assisting secretariat documentation",
  "Leading large-scale festival logistics",
  "Managing on-ground event workflows",
  "Leading the official Sahastradeep magazine",
  "Strategizing technical symposia",
  "Structuring campus fests",
  "Directing media relations",
  "Managing council treasury",
  "Assisting financial ledger records",
  "Enforcing institutional conduct standards",
  "Supervising gate accreditation",
  "Curating stage scripts",
  "Hosting major cultural nights",
  "Anchoring hackathons",
  "Co-anchoring stage ceremonies",
  "Delivering central council addresses",
  "Voicing student representations",
  "Representing student needs across computing",
  "Liaisoning for business conclaves",
  "Facilitating smooth campus onboarding",
  "institutional oversight and council governance",
  "Student Representative Council.",
  "Executive coordination and student council operations",
  "Council officer representing",
  "society operations, student chapters, and collegiate events",
  "logistics, rehearsals, member coordination, and event execution",
  "activities, workshops, productions, and student talent mentorship",
];

export function isHardcodedBio(bio?: string | null): boolean {
  if (!bio || typeof bio !== "string") return false;
  const trimmed = bio.trim();
  if (!trimmed) return false;
  return KNOWN_HARDCODED_BIO_SNIPPETS.some((snippet) => trimmed.includes(snippet));
}

export function normalizeMemberName(name?: string): string {
  if (!name) return "";
  return name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Legacy helper retained for import compatibility. It is intentionally not
 * used for roster matching or deduplication because phonetic equivalence is
 * ambiguous and can merge two different students.
 */
export function normalizePhoneticMemberName(name?: string): string {
  if (!name) return "";
  return normalizeMemberName(name)
    .replace(/bh/g, "b")
    .replace(/dh/g, "d")
    .replace(/th/g, "t")
    .replace(/sh/g, "s")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g");
}

export const KNOWN_RECOVERED_AVATARS: Record<string, string> = {};

export function sanitizeTeamMember(m: TeamMember): TeamMember {
  if (!m) return m;
  const copy = { ...m };
  delete (copy as any).level;
  delete (copy as any).category;
  if (copy.bio && isHardcodedBio(copy.bio)) {
    copy.bio = "";
  }
  if (copy.linkedin) {
    copy.linkedin = formatLinkedinUrl(copy.linkedin);
  }
  return copy;
}

export function stripCategoryAndLevel(members: TeamMember[]): TeamMember[] {
  if (!Array.isArray(members)) return [];
  return members.map(sanitizeTeamMember);
}

// Role and identity synchronization helpers between 1st Tenure Council Admins & Founding Members
export function formatAdminRoleToFounding(role?: string): string {
  if (!role) return "Founding Council Member";
  const trimmed = role.trim();
  if (/^founding\s+/i.test(trimmed)) return trimmed;
  return `Founding ${trimmed}`;
}

export function formatFoundingRoleToAdmin(role?: string): string {
  if (!role) return "Council Admin Officer";
  const trimmed = role.trim();
  const stripped = trimmed.replace(/^founding\s+/i, "").trim();
  return stripped || "Council Admin Officer";
}

export function getBaseMemberId(id?: string): string {
  if (!id) return "";
  return id.replace(/^(admin|council-admin|founder|member)-/i, "").trim();
}

function isValidRosterBtId(btId?: string): boolean {
  if (!btId || typeof btId !== "string") return false;
  const normalized = btId.trim().toUpperCase();
  return normalized.length > 3 &&
    normalized !== "000000" &&
    normalized !== "BT00" &&
    normalized !== "BT01" &&
    !normalized.startsWith("BT00") &&
    !normalized.startsWith("BT01") &&
    !normalized.includes("PLACEHOLDER");
}

function getVerifiedRosterEmail(member?: Partial<TeamMember> | null): string {
  if (!member || typeof member !== "object") return "";
  const record = member as Partial<TeamMember> & {
    emailVerified?: boolean;
    isEmailVerified?: boolean;
    verifiedEmail?: string;
  };

  // Existing roster records predate an explicit boolean flag. Treat a valid
  // roster email as verified unless a record explicitly marks it unverified;
  // imports may provide the canonical value as verifiedEmail.
  if (record.emailVerified === false || record.isEmailVerified === false) return "";
  const rawEmail = typeof record.verifiedEmail === "string" && record.verifiedEmail.trim()
    ? record.verifiedEmail
    : record.email;
  if (!rawEmail || typeof rawEmail !== "string") return "";
  const email = rawEmail.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.includes("placeholder") ? email : "";
}

/**
 * Stable identity keys for council, founding, and club rosters.
 * Stable ID (including historical admin/founder prefix variants) wins first,
 * followed by BT ID and verified email. Names deliberately produce no key.
 */
export function getRosterIdentityKeys(member?: Partial<TeamMember> | null): string[] {
  if (!member || typeof member !== "object") return [];
  const keys: string[] = [];
  const add = (key: string) => {
    if (key && !keys.includes(key)) keys.push(key);
  };

  const rawId = typeof member.id === "string" ? member.id.trim().toLowerCase() : "";
  if (rawId && !rawId.includes("placeholder")) {
    add(`id:${rawId}`);
    const baseId = getBaseMemberId(rawId).toLowerCase();
    if (baseId && baseId !== rawId && !baseId.includes("placeholder")) add(`base:${baseId}`);
  }

  if (isValidRosterBtId(member.btId)) add(`bt:${member.btId!.trim().toUpperCase()}`);

  const verifiedEmail = getVerifiedRosterEmail(member);
  if (verifiedEmail) add(`email:${verifiedEmail}`);
  return keys;
}

export function rosterIdentitiesMatch(
  first?: Partial<TeamMember> | null,
  second?: Partial<TeamMember> | null
): boolean {
  const secondKeys = new Set(getRosterIdentityKeys(second));
  return getRosterIdentityKeys(first).some((key) => secondKeys.has(key));
}

export function matchCouncilAndFounder(m1: TeamMember, m2: TeamMember): boolean {
  if (!m1 || !m2) return false;
  // Identity precedence is stable ID, BT ID, then verified email. Names are
  // deliberately never used, including exact or phonetic name matches.
  return rosterIdentitiesMatch(m1, m2);
}

export function deduplicateTeamMembers(members: TeamMember[]): TeamMember[] {
  if (!Array.isArray(members)) return [];
  const result: TeamMember[] = [];
  const seenIdentityKeys = new Set<string>();

  for (const m of members) {
    if (!m) continue;
    const identityKeys = getRosterIdentityKeys(m);

    // Only explicit identity collisions deduplicate. Same-name records with
    // different identities, and records without identities, are preserved.
    if (!identityKeys.some((key) => seenIdentityKeys.has(key))) {
      identityKeys.forEach((key) => seenIdentityKeys.add(key));
      result.push(m);
    }
  }

  return result;
}

export function repairCouncilSwapIfNeeded(members: TeamMember[], isFounding = false): { repaired: boolean; members: TeamMember[] } {
  if (!Array.isArray(members) || members.length === 0) {
    return { repaired: false, members: [] };
  }

  let repaired = false;
  const repairedList = members.map((m) => {
    let copy = { ...m };

    // Strip leaked student BT ID from honorary non-student mentors
    if (
      (copy.name && /sarvashree|munesh/i.test(copy.name)) &&
      (copy.btId === "BT240115DS" || copy.btId === "BT000000CS")
    ) {
      copy.btId = "";
      repaired = true;
    }

    // Fix swapped Sarvesh / Manaswi roles if detected in legacy cache
    if (
      copy.name &&
      /sarvesh\s+surkar/i.test(copy.name) &&
      (/technical/i.test(copy.role || "") || /technical/i.test(copy.designation || ""))
    ) {
      const targetRole = isFounding ? "Founding President" : "President";
      copy.role = targetRole;
      copy.designation = targetRole;
      repaired = true;
    }

    if (
      copy.name &&
      /manaswi\s+burile/i.test(copy.name) &&
      (/chief\s+event/i.test(copy.role || "") || /chief\s+event/i.test(copy.designation || ""))
    ) {
      const targetRole = isFounding ? "Founding Technical Affairs" : "Technical Affairs";
      copy.role = targetRole;
      copy.designation = targetRole;
      repaired = true;
    }

    // Ensure deleted avatar for Munesh Warkar in local cache is immediately cleared
    if (copy.name && /munesh\s+warkar/i.test(copy.name) && copy.avatar) {
      const canonicalMunesh = (initialAdminCouncil as TeamMember[]).find(
        (a) => a.name && /munesh\s+warkar/i.test(a.name)
      );
      if (!canonicalMunesh?.avatar) {
        copy.avatar = "";
        repaired = true;
      }
    }

    return copy;
  });

  return { repaired, members: repairedList };
}

// Council Team Store
export function getStoredCouncilMembers(): TeamMember[] {
  if (typeof window === "undefined") return deduplicateTeamMembers(stripCategoryAndLevel(initialAdminCouncil));
  try {
    const stored = localStorage.getItem("src_council_team");
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        let { repaired, members } = repairCouncilSwapIfNeeded(stripCategoryAndLevel(parsed));
        members = deduplicateTeamMembers(members);
        if (repaired && typeof window !== "undefined") {
          try {
            localStorage.setItem("src_council_team", JSON.stringify(members));
          } catch {}
        }
        return deduplicateTeamMembers(members);
      }
    }
  } catch (e) {
    console.warn("Could not read council team from storage", e);
  }
  return deduplicateTeamMembers(stripCategoryAndLevel(initialAdminCouncil));
}

export async function saveStoredCouncilMembers(members: TeamMember[], autoSyncToFounding = false): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const sanitized = cleanUndefined(deduplicateTeamMembers(stripCategoryAndLevel(members)));
    markLocalWrite("council_team");
    try {
      localStorage.setItem("src_council_team", JSON.stringify(sanitized));
    } catch (lsErr) {
      console.warn("Direct localStorage write notice, auto-compacting...", lsErr);
    }

    window.dispatchEvent(new CustomEvent("src_council_team_updated", { detail: sanitized }));
    window.dispatchEvent(new CustomEvent("src_tenures_updated"));
    window.dispatchEvent(new CustomEvent("src_users_updated"));

    // Direct cloud write & queue backup immediately (Directive #3)
    let cloudWriteError: any = null;
    try {
      await saveSiteContentToFirestore("council_team", sanitized);
    } catch (err) {
      console.warn("Firestore direct write for council team failed, enqueuing:", err);
      cloudWriteError = err;
    }
    enqueueCloudWrite("council_team", sanitized, `Council Leadership (${members.length} Members)`);

    // Invariant: Founding members belong strictly to the 1st Founding Tenure (2025-26).
    // NEVER sync 2nd or later tenure admins into founding members!
    if (autoSyncToFounding && Array.isArray(sanitized)) {
      let isFirstActive = true;
      try {
        const storedTenures = localStorage.getItem("src_council_tenures");
        if (storedTenures) {
          const parsed = JSON.parse(storedTenures);
          const current = parsed.find((t: any) => t.isCurrent);
          if (current) {
            isFirstActive = current.id === "tenure-2025-26" || current.label?.includes("2025") || current.tenureNumber?.includes("1st");
          }
        }
      } catch {}
      if (isFirstActive) {
        syncCouncilAdminsToFounding(sanitized, true);
      }
    }

    if (cloudWriteError) {
      const errMsg = cloudWriteError?.message || String(cloudWriteError);
      if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
        throw new Error("Admin session expired. Please refresh the page and sign in again.");
      }
    }
  } catch (e) {
    console.error("Could not save council team to storage", e);
    throw e;
  }
}

export async function syncCouncilMembersFromFirestore(): Promise<TeamMember[]> {
  try {
    const requestTime = Date.now();
    if (hasPendingWritesFor("council_team") || getLastLocalWriteTime("council_team") >= requestTime) {
      return getStoredCouncilMembers();
    }
    if (isSessionSyncFresh("council_team", 60_000)) {
      const cached = getStoredCouncilMembers();
      if (cached.length > 0) return cached;
    }
    const remote = await getSiteContentFromFirestore<TeamMember[]>("council_team");
    // Verify no local writes occurred while waiting for network response
    if (hasPendingWritesFor("council_team") || getLastLocalWriteTime("council_team") >= requestTime) {
      return getStoredCouncilMembers();
    }
    if (remote !== null && Array.isArray(remote)) {
      markSessionSynced("council_team");
      const current = getStoredCouncilMembers();
      let merged = deduplicateTeamMembers(stripCategoryAndLevel(reconcileArrayDatasets(current, remote)));
      const { repaired, members } = repairCouncilSwapIfNeeded(merged);
      if (repaired) {
        merged = deduplicateTeamMembers(members);
      }

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_council_team", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_council_team_updated", { detail: merged }));
        window.dispatchEvent(new CustomEvent("src_users_updated"));
      }
      // Auto-heal 1st tenure founding members if count is out of sync with council admins
      const currentFounders = getStoredFoundingMembers();
      if (merged.length > 0 && currentFounders.length !== merged.length) {
        console.warn("Council count mismatch. Auto-heal disabled.");
      }
      return merged;
    }
  } catch {}
  return getStoredCouncilMembers();
}

// Hosting Committee Store
export function getStoredHostingCommittee(): TeamMember[] {
  if (typeof window === "undefined") return stripCategoryAndLevel(initialHosting);
  try {
    const stored = localStorage.getItem("src_hosting_committee");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return stripCategoryAndLevel(parsed);
    }
  } catch (e) {
    console.warn("Could not read hosting committee from storage", e);
  }
  return stripCategoryAndLevel(initialHosting);
}

export async function saveStoredHostingCommittee(members: TeamMember[]): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const sanitized = cleanUndefined(stripCategoryAndLevel(members));
    markLocalWrite("hosting_committee");
    try {
      localStorage.setItem("src_hosting_committee", JSON.stringify(sanitized));
    } catch {}

    window.dispatchEvent(new CustomEvent("src_hosting_updated", { detail: sanitized }));
    window.dispatchEvent(new CustomEvent("src_users_updated"));

    let cloudWriteError: any = null;
    try {
      await saveSiteContentToFirestore("hosting_committee", sanitized);
    } catch (err) {
      console.warn("Firestore direct write for hosting committee failed, enqueuing:", err);
      cloudWriteError = err;
    }
    enqueueCloudWrite("hosting_committee", sanitized, `Hosting Committee (${members.length} Members)`);

    if (cloudWriteError) {
      const errMsg = cloudWriteError?.message || String(cloudWriteError);
      if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
        throw new Error("Admin session expired. Please refresh the page and sign in again.");
      }
    }
  } catch (e) {
    console.error("Could not save hosting committee to storage", e);
    throw e;
  }
}

export async function syncHostingCommitteeFromFirestore(): Promise<TeamMember[]> {
  try {
    const requestTime = Date.now();
    if (hasPendingWritesFor("hosting_committee") || getLastLocalWriteTime("hosting_committee") >= requestTime) {
      return getStoredHostingCommittee();
    }
    if (isSessionSyncFresh("hosting_committee", 60_000)) {
      const cached = getStoredHostingCommittee();
      if (cached.length > 0) return cached;
    }
    const remote = await getSiteContentFromFirestore<TeamMember[]>("hosting_committee");
    if (hasPendingWritesFor("hosting_committee") || getLastLocalWriteTime("hosting_committee") >= requestTime) {
      return getStoredHostingCommittee();
    }
    if (remote !== null && Array.isArray(remote) && remote.length > 0) {
      markSessionSynced("hosting_committee");
      const current = getStoredHostingCommittee();
      const merged = stripCategoryAndLevel(reconcileArrayDatasets(current, remote));
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_hosting_committee", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_hosting_updated", { detail: merged }));
        window.dispatchEvent(new CustomEvent("src_users_updated"));
      }
      return merged;
    }
  } catch {}
  return getStoredHostingCommittee();
}

export function subscribeToHostingCommittee(callback: (members: TeamMember[]) => void): () => void {
  return subscribeToSiteContent<TeamMember[]>("hosting_committee", (remote) => {
    if (remote !== null && Array.isArray(remote)) {
      if (hasPendingWritesFor("hosting_committee")) return;
      const current = getStoredHostingCommittee();
      const merged = stripCategoryAndLevel(reconcileArrayDatasets(current, remote));
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_hosting_committee", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_hosting_updated", { detail: merged }));
      }
      callback(merged);
    }
  });
}

// Spokespersons Store
export function getStoredSpokespersons(): TeamMember[] {
  if (typeof window === "undefined") return stripCategoryAndLevel(initialSpokespersons);
  try {
    const stored = localStorage.getItem("src_spokespersons");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) return stripCategoryAndLevel(parsed);
    }
  } catch (e) {
    console.warn("Could not read spokespersons from storage", e);
  }
  return stripCategoryAndLevel(initialSpokespersons);
}

export function saveStoredSpokespersons(members: TeamMember[]): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized = cleanUndefined(stripCategoryAndLevel(members));
    try { localStorage.setItem("src_spokespersons", JSON.stringify(sanitized)); } catch {}
    window.dispatchEvent(new CustomEvent("src_spokespersons_updated", { detail: sanitized }));
    window.dispatchEvent(new CustomEvent("src_users_updated"));
    // Spokespersons & Hosting Committee unified in 1 cloud document: hosting_committee
    saveSiteContentToFirestore("hosting_committee", sanitized).catch((err) => {
      console.warn("Firestore direct write for hosting_committee failed, enqueuing:", err);
    });
    saveSiteContentToFirestore("spokespersons", sanitized).catch(() => {});
    enqueueCloudWrite("hosting_committee", sanitized, `Spokespersons/Hosting (${members.length} Members)`);
  } catch (e) {
    console.error("Could not save spokespersons to storage", e);
  }
}

export async function syncSpokespersonsFromFirestore(): Promise<TeamMember[]> {
  try {
    if (hasPendingWritesFor("spokespersons")) return getStoredSpokespersons();
    if (isSessionSyncFresh("spokespersons", 60_000)) {
      const cached = getStoredSpokespersons();
      if (cached.length > 0) return cached;
    }
    const remote = await getSiteContentFromFirestore<TeamMember[]>("spokespersons");
    if (remote !== null && Array.isArray(remote) && remote.length > 0) {
      markSessionSynced("spokespersons");
      const cleaned = stripCategoryAndLevel(remote);
      if (typeof window !== "undefined") {
        localStorage.setItem("src_spokespersons", JSON.stringify(cleaned));
        window.dispatchEvent(new CustomEvent("src_spokespersons_updated", { detail: cleaned }));
      }
      return cleaned;
    }
  } catch {}
  return getStoredSpokespersons();
}

export function subscribeToSpokespersons(callback: (members: TeamMember[]) => void): () => void {
  return subscribeToSiteContent<TeamMember[]>("spokespersons", (remote) => {
    if (remote !== null && Array.isArray(remote)) {
      if (hasPendingWritesFor("spokespersons")) return;
      if (typeof window !== "undefined") {
        localStorage.setItem("src_spokespersons", JSON.stringify(remote));
        window.dispatchEvent(new CustomEvent("src_spokespersons_updated", { detail: remote }));
      }
      callback(remote);
    }
  });
}

export function subscribeToCouncilMembers(callback: (members: TeamMember[]) => void): () => void {
  return subscribeToSiteContent<TeamMember[]>("council_team", (remote) => {
    if (remote !== null && Array.isArray(remote)) {
      if (hasPendingWritesFor("council_team")) return;
      const current = getStoredCouncilMembers();
      let merged = deduplicateTeamMembers(stripCategoryAndLevel(reconcileArrayDatasets(current, remote)));
      const { repaired, members } = repairCouncilSwapIfNeeded(merged);
      if (repaired) {
        merged = deduplicateTeamMembers(members);
      }

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_council_team", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_council_team_updated", { detail: merged }));
      }
      // Auto-heal 1st tenure founding members if count is out of sync with council admins
      const currentFounders = getStoredFoundingMembers();
      if (merged.length > 0 && currentFounders.length !== merged.length) {
        console.warn("Council count mismatch in subscription. Passive writeback disabled.");
      }
      callback(merged);
    }
  });
}

export function findClub(allClubs: ClubItem[], targetSlugOrId: string): ClubItem | null {
  if (!targetSlugOrId || !Array.isArray(allClubs)) return null;
  const cleanTarget = targetSlugOrId.toLowerCase().trim();

  // Guard against Central Council / SRC matches - SRC is the Central Council, NOT a club!
  if (
    cleanTarget === "src" ||
    cleanTarget === "src-council" ||
    cleanTarget === "src jdcoem" ||
    cleanTarget === "src, jdcoem" ||
    cleanTarget === "src council" ||
    cleanTarget === "student representative council" ||
    cleanTarget === "student representation council" ||
    cleanTarget === "central student council" ||
    cleanTarget === "central" ||
    cleanTarget === "centralised" ||
    cleanTarget === "centralized" ||
    cleanTarget === "centralised event" ||
    cleanTarget === "centralized event"
  ) {
    return null;
  }

  // 1. Direct slug match
  const bySlug = allClubs.find((c) => c?.slug?.toLowerCase().trim() === cleanTarget);
  if (bySlug) return bySlug;

  // 2. Direct ID match
  const byId = allClubs.find((c) => c?.id?.toLowerCase().trim() === cleanTarget);
  if (byId) return byId;

  // 3. Name slugified match (e.g. "robotics-club" -> "Robotics Club")
  const bySlugifiedName = allClubs.find((c) => {
    const slugified = c?.name?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    return slugified === cleanTarget;
  });
  if (bySlugifiedName) return bySlugifiedName;

  // 4. Stripped name match (e.g. "robotics" -> "Robotics Club")
  const byStrippedName = allClubs.find((c) => {
    const stripped = c?.name?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").replace(/-club$/, "");
    return stripped === cleanTarget;
  });
  if (byStrippedName) return byStrippedName;

  // 5. Generic partial contains matching (strictly for distinctive club names, NEVER generic words like 'event')
  const byFuzzy = allClubs.find((c) => {
    const n = c?.name?.toLowerCase() || "";
    const strippedClubName = n.replace(/\s+club$/, "").trim();
    if (strippedClubName === "event" || strippedClubName.length < 4) {
      return n === cleanTarget || strippedClubName === cleanTarget;
    }
    return n.includes(cleanTarget) || cleanTarget.includes(strippedClubName);
  });
  if (byFuzzy) return byFuzzy;

  // 6. Fallback for Hosting Committee if not yet persisted into Firestore site_content/clubs
  if (
    cleanTarget === "hosting-committee" ||
    cleanTarget === "club-hosting-committee" ||
    cleanTarget === "hosting committee" ||
    cleanTarget === "hosting"
  ) {
    return HOSTING_COMMITTEE_CLUB;
  }

  return null;
}

// Clubs Roster Store
export function getStoredClubs(): ClubItem[] {
  if (typeof window === "undefined") return hydrateClubAvatars(initialClubs);
  let clubs: ClubItem[] = initialClubs;
  try {
    const stored = localStorage.getItem("src_clubs_roster");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        clubs = parsed;
      }
    }
  } catch (e) {
    console.warn("Could not read clubs from storage", e);
  }
  return hydrateClubAvatars(clubs);
}

export async function saveStoredClubs(clubs: ClubItem[]): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    // 1. Fully synchronize avatars across all representations in memory
    const syncedClubs = hydrateClubAvatars(clubs);

    // 2. 12 Documents Architecture: Save each club's Head, Co-Head & Leaders into its dedicated 1MB Firestore document
    const leaderPartitionPromises = syncedClubs.map(async (c) => {
      const slug = c.slug || c.id;
      if (!slug) return;
      const leaders = getClubLeaders(c);
      await saveClubLeadersDocument(slug, {
        clubId: c.id,
        clubSlug: c.slug,
        clubName: c.name,
        lead: c.lead,
        coLead: c.coLead,
        coLeads: c.coLeads,
        leaders,
        members: Array.isArray(c.members) ? c.members : [],
      });
    });
    await Promise.allSettled(leaderPartitionPromises);

    // 3. Compact presentation media for the master catalog
    const compacted = await compactClubDataset(syncedClubs);
    const sanitized = cleanUndefined(compacted);

    // 4. For the master site_content/clubs document, strip heavy base64 leader avatars.
    // The canonical high-res avatars live in the 12 dedicated club_leaders_{slug} documents!
    // This reduces the master clubs document from ~1MB down to ~80-120KB!
    const strippedMasterPayload = sanitized.map((c) => ({
      ...c,
      lead: c.lead ? { ...c.lead, avatar: "" } : c.lead,
      coLead: c.coLead ? { ...c.coLead, avatar: "" } : c.coLead,
      coLeads: Array.isArray(c.coLeads) ? c.coLeads.map((cl) => ({ ...cl, avatar: "" })) : c.coLeads,
      leaders: Array.isArray(c.leaders) ? c.leaders.map((l) => ({ ...l, avatar: "" })) : c.leaders,
      members: Array.isArray(c.members) ? c.members : [],
    }));

    markLocalWrite("clubs");
    try {
      // LocalStorage stores the fully hydrated syncedClubs for immediate 0ms reads across tabs
      localStorage.setItem("src_clubs_roster", JSON.stringify(syncedClubs));
    } catch (lsErr) {
      console.warn("Direct localStorage write notice for clubs, applying fallback:", lsErr);
      try {
        localStorage.setItem("src_clubs_roster", JSON.stringify(strippedMasterPayload));
      } catch (err2) {
        console.error("Critical: Failed to save clubs to localStorage even after fallback", err2);
      }
    }
    window.dispatchEvent(new CustomEvent("src_clubs_updated", { detail: syncedClubs }));
    window.dispatchEvent(new CustomEvent("src_tenures_updated"));
    window.dispatchEvent(new CustomEvent("src_users_updated"));

    // 5. Direct cloud write & queue backup for the master catalog document
    let cloudWriteError: any = null;
    try {
      await saveSiteContentToFirestore("clubs", strippedMasterPayload);
    } catch (err) {
      console.warn("Firestore direct write for clubs failed, enqueuing:", err);
      cloudWriteError = err;
    }
    enqueueCloudWrite("clubs", strippedMasterPayload, `Clubs Directory (${clubs.length} Clubs)`);

    if (cloudWriteError) {
      const errMsg = cloudWriteError?.message || String(cloudWriteError);
      if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
        throw new Error("Admin session expired. Please refresh the page and sign in again.");
      }
      if (errMsg.includes("longer than") || errMsg.includes("exceeds the maximum") || errMsg.includes("invalid-argument")) {
        throw new Error(`Cloud document size limit reached: ${errMsg}`);
      }
    }
  } catch (e) {
    console.error("Could not save clubs to storage", e);
    throw e;
  }
}

/**
 * Lightweight save that only persists club order/sequence changes to Firestore.
 * Skips the expensive per-club leader document rewrites since leader data hasn't changed.
 * Use this for reorder operations (arrow up/down) where only `order` fields change.
 */
export async function saveStoredClubsOrderOnly(clubs: ClubItem[]): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    // 1. Synchronize avatars in memory
    const syncedClubs = hydrateClubAvatars(clubs);

    // 2. SKIP leader document rewrites — order change doesn't affect leader data!

    // 3. Compact presentation media for the master catalog
    const compacted = await compactClubDataset(syncedClubs);
    const sanitized = cleanUndefined(compacted);

    // 4. Strip heavy base64 leader avatars for the master document
    const strippedMasterPayload = sanitized.map((c) => ({
      ...c,
      lead: c.lead ? { ...c.lead, avatar: "" } : c.lead,
      coLead: c.coLead ? { ...c.coLead, avatar: "" } : c.coLead,
      coLeads: Array.isArray(c.coLeads) ? c.coLeads.map((cl) => ({ ...cl, avatar: "" })) : c.coLeads,
      leaders: Array.isArray(c.leaders) ? c.leaders.map((l) => ({ ...l, avatar: "" })) : c.leaders,
      members: Array.isArray(c.members) ? c.members : [],
    }));

    markLocalWrite("clubs");
    try {
      localStorage.setItem("src_clubs_roster", JSON.stringify(syncedClubs));
    } catch (lsErr) {
      console.warn("Direct localStorage write notice for clubs (order-only), applying fallback:", lsErr);
      try {
        localStorage.setItem("src_clubs_roster", JSON.stringify(strippedMasterPayload));
      } catch (err2) {
        console.error("Critical: Failed to save clubs to localStorage even after fallback", err2);
      }
    }
    window.dispatchEvent(new CustomEvent("src_clubs_updated", { detail: syncedClubs }));
    window.dispatchEvent(new CustomEvent("src_tenures_updated"));

    // 5. Direct cloud write & queue backup for the master catalog document only
    let cloudWriteError: any = null;
    try {
      await saveSiteContentToFirestore("clubs", strippedMasterPayload);
    } catch (err) {
      console.warn("Firestore direct write for clubs (order-only) failed, enqueuing:", err);
      cloudWriteError = err;
    }
    enqueueCloudWrite("clubs", strippedMasterPayload, `Clubs Directory Reorder (${clubs.length} Clubs)`);

    if (cloudWriteError) {
      const errMsg = cloudWriteError?.message || String(cloudWriteError);
      if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
        throw new Error("Admin session expired. Please refresh the page and sign in again.");
      }
      if (errMsg.includes("longer than") || errMsg.includes("exceeds the maximum") || errMsg.includes("invalid-argument")) {
        throw new Error(`Cloud document size limit reached: ${errMsg}`);
      }
    }
  } catch (e) {
    console.error("Could not save clubs order to storage", e);
    throw e;
  }
}

export async function syncClubsFromFirestore(): Promise<ClubItem[]> {
  try {
    const requestTime = Date.now();
    if (hasPendingWritesFor("clubs") || getLastLocalWriteTime("clubs") >= requestTime || isLocalWriteRecent("clubs", 5000)) {
      return getStoredClubs();
    }
    if (isSessionSyncFresh("clubs", 60_000)) {
      const cached = getStoredClubs();
      if (cached.length > 0) return cached;
    }
    const remote = await getSiteContentFromFirestore<ClubItem[]>("clubs");
    if (hasPendingWritesFor("clubs") || getLastLocalWriteTime("clubs") >= requestTime || isLocalWriteRecent("clubs", 5000)) {
      return getStoredClubs();
    }
    if (remote !== null && Array.isArray(remote) && remote.length > 0) {
      markSessionSynced("clubs");
      const current = getStoredClubs();
      const merged = reconcileArrayDatasets(current, remote);

      // In parallel, fetch the dedicated 12 club_leaders_{slug} documents
      const leaderDocsResults = await Promise.allSettled(
        merged.map(async (c) => {
          const slug = c.slug || c.id;
          if (!slug) return null;
          return await getClubLeadersDocument(slug);
        })
      );

      const fullyHydrated = merged.map((club, idx) => {
        const leaderDocResult = leaderDocsResults[idx];
        const leaderDoc = leaderDocResult && leaderDocResult.status === "fulfilled" ? leaderDocResult.value : null;

        if (leaderDoc) {
          // Cache dedicated leader document in localStorage for instant 0ms reads across tabs
          const slug = club.slug || club.id;
          if (typeof window !== "undefined" && slug) {
            const docId = getClubLeadersDocId(slug);
            try {
              localStorage.setItem(`src_${docId}`, JSON.stringify(leaderDoc));
            } catch {}
          }

          // Directive #9: Cloud leaders document is authoritative. If leaders is empty, strictly clear lead/coLead!
          const hasDocLeaders = Array.isArray(leaderDoc.leaders) && leaderDoc.leaders.length > 0;
          const leaders = Array.isArray(leaderDoc.leaders) ? leaderDoc.leaders : (club.leaders || []);
          const lead = hasDocLeaders && leaderDoc.lead && !isPlaceholderLeaderName(leaderDoc.lead.name)
            ? leaderDoc.lead
            : undefined;
          const coLead = hasDocLeaders && leaderDoc.coLead && !isPlaceholderLeaderName(leaderDoc.coLead.name)
            ? leaderDoc.coLead
            : undefined;
          const coLeads = hasDocLeaders && Array.isArray(leaderDoc.coLeads)
            ? leaderDoc.coLeads
            : [];
          const members = Array.isArray(leaderDoc.members)
            ? leaderDoc.members
            : (club.members || []);

          return {
            ...club,
            lead,
            coLead,
            coLeads,
            leaders,
            members,
          };
        }

        // Auto-migration check: If this club does NOT have a dedicated cloud document yet,
        // but has leaders from the previous monolithic document or local cache, migrate it now!
        const existingLeaders = getClubLeaders(club);
        if (existingLeaders.length > 0 && (club.slug || club.id)) {
          console.info(`Auto-migration disabled for ${club.slug || club.id}`);
        }

        return club;
      });

      const hydrated = hydrateClubAvatars(fullyHydrated);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_clubs_roster", JSON.stringify(hydrated));
        } catch (lsErr) {
          console.warn("localStorage quota exceeded for clubs roster:", lsErr);
        }
        window.dispatchEvent(new CustomEvent("src_clubs_updated", { detail: hydrated }));
        window.dispatchEvent(new CustomEvent("src_users_updated"));
      }
      return hydrated;
    }
  } catch (e) {
    console.warn("Could not sync clubs from Firestore:", e);
  }
  return getStoredClubs();
}

export function subscribeToClubs(callback: (clubs: ClubItem[]) => void): () => void {
  return subscribeToSiteContent<ClubItem[]>("clubs", (remote) => {
    if (remote !== null && Array.isArray(remote) && remote.length > 0) {
      if (hasPendingWritesFor("clubs") || isLocalWriteRecent("clubs", 5000)) return;
      const current = getStoredClubs();
      const merged = reconcileArrayDatasets(current, remote);

      // Reconcile with local / dedicated club leader documents
      const fullyHydrated = merged.map((club) => {
        const slug = club.slug || club.id;
        let leaderDoc: ClubLeadersDocument | null = null;
        if (typeof window !== "undefined" && slug) {
          const docId = getClubLeadersDocId(slug);
          const cached = localStorage.getItem(`src_${docId}`);
          if (cached) {
            try {
              leaderDoc = JSON.parse(cached);
            } catch {}
          }
        }
        if (leaderDoc) {
          const hasDocLeaders = Array.isArray(leaderDoc.leaders) && leaderDoc.leaders.length > 0;
          return {
            ...club,
            lead: hasDocLeaders && leaderDoc.lead && !isPlaceholderLeaderName(leaderDoc.lead.name) ? leaderDoc.lead : undefined,
            coLead: hasDocLeaders && leaderDoc.coLead && !isPlaceholderLeaderName(leaderDoc.coLead.name) ? leaderDoc.coLead : undefined,
            coLeads: hasDocLeaders && Array.isArray(leaderDoc.coLeads) ? leaderDoc.coLeads : [],
            leaders: Array.isArray(leaderDoc.leaders) ? leaderDoc.leaders : (club.leaders || []),
            members: Array.isArray(leaderDoc.members) ? leaderDoc.members : (club.members || []),
          };
        }

        // Asynchronously fetch missing dedicated document so avatars load automatically
        if (typeof window !== "undefined" && slug && !leaderDoc) {
          getClubLeadersDocument(slug).then((doc) => {
            if (doc && (doc.lead?.avatar || doc.leaders?.some((l) => l.avatar))) {
              try {
                localStorage.setItem(`src_${getClubLeadersDocId(slug)}`, JSON.stringify(doc));
              } catch {}
            }
          }).catch(() => {});
        }

        return club;
      });

      const hydrated = hydrateClubAvatars(fullyHydrated);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_clubs_roster", JSON.stringify(hydrated));
        } catch (lsErr) {
          console.warn("localStorage quota exceeded for clubs roster in subscription:", lsErr);
        }
        window.dispatchEvent(new CustomEvent("src_clubs_updated", { detail: hydrated }));
        window.dispatchEvent(new CustomEvent("src_users_updated"));
      }
      callback(hydrated);
    }
  });
}

// Helper to convert Founding Member to Council Admin Officer
export function mapFoundingMemberToCouncilAdmin(founder: TeamMember, idx?: number): TeamMember {
  const customIdx = idx !== undefined ? idx : 0;
  const baseId = getBaseMemberId(founder.id) || `${customIdx + 1}`;
  const adminId = baseId.startsWith("admin-") || baseId.startsWith("member-") ? baseId : `admin-${baseId}`;
  const adminRole = formatFoundingRoleToAdmin(founder.role);
  return {
    ...founder,
    id: adminId,
    designation: adminRole,
    role: adminRole,
    order: founder.order ?? customIdx + 1
  };
}

// Sync Council Admins to Founding Members (1st Tenure)
export function syncCouncilAdminsToFounding(councilList?: TeamMember[], persist = true): TeamMember[] {
  const council = councilList || getStoredCouncilMembers();
  if (!Array.isArray(council) || council.length === 0) return getStoredFoundingMembers();

  let currentFounders = getStoredFoundingMembers();
  if (!Array.isArray(currentFounders) || currentFounders.length === 0) {
    currentFounders = stripCategoryAndLevel(initialFoundingMembers);
  }

  const updatedFounders: TeamMember[] = council.map((admin, idx) => {
    const existing = currentFounders.find((f) => matchCouncilAndFounder(admin, f));
    const baseId = getBaseMemberId(admin.id) || (existing ? getBaseMemberId(existing.id) : "") || `${idx + 1}`;
    const founderId = `founder-${baseId}`;
    const foundingRole = formatAdminRoleToFounding(admin.role);

    let cleanBt = admin.btId || existing?.btId || "";
    if ((admin.name && /sarvashree|munesh/i.test(admin.name)) && (cleanBt === "BT240115DS" || cleanBt === "BT000000CS")) {
      cleanBt = "";
    }

    return {
      ...admin,
      id: founderId,
      role: foundingRole,
      designation: foundingRole,
      avatar: admin.avatar !== undefined ? admin.avatar : (existing?.avatar || ""),
      email: admin.email || existing?.email || "",
      linkedin: formatLinkedinUrl(admin.linkedin || existing?.linkedin || ""),
      bio: admin.bio || existing?.bio || "",
      btId: cleanBt,
      department: admin.department || existing?.department || "",
      year: admin.year || existing?.year || "3rd Year",
      order: admin.order ?? idx + 1,
    };
  });

  const deduplicated = deduplicateTeamMembers(updatedFounders);

  if (persist) {
    saveStoredFoundingMembers(deduplicated, false);
  }
  return deduplicated;
}

// Sync Founding Members to Council Admins (1st Tenure)
export function syncFoundingToCouncilAdmins(foundingList?: TeamMember[], persist = true): TeamMember[] {
  const founders = foundingList || getStoredFoundingMembers();
  if (!Array.isArray(founders) || founders.length === 0) return getStoredCouncilMembers();

  let currentCouncil = getStoredCouncilMembers();
  if (!Array.isArray(currentCouncil) || currentCouncil.length === 0) {
    currentCouncil = stripCategoryAndLevel(initialAdminCouncil);
  }

  const updatedCouncil: TeamMember[] = founders.map((founder, idx) => {
    const existing = currentCouncil.find((a) => matchCouncilAndFounder(founder, a));
    const baseId = getBaseMemberId(founder.id) || (existing ? getBaseMemberId(existing.id) : "") || `${idx + 1}`;
    const adminId = existing?.id || (baseId.startsWith("admin-") || baseId.startsWith("member-") ? baseId : `admin-${baseId}`);
    const adminRole = formatFoundingRoleToAdmin(founder.role);

    let cleanBt = founder.btId || existing?.btId || "";
    if ((founder.name && /sarvashree|munesh/i.test(founder.name)) && (cleanBt === "BT240115DS" || cleanBt === "BT000000CS")) {
      cleanBt = "";
    }

    return {
      ...founder,
      id: adminId,
      role: adminRole,
      designation: adminRole,
      avatar: founder.avatar !== undefined ? founder.avatar : (existing?.avatar || ""),
      email: founder.email || existing?.email || "",
      linkedin: formatLinkedinUrl(founder.linkedin || existing?.linkedin || ""),
      bio: founder.bio || existing?.bio || "",
      btId: cleanBt,
      department: founder.department || existing?.department || "",
      year: founder.year || existing?.year || "3rd Year",
      order: founder.order ?? idx + 1,
    };
  });

  if (persist) {
    saveStoredCouncilMembers(updatedCouncil, false);
  }
  return updatedCouncil;
}

// Automatic reconciliation between Council Admins and Founding Members
export function reconcileCouncilAndFoundingSync(): TeamMember[] {
  if (typeof window === "undefined") return getStoredFoundingMembers();
  try {
    // Only reconcile if 1st tenure is currently active!
    let isFirstActive = true;
    try {
      const storedTenures = localStorage.getItem("src_council_tenures");
      if (storedTenures) {
        const parsed = JSON.parse(storedTenures);
        const current = parsed.find((t: any) => t.isCurrent);
        if (current) {
          isFirstActive = current.id === "tenure-2025-26" || current.label?.includes("2025") || current.tenureNumber?.includes("1st");
        }
      }
    } catch {}

    // Invariant: Founding members are strictly 1st Tenure (2025-26).
    // Never reconcile or sync against later tenure councils!
    if (!isFirstActive) {
      return getStoredFoundingMembers();
    }

    let council = getStoredCouncilMembers();
    if (!Array.isArray(council) || council.length === 0) return getStoredFoundingMembers();

    const { repaired, members: repairedCouncil } = repairCouncilSwapIfNeeded(council, false);
    if (repaired) {
      council = repairedCouncil;
      try {
        localStorage.setItem("src_council_team", JSON.stringify(cleanUndefined(stripCategoryAndLevel(council))));
      } catch {}
    }

    const founders = getStoredFoundingMembers();
    
    let needsSync = false;
    if (council.length !== founders.length) {
      needsSync = true;
    } else {
      for (let i = 0; i < council.length; i++) {
        const c = council[i];
        const f = founders.find((item) => matchCouncilAndFounder(c, item));
        if (!f) {
          needsSync = true;
          break;
        }
        if ((c.avatar || "") !== (f.avatar || "")) {
          needsSync = true;
          break;
        }
        if (c.name && c.name !== f.name) {
          needsSync = true;
          break;
        }
        if (c.department && c.department !== f.department) {
          needsSync = true;
          break;
        }
        if (c.btId && c.btId !== f.btId) {
          needsSync = true;
          break;
        }
      }
    }

    if (needsSync) {
      return syncCouncilAdminsToFounding(council, true);
    }
  } catch (e) {
    console.warn("reconcileCouncilAndFoundingSync notice:", e);
  }
  return getStoredFoundingMembers();
}

export function isCorruptedFoundingList(members?: TeamMember[] | null): boolean {
  if (!Array.isArray(members) || members.length === 0) return true;
  // If Sanskruti Tidke has role containing "President" or Harsh Shende / Nisarg / Lavanya has role containing "Mentor":
  // These are 2nd tenure roles! They indicate 2nd tenure admins were mistakenly synced into founding members.
  return members.some((m) => {
    const n = (m.name || "").toLowerCase();
    const r = (m.role || m.designation || "").toLowerCase();
    if (n.includes("sanskruti") && r.includes("president")) return true;
    if (n.includes("harsh") && r.includes("mentor")) return true;
    if (n.includes("nisarg") && r.includes("mentor")) return true;
    if (n.includes("lavanya") && r.includes("mentor")) return true;
    return false;
  });
}

export function getCleanFoundingMembersFallback(): TeamMember[] {
  // 1. Try 1st tenure record from tenures store
  if (typeof window !== "undefined") {
    try {
      const rawTenures = localStorage.getItem("src_council_tenures");
      if (rawTenures) {
        const tenures = JSON.parse(rawTenures);
        if (Array.isArray(tenures)) {
          const first = tenures.find((t: any) => t.id === "tenure-2025-26" || t.label?.includes("2025") || t.tenureNumber?.includes("1st"));
          if (first && Array.isArray(first.foundingMembers) && first.foundingMembers.length > 0 && !isCorruptedFoundingList(first.foundingMembers)) {
            return deduplicateTeamMembers(stripCategoryAndLevel(first.foundingMembers));
          }
          if (first && Array.isArray(first.adminCouncil) && first.adminCouncil.length > 0) {
            const isFirstCouncil = first.adminCouncil.some((m: any) =>
              m.name?.toLowerCase().includes("lavanya") && m.role?.toLowerCase().includes("president")
            );
            if (isFirstCouncil) {
              return syncCouncilAdminsToFounding(first.adminCouncil, false);
            }
          }
        }
      }
    } catch {}
  }
  return deduplicateTeamMembers(stripCategoryAndLevel(initialFoundingMembers));
}

// Founding Members Store
export function getStoredFoundingMembers(): TeamMember[] {
  if (typeof window === "undefined") return deduplicateTeamMembers(stripCategoryAndLevel(initialFoundingMembers));
  try {
    const stored = localStorage.getItem("src_founding_members");
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0 && !isCorruptedFoundingList(parsed)) {
        let { repaired, members } = repairCouncilSwapIfNeeded(stripCategoryAndLevel(parsed), true);
        members = deduplicateTeamMembers(members);
        if (repaired && typeof window !== "undefined") {
          try {
            localStorage.setItem("src_founding_members", JSON.stringify(members));
          } catch {}
        }
        return deduplicateTeamMembers(members);
      }
    }
  } catch (e) {
    console.warn("Could not read founding members from storage", e);
  }

  // Auto-heal locally if missing or corrupted (Directive #10: never write back passively on read)
  const clean = getCleanFoundingMembersFallback();
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem("src_founding_members", JSON.stringify(clean));
    } catch {}
  }
  return clean;
}

export async function saveStoredFoundingMembers(members: TeamMember[], autoSyncToCouncil = false): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const sanitized = cleanUndefined(deduplicateTeamMembers(stripCategoryAndLevel(members)));
    markLocalWrite("founding_members");
    try {
      localStorage.setItem("src_founding_members", JSON.stringify(sanitized));
    } catch (lsErr) {
      console.warn("Direct localStorage write notice for founders, auto-compacting...", lsErr);
    }

    window.dispatchEvent(new CustomEvent("src_founding_members_updated", { detail: sanitized }));
    window.dispatchEvent(new CustomEvent("src_tenures_updated"));
    window.dispatchEvent(new CustomEvent("src_users_updated"));

    let cloudWriteError: any = null;
    try {
      await saveSiteContentToFirestore("founding_members", sanitized);
    } catch (err) {
      console.warn("Firestore direct write for founding members failed, enqueuing:", err);
      cloudWriteError = err;
    }
    enqueueCloudWrite("founding_members", sanitized, `Founding Members (${members.length} Members)`);

    // Invariant: Only sync to council if 1st tenure is currently active!
    if (autoSyncToCouncil && Array.isArray(sanitized)) {
      let isFirstActive = true;
      try {
        const storedTenures = localStorage.getItem("src_council_tenures");
        if (storedTenures) {
          const parsed = JSON.parse(storedTenures);
          const current = parsed.find((t: any) => t.isCurrent);
          if (current) {
            isFirstActive = current.id === "tenure-2025-26" || current.label?.includes("2025") || current.tenureNumber?.includes("1st");
          }
        }
      } catch {}
      if (isFirstActive) {
        syncFoundingToCouncilAdmins(sanitized, true);
      }
    }

    if (cloudWriteError) {
      const errMsg = cloudWriteError?.message || String(cloudWriteError);
      if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
        throw new Error("Admin session expired. Please refresh the page and sign in again.");
      }
    }
  } catch (e) {
    console.error("Could not save founding members to storage", e);
    throw e;
  }
}

export async function syncFoundingMembersFromFirestore(): Promise<TeamMember[]> {
  try {
    if (isSessionSyncFresh("founding_members", 60_000)) {
      const cached = getStoredFoundingMembers();
      if (cached.length > 0) return cached;
    }
    const requestTime = Date.now();
    if (hasPendingWritesFor("founding_members") || getLastLocalWriteTime("founding_members") >= requestTime) {
      return getStoredFoundingMembers();
    }
    const remote = await getSiteContentFromFirestore<TeamMember[]>("founding_members");
    if (remote !== null) markSessionSynced("founding_members");
    if (hasPendingWritesFor("founding_members") || getLastLocalWriteTime("founding_members") >= requestTime) {
      return getStoredFoundingMembers();
    }
    if (remote !== null && Array.isArray(remote)) {
      if (isCorruptedFoundingList(remote)) {
        // Discard corrupted remote data locally without passive cloud write-back (Directive #10)
        const clean = getCleanFoundingMembersFallback();
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem("src_founding_members", JSON.stringify(clean));
          } catch {}
          window.dispatchEvent(new CustomEvent("src_founding_members_updated", { detail: clean }));
        }
        return clean;
      }

      const current = getStoredFoundingMembers();
      let merged = deduplicateTeamMembers(stripCategoryAndLevel(reconcileArrayDatasets(current, remote)));
      const { repaired, members } = repairCouncilSwapIfNeeded(merged, true);
      if (repaired) {
        merged = deduplicateTeamMembers(members);
      }

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_founding_members", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_founding_members_updated", { detail: merged }));
        window.dispatchEvent(new CustomEvent("src_users_updated"));
      }
      return merged;
    }
  } catch {}
  return getStoredFoundingMembers();
}

export function subscribeToFoundingMembers(callback: (members: TeamMember[]) => void): () => void {
  return subscribeToSiteContent<TeamMember[]>("founding_members", (remote) => {
    if (remote !== null && Array.isArray(remote)) {
      if (hasPendingWritesFor("founding_members")) return;
      if (isCorruptedFoundingList(remote)) {
        // Discard corrupted remote data from subscription
        return;
      }
      const current = getStoredFoundingMembers();
      let merged = deduplicateTeamMembers(stripCategoryAndLevel(reconcileArrayDatasets(current, remote)));
      const { repaired, members } = repairCouncilSwapIfNeeded(merged, true);
      if (repaired) {
        merged = deduplicateTeamMembers(members);
      }
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_founding_members", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_founding_members_updated", { detail: merged }));
        window.dispatchEvent(new CustomEvent("src_users_updated"));
      }
      callback(merged);
    }
  });
}

function stripPillarRole(pillars: any[]): InstitutionalPillar[] {
  if (!Array.isArray(pillars)) return [];
  return pillars.map((p) => {
    if (!p || typeof p !== "object") return p;
    const copy = { ...p };
    delete copy.role;
    return copy as InstitutionalPillar;
  });
}

// 5. 4 PILLARS OF STRENGTH (INSTITUTIONAL PATRONS & FACULTY MENTORS)
export function getStoredInstitutionalPillars(): InstitutionalPillar[] {
  if (typeof window === "undefined") return stripPillarRole(initialPillars);
  try {
    const stored = localStorage.getItem("src_pillars_of_strength");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return stripPillarRole(parsed);
    }
  } catch (e) {
    console.warn("Could not read pillars from storage", e);
  }
  return stripPillarRole(initialPillars);
}

export async function saveStoredInstitutionalPillars(pillars: InstitutionalPillar[]): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const cleanedPillars = stripPillarRole(pillars);
    const compacted = await compactPillarsDataset(cleanedPillars);
    const sanitized = cleanUndefined(compacted);
    try {
      localStorage.setItem("src_pillars_of_strength", JSON.stringify(sanitized));
    } catch (lsErr) {
      console.warn("Direct localStorage write notice for pillars, auto-compacting...", lsErr);
    }
    window.dispatchEvent(new CustomEvent("src_pillars_updated", { detail: sanitized }));

    // Direct cloud write to Firestore site_content/pillars_of_strength
    let cloudWriteError: any = null;
    try {
      await saveSiteContentToFirestore("pillars_of_strength", sanitized);
    } catch (err) {
      console.warn("Firestore direct write for pillars failed, enqueuing:", err);
      cloudWriteError = err;
    }
    enqueueCloudWrite("pillars_of_strength", sanitized, `4 Pillars of Strength (${pillars.length} Patrons)`);

    if (cloudWriteError) {
      const errMsg = cloudWriteError?.message || String(cloudWriteError);
      if (errMsg.includes("permission-denied") || errMsg.includes("Missing or insufficient permissions")) {
        throw new Error("Admin session expired. Please refresh the page and sign in again.");
      }
    }
  } catch (e) {
    console.error("Could not save pillars to storage", e);
    throw e;
  }
}

export async function syncInstitutionalPillarsFromFirestore(): Promise<InstitutionalPillar[]> {
  try {
    if (isSessionSyncFresh("pillars_of_strength", 60_000)) {
      const cached = getStoredInstitutionalPillars();
      if (cached.length > 0) return cached;
    }
    if (hasPendingWritesFor("pillars_of_strength")) return getStoredInstitutionalPillars();
    const remote = await getSiteContentFromFirestore<InstitutionalPillar[]>("pillars_of_strength");
    if (remote !== null && Array.isArray(remote) && remote.length > 0) {
      markSessionSynced("pillars_of_strength");
      const current = getStoredInstitutionalPillars();
      const merged = stripPillarRole(reconcileArrayDatasets(current, remote));
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_pillars_of_strength", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_pillars_updated", { detail: merged }));
      }
      return merged;
    }
  } catch {}
  return getStoredInstitutionalPillars();
}

export function subscribeToInstitutionalPillars(callback: (pillars: InstitutionalPillar[]) => void): () => void {
  return subscribeToSiteContent<InstitutionalPillar[]>("pillars_of_strength", (remote) => {
    if (remote !== null && Array.isArray(remote) && remote.length > 0) {
      if (hasPendingWritesFor("pillars_of_strength")) return;
      const current = getStoredInstitutionalPillars();
      const merged = stripPillarRole(reconcileArrayDatasets(current, remote));
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("src_pillars_of_strength", JSON.stringify(merged));
        } catch {}
        window.dispatchEvent(new CustomEvent("src_pillars_updated", { detail: merged }));
      }
      callback(merged);
    }
  });
}
