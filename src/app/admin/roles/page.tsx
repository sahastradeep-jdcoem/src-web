"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { 
  Check, 
  KeyRound, 
  RefreshCw, 
  ShieldAlert, 
  ShieldCheck, 
  UserRound, 
  X, 
  Sparkles, 
  CreditCard, 
  BellRing, 
  Search,
  Building2,
  CheckCircle2,
  AlertCircle,
  Image as ImageIcon,
  Trash2,
  Users
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import {
  getAllAdminAccessFromFirestore,
  saveAdminAccessToFirestore,
  subscribeToAdminAccessFromFirestore,
  revokeAdminAccessFromFirestore,
  deleteAdminAccessFromFirestore,
  getAllUsersFromFirestore,
  findUserByBtIdInFirestore,
  saveSiteContentToFirestore,
  saveAdminRecordToFirestore,
} from "@/lib/firebase/firestore";
import { 
  getStoredClubs, 
  getClubLeaders, 
  getStoredCouncilMembers, 
  getStoredHostingCommittee, 
  getStoredSpokespersons, 
  syncClubsFromFirestore, 
  syncCouncilMembersFromFirestore, 
  syncHostingCommitteeFromFirestore, 
  syncSpokespersonsFromFirestore 
} from "@/lib/councilStore";
import { findRegisteredUserByBtId, lookupUserByBtId } from "@/lib/usersStore";
import { AdminAccessAssignment, AdminAccessClubScope, AdminAccessRole, ADMIN_ROLE_LABELS, normalizeBtId, isEntityOwnedByClub } from "@/types/rbac";
import { ClubItem, TeamMember } from "@/types";
import { UserProfile } from "@/types/auth";

interface LeaderCandidate {
  id: string;
  name: string;
  role: string;
  detectedBtId: string;
  currentBtId: string;
  slotKey: string;
  roleType?: "lead" | "coLead" | "co-lead" | "core";
}

interface ClubCandidateGroup {
  club: ClubItem;
  leaders: LeaderCandidate[];
}

interface OfficerCandidate {
  key: string;
  title: string;
  name: string;
  detectedBtId: string;
  currentBtId: string;
  role: "TREASURER" | "PROTOCOL_OFFICER" | "CHIEF_EDITOR" | "PUBLIC_RELATIONS_OFFICER";
  surface: string;
  source: string;
}

