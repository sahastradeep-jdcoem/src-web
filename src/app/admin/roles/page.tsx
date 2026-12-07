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
  Users,
  History,
  UserPlus,
  RotateCcw,
  Link2,
  Clock,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { SyncingPill } from "@/components/ui/LoadingPrimitives";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import {
  getAllUsersFromFirestore,
  findUserByBtIdInFirestore,
  saveSiteContentToFirestore,
} from "@/lib/firebase/firestore";
import {
  subscribeToAllAccessControlDocs,
  subscribeToRecentAuditLogs,
  mutateAccessControlViaApi,
} from "@/lib/rbac/accessControlStore";
import { toAdminAccessAssignment, type AccessControlDocument, type AdminAuditLogEntry } from "@/types/rbac";
import { 
  getStoredClubs, 
  getClubLeaders, 
  getStoredCouncilMembers, 
  getStoredHostingCommittee, 
  getStoredSpokespersons, 
  withHostingCommitteeClub,
  isCharteredClub,
  mapHostingMembersToClubLeaders,
  syncClubsFromFirestore, 
  syncCouncilMembersFromFirestore, 
  syncHostingCommitteeFromFirestore, 
  syncSpokespersonsFromFirestore 
} from "@/lib/councilStore";
import { findRegisteredUserByBtId, lookupUserByBtId } from "@/lib/usersStore";
import { AdminAccessAssignment, AdminAccessClubScope, AdminAccessRole, ADMIN_ROLE_LABELS, hasAdminCapability, normalizeBtId, isEntityOwnedByClub } from "@/types/rbac";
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
  const { isOwner, user, isAuthReady, isFirebaseAuthenticated } = useAuth();
  const [isRolesSyncing, setIsRolesSyncing] = useState(true);
  const [isRostersSyncing, setIsRostersSyncing] = useState(true);
  const [assignments, setAssignments] = useState<AdminAccessAssignment[]>([]);
  const [clubs, setClubs] = useState<ClubItem[]>(() => getStoredClubs());
  const [officers, setOfficers] = useState<TeamMember[]>([]);
  const [registeredUsers, setRegisteredUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogEntry[]>([]);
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

  // Tabbed workspace & filters
  const [activeTab, setActiveTab] = useState<"directory" | "officers" | "clubs" | "audit">("directory");
  const [directoryFilter, setDirectoryFilter] = useState<"ALL" | "ADMIN_OWNER" | "CLUB_OWNER" | "POSITION" | "REVOKED">("ALL");
  const [auditFilter, setAuditFilter] = useState<"ALL" | "GRANTS" | "REVOKES" | "TENURE">("ALL");

  const projectAccessDoc = useCallback((d: AccessControlDocument): AdminAccessAssignment | null => {
    const activeProjected = toAdminAccessAssignment(d);
    if (activeProjected) return activeProjected;
    if (!d || !Array.isArray(d.assignments) || d.assignments.length === 0) return null;
    const first = d.assignments[0];
    return {
      uid: d.uid,
      btId: d.btId || "",
      role: first.role,
      accessLevel: d.accessLevel,
      assignments: d.assignments,
      permissions: d.permissions || [],
      name: d.name,
      email: d.email,
      clubIds: d.clubIds || [],
      clubSlugs: d.clubSlugs || [],
      clubNames: d.clubNames || [],
      clubName: (d.clubNames || []).join(", "),
      active: false,
      grantedBy: d.updatedBy || first.grantedBy || "system",
      grantedAt: first.grantedAt || d.createdAt,
      updatedAt: d.updatedAt,
    };
  }, []);

  const applyUpdatedAccessDoc = useCallback(
    (doc?: AccessControlDocument | null) => {
      if (!doc?.uid) return;
      const projected = projectAccessDoc(doc);
      setAssignments((prev) => {
        const filtered = prev.filter((item) => item.uid !== doc.uid);
        return projected ? [projected, ...filtered] : filtered;
      });
    },
    [projectAccessDoc]
  );

  // Load reference rosters (clubs, council officers, users) separately from real-time RBAC listeners
  const loadData = useCallback(async () => {
    setIsRostersSyncing(true);
    try {
      const [remoteClubs, remoteCouncil, remoteHosting, remoteSpokespersons, remoteUsers] = await Promise.all([
        syncClubsFromFirestore(),
        syncCouncilMembersFromFirestore(),
        syncHostingCommitteeFromFirestore(),
        syncSpokespersonsFromFirestore(),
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
      if (remoteUsers && remoteUsers.length > 0) setRegisteredUsers(remoteUsers);
    } catch {
      setNotice({ message: "Notice: Synchronizing latest administrative datasets from Firestore.", type: "info" });
    } finally {
      setIsRostersSyncing(false);
    }
  }, []);

  const isAuthorizedAdmin = Boolean(isOwner);

  useEffect(() => {
    if (!isAuthReady || !isFirebaseAuthenticated || !user?.uid) return;
    loadData();
    const unsubscribeAccess = subscribeToAllAccessControlDocs((remote) => {
      if (Array.isArray(remote)) {
        const projected = remote
          .map(projectAccessDoc)
          .filter((a): a is AdminAccessAssignment => Boolean(a));
        setAssignments(projected);
      }
      setIsRolesSyncing(false);
    });
    const unsubscribeAudit = subscribeToRecentAuditLogs((logs) => {
      if (Array.isArray(logs)) {
        setAuditLogs(logs);
      }
    }, 50);
    return () => {
      unsubscribeAccess();
      unsubscribeAudit();
    };
  }, [isAuthReady, isFirebaseAuthenticated, user?.uid, loadData, projectAccessDoc]);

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

  // Compute club candidate groups (Supports any number of leaders per club + Hosting Committee)
  const clubCandidateGroups = useMemo<ClubCandidateGroup[]>(() => {
    const hostingRoster = getStoredHostingCommittee();
    return withHostingCommitteeClub(clubs).map((club) => {
      const baseLeaders = getClubLeaders(club);
      const rawLeaders =
        !isCharteredClub(club) && baseLeaders.length === 0
          ? mapHostingMembersToClubLeaders(hostingRoster)
          : baseLeaders;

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
          surface: "Payments, Registrations & Inquiries",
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
        surface: "Payments, Registrations & Inquiries",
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
      const res = await mutateAccessControlViaApi({
        operation: "GRANT_ASSIGNMENT",
        targetIdentifier: cleanBt,
        role,
        club: club ? { id: club.id, slug: club.slug, name: club.name } : undefined,
      });

      setNotice({
        message: res.message || `${ADMIN_ROLE_LABELS[role]} clearance granted to ${candidateName || cleanBt}.`,
        type: "success",
      });
      applyUpdatedAccessDoc(res.accessControl);
    } catch (err: any) {
      setNotice({ message: err?.message || "Failed to grant role clearance.", type: "error" });
    } finally {
      setBusyKey(null);
    }
  };

  // Revoke role access (or remove a single club from multi-club owner)
  const revokeAccess = async (
    cleanBt: string,
    uid?: string,
    slotKey?: string,
    clubToRevoke?: string | { id: string; slug: string; name: string }
  ) => {
    const currentBusyKey = slotKey || cleanBt;
    setBusyKey(currentBusyKey);
    try {
      const targetIdentifier = uid || cleanBt;
      if (clubToRevoke) {
        const clubPayload =
          typeof clubToRevoke === "string"
            ? { id: clubToRevoke, slug: clubToRevoke, name: clubToRevoke }
            : { id: clubToRevoke.id, slug: clubToRevoke.slug, name: clubToRevoke.name };
        const res = await mutateAccessControlViaApi({
          operation: "REMOVE_CLUB",
          targetIdentifier,
          club: clubPayload,
        });
        setNotice({
          message: res.message || "Removed club access.",
          type: "success",
        });
        applyUpdatedAccessDoc(res.accessControl);
        return;
      }

      const res = await mutateAccessControlViaApi({
        operation: "REVOKE_ASSIGNMENT",
        targetIdentifier,
      });
      setNotice({ message: res.message || `Access revoked for ${cleanBt || uid}.`, type: "success" });
      applyUpdatedAccessDoc(res.accessControl);
    } catch (err: any) {
      setNotice({ message: err?.message || "Failed to revoke role access.", type: "error" });
    } finally {
      setBusyKey(null);
    }
  };

  // Reactivate deactivated administrative access via server-side API
  const reactivateAccess = async (cleanBt: string, uid?: string, email?: string) => {
    const targetIdentifier = uid || cleanBt || email || "";
    const currentBusyKey = targetIdentifier || "reactivate";
    setBusyKey(currentBusyKey);
    try {
      const res = await mutateAccessControlViaApi({
        operation: "REACTIVATE_USER",
        targetIdentifier,
      });
      setNotice({ message: res.message || "Administrative access reactivated.", type: "success" });
      applyUpdatedAccessDoc(res.accessControl);
    } catch (err: any) {
      setNotice({ message: err?.message || "Failed to reactivate administrative access.", type: "error" });
    } finally {
      setBusyKey(null);
    }
  };

  // Deactivate / revoke administrative access via server-side API
  const deleteAccess = async (cleanBt: string, uid?: string, email?: string) => {
    if (!window.confirm("Revoke all administrative assignments for this user?")) {
      return;
    }
    const targetIdentifier = uid || cleanBt || email || "";
    const currentBusyKey = targetIdentifier || "delete";
    setBusyKey(currentBusyKey);
    try {
      const res = await mutateAccessControlViaApi({
        operation: "REVOKE_ASSIGNMENT",
        targetIdentifier,
      });
      setNotice({ message: res.message || "Administrative access revoked.", type: "success" });
      applyUpdatedAccessDoc(res.accessControl);
    } catch (err: any) {
      setNotice({ message: err?.message || "Failed to revoke administrative access.", type: "error" });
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

      // Save unified club owner assignments via verified /api/admin/access-control
      for (const [cleanBt, entry] of clubAssignmentsByBt.entries()) {
        for (const c of entry.clubs) {
          await mutateAccessControlViaApi({
            operation: "GRANT_ASSIGNMENT",
            targetIdentifier: entry.uid || cleanBt,
            role: "CLUB_OWNER",
            club: c,
          }).catch((e) => console.warn(`Skipped ${cleanBt} (${c.name}):`, e?.message));
        }
        count++;
      }

      // 2. Grant Treasurer, Protocol Officers, Chief Editor & PRO
      for (const officer of officerCandidates) {
        if (officer.currentBtId) {
          const cleanBt = normalizeBtId(officer.currentBtId);
          if (cleanBt) {
            await mutateAccessControlViaApi({
              operation: "GRANT_ASSIGNMENT",
              targetIdentifier: cleanBt,
              role: officer.role,
            }).catch((e) => console.warn(`Skipped officer ${cleanBt}:`, e?.message));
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

  // Filtered assignments for Directory tab
  const filteredDirectoryAssignments = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return sortedAssignments.filter((assignment) => {
      if (directoryFilter === "REVOKED") {
        if (assignment.active !== false) return false;
      } else {
        if (assignment.active === false) return false;
        if (directoryFilter === "ADMIN_OWNER" && assignment.role !== "OWNER" && assignment.role !== "ADMIN") return false;
        if (directoryFilter === "CLUB_OWNER" && assignment.role !== "CLUB_OWNER") return false;
        if (directoryFilter === "POSITION" && (assignment.role === "OWNER" || assignment.role === "ADMIN" || assignment.role === "CLUB_OWNER")) return false;
      }

      if (!q) return true;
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
        (assignment.email && assignment.email.toLowerCase().includes(q)) ||
        (assignment.uid && assignment.uid.toLowerCase().includes(q)) ||
        (assignment.clubName && assignment.clubName.toLowerCase().includes(q)) ||
        (assignment.role && assignment.role.toLowerCase().includes(q))
      );
    });
  }, [sortedAssignments, directoryFilter, searchQuery, nameLookupMap, asyncNames]);

  const filteredAuditLogs = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return auditLogs.filter((log) => {
      if (auditFilter === "GRANTS" && !log.action.includes("GRANTED") && !log.action.includes("ADDED") && !log.action.includes("PROMOTED") && !log.action.includes("REACTIVATED")) {
        return false;
      }
      if (auditFilter === "REVOKES" && !log.action.includes("REVOKED") && !log.action.includes("REMOVED") && !log.action.includes("DEMOTED") && !log.action.includes("DEACTIVATED")) {
        return false;
      }
      if (auditFilter === "TENURE" && log.action !== "TENURE_SWITCHED") {
        return false;
      }
      if (!q) return true;
      return (
        (log.targetEmail && log.targetEmail.toLowerCase().includes(q)) ||
        (log.actorEmail && log.actorEmail.toLowerCase().includes(q)) ||
        log.action.toLowerCase().includes(q) ||
        String((log.metadata as any)?.role || "").toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditFilter, searchQuery]);

  const activeCount = useMemo(() => assignments.filter((a) => a.active !== false).length, [assignments]);
  const ownerAdminCount = useMemo(
    () => assignments.filter((a) => a.active !== false && (a.role === "OWNER" || a.role === "ADMIN")).length,
    [assignments]
  );
  const clubOwnerCount = useMemo(
    () => assignments.filter((a) => a.active !== false && a.role === "CLUB_OWNER").length,
    [assignments]
  );

  return (
    <div className="space-y-6 pb-12">
      {/* Top Control Plane Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#E78023]">
              Access Governance
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 border border-emerald-200">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live Firestore Sync
            </span>
            <SyncingPill isSyncing={isRolesSyncing || isRostersSyncing} label="Syncing RBAC & rosters..." />
          </div>
          <h1 className="font-heading text-2xl sm:text-3xl font-extrabold text-[#17458F] tracking-tight">
            Roles &amp; Access Control
          </h1>
          <p className="max-w-2xl text-xs text-slate-500 font-medium leading-relaxed">
            Centralized RBAC console backed by <code className="font-mono text-[11px] text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">/access_control/&#123;uid&#125;</code> with server-enforced permissions and immutable audit logging.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            onClick={loadData}
            variant="outline"
            size="sm"
            className="gap-1.5 cursor-pointer"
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
            className="gap-2 shadow-xs cursor-pointer font-bold bg-[#17458F] hover:bg-[#123670]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{busyKey === "bulk_tenure" ? "Syncing Tenure…" : "Sync Tenure Roles"}</span>
          </Button>
        </div>
      </div>

      {/* Compact Segmented Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active Access</p>
            <p className="font-heading text-2xl font-extrabold text-slate-900 tabular-nums mt-0.5">{activeCount}</p>
          </div>
          <div className="h-9 w-9 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center">
            <ShieldCheck className="h-4 w-4" />
          </div>
        </div>
        <div className="px-5 py-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Owners &amp; Admins</p>
            <p className="font-heading text-2xl font-extrabold text-[#17458F] tabular-nums mt-0.5">{ownerAdminCount}</p>
          </div>
          <div className="h-9 w-9 rounded-xl bg-blue-50 border border-blue-100 text-[#17458F] flex items-center justify-center">
            <KeyRound className="h-4 w-4" />
          </div>
        </div>
        <div className="px-5 py-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Club Owners</p>
            <p className="font-heading text-2xl font-extrabold text-[#E78023] tabular-nums mt-0.5">{clubOwnerCount}</p>
          </div>
          <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-100 text-[#E78023] flex items-center justify-center">
            <Building2 className="h-4 w-4" />
          </div>
        </div>
        <div className="px-5 py-3.5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Audit Events</p>
            <p className="font-heading text-2xl font-extrabold text-slate-800 tabular-nums mt-0.5">{auditLogs.length}</p>
          </div>
          <div className="h-9 w-9 rounded-xl bg-slate-100 border border-slate-200 text-slate-600 flex items-center justify-center">
            <History className="h-4 w-4" />
          </div>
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
          <button onClick={() => setNotice(null)} aria-label="Dismiss notification" className="cursor-pointer p-1 rounded-lg hover:bg-black/5">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Navigation Tabs + Global Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-2 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: "directory", label: "Access Directory", count: activeCount, icon: ShieldCheck },
            { id: "officers", label: "Council Officers", count: officerCandidates.length, icon: Users },
            { id: "clubs", label: "Club Owners", count: clubCandidateGroups.length, icon: Building2 },
            { id: "audit", label: "Audit History", count: auditLogs.length, icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-all duration-150 cursor-pointer ${
                  isActive
                    ? "bg-[#17458F] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                    isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, BT ID, email, or club…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-8 py-1.5 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-[#17458F] focus:outline-hidden"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: ACCESS DIRECTORY & QUICK GRANT */}
      {activeTab === "directory" && (
        <div className="space-y-6">
          {/* Quick Grant Panel */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-xl bg-blue-50 border border-blue-100 text-[#17458F] flex items-center justify-center">
                <UserPlus className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-heading text-base font-extrabold text-slate-900">
                  Grant Administrative Access
                </h2>
                <p className="text-xs text-slate-500">
                  Assign a role or add a club to any registered user by BT ID, Staff ID, or college email.
                </p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
              <div className="space-y-1">
                <label htmlFor="manual-bt-input" className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  BT ID / Staff ID / Email
                </label>
                <input
                  id="manual-bt-input"
                  type="text"
                  value={manualBtId}
                  onChange={(e) => setManualBtId(e.target.value)}
                  placeholder="e.g. BT240028IT or name@jdcoem.ac.in"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs font-bold text-slate-800 focus:border-[#17458F] focus:outline-hidden"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="manual-role-select" className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  Console Role
                </label>
                <select
                  id="manual-role-select"
                  value={manualRole}
                  onChange={(e) => setManualRole(e.target.value as AdminAccessRole)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-[#17458F] focus:outline-hidden cursor-pointer"
                >
                  <option value="CLUB_OWNER">Club Owner</option>
                  <option value="TREASURER">Treasurer</option>
                  <option value="PROTOCOL_OFFICER">Protocol Officer</option>
                  <option value="CHIEF_EDITOR">Chief Editor</option>
                  <option value="PUBLIC_RELATIONS_OFFICER">Public Relations Officer</option>
                  <option value="ADMIN">Council Admin (Full Operational)</option>
                  <option value="OWNER">Owner (Full Governance)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="manual-club-select" className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  Club Scope
                </label>
                <select
                  id="manual-club-select"
                  value={manualClubId}
                  onChange={(e) => setManualClubId(e.target.value)}
                  disabled={manualRole !== "CLUB_OWNER"}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 disabled:opacity-50 focus:border-[#17458F] focus:outline-hidden cursor-pointer"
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
                disabled={!manualBtId.trim() || (manualRole === "CLUB_OWNER" && !manualClubId) || busyKey !== null}
                variant="primary"
                className="w-full font-bold cursor-pointer bg-[#17458F] hover:bg-[#123670]"
              >
                {busyKey ? "Processing…" : "Grant Access"}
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
                        <strong>Multi-Club Notice:</strong> This student currently owns <strong>{names}</strong>. Granting another club will add it without removing existing clubs.
                      </span>
                    </div>
                  );
                }
                return null;
              })()}
            </div>
          </section>

          {/* Directory Ledger */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="font-heading text-base font-extrabold text-slate-900">
                  Administrative Directory
                </h2>
                <p className="text-xs text-slate-500">
                  Revoking access immediately terminates the administrator&apos;s permissions across Firestore and APIs.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "ALL", label: "All Active" },
                  { id: "ADMIN_OWNER", label: "Owners & Admins" },
                  { id: "CLUB_OWNER", label: "Club Owners" },
                  { id: "POSITION", label: "Officers" },
                  { id: "REVOKED", label: "Revoked" },
                ].map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setDirectoryFilter(pill.id as any)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                      directoryFilter === pill.id
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {filteredDirectoryAssignments.map((assignment) => {
                const cleanBt = normalizeBtId(assignment.btId);
                const isBusy = busyKey === cleanBt || busyKey === assignment.uid;
                const isSelfOwner = assignment.uid === user?.uid && assignment.role === "OWNER";
                const resolvedName =
                  assignment.name ||
                  (cleanBt && nameLookupMap.get(cleanBt)) ||
                  (cleanBt && asyncNames[cleanBt]) ||
                  (assignment.uid && nameLookupMap.get(assignment.uid)) ||
                  assignment.email ||
                  "";

                const roleList = Array.isArray(assignment.assignments) && assignment.assignments.length > 0
                  ? assignment.assignments.filter((a) => assignment.active === false || a.active !== false)
                  : [{ role: assignment.role, active: assignment.active }];

                return (
                  <div
                    key={`${assignment.uid}-${assignment.btId}`}
                    className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {resolvedName && (
                          <span className="text-sm font-extrabold text-slate-900 tracking-tight">
                            {resolvedName}
                          </span>
                        )}

                        {assignment.btId && (
                          <span className="font-mono text-[11px] font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                            {assignment.btId}
                          </span>
                        )}

                        {roleList.map((r, idx) => (
                          <Badge
                            key={`${r.role}-${idx}`}
                            variant={
                              r.role === "OWNER"
                                ? "orange"
                                : r.role === "ADMIN"
                                ? "navy"
                                : r.role === "TREASURER"
                                ? "success"
                                : r.role === "CHIEF_EDITOR"
                                ? "purple"
                                : "slate"
                            }
                            size="sm"
                          >
                            {ADMIN_ROLE_LABELS[r.role]}
                          </Badge>
                        ))}

                        {assignment.role === "CLUB_OWNER" && (
                          <div className="flex flex-wrap items-center gap-1.5">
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
                                    aria-label={`Remove ${c.name} access`}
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
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        {assignment.email && <span>{assignment.email}</span>}
                        <span>Granted {new Date(assignment.grantedAt).toLocaleDateString()}</span>
                        {assignment.uid && assignment.uid !== assignment.btId ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-600">
                            <Link2 className="h-3 w-3" />
                            UID Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
                            <Clock className="h-3 w-3" />
                            Pending Link
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                          assignment.active !== false
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-rose-50 text-rose-700 border-rose-200"
                        }`}
                      >
                        {assignment.active !== false ? "Active" : "Revoked"}
                      </span>

                      {assignment.active !== false ? (
                        !isSelfOwner && (
                          <Button
                            onClick={() => revokeAccess(cleanBt, assignment.uid)}
                            disabled={isBusy}
                            size="sm"
                            variant="danger"
                            className="cursor-pointer text-xs"
                          >
                            {isBusy ? "Revoking…" : "Revoke"}
                          </Button>
                        )
                      ) : (
                        <Button
                          onClick={() => reactivateAccess(cleanBt, assignment.uid, assignment.email)}
                          disabled={isBusy}
                          size="sm"
                          variant="outline"
                          className="cursor-pointer text-xs gap-1.5"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{isBusy ? "Restoring…" : "Reactivate"}</span>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredDirectoryAssignments.length === 0 && (
                <div className="p-10 text-center text-xs text-slate-500">
                  No assignments match the current filter.
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: CORE COUNCIL OFFICERS */}
      {activeTab === "officers" && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#17458F]" />
              <h2 className="font-heading text-lg font-extrabold text-slate-900">
                Position-Specific Council Officers
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Auto-detected from active Council, Hosting, and Spokespersons rosters. Edit BT IDs if needed before granting.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {officerCandidates.map((officer) => {
              const cleanBt = normalizeBtId(officer.currentBtId);
              const activeGrant = cleanBt ? activeAssignmentsByBtId.get(cleanBt) : null;
              const isGrantActive = Boolean(
                activeGrant &&
                  (activeGrant.role === officer.role ||
                    activeGrant.assignments?.some((a) => a.active !== false && a.role === officer.role))
              );
              const isBusy = busyKey === officer.key || busyKey === cleanBt;

              return (
                <div
                  key={officer.key}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-4"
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
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-bold text-sm text-slate-900">{officer.title}</h3>
                            <Badge variant="navy" size="sm">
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
                        {isGrantActive ? "Active" : "Not Granted"}
                      </span>
                    </div>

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
                            className="text-[10px] font-bold text-[#17458F] hover:underline whitespace-nowrap cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      {officer.detectedBtId ? (
                        <p className="text-[10px] text-slate-400">
                          Roster BT ID: <span className="font-mono font-bold text-[#E78023]">{officer.detectedBtId}</span>
                        </p>
                      ) : (
                        <p className="text-[10px] text-amber-600 font-medium">
                          BT ID missing in roster; enter manually.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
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
                        <span>{isBusy ? "Updating…" : isGrantActive ? "Update" : "Grant Access"}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB 3: CLUB OWNERS */}
      {activeTab === "clubs" && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[#E78023]" />
              <h2 className="font-heading text-lg font-extrabold text-slate-900">
                Club Owners (Heads &amp; Co-Heads)
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Access is strictly scoped to each club&apos;s events, listings, registrations, certificates, and payments.
            </p>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {filteredClubGroups.map((group) => {
              const validLeaderBts = group.leaders
                .map((l) => normalizeBtId(l.currentBtId))
                .filter(Boolean);

              const isClubBusy = busyKey === `club:${group.club.id}:all`;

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
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="p-2 rounded-xl bg-white border border-slate-200 text-[#17458F] shrink-0">
                        <Building2 className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-sm text-slate-900 truncate">{group.club.name}</h3>
                          <span className="text-[10px] font-semibold text-slate-400">
                            ({group.leaders.length})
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
                      className="text-xs font-bold text-[#17458F] border-[#17458F]/30 hover:bg-blue-50 cursor-pointer shrink-0"
                    >
                      {isClubBusy ? "Granting…" : "Grant All"}
                    </Button>
                  </div>

                  <div className="space-y-2.5">
                    {group.leaders.map((leader, lIdx) => {
                      const cleanBt = normalizeBtId(leader.currentBtId);
                      const activeGrant = cleanBt ? activeAssignmentsByBtId.get(cleanBt) : null;
                      const hasClubOwnerRole = Boolean(
                        activeGrant &&
                          (activeGrant.role === "CLUB_OWNER" ||
                            activeGrant.assignments?.some((a) => a.active !== false && a.role === "CLUB_OWNER"))
                      );
                      const isActive = Boolean(
                        activeGrant &&
                        hasClubOwnerRole &&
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
                                onClick={() =>
                                  revokeAccess(cleanBt, activeGrant?.uid, leader.slotKey, {
                                    id: group.club.id,
                                    slug: group.club.slug,
                                    name: group.club.name,
                                  })
                                }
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
      )}

      {/* TAB 4: IMMUTABLE ADMINISTRATIVE AUDIT LOGS */}
      {activeTab === "audit" && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="font-heading text-base font-extrabold text-slate-900">
                Administrative Audit History
              </h2>
              <p className="text-xs text-slate-500">
                Append-only server-recorded ledger of role grants, revocations, club changes, and tenure switches.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: "ALL", label: "All Events" },
                { id: "GRANTS", label: "Grants" },
                { id: "REVOKES", label: "Revocations" },
                { id: "TENURE", label: "Tenure" },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setAuditFilter(pill.id as any)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                    auditFilter === pill.id
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {filteredAuditLogs.map((log, idx) => (
              <div key={log.id || `${log.timestamp}-${idx}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70 transition-colors">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        log.action.includes("REVOKED") || log.action.includes("REMOVED") || log.action.includes("DEMOTED") || log.action.includes("DEACTIVATED")
                          ? "rose"
                          : "success"
                      }
                      size="sm"
                    >
                      {log.action}
                    </Badge>
                    <span className="text-xs font-bold text-slate-800">
                      {log.targetEmail || log.targetUid}
                    </span>
                    {Boolean((log.metadata as any)?.role) && (
                      <Badge variant="navy" size="sm">
                        {String((log.metadata as any).role)}
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    By <span className="font-semibold text-slate-700">{log.actorEmail || log.actorUid}</span>
                    {" • "}
                    {new Date(log.timestamp).toLocaleString()}
                  </p>
                </div>
                <span className="font-mono text-[10px] text-slate-400">
                  {log.requestSource}
                </span>
              </div>
            ))}

            {filteredAuditLogs.length === 0 && (
              <div className="p-10 text-center text-xs text-slate-500">
                No audit log entries match the current filter.
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