export default function AdminRolesPage() {
  const { isOwner, user } = useAuth();
  const [assignments, setAssignments] = useState<AdminAccessAssignment[]>([]);
  const [clubs, setClubs] = useState<ClubItem[]>(() => getStoredClubs());
  const [officers, setOfficers] = useState<TeamMember[]>([]);
  const [registeredUsers, setRegisteredUsers] = useState<UserProfile[]>([]);
  const [asyncNames, setAsyncNames] = useState<Record<string, string>>({});
  
  // Editable BT ID overrides mapped by slot key
  const [btIdOverrides, setBtIdOverrides] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Manual Custom Role Grant form
  const [manualBtId, setManualBtId] = useState("");
  const [manualRole, setManualRole] = useState<AdminAccessRole>("CLUB_OWNER");
  const [manualClubId, setManualClubId] = useState("");

  // Load latest data from Firestore and stores
  const loadData = useCallback(async () => {
    try {
      const [remoteClubs, remoteCouncil, remoteHosting, remoteSpokespersons, remoteAssignments, remoteUsers] = await Promise.all([
        syncClubsFromFirestore(),
        syncCouncilMembersFromFirestore(),
        syncHostingCommitteeFromFirestore(),
        syncSpokespersonsFromFirestore(),
        getAllAdminAccessFromFirestore(),
        getAllUsersFromFirestore(),
      ]);

      if (remoteClubs && remoteClubs.length > 0) setClubs(remoteClubs);
      else setClubs(getStoredClubs());

      const combinedOfficers = [
        ...(remoteCouncil && remoteCouncil.length > 0 ? remoteCouncil : getStoredCouncilMembers()),
        ...(remoteHosting && remoteHosting.length > 0 ? remoteHosting : getStoredHostingCommittee()),
        ...(remoteSpokespersons && remoteSpokespersons.length > 0 ? remoteSpokespersons : getStoredSpokespersons()),
      ];
      setOfficers(combinedOfficers);
      if (remoteAssignments && remoteAssignments.length > 0) {
        setAssignments(remoteAssignments);
        try {
          localStorage.setItem("src_admin_access_cache", JSON.stringify(remoteAssignments));
        } catch {}
      } else {
        try {
          const cached = localStorage.getItem("src_admin_access_cache");
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              setAssignments(parsed);
            }
          }
        } catch {}
      }
      if (remoteUsers && remoteUsers.length > 0) setRegisteredUsers(remoteUsers);
    } catch {
      setNotice({ message: "Notice: Synchronizing latest administrative datasets from Firestore.", type: "info" });
    }
  }, []);

  const isAuthorizedAdmin = Boolean(
    isOwner ||
    user?.role === "COUNCIL_ADMIN" ||
    user?.adminAccess?.role === "OWNER"
  );

  useEffect(() => {
    loadData();
    const unsubscribe = subscribeToAdminAccessFromFirestore((remote) => {
      if (Array.isArray(remote)) {
        setAssignments(remote);
      }
    });
    return () => unsubscribe();
  }, [loadData]);

  // Map of active assignments keyed by normalized BT ID
  const activeAssignmentsByBtId = useMemo(() => {
    const map = new Map<string, AdminAccessAssignment>();
    assignments.forEach((assignment) => {
      const cleanBt = normalizeBtId(assignment.btId);
      if (cleanBt && assignment.active !== false) {
        const existing = map.get(cleanBt);
        if (!existing) {
          map.set(cleanBt, assignment);
        } else if (existing.role === "CLUB_OWNER" && assignment.role === "CLUB_OWNER") {
          const combinedClubs = [
            ...(existing.clubs || (existing.clubId ? [{ id: existing.clubId, slug: existing.clubSlug || "", name: existing.clubName || "" }] : [])),
            ...(assignment.clubs || (assignment.clubId ? [{ id: assignment.clubId, slug: assignment.clubSlug || "", name: assignment.clubName || "" }] : [])),
          ];
          const uniqueClubs = Array.from(new Map(combinedClubs.map((c) => [c.id || c.slug, c])).values());
          map.set(cleanBt, {
            ...existing,
            clubs: uniqueClubs,
            clubIds: uniqueClubs.map((c) => c.id).filter(Boolean),
            clubSlugs: uniqueClubs.map((c) => c.slug).filter(Boolean),
            clubNames: uniqueClubs.map((c) => c.name).filter(Boolean),
            clubName: uniqueClubs.map((c) => c.name).join(", "),
          });
        }
      }
    });
    return map;
  }, [assignments]);

  // Sorted assignments (newest updated/granted first)
  const sortedAssignments = useMemo(() => {
    const toMillis = (val: unknown): number => {
      if (!val) return 0;
      if (typeof val === "number") return Number.isFinite(val) ? val : 0;
      if (typeof val === "string") return new Date(val).getTime() || 0;
      if (typeof val === "object") {
        const obj = val as { toDate?: () => Date; seconds?: number };
        if (typeof obj.toDate === "function") return obj.toDate().getTime() || 0;
        if (typeof obj.seconds === "number") return obj.seconds * 1000;
      }
      return 0;
    };
    return [...assignments].sort((a, b) => {
      const timeB = Math.max(toMillis(b.updatedAt), toMillis(b.grantedAt));
      const timeA = Math.max(toMillis(a.updatedAt), toMillis(a.grantedAt));
      return timeB - timeA;
    });
  }, [assignments]);

  // Comprehensive name lookup map built from Canonical records, Club Rosters, Officers, and Registered Users
  const nameLookupMap = useMemo(() => {
    const map = new Map<string, string>();

    // 1. Canonical council registry
    try {
      const canonical = require("@/data/canonicalCouncil.json");
      if (Array.isArray(canonical)) {
        canonical.forEach((c: any) => {
          const cleanBt = normalizeBtId(c.btId);
          if (cleanBt && c.name && !map.has(cleanBt)) {
            map.set(cleanBt, String(c.name).trim());
          }
        });
      }
    } catch {}

    // 2. Officers (Council, Hosting, Spokespersons)
    officers.forEach((o) => {
      const cleanBt = normalizeBtId(o.btId);
      if (cleanBt && o.name && !map.has(cleanBt)) {
        map.set(cleanBt, String(o.name).trim());
      }
    });

    // 3. Chartered Clubs (Leaders & Members)
    clubs.forEach((c) => {
      const leaders = getClubLeaders(c);
      leaders.forEach((l) => {
        const cleanBt = normalizeBtId(l.btId);
        if (cleanBt && l.name && !map.has(cleanBt)) {
          map.set(cleanBt, String(l.name).trim());
        }
      });
      if (Array.isArray(c.members)) {
        c.members.forEach((m) => {
          const cleanBt = normalizeBtId(m.btId);
          if (cleanBt && m.name && !map.has(cleanBt)) {
            map.set(cleanBt, String(m.name).trim());
          }
        });
      }
    });

    // 4. Registered users (authoritative from Firestore /users collection)
    registeredUsers.forEach((u) => {
      const cleanBt = normalizeBtId(u.btId);
      const name = String(u.name || (u as any).displayName || "").trim();
      if (cleanBt && name) {
        map.set(cleanBt, name);
      }
      if (u.uid && name && !map.has(u.uid)) {
        map.set(u.uid, name);
      }
    });

    return map;
  }, [officers, clubs, registeredUsers]);

  // Dynamically resolve names for any assignments missing in local memory
  useEffect(() => {
    if (!assignments || assignments.length === 0) return;
    const unresolved = assignments.filter((a) => {
      const cleanBt = normalizeBtId(a.btId);
      const hasName = Boolean(
        a.name ||
        (cleanBt && nameLookupMap.get(cleanBt)) ||
        (cleanBt && asyncNames[cleanBt]) ||
        (a.uid && nameLookupMap.get(a.uid))
      );
      return !hasName && Boolean(cleanBt);
    });

    if (unresolved.length === 0) return;

    let isMounted = true;
    unresolved.forEach(async (a) => {
      const cleanBt = normalizeBtId(a.btId);
      if (!cleanBt) return;
      try {
        const u = await findUserByBtIdInFirestore(cleanBt);
        if (isMounted && u && (u.name || (u as any).displayName)) {
          const resolved = String(u.name || (u as any).displayName || "").trim();
          if (resolved) {
            setAsyncNames((prev) => ({ ...prev, [cleanBt]: resolved }));
          }
        }
      } catch {}
    });

    return () => {
      isMounted = false;
    };
  }, [assignments, nameLookupMap, asyncNames]);

  // Compute club candidate groups (Supports any number of leaders per club)
  const clubCandidateGroups = useMemo<ClubCandidateGroup[]>(() => {
    return clubs.map((club) => {
      const rawLeaders = getClubLeaders(club);

      // If club has defined leaders in roster, map all of them
      const leadersList: LeaderCandidate[] = rawLeaders.map((leader, idx) => {
        const slotKey = `club:${club.id}:leader:${idx}`;
        const detectedBt = normalizeBtId(leader.btId);
        return {
          id: leader.id || `leader-${idx}`,
          name: leader.name,
          role: leader.role || (idx === 0 ? "Club Head" : "Club Co-Head"),
          detectedBtId: detectedBt,
          currentBtId: btIdOverrides[slotKey] !== undefined ? btIdOverrides[slotKey] : detectedBt,
          slotKey,
          roleType: leader.roleType,
        };
      });

      // If no leaders are found in club roster, provide fallback Head and Co-Head placeholder slots
      if (leadersList.length === 0) {
        const headSlot = `club:${club.id}:leader:0`;
        const coHeadSlot = `club:${club.id}:leader:1`;
        leadersList.push({
          id: "fallback-head",
          name: "Club Head (Unspecified)",
          role: "Club Head",
          detectedBtId: "",
          currentBtId: btIdOverrides[headSlot] || "",
          slotKey: headSlot,
          roleType: "lead",
        });
        leadersList.push({
          id: "fallback-cohead",
          name: "Club Co-Head (Unspecified)",
          role: "Club Co-Head",
          detectedBtId: "",
          currentBtId: btIdOverrides[coHeadSlot] || "",
          slotKey: coHeadSlot,
          roleType: "co-lead",
        });
      }

      return {
        club,
        leaders: leadersList,
      };
    });
  }, [clubs, btIdOverrides]);

  // Compute Treasurer and Protocol Officers
  const officerCandidates = useMemo<OfficerCandidate[]>(() => {
    const list: OfficerCandidate[] = [];

    // 1. Treasurer
    const treasurers = officers.filter((m) => /treasurer/i.test(m.role || ""));
    if (treasurers.length > 0) {
      treasurers.forEach((t, idx) => {
        const slotKey = `officer:treasurer:${idx}`;
        const detectedBt = normalizeBtId(t.btId);
        list.push({
          key: slotKey,
          title: "Treasurer",
          name: t.name,
          detectedBtId: detectedBt,
          currentBtId: btIdOverrides[slotKey] !== undefined ? btIdOverrides[slotKey] : detectedBt,
          role: "TREASURER",
          surface: "Payments Surface Only",
          source: t.role || "Treasurer",
        });
      });
    } else {
      // Fallback placeholder slot so owner can assign manually
      const slotKey = "officer:treasurer:fallback";
      list.push({
        key: slotKey,
        title: "Treasurer",
        name: "Appointed Treasurer",
        detectedBtId: "",
        currentBtId: btIdOverrides[slotKey] || "",
        role: "TREASURER",
        surface: "Payments Surface Only",
        source: "Council Office",
      });
    }

    // 2. Protocol & Operations Officer
    const protocolOfficers = officers.filter((m) => /protocol|operations|hospitality/i.test(m.role || ""));
    if (protocolOfficers.length > 0) {
      protocolOfficers.forEach((p, idx) => {
        const slotKey = `officer:protocol:${idx}`;
        const detectedBt = normalizeBtId(p.btId);
        list.push({
          key: slotKey,
          title: "Protocol Officer",
          name: p.name,
          detectedBtId: detectedBt,
          currentBtId: btIdOverrides[slotKey] !== undefined ? btIdOverrides[slotKey] : detectedBt,
          role: "PROTOCOL_OFFICER",
          surface: "SRC Operations Surface Only",
          source: p.role || "Protocol Officer",
        });
      });
    } else {
      // Fallback placeholder slot so owner can assign manually
      const slotKey = "officer:protocol:fallback";
      list.push({
        key: slotKey,
        title: "Protocol Officer",
        name: "Appointed Protocol / Operations Officer",
        detectedBtId: "",
        currentBtId: btIdOverrides[slotKey] || "",
        role: "PROTOCOL_OFFICER",
        surface: "SRC Operations Surface Only",
        source: "Council Office",
      });
    }

    // 3. Chief Editor (Visual & Media Gallery Studio)
    const chiefEditors = officers.filter((m) =>
      /chief\s*editor|editor|editorial|media\s*lead|creative\s*director|photography\s*head/i.test(m.role || "")
    );
    if (chiefEditors.length > 0) {
      chiefEditors.forEach((e, idx) => {
        const slotKey = `officer:chief_editor:${idx}`;
        const detectedBt = normalizeBtId(e.btId);
        list.push({
          key: slotKey,
          title: "Chief Editor",
          name: e.name,
          detectedBtId: detectedBt,
          currentBtId: btIdOverrides[slotKey] !== undefined ? btIdOverrides[slotKey] : detectedBt,
          role: "CHIEF_EDITOR",
          surface: "Gallery Surface Only",
          source: e.role || "Chief Editor",
        });
      });
    } else {
      // Fallback placeholder slot so owner can assign manually
      const slotKey = "officer:chief_editor:fallback";
      list.push({
        key: slotKey,
        title: "Chief Editor",
        name: "Appointed Chief Editor",
        detectedBtId: "",
        currentBtId: btIdOverrides[slotKey] || "",
        role: "CHIEF_EDITOR",
        surface: "Gallery Surface Only",
        source: "Council Office",
      });
    }

    // 4. Public Relations Officer (Active Users Directory & Membership)
    const proOfficers = officers.filter((m) =>
      /public\s*relations|pr\s*officer|pro\b|publicity|spokesperson|pr\s*lead/i.test(m.role || "")
    );
    if (proOfficers.length > 0) {
      proOfficers.forEach((p, idx) => {
        const slotKey = `officer:pro:${idx}`;
        const detectedBt = normalizeBtId(p.btId);
        list.push({
          key: slotKey,
          title: "Public Relations Officer",
          name: p.name,
          detectedBtId: detectedBt,
          currentBtId: btIdOverrides[slotKey] !== undefined ? btIdOverrides[slotKey] : detectedBt,
          role: "PUBLIC_RELATIONS_OFFICER",
          surface: "Active Users & Inquiries",
          source: p.role || "Public Relations Officer",
        });
      });
    } else {
      // Fallback placeholder slot so owner can assign manually
      const slotKey = "officer:pro:fallback";
      list.push({
        key: slotKey,
        title: "Public Relations Officer",
        name: "Appointed Public Relations Officer",
        detectedBtId: "",
        currentBtId: btIdOverrides[slotKey] || "",
        role: "PUBLIC_RELATIONS_OFFICER",
        surface: "Active Users & Inquiries",
        source: "Council Office",
      });
    }

    return list;
  }, [officers, btIdOverrides]);

  if (!isAuthorizedAdmin) {
    return (
      <div className="rounded-3xl border border-rose-200 bg-rose-50 p-10 text-center text-rose-900 shadow-xs">
        <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-rose-600" />
        <h1 className="font-heading text-2xl font-extrabold">Owner Access Required</h1>
        <p className="mt-2 text-sm text-rose-700">
          Role assignments and access control configuration can only be managed by the primary council owner.
        </p>
      </div>
    );
  }

  // Grant role access to a BT ID, Staff ID, or Email (Supports multiple clubs per Club Owner)
  const grantAccess = async (
    rawBtId: string,
    role: AdminAccessRole,
    club?: Pick<ClubItem, "id" | "slug" | "name">,
    slotKey?: string,
    candidateName?: string
  ) => {
    const rawTrimmed = (rawBtId || "").trim();
    if (!rawTrimmed) {
      setNotice({ message: "Please provide a valid BT ID, Staff ID, or Email.", type: "error" });
      return;
    }

    const isEmail = rawTrimmed.includes("@");
    const cleanBt = isEmail ? rawTrimmed.toLowerCase() : normalizeBtId(rawTrimmed);

    const currentBusyKey = slotKey || cleanBt;
    setBusyKey(currentBusyKey);

    try {
      // Check if user is already registered in local cache or Firestore
      const localUser = isEmail
        ? registeredUsers.find((u) => u.email?.toLowerCase() === cleanBt)
        : findRegisteredUserByBtId(cleanBt) || registeredUsers.find((u) => u.employeeId?.toUpperCase() === cleanBt);
      const remoteUser = localUser || (isEmail ? undefined : await lookupUserByBtId(cleanBt));
      const uid = remoteUser?.uid || "";
      const email = remoteUser?.email || (isEmail ? cleanBt : undefined);
      const resolvedName =
        candidateName ||
        (!isEmail ? nameLookupMap.get(cleanBt) : "") ||
        remoteUser?.name ||
        (remoteUser as any)?.displayName ||
        "";

      const now = new Date().toISOString();

      // Find any existing active assignment for this user to support multiple club ownership
      const existingAssignment = assignments.find((a) => {
        const cleanA = normalizeBtId(a.btId);
        return (cleanBt && cleanA === cleanBt) || (uid && a.uid === uid) || (email && a.email?.toLowerCase().trim() === email.toLowerCase().trim());
      });

      let clubId = club?.id;
      let clubSlug = club?.slug;
      let clubName = club?.name;
      let clubIds: string[] | undefined = club?.id ? [club.id] : undefined;
      let clubSlugs: string[] | undefined = club?.slug ? [club.slug] : undefined;
      let clubNames: string[] | undefined = club?.name ? [club.name] : undefined;
      let clubsList: AdminAccessClubScope[] | undefined = club ? [{ id: club.id, slug: club.slug, name: club.name }] : undefined;

      if (role === "CLUB_OWNER" && club) {
        const existingClubs: AdminAccessClubScope[] = [];
        const seen = new Set<string>();

        const addClubToSet = (c?: { id?: string; slug?: string; name?: string }) => {
          if (!c || (!c.id && !c.slug)) return;
          const key = (c.id || c.slug || "").toLowerCase().trim();
          if (seen.has(key)) return;
          seen.add(key);
          existingClubs.push({
            id: c.id || c.slug || "",
            slug: c.slug || c.id || "",
            name: c.name || c.slug || "Club",
          });
        };

        if (existingAssignment && existingAssignment.role === "CLUB_OWNER" && existingAssignment.active !== false) {
          if (existingAssignment.clubs && Array.isArray(existingAssignment.clubs)) {
            existingAssignment.clubs.forEach(addClubToSet);
          } else if (existingAssignment.clubId || existingAssignment.clubSlug) {
            addClubToSet({
              id: existingAssignment.clubId,
              slug: existingAssignment.clubSlug,
              name: existingAssignment.clubName,
            });
          }
        }

        addClubToSet(club);

        clubsList = existingClubs;
        clubIds = clubsList.map((c) => c.id).filter(Boolean);
        clubSlugs = clubsList.map((c) => c.slug).filter(Boolean);
        clubNames = clubsList.map((c) => c.name).filter(Boolean);
        clubId = clubsList[0]?.id;
        clubSlug = clubsList[0]?.slug;
        clubName = clubNames.join(", ");
      }

      await saveAdminAccessToFirestore({
        btId: isEmail ? (remoteUser?.btId || remoteUser?.employeeId || cleanBt) : cleanBt,
        uid: uid || cleanBt,
        email: email || undefined,
        role,
        name: resolvedName || undefined,
        clubId,
        clubSlug,
        clubName,
        clubIds,
        clubSlugs,
        clubNames,
        clubs: clubsList,
        active: true,
        grantedBy: user?.email || user?.uid || "owner",
        grantedAt: existingAssignment?.grantedAt || now,
        updatedAt: now,
      });

      if (role === "OWNER" && email) {
        await saveAdminRecordToFirestore(email.toLowerCase(), {
          role: "OWNER",
          uid,
          active: true,
        });
      }

      const assignedClubDisplay = clubsList && clubsList.length > 1
        ? clubsList.map((c) => c.name).join(", ")
        : club?.name ? ` (${club.name})` : "";

      setNotice({
        message: `${ADMIN_ROLE_LABELS[role]} clearance granted to ${resolvedName ? `${resolvedName} (${cleanBt})` : cleanBt}${assignedClubDisplay ? ` [${assignedClubDisplay}]` : ""}${uid ? " (Linked to account)" : " (Awaiting user sign-in)"}.`,
        type: "success",
      });
      await loadData();
    } catch (err: any) {
      setNotice({ message: err?.message || "Failed to grant role clearance.", type: "error" });
    } finally {
      setBusyKey(null);
    }
  };

  // Revoke role access (or remove a single club from multi-club owner)
  const revokeAccess = async (cleanBt: string, uid?: string, slotKey?: string, clubIdOrSlugToRevoke?: string) => {
    const currentBusyKey = slotKey || cleanBt;
    setBusyKey(currentBusyKey);
    try {
      if (clubIdOrSlugToRevoke) {
        const existing = assignments.find((a) => {
          const aClean = normalizeBtId(a.btId);
          return (cleanBt && aClean === cleanBt) || (uid && a.uid === uid);
        });

        if (existing && existing.role === "CLUB_OWNER" && existing.active !== false) {
          const currentClubs: AdminAccessClubScope[] = existing.clubs && existing.clubs.length > 0
            ? existing.clubs
            : (existing.clubId || existing.clubSlug)
            ? [{ id: existing.clubId || "", slug: existing.clubSlug || "", name: existing.clubName || "Club" }]
            : [];

          const remainingClubs = currentClubs.filter(
            (c) => c.id !== clubIdOrSlugToRevoke && c.slug !== clubIdOrSlugToRevoke
          );

          if (remainingClubs.length > 0) {
            const clubIds = remainingClubs.map((c) => c.id).filter(Boolean);
            const clubSlugs = remainingClubs.map((c) => c.slug).filter(Boolean);
            const clubNames = remainingClubs.map((c) => c.name).filter(Boolean);

            await saveAdminAccessToFirestore({
              ...existing,
              clubId: remainingClubs[0].id,
              clubSlug: remainingClubs[0].slug,
              clubName: clubNames.join(", "),
              clubIds,
              clubSlugs,
              clubNames,
              clubs: remainingClubs,
              updatedAt: new Date().toISOString(),
            });

            setNotice({
              message: `Removed club access. Remaining assigned clubs: ${clubNames.join(", ")}.`,
              type: "success",
            });
            await loadData();
            return;
          }
        }
      }

      await revokeAdminAccessFromFirestore(cleanBt, user?.email || user?.uid || "owner", uid);
      setNotice({ message: `Access revoked for ${cleanBt}.`, type: "success" });
      await loadData();
    } catch {
      setNotice({ message: "Failed to revoke role access.", type: "error" });
    } finally {
      setBusyKey(null);
    }
  };

  // Delete role record permanently from Firestore
  const deleteAccess = async (cleanBt: string, uid?: string, email?: string) => {
    if (!window.confirm("Permanently delete this administrative role record from Firestore?")) {
      return;
    }
    const currentBusyKey = cleanBt || uid || email || "delete";
    setBusyKey(currentBusyKey);
    try {
      await deleteAdminAccessFromFirestore(cleanBt, uid, email);
      setAssignments((prev) =>
        prev.filter((a) => {
          const aBt = normalizeBtId(a.btId);
          if (cleanBt && aBt === cleanBt) return false;
          if (uid && a.uid === uid) return false;
          if (email && a.email && a.email.toLowerCase().trim() === email.toLowerCase().trim()) return false;
          return true;
        })
      );
      setNotice({ message: "Administrative record deleted permanently.", type: "success" });
      await loadData();
    } catch {
      setNotice({ message: "Failed to delete administrative record.", type: "error" });
    } finally {
      setBusyKey(null);
    }
  };

  // 1-Click Global Tenure Grant (Aggregates multiple clubs per student)
  const handleGrantAllTenure = async () => {
    setBusyKey("bulk_tenure");
    let count = 0;
    const now = new Date().toISOString();

    try {
      // 1. Group all club leaders by normalized BT ID to support multi-club ownership
      const clubAssignmentsByBt = new Map<string, {
        uid: string;
        name: string;
        clubs: AdminAccessClubScope[];
      }>();

      for (const group of clubCandidateGroups) {
        for (const leader of group.leaders) {
          if (leader.currentBtId) {
            const cleanBt = normalizeBtId(leader.currentBtId);
            if (cleanBt) {
              const matched = findRegisteredUserByBtId(cleanBt);
              const resolvedName = leader.name || nameLookupMap.get(cleanBt) || matched?.name || "";
              const entry = clubAssignmentsByBt.get(cleanBt) || {
                uid: matched?.uid || cleanBt,
                name: resolvedName,
                clubs: [],
              };
              if (!entry.clubs.some((c) => c.id === group.club.id || c.slug === group.club.slug)) {
                entry.clubs.push({
                  id: group.club.id,
                  slug: group.club.slug,
                  name: group.club.name,
                });
              }
              clubAssignmentsByBt.set(cleanBt, entry);
            }
          }
        }
      }

      // Save unified club owner assignments
      for (const [cleanBt, entry] of clubAssignmentsByBt.entries()) {
        const clubIds = entry.clubs.map((c) => c.id).filter(Boolean);
        const clubSlugs = entry.clubs.map((c) => c.slug).filter(Boolean);
        const clubNames = entry.clubs.map((c) => c.name).filter(Boolean);
        await saveAdminAccessToFirestore({
          btId: cleanBt,
          uid: entry.uid,
          role: "CLUB_OWNER",
          name: entry.name || undefined,
          clubId: entry.clubs[0]?.id,
          clubSlug: entry.clubs[0]?.slug,
          clubName: clubNames.join(", "),
          clubIds,
          clubSlugs,
          clubNames,
          clubs: entry.clubs,
          active: true,
          grantedBy: user?.email || "owner",
          grantedAt: now,
          updatedAt: now,
        });
        count++;
      }

      // 2. Grant Treasurer, Protocol Officers, Chief Editor & PRO
      for (const officer of officerCandidates) {
        if (officer.currentBtId) {
          const cleanBt = normalizeBtId(officer.currentBtId);
          if (cleanBt) {
            const matched = findRegisteredUserByBtId(cleanBt);
            const resolvedName = officer.name || nameLookupMap.get(cleanBt) || matched?.name || "";
            await saveAdminAccessToFirestore({
              btId: cleanBt,
              uid: matched?.uid || cleanBt,
              role: officer.role,
              name: resolvedName || undefined,
              active: true,
              grantedBy: user?.email || "owner",
              grantedAt: now,
              updatedAt: now,
            });
            count++;
          }
        }
      }

      setNotice({
        message: `Tenure synchronization complete: ${count} role assignment(s) provisioned and synced to Firestore.`,
        type: "success",
      });
      await loadData();
    } catch (err: any) {
      setNotice({ message: err?.message || "Failed to execute bulk tenure grant.", type: "error" });
    } finally {
      setBusyKey(null);
    }
  };

  // Filtered clubs for search
  const filteredClubGroups = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return clubCandidateGroups;
    return clubCandidateGroups.filter((g) => 
      g.club.name.toLowerCase().includes(q) ||
      g.club.category.toLowerCase().includes(q) ||
      g.leaders.some(
        (l) =>
          l.name.toLowerCase().includes(q) ||
          l.currentBtId.toLowerCase().includes(q) ||
          l.role.toLowerCase().includes(q)
      )
    );
  }, [clubCandidateGroups, searchQuery]);

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#E78023]">
              Owner Control Plane
            </span>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700 border border-emerald-200">
              Live Firestore Sync
            </span>
          </div>
          <h1 className="font-heading text-3xl font-extrabold text-[#17458F]">
            Roles &amp; Access Control
          </h1>
          <p className="mt-1 max-w-3xl text-xs text-slate-500 font-medium">
            Manage institutional access across JDCOEM student leadership. All roles are strictly controlled by the owner via official student BT IDs.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button
            onClick={loadData}
            variant="outline"
            size="sm"
            className="gap-1.5"
            title="Refresh from cloud"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </Button>

          <Button
            onClick={handleGrantAllTenure}
            disabled={busyKey === "bulk_tenure"}
            variant="primary"
            size="sm"
            className="gap-2 shadow-xs cursor-pointer font-bold"
          >
            <KeyRound className="h-4 w-4" />
            <span>{busyKey === "bulk_tenure" ? "Syncing Tenure…" : "Grant Detected Tenure Access (1-Click)"}</span>
          </Button>
        </div>
      </div>

      {/* Global Notification Banner */}
      {notice && (
        <div
          className={`flex items-center justify-between rounded-2xl px-4 py-3 text-xs font-semibold shadow-2xs border ${
            notice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : notice.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-900"
              : "border-blue-200 bg-blue-50 text-blue-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
            )}
            <span>{notice.message}</span>
          </div>
          <button onClick={() => setNotice(null)} aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* SECTION 1: TREASURER, PROTOCOL, CHIEF EDITOR & PUBLIC RELATIONS OFFICER ACCESS */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#17458F]" />
              <h2 className="font-heading text-lg font-extrabold text-slate-900">
                Treasurer, Protocol, Chief Editor &amp; Public Relations Officer Access
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Auto-detected from active Council, Hosting, and Spokespersons rosters. BT IDs can be edited manually before granting.
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {officerCandidates.map((officer) => {
            const cleanBt = normalizeBtId(officer.currentBtId);
            const activeGrant = cleanBt ? activeAssignmentsByBtId.get(cleanBt) : null;
            const isGrantActive = activeGrant && activeGrant.role === officer.role;
            const isBusy = busyKey === officer.key || busyKey === cleanBt;

            return (
              <div
                key={officer.key}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-white border border-slate-200 shadow-2xs">
                        {officer.role === "TREASURER" ? (
                          <CreditCard className="h-5 w-5 text-emerald-600" />
                        ) : officer.role === "PROTOCOL_OFFICER" ? (
                          <BellRing className="h-5 w-5 text-indigo-600" />
                        ) : officer.role === "CHIEF_EDITOR" ? (
                          <ImageIcon className="h-5 w-5 text-purple-600" />
                        ) : (
                          <Users className="h-5 w-5 text-[#17458F]" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-sm text-slate-900">{officer.title}</h3>
                          <Badge
                            variant={
                              officer.role === "TREASURER"
                                ? "success"
                                : officer.role === "PROTOCOL_OFFICER"
                                ? "navy"
                                : officer.role === "CHIEF_EDITOR"
                                ? "purple"
                                : "navy"
                            }
                            size="sm"
                          >
                            {officer.surface}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-500 font-medium">{officer.name}</p>
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                        isGrantActive
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-200 text-slate-600 border-slate-300"
                      }`}
                    >
                      {isGrantActive ? "Active Access" : "Not Granted"}
                    </span>
                  </div>

                  {/* BT ID Input & Controls */}
                  <div className="space-y-1.5 pt-1">
                    <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                      Student BT ID
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={officer.currentBtId}
                        onChange={(e) => {
                          const val = e.target.value.toUpperCase();
                          setBtIdOverrides((prev) => ({ ...prev, [officer.key]: val }));
                        }}
                        placeholder="e.g. BT210115DS"
                        className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-800 uppercase focus:border-[#17458F] focus:outline-hidden"
                      />
                      {officer.detectedBtId && officer.currentBtId !== officer.detectedBtId && (
                        <button
                          type="button"
                          onClick={() => {
                            setBtIdOverrides((prev) => ({ ...prev, [officer.key]: officer.detectedBtId }));
                          }}
                          className="text-[10px] font-bold text-[#17458F] hover:underline whitespace-nowrap"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                    {officer.detectedBtId ? (
                      <p className="text-[10px] text-slate-400">
                        Roster detected BT ID: <span className="font-mono font-bold text-[#E78023]">{officer.detectedBtId}</span>
                      </p>
                    ) : (
                      <p className="text-[10px] text-amber-600 font-medium">
                        * BT ID missing in roster; please type manually.
                      </p>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-400">
                    Source: {officer.source}
                  </span>

                  <div className="flex items-center gap-2">
                    {isGrantActive && (
                      <Button
                        onClick={() => revokeAccess(cleanBt, activeGrant?.uid, officer.key)}
                        disabled={isBusy}
                        size="sm"
                        variant="danger"
                        className="cursor-pointer"
                      >
                        Revoke
                      </Button>
                    )}

                    <Button
                      onClick={() => grantAccess(officer.currentBtId, officer.role, undefined, officer.key, officer.name)}
                      disabled={isBusy || !cleanBt}
                      size="sm"
                      variant={isGrantActive ? "outline" : "primary"}
                      className="cursor-pointer font-bold gap-1.5"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{isBusy ? "Updating…" : isGrantActive ? "Update BT ID" : "Grant Access"}</span>
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 2: CLUB OWNERS SECTION */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[#E78023]" />
              <h2 className="font-heading text-lg font-extrabold text-slate-900">
                Club Owners Access (Club-Wise Heads &amp; Co-Heads)
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Access is strictly scoped to each club&apos;s events, listings, registrations, certificates, and payments.
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search club or leader…"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-[#17458F] focus:outline-hidden"
            />
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          {filteredClubGroups.map((group) => {
            const validLeaderBts = group.leaders
              .map((l) => normalizeBtId(l.currentBtId))
              .filter(Boolean);

            const isClubBusy = busyKey === `club:${group.club.id}:all`;

            // 1-Click Grant for this entire club (all detected/assigned leaders)
            const handleGrantWholeClub = async () => {
              setBusyKey(`club:${group.club.id}:all`);
              try {
                for (const leader of group.leaders) {
                  const cleanBt = normalizeBtId(leader.currentBtId);
                  if (cleanBt) {
                    await grantAccess(cleanBt, "CLUB_OWNER", group.club, leader.slotKey);
                  }
                }
              } finally {
                setBusyKey(null);
              }
            };

            return (
              <div
                key={group.club.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-4"
              >
                {/* Club Header */}
                <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-xl bg-white border border-slate-200 text-[#17458F] shrink-0">
                      <Building2 className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-sm text-slate-900 truncate">{group.club.name}</h3>
                        <span className="text-[10px] font-semibold text-slate-400">
                          ({group.leaders.length} {group.leaders.length === 1 ? "leader" : "leaders"})
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 font-medium">{group.club.category}</p>
                    </div>
                  </div>

                  <Button
                    onClick={handleGrantWholeClub}
                    disabled={isClubBusy || validLeaderBts.length === 0}
                    size="sm"
                    variant="outline"
                    className="text-xs font-bold text-[#17458F] border-[#17458F]/30 hover:bg-blue-50 cursor-pointer"
                  >
                    {isClubBusy ? "Granting…" : "Grant Club Access"}
                  </Button>
                </div>

                {/* Leaders Section - dynamically renders 1, 2, 3+ leaders */}
                <div className="space-y-3">
                  {group.leaders.map((leader, lIdx) => {
                    const cleanBt = normalizeBtId(leader.currentBtId);
                    const activeGrant = cleanBt ? activeAssignmentsByBtId.get(cleanBt) : null;
                    const isActive = Boolean(
                      activeGrant && 
                      activeGrant.role === "CLUB_OWNER" && 
                      activeGrant.active !== false &&
                      isEntityOwnedByClub(group.club, activeGrant)
                    );
                    const isLeaderBusy = busyKey === leader.slotKey;

                    return (
                      <div 
                        key={leader.id || leader.slotKey} 
                        className="rounded-xl bg-white p-3.5 border border-slate-200/70 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <UserRound className={`h-3.5 w-3.5 shrink-0 ${lIdx === 0 ? "text-[#17458F]" : "text-[#E78023]"}`} />
                            <span className="text-xs font-bold text-slate-800 truncate">
                              {leader.name}
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium shrink-0">
                              ({leader.role})
                            </span>
                          </div>

                          <span
                            className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full border shrink-0 ${
                              isActive
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-slate-100 text-slate-500 border-slate-200"
                            }`}
                          >
                            {isActive ? "Active" : "Unassigned"}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={leader.currentBtId}
                            onChange={(e) => {
                              const val = e.target.value.toUpperCase();
                              setBtIdOverrides((prev) => ({ ...prev, [leader.slotKey]: val }));
                            }}
                            placeholder="BT ID (e.g. BT210115DS)"
                            className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-slate-800 focus:border-[#17458F] focus:outline-hidden"
                          />

                          {isActive ? (
                            <Button
                              onClick={() => revokeAccess(cleanBt, activeGrant?.uid, leader.slotKey, group.club.id)}
                              disabled={isLeaderBusy}
                              size="sm"
                              variant="danger"
                              className="h-8 px-2.5 text-xs cursor-pointer"
                            >
                              Revoke
                            </Button>
                          ) : (
                            <Button
                              onClick={() => grantAccess(cleanBt, "CLUB_OWNER", group.club, leader.slotKey, leader.name)}
                              disabled={isLeaderBusy || !cleanBt}
                              size="sm"
                              variant="primary"
                              className="h-8 px-2.5 text-xs font-bold cursor-pointer"
                            >
                              {isLeaderBusy ? "Saving…" : "Grant"}
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 3: MANUAL CUSTOM ROLE GRANT */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div>
          <h2 className="font-heading text-lg font-extrabold text-slate-900">
            Manual Administrative Clearance Grant
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manually grant console access to any student BT ID, faculty employee ID, or authenticated college email.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700 uppercase">Student BT ID / Staff ID / Email</label>
            <input
              type="text"
              value={manualBtId}
              onChange={(e) => setManualBtId(e.target.value)}
              placeholder="e.g. BT210115DS or takhan@jdcoem.ac.in"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs font-bold text-slate-800 focus:border-[#17458F] focus:outline-hidden"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700 uppercase">Console Role</label>
            <select
              value={manualRole}
              onChange={(e) => setManualRole(e.target.value as AdminAccessRole)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-[#17458F] focus:outline-hidden"
            >
              <option value="CLUB_OWNER">Club Owner</option>
              <option value="TREASURER">Treasurer</option>
              <option value="PROTOCOL_OFFICER">Protocol Officer</option>
              <option value="CHIEF_EDITOR">Chief Editor</option>
              <option value="PUBLIC_RELATIONS_OFFICER">Public Relations Officer</option>
              <option value="OWNER">Owner (Full Governance)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700 uppercase">Club Scope</label>
            <select
              value={manualClubId}
              onChange={(e) => setManualClubId(e.target.value)}
              disabled={manualRole !== "CLUB_OWNER"}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 disabled:opacity-50 focus:border-[#17458F] focus:outline-hidden"
            >
              <option value="">Select Club…</option>
              {clubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <Button
            onClick={() => {
              const matchedClub = clubs.find((c) => c.id === manualClubId);
              const clean = manualBtId.includes("@") ? manualBtId.toLowerCase().trim() : normalizeBtId(manualBtId);
              grantAccess(
                manualBtId,
                manualRole,
                matchedClub ? { id: matchedClub.id, slug: matchedClub.slug, name: matchedClub.name } : undefined,
                undefined,
                nameLookupMap.get(clean)
              );
              setManualBtId("");
            }}
            disabled={!manualBtId.trim() || (manualRole === "CLUB_OWNER" && !manualClubId)}
            variant="primary"
            className="w-full font-bold cursor-pointer"
          >
            Grant Access
          </Button>

          {manualRole === "CLUB_OWNER" && manualBtId.trim() && (() => {
            const clean = manualBtId.includes("@") ? manualBtId.toLowerCase().trim() : normalizeBtId(manualBtId);
            const existing = activeAssignmentsByBtId.get(clean);
            if (existing && existing.role === "CLUB_OWNER" && (existing.clubs?.length || existing.clubName)) {
              const names = existing.clubs && existing.clubs.length > 0
                ? existing.clubs.map((c) => c.name).join(", ")
                : existing.clubName;
              return (
                <div className="sm:col-span-2 lg:col-span-4 rounded-xl bg-blue-50 border border-blue-200/80 p-2.5 text-xs text-[#17458F] flex items-center gap-2">
                  <Sparkles className="h-4 w-4 shrink-0 text-[#E78023]" />
                  <span>
                    <strong>Multi-Club Notice:</strong> This student currently owns <strong>{names}</strong>. Selecting another club will add it to their ownership portfolio without removing existing clubs.
                  </span>
                </div>
              );
            }
            return null;
          })()}
        </div>
      </section>

      {/* SECTION 4: ACTIVE ROLE ASSIGNMENTS AUDIT LEDGER */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-heading text-lg font-extrabold text-slate-900">
              Active Administrative Assignments
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live Firestore ledger. Revoking an assignment terminates the administrator session in real-time.
            </p>
          </div>

          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 border border-emerald-200">
            {assignments.filter((a) => a.active !== false).length} Active Assignments
          </span>
        </div>

        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
          {sortedAssignments
            .filter((assignment) => {
              if (!searchQuery.trim()) return true;
              const q = searchQuery.toLowerCase().trim();
              const cleanBt = normalizeBtId(assignment.btId);
              const resolvedName =
                assignment.name ||
                (cleanBt && nameLookupMap.get(cleanBt)) ||
                (cleanBt && asyncNames[cleanBt]) ||
                (assignment.uid && nameLookupMap.get(assignment.uid)) ||
                "";
              return (
                resolvedName.toLowerCase().includes(q) ||
                (assignment.btId && assignment.btId.toLowerCase().includes(q)) ||
                (assignment.uid && assignment.uid.toLowerCase().includes(q)) ||
                (assignment.clubName && assignment.clubName.toLowerCase().includes(q)) ||
                (assignment.role && assignment.role.toLowerCase().includes(q))
              );
            })
            .map((assignment) => {
              const cleanBt = normalizeBtId(assignment.btId);
              const isBusy = busyKey === cleanBt;
              const isOwnerAssignment = assignment.role === "OWNER";
              const resolvedName =
                assignment.name ||
                (cleanBt && nameLookupMap.get(cleanBt)) ||
                (cleanBt && asyncNames[cleanBt]) ||
                (assignment.uid && nameLookupMap.get(assignment.uid)) ||
                "";

              return (
                <div
                  key={`${assignment.btId}-${assignment.uid}`}
                  className="flex flex-wrap items-center justify-between gap-4 p-4 bg-white hover:bg-slate-50 transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {resolvedName ? (
                        <span className="text-sm font-extrabold text-slate-900 tracking-tight">
                          {resolvedName}
                        </span>
                      ) : null}

                      <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                        {assignment.btId || assignment.uid}
                      </span>

                      <Badge
                        variant={
                          assignment.role === "OWNER"
                            ? "orange"
                            : assignment.role === "TREASURER"
                            ? "success"
                            : assignment.role === "PROTOCOL_OFFICER"
                            ? "navy"
                            : assignment.role === "CHIEF_EDITOR"
                            ? "purple"
                            : assignment.role === "PUBLIC_RELATIONS_OFFICER"
                            ? "navy"
                            : "slate"
                        }
                        size="sm"
                      >
                        {ADMIN_ROLE_LABELS[assignment.role]}
                      </Badge>
                      {assignment.role === "CLUB_OWNER" && (
                        <div className="flex flex-wrap items-center gap-1.5 ml-1">
                          {(assignment.clubs && assignment.clubs.length > 0
                            ? assignment.clubs
                            : assignment.clubName
                            ? [{ id: assignment.clubId || "", slug: assignment.clubSlug || "", name: assignment.clubName }]
                            : []
                          ).map((c) => (
                            <span
                              key={c.id || c.slug}
                              className="inline-flex items-center gap-1 rounded-lg bg-blue-50 border border-blue-200/80 px-2 py-0.5 text-[11px] font-bold text-[#17458F]"
                            >
                              <span>{c.name}</span>
                              {assignment.active !== false && (assignment.clubs?.length || 1) > 1 && (
                                <button
                                  type="button"
                                  title={`Remove ${c.name} access`}
                                  disabled={isBusy}
                                  onClick={() => revokeAccess(cleanBt, assignment.uid, undefined, c.id || c.slug)}
                                  className="hover:text-rose-600 transition-colors ml-0.5 cursor-pointer"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                      {assignment.role !== "CLUB_OWNER" && assignment.clubName && (
                        <span className="text-xs font-semibold text-slate-500">
                          • {assignment.clubName}
                        </span>
                      )}
                    </div>

                    <p className="text-[10px] text-slate-400">
                      Granted by {assignment.grantedBy} on {new Date(assignment.grantedAt).toLocaleDateString()}
                      {assignment.uid && assignment.uid !== assignment.btId ? (
                        <span className="ml-2 font-medium text-emerald-600">✓ Linked Account</span>
                      ) : (
                        <span className="ml-2 font-medium text-amber-600">⏳ Awaiting First Login</span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                        assignment.active !== false
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-rose-50 text-rose-700 border-rose-200"
                      }`}
                    >
                      {assignment.active !== false ? "Active" : "Revoked"}
                    </span>

                    {assignment.active !== false && !isOwnerAssignment ? (
                      <Button
                        onClick={() => revokeAccess(cleanBt, assignment.uid)}
                        disabled={isBusy}
                        size="sm"
                        variant="danger"
                        className="cursor-pointer text-xs"
                      >
                        {isBusy ? "Revoking…" : "Revoke Access"}
                      </Button>
                    ) : (
                      !isOwnerAssignment && (
                        <button
                          type="button"
                          onClick={() => deleteAccess(cleanBt, assignment.uid, assignment.email)}
                          disabled={busyKey === (cleanBt || assignment.uid || assignment.email || "delete")}
                          title="Delete Record Permanently"
                          aria-label="Delete Record Permanently"
                          className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white hover:border-rose-600 transition-all cursor-pointer shadow-2xs disabled:opacity-50 flex items-center justify-center"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })}

          {assignments.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              No active assignments recorded. Use &ldquo;Grant Detected Tenure Access&rdquo; to provision appointees.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
