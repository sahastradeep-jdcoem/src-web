import { ListingItem, ListingResponseRecord } from "@/types/listings";
import { initialListings } from "@/data/listings";
import { 
  saveSiteContentToFirestore, 
  getSiteContentFromFirestore, 
  subscribeToSiteContent,
  saveUserProfileToFirestore,
  cleanUndefined
} from "./firebase/firestore";
import { enqueueCloudWrite, isSessionSyncFresh, markSessionSynced } from "./dataSyncEngine";
import { db, auth } from "./firebase/config";
import { onAuthStateChanged } from "firebase/auth";
import { 
  doc, 
  setDoc, 
  getDocs, 
  collection, 
  serverTimestamp, 
  deleteDoc, 
  onSnapshot,
  query,
  where,
  limit,
  documentId,
  writeBatch,
  Timestamp
} from "firebase/firestore";
import { getDeltaBucket, mergeDeltaDocs, reconcileFullSeedBucket, DELTA_OVERLAP_MS } from "./deltaCache";
import { getStoredUsers, RegisteredUserRecord } from "./usersStore";
import { resolveTenureForEvent } from "./eventsStore";
import { CouncilTenure } from "./tenureStore";

export const LISTINGS_STORAGE_KEY = "src_listings_v1";
export const RESPONSES_STORAGE_KEY = "src_listing_responses_v1";
export const HUB_RESPONSES_COLLECTION = "hub_responses";

// Helper: Compact listings to keep LocalStorage strictly below 5MB quota
export function compactListingsDataset(listings: ListingItem[]): ListingItem[] {
  return listings.map((item) => ({
    ...item,
    // Strip oversized base64 strings if accidentally passed
    coverImage: item.coverImage && item.coverImage.startsWith("data:") && item.coverImage.length > 350000 
      ? "" 
      : item.coverImage,
    bannerImage: item.bannerImage && item.bannerImage.startsWith("data:") && item.bannerImage.length > 350000 
      ? "" 
      : item.bannerImage,
  }));
}

// --------------------------------------------------------------------------
// 1. LISTINGS STORE OPERATIONS
// --------------------------------------------------------------------------

export const MOCK_LISTING_IDS = new Set([
  "list-poll-01",
  "list-opp-01",
  "list-app-01",
  "list-sub-01",
  "list-issue-01",
  "choose-annual-fest-theme-2026",
  "src-digital-media-fellowship-2026",
  "aeromodelling-club-core-team-selection",
  "monsoon-campus-photography-challenge",
  "campus-amenities-canteen-grievance-desk",
  "list-1788524431164",
  "which-pill-1164",
]);

export function getStoredListings(): ListingItem[] {
  if (typeof window === "undefined") return initialListings;

  try {
    const raw = localStorage.getItem(LISTINGS_STORAGE_KEY);
    if (!raw) {
      return initialListings;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return initialListings;
    }
    // Filter out any stale mock or deleted items cached in localStorage
    const clean = parsed.filter((l) => !MOCK_LISTING_IDS.has(l.id) && !MOCK_LISTING_IDS.has(l.slug));
    if (clean.length === 0 && initialListings.length > 0) {
      return initialListings;
    }
    return clean;
  } catch (err) {
    console.warn("Failed to read listings from localStorage, fallback to initial:", err);
    return initialListings;
  }
}

export async function saveStoredListings(listings: ListingItem[]): Promise<void> {
  const compacted = compactListingsDataset(listings);

  // 1. Safe localStorage write
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(LISTINGS_STORAGE_KEY, JSON.stringify(compacted));
    } catch (lsErr) {
      console.warn("localStorage quota exceeded for listings:", lsErr);
    }

    // 2. Dispatch cross-tab sync event
    try {
      window.dispatchEvent(
        new CustomEvent("src_listings_updated", { detail: compacted })
      );
    } catch (evtErr) {
      console.warn("CustomEvent dispatch failed for listings:", evtErr);
    }
  }

  // 3. Instant Cloud Dual-Write Invariant: Direct Firestore + Atomic Offline Queue
  let cloudWriteError: any = null;
  try {
    await saveSiteContentToFirestore("listings", compacted);
  } catch (cloudErr) {
    console.warn("Firestore direct write for listings failed, enqueuing:", cloudErr);
    cloudWriteError = cloudErr;
  }

  enqueueCloudWrite("listings", compacted, "Listings Update");

  if (cloudWriteError) {
    throw cloudWriteError;
  }
}

export async function syncListingsFromFirestore(): Promise<ListingItem[] | null> {
  try {
    if (isSessionSyncFresh("listings", 60_000)) {
      const cached = getStoredListings();
      if (cached.length > 0) return cached;
    }
    const remote = await getSiteContentFromFirestore<ListingItem[]>("listings");
    if (remote && Array.isArray(remote)) {
      markSessionSynced("listings");
      // Purge any legacy hardcoded mock or deleted items if found in cloud
      let cleanRemote = remote.filter((l) => !MOCK_LISTING_IDS.has(l.id) && !MOCK_LISTING_IDS.has(l.slug));

      // If all items were wiped, do not fallback to initialListings
      if (cleanRemote.length === 0) {
        cleanRemote = [];
      }

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(LISTINGS_STORAGE_KEY, JSON.stringify(cleanRemote));
          window.dispatchEvent(new CustomEvent("src_listings_updated", { detail: cleanRemote }));
        } catch (e) {
          console.warn("Failed to update localStorage with remote listings:", e);
        }
      }

      return cleanRemote;
    }
  } catch (err) {
    console.warn("Error syncing listings from Firestore:", err);
  }
  return null;
}

export function subscribeToListings(callback: (listings: ListingItem[]) => void): () => void {
  // Listen to Firestore real-time snapshot
  const unsubFirestore = subscribeToSiteContent<ListingItem[]>("listings", (data) => {
    if (data && Array.isArray(data)) {
      const cleanData = data.filter((l) => !MOCK_LISTING_IDS.has(l.id) && !MOCK_LISTING_IDS.has(l.slug));
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(LISTINGS_STORAGE_KEY, JSON.stringify(cleanData));
        } catch (e) {
          console.warn("Failed to cache listings snapshot to localStorage:", e);
        }
      }
      callback(cleanData);
    }
  });

  // Listen to local window events across tabs
  const handleLocalEvent = (e: any) => {
    if (e?.detail && Array.isArray(e.detail)) {
      const cleanData = e.detail.filter((l: ListingItem) => !MOCK_LISTING_IDS.has(l.id) && !MOCK_LISTING_IDS.has(l.slug));
      callback(cleanData);
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("src_listings_updated", handleLocalEvent);
  }

  return () => {
    unsubFirestore();
    if (typeof window !== "undefined") {
      window.removeEventListener("src_listings_updated", handleLocalEvent);
    }
  };
}

// --------------------------------------------------------------------------
// 2. POLL VOTING ENGINE
// --------------------------------------------------------------------------

export function getStoredVotedPolls(userId?: string): Record<string, string> {
  if (typeof window === "undefined" || !userId) return {};
  try {
    localStorage.removeItem("src_voted_polls");
    return JSON.parse(localStorage.getItem(`src_voted_polls_${userId}`) || "{}");
  } catch {
    return {};
  }
}

export interface PollStats {
  optionCounts: Record<string, number>;
  computedOptions: { id: string; text: string; votes: number }[];
  sortedOptions: { id: string; text: string; votes: number }[];
  totalVotes: number;
  leadingOption: { id: string; text: string; votes: number } | null;
  leadingPct: number;
}

/**
 * Centrally aggregates ballots from all students across the college (from Firestore registrations
 * and listing_responses) alongside any baseline seed votes configured on the poll.
 */
export function getPollStats(
  listing: ListingItem,
  responses?: ListingResponseRecord[],
  currentUserId?: string,
  userSelectedOptionId?: string | null
): PollStats {
  if (!listing.pollConfig || !Array.isArray(listing.pollConfig.options)) {
    return {
      optionCounts: {},
      computedOptions: [],
      sortedOptions: [],
      totalVotes: 0,
      leadingOption: null,
      leadingPct: 0,
    };
  }

  const allResponses = Array.isArray(responses) ? responses : getStoredListingResponses();
  const pollResponses = allResponses.filter(
    (r) => r.listingId === listing.id || r.listingSlug === listing.slug
  );

  const optionCounts: Record<string, number> = {};
  const votersSeen = new Set<string>();

  pollResponses.forEach((r) => {
    const voterKey = r.id || r.userId || r.userEmail || r.btId;
    if (voterKey) votersSeen.add(voterKey);

    const ids: string[] =
      r.selectedOptionIds && r.selectedOptionIds.length > 0
        ? r.selectedOptionIds
        : ((r as any).selectedOptionId ? [(r as any).selectedOptionId] : []);
    if (ids.length === 0 && (r as any).customAnswers?.optionId) {
      ids.push((r as any).customAnswers.optionId);
    }
    ids.forEach((optId) => {
      optionCounts[optId] = (optionCounts[optId] || 0) + 1;
    });
  });

  // Optimistic reconciliation: If the current user has selected an option locally,
  // ensure their vote is tallied even before remote snapshot returns
  if (userSelectedOptionId) {
    const userVotedInResponses = pollResponses.some(
      (r) =>
        (currentUserId && (r.userId === currentUserId || r.id === `hub_poll_${listing.id}_${currentUserId}`)) ||
        (r.selectedOptionIds && r.selectedOptionIds.includes(userSelectedOptionId) && currentUserId && (r.userId === currentUserId || r.id?.endsWith(`_${currentUserId}`)))
    );
    if (!userVotedInResponses) {
      optionCounts[userSelectedOptionId] = (optionCounts[userSelectedOptionId] || 0) + 1;
      votersSeen.add(`local_${currentUserId || "voter"}`);
    }
  }

  const computedOptions = listing.pollConfig.options.map((opt) => {
    const ballotVotes = optionCounts[opt.id] || 0;
    const baseVotes = opt.votes || 0;
    return {
      ...opt,
      votes: Math.max(baseVotes, ballotVotes),
    };
  });

  const totalComputedOptionVotes = computedOptions.reduce((acc, opt) => acc + opt.votes, 0);
  const totalVotes = Math.max(
    listing.pollConfig.totalVotes || 0,
    votersSeen.size,
    pollResponses.length,
    totalComputedOptionVotes
  );

  const sortedOptions = [...computedOptions].sort((a, b) => b.votes - a.votes);
  const leadingOption = sortedOptions[0] || null;
  const leadingPct = totalVotes > 0 && leadingOption ? Math.round((leadingOption.votes / totalVotes) * 100) : 0;

  return {
    optionCounts,
    computedOptions,
    sortedOptions,
    totalVotes,
    leadingOption,
    leadingPct,
  };
}

export function voteOnListingPoll(
  listingId: string, 
  optionId: string, 
  userVoterKey: string,
  voterInfo?: {
    userId?: string;
    userName?: string;
    userEmail?: string | null;
    userDepartment?: string;
    userYear?: string;
    btId?: string;
    isAnonymous?: boolean;
  }
): { success: boolean; updatedListing?: ListingItem; error?: string } {
  // STRICT: Require authentication to cast a vote on campus polls
  const voterId = voterInfo?.userId;
  if (!voterId || userVoterKey.startsWith("anon-")) {
    return { success: false, error: "Please sign in with your student account to cast your vote." };
  }

  const currentListings = getStoredListings();
  const index = currentListings.findIndex((l) => l.id === listingId);

  if (index === -1) {
    return { success: false, error: "Listing not found. Please refresh the page." };
  }

  const target = currentListings[index];
  if (target.type !== "poll" || !target.pollConfig) {
    return { success: false, error: "Target is not an active poll" };
  }

  // Prevent multiple votes from same voter in user-scoped localStorage
  const votedPollsKey = `src_voted_polls_${voterId}`;
  let votedMap: Record<string, string> = {};
  if (typeof window !== "undefined") {
    try {
      votedMap = JSON.parse(localStorage.getItem(votedPollsKey) || "{}");
      localStorage.removeItem("src_voted_polls");
    } catch {}
  }

  const existingVoteOptionId = votedMap[listingId];
  const optionStillExists = target.pollConfig.options.some((o) => o.id === existingVoteOptionId);
  const totalVotesSoFar = target.pollConfig.totalVotes || 0;

  // Only consider previously voted if the option still exists
  if (existingVoteOptionId && optionStillExists) {
    return { success: false, error: "You have already cast your vote on this poll." };
  }

  // Find target option
  const chosenOption = target.pollConfig.options.find((opt) => opt.id === optionId);
  if (!chosenOption) {
    return { success: false, error: "Selected option is no longer valid." };
  }

  // Increment option votes
  const updatedOptions = target.pollConfig.options.map((opt) =>
    opt.id === optionId ? { ...opt, votes: (opt.votes || 0) + 1 } : opt
  );

  const updatedListing: ListingItem = {
    ...target,
    pollConfig: {
      ...target.pollConfig,
      options: updatedOptions,
      totalVotes: totalVotesSoFar + 1,
    },
  };

  const updatedList = [...currentListings];
  updatedList[index] = updatedListing;
  saveStoredListings(updatedList);

  // Record voter locally
  if (typeof window !== "undefined") {
    try {
      votedMap[listingId] = optionId;
      localStorage.setItem(votedPollsKey, JSON.stringify(votedMap));
      localStorage.removeItem("src_voted_polls");
    } catch {}
  }

  // Record official ListingResponseRecord so votes appear in Admin Voter Log and can be audited/exported
  try {
    const isAnon = Boolean(target.pollConfig.isAnonymous || voterInfo?.isAnonymous);
    const ballotId = `hub_poll_${target.id}_${voterId}`;
    const ballotRecord: ListingResponseRecord = {
      id: ballotId,
      listingId: target.id,
      listingSlug: target.slug,
      listingType: "poll",
      listingTitle: target.title,
      userId: isAnon ? undefined : voterInfo?.userId,
      userName: isAnon ? "Anonymous Voter" : (voterInfo?.userName || "Campus Student"),
      userEmail: isAnon ? undefined : (voterInfo?.userEmail || undefined),
      userDepartment: voterInfo?.userDepartment,
      userYear: voterInfo?.userYear,
      btId: isAnon ? undefined : voterInfo?.btId,
      isAnonymous: isAnon,
      selectedOptionIds: [optionId],
      answers: {
        [optionId]: chosenOption.text,
      },
      createdAt: new Date().toISOString(),
      status: "approved",
    };
    saveStoredListingResponse(ballotRecord);

    // Persist user's votedPolls to users/{voterId} (ballot itself is already written to hub_responses via saveStoredListingResponse)
    if (voterId) {
      saveUserProfileToFirestore(voterId, {
        votedPolls: { ...votedMap, [listingId]: optionId },
      }).catch((e) => console.warn("User profile votedPolls save notice:", e));
    }
  } catch (err) {
    console.warn("Failed to persist ballot response record:", err);
  }

  return { success: true, updatedListing };
}

// --------------------------------------------------------------------------
// 3. RESPONSES STORE OPERATIONS (Applications, Submissions, Grievances)
// --------------------------------------------------------------------------

/**
 * Cross-references applicant details against their verified registered user profile
 * to strictly use their profile department and year, healing any legacy form submissions
 * that were saved with the hardcoded "Computer Science & Engineering" fallback.
 */
let cachedUsersLightweight: { timestamp: number; users: RegisteredUserRecord[] } | null = null;

export function findApplicantUserProfile(record: { userId?: string; userEmail?: string; btId?: string }): RegisteredUserRecord | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const now = Date.now();
    let users = cachedUsersLightweight && (now - cachedUsersLightweight.timestamp < 3000)
      ? cachedUsersLightweight.users
      : null;

    if (!users) {
      const raw = localStorage.getItem("src_registered_users");
      users = raw ? JSON.parse(raw) : [];
      if (Array.isArray(users)) {
        cachedUsersLightweight = { timestamp: now, users };
      }
    }

    if (!Array.isArray(users) || users.length === 0) return undefined;

    const uId = record.userId?.trim();
    const uEmail = record.userEmail?.toLowerCase().trim();
    const cleanBt = record.btId?.toUpperCase().trim();

    return users.find((u) => {
      if (uId && u.uid === uId) return true;
      if (uEmail && u.email && u.email.toLowerCase().trim() === uEmail) return true;
      if (cleanBt && u.btId && u.btId.toUpperCase().trim() === cleanBt) return true;
      return false;
    });
  } catch {
    return undefined;
  }
}

export function resolveResponseWithUserProfile(record: ListingResponseRecord): ListingResponseRecord {
  if (!record) return record;
  const matchedUser = findApplicantUserProfile(record);
  if (!matchedUser) return record;

  let updatedDept = record.userDepartment;
  if (matchedUser.department && matchedUser.department.trim()) {
    // If empty or was saved with the legacy hardcoded fallback, heal with verified profile department
    if (
      !updatedDept ||
      updatedDept.trim() === "Computer Science & Engineering" ||
      updatedDept.trim() === "Computer Science and Engineering" ||
      updatedDept.trim() === "Unspecified"
    ) {
      updatedDept = matchedUser.department.trim();
    }
  }

  let updatedYear = record.userYear;
  if (matchedUser.year && matchedUser.year.trim()) {
    if (!updatedYear || updatedYear.trim() === "3rd Year" || updatedYear.trim() === "Unspecified") {
      updatedYear = matchedUser.year.trim();
    }
  }

  return {
    ...record,
    userDepartment: updatedDept,
    userYear: updatedYear,
    userName: record.userName && record.userName !== "Applicant" ? record.userName : (matchedUser.displayName || record.userName),
    btId: record.btId || matchedUser.btId || undefined,
  };
}

export function parseRegistrationToResponseRecord(docId: string, data: any): ListingResponseRecord | null {
  if (!data) return null;

  // 1. Live Poll Ballots
  if (docId.startsWith("hub_poll_") || data.customAnswers?.isHubBallot) {
    const ca = data.customAnswers || {};
    const optId = ca.optionId;
    return resolveResponseWithUserProfile({
      id: docId,
      listingId: ca.listingId || data.eventId || "",
      listingSlug: ca.listingSlug || "",
      listingType: "poll",
      listingTitle: ca.listingTitle || data.eventTitle?.replace(/^\[POLL BALLOT\]\s*/, "") || "",
      userId: ca.voterId,
      userName: ca.voterName || data.leaderName || "Campus Student",
      userEmail: ca.voterEmail || data.email || undefined,
      userDepartment: ca.voterDepartment || data.department,
      userYear: ca.voterYear || data.year,
      btId: ca.voterBtId || data.btId,
      isAnonymous: Boolean(ca.isAnonymous),
      selectedOptionIds: optId ? [optId] : [],
      answers: optId ? { [optId]: ca.optionText || optId } : {},
      createdAt: data.registeredAt || (typeof data.createdAt?.toDate === "function" ? data.createdAt.toDate().toISOString() : new Date().toISOString()),
      status: "approved",
    });
  }

  // 2. Hub Form Submissions (Applications, Contests, Grievances)
  if (docId.startsWith("hub_sub_") || data.customAnswers?.isHubSubmission) {
    const ca = data.customAnswers || {};
    const subId = ca.responseId || docId;
    let normStatus: "pending" | "approved" | "rejected" | "resolved" | "reviewed" = "pending";
    const rawStatus = (ca.status || data.status || "").toLowerCase();
    if (rawStatus === "confirmed" || rawStatus === "approved") normStatus = "approved";
    else if (rawStatus === "rejected" || rawStatus === "declined") normStatus = "rejected";
    else if (rawStatus === "resolved") normStatus = "resolved";
    else if (rawStatus === "reviewed") normStatus = "reviewed";
    else normStatus = "pending";

    return resolveResponseWithUserProfile({
      id: subId,
      listingId: ca.listingId || data.eventId || "",
      listingSlug: ca.listingSlug || "",
      listingType: ca.listingType || "application",
      listingTitle: ca.listingTitle || data.eventTitle?.replace(/^\[HUB\]\s*/, "") || "",
      userId: ca.userId || undefined,
      userName: ca.userName || data.leaderName || "Applicant",
      userEmail: ca.userEmail || data.email || undefined,
      userDepartment: ca.userDepartment || data.department || undefined,
      userYear: ca.userYear || data.year || undefined,
      btId: ca.btId || data.btId || undefined,
      isAnonymous: Boolean(ca.isAnonymous),
      answers: ca.answers || {},
      selectedOptionIds: ca.selectedOptionIds || [],
      fileUrl: ca.fileUrl || undefined,
      submissionLink: ca.submissionLink || undefined,
      ticketCode: ca.ticketCode || data.ticketCode || undefined,
      status: normStatus,
      adminFeedback: ca.reviewNotes || ca.adminFeedback || undefined,
      createdAt: ca.createdAt || data.registeredAt || (typeof data.createdAt?.toDate === "function" ? data.createdAt.toDate().toISOString() : new Date().toISOString()),
      updatedAt: ca.updatedAt || undefined,
    });
  }

  return null;
}

export function mergeResponseLists(...lists: ListingResponseRecord[][]): ListingResponseRecord[] {
  const map = new Map<string, ListingResponseRecord>();
  const ticketMap = new Map<string, string>(); // ticketCode -> map key

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || !item.id) continue;
      
      const ticket = item.ticketCode?.trim();
      if (ticket && ticketMap.has(ticket)) {
        const existingKey = ticketMap.get(ticket)!;
        const existing = map.get(existingKey)!;
        const merged: ListingResponseRecord = {
          ...existing,
          ...item,
          status: item.status || existing.status,
          answers: { ...(existing.answers || {}), ...(item.answers || {}) },
          updatedAt: item.updatedAt || existing.updatedAt || new Date().toISOString(),
        };
        map.set(existingKey, merged);
      } else {
        const existing = map.get(item.id);
        if (existing) {
          const merged: ListingResponseRecord = {
            ...existing,
            ...item,
            status: item.status || existing.status,
            answers: { ...(existing.answers || {}), ...(item.answers || {}) },
            updatedAt: item.updatedAt || existing.updatedAt || new Date().toISOString(),
          };
          map.set(item.id, merged);
        } else {
          map.set(item.id, item);
          if (ticket) {
            ticketMap.set(ticket, item.id);
          }
        }
      }
    }
  }

  return Array.from(map.values())
    .map(resolveResponseWithUserProfile)
    .sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
}

export function getStoredListingResponses(): ListingResponseRecord[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = localStorage.getItem(RESPONSES_STORAGE_KEY);
    const parsed: ListingResponseRecord[] = raw ? JSON.parse(raw) : [];
    return parsed;
  } catch (err) {
    console.warn("Failed to load listing responses from localStorage:", err);
    return [];
  }
}

export async function saveStoredListingResponse(record: ListingResponseRecord): Promise<void> {
  const resolved = resolveResponseWithUserProfile(record);
  const current = getStoredListingResponses();
  
  // Check if updating an existing record by explicit ID, ticketCode, or user+listing matching
  const exactIndex = current.findIndex((r) => r.id === resolved.id);
  const matchTicketIndex = exactIndex === -1 && resolved.ticketCode
    ? current.findIndex((r) => r.ticketCode === resolved.ticketCode)
    : -1;
  const matchUserIndex = exactIndex === -1 && matchTicketIndex === -1
    ? current.findIndex(
        (r) =>
          r.listingId === resolved.listingId &&
          ((r.userId && resolved.userId && r.userId === resolved.userId) ||
           (r.userEmail && resolved.userEmail && r.userEmail.toLowerCase().trim() === resolved.userEmail.toLowerCase().trim()))
      )
    : -1;

  const targetIndex = exactIndex !== -1 ? exactIndex : (matchTicketIndex !== -1 ? matchTicketIndex : matchUserIndex);
  let updated: ListingResponseRecord[];

  if (targetIndex !== -1) {
    const existing = current[targetIndex];
    const mergedRecord: ListingResponseRecord = {
      ...existing,
      ...resolved,
      id: existing.id,
      ticketCode: existing.ticketCode || resolved.ticketCode,
      createdAt: existing.createdAt || resolved.createdAt,
      updatedAt: new Date().toISOString(),
    };
    updated = [...current];
    updated[targetIndex] = mergedRecord;
  } else {
    updated = [resolved, ...current];
  }

  // 1. Immediate optimistic local write
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(updated));
    } catch (e) {
      console.warn("localStorage quota exceeded for listing responses:", e);
    }

    try {
      window.dispatchEvent(
        new CustomEvent("src_listing_responses_updated", { detail: updated })
      );
    } catch {}
  }

  const finalRecord = targetIndex !== -1 ? updated[targetIndex] : resolved;

  // 2. Single-write persistence to dedicated /hub_responses/{id} collection
  // (No dual-write to /registrations and no 1MB site_content/listing_responses array rewrite)
  const firestoreDb = db;
  if (firestoreDb && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    const docId = finalRecord.id;
    const hubDocRef = doc(firestoreDb, HUB_RESPONSES_COLLECTION, docId);
    const hubPayload = cleanUndefined({
      ...finalRecord,
      userEmail: finalRecord.userEmail ? finalRecord.userEmail.trim().toLowerCase() : undefined,
      updatedAt: finalRecord.updatedAt || new Date().toISOString(),
      deltaServerAt: serverTimestamp(),
    });

    try {
      await setDoc(hubDocRef, hubPayload, { merge: true });
    } catch (e) {
      console.warn("Firestore hub_responses write notice:", e);
    }
  }
}

export async function syncListingResponsesFromFirestore(): Promise<ListingResponseRecord[] | null> {
  try {
    const local = getStoredListingResponses();
    if (isSessionSyncFresh("hub_responses", 60_000) && local.length > 0) {
      return local;
    }
    const fromHubCollection: ListingResponseRecord[] = [];

    const firestoreDb = db;
    if (firestoreDb && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      try {
        const snap = await getDocs(collection(firestoreDb, HUB_RESPONSES_COLLECTION));
        markSessionSynced("hub_responses");
        snap.docs.forEach((d) => {
          const data = d.data() as ListingResponseRecord;
          if (data) {
            fromHubCollection.push(resolveResponseWithUserProfile({ ...data, id: data.id || d.id }));
          }
        });
      } catch (e) {
        console.warn("Notice querying hub_responses collection:", e);
      }
    }

    const merged = mergeResponseLists(local, fromHubCollection);

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(merged));
        window.dispatchEvent(
          new CustomEvent("src_listing_responses_updated", { detail: merged })
        );
      } catch (e) {
        console.warn("Failed to persist synced listing responses:", e);
      }
    }
    return merged;
  } catch (err) {
    console.warn("Error syncing listing responses from Firestore:", err);
  }
  return null;
}

/**
 * Scoped listener for a specific student's Hub submissions (used on /dashboard & /hub).
 * Reads only documents matching `userEmail`, avoiding full-collection downloads.
 */
export function subscribeToUserHubResponses(
  userEmail: string | null | undefined,
  callback: (responses: ListingResponseRecord[]) => void
): () => void {
  const cleanEmail = (userEmail || "").trim().toLowerCase();
  if (!cleanEmail || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  const q = query(
    collection(db, HUB_RESPONSES_COLLECTION),
    where("userEmail", "==", cleanEmail)
  );

  const unsub = onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => resolveResponseWithUserProfile({ ...(d.data() as ListingResponseRecord), id: d.data()?.id || d.id }))
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      callback(items);
    },
    (err) => {
      console.warn("Notice: user hub_responses subscription warning:", err);
    }
  );

  const handleLocal = () => {
    const local = getStoredListingResponses().filter(
      (r) => (r.userEmail || "").trim().toLowerCase() === cleanEmail
    );
    if (local.length > 0) callback(local);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("src_listing_responses_updated", handleLocal);
  }

  return () => {
    unsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("src_listing_responses_updated", handleLocal);
    }
  };
}

/**
 * Scoped listener for a single Hub listing (/hub/[slug]).
 * Polls query by `listingId`; non-poll forms query by `listingId` + `userEmail` so students only read their own record.
 */
export function subscribeToListingHubResponses(
  listingId: string,
  listingType: string | undefined,
  userEmail: string | null | undefined,
  callback: (responses: ListingResponseRecord[]) => void
): () => void {
  if (!listingId || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  const cleanEmail = (userEmail || "").trim().toLowerCase();
  const isPoll = listingType === "poll";

  if (!isPoll && !cleanEmail) {
    return () => {};
  }

  const q = isPoll
    ? query(collection(db, HUB_RESPONSES_COLLECTION), where("listingId", "==", listingId))
    : query(
        collection(db, HUB_RESPONSES_COLLECTION),
        where("listingId", "==", listingId),
        where("userEmail", "==", cleanEmail)
      );

  const unsub = onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => resolveResponseWithUserProfile({ ...(d.data() as ListingResponseRecord), id: d.data()?.id || d.id }))
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      callback(items);
    },
    (err) => {
      console.warn("Notice: listing hub_responses subscription warning:", err);
    }
  );

  return () => unsub();
}

/**
 * Scoped listener for all public Poll ballots (used on /hub for live poll tallies).
 */
export function subscribeToPollHubResponses(
  callback: (responses: ListingResponseRecord[]) => void
): () => void {
  if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  const q = query(
    collection(db, HUB_RESPONSES_COLLECTION),
    where("listingType", "==", "poll"),
    limit(500)
  );

  const unsub = onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => resolveResponseWithUserProfile({ ...(d.data() as ListingResponseRecord), id: d.data()?.id || d.id }))
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      callback(items);
    },
    (err) => {
      console.warn("Notice: poll hub_responses subscription warning:", err);
    }
  );

  return () => unsub();
}

export function subscribeToListingResponses(
  callback: (responses: ListingResponseRecord[]) => void
): () => void {
  // Single real-time listener on dedicated /hub_responses collection (for Admin Listings Console)
  let unsubHub: (() => void) | null = null;
  let isDisposed = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;
  let authUnsub: (() => void) | null = null;

  const firestoreDb = db;
  const attachHubResponses = () => {
    if (isDisposed || unsubHub || !firestoreDb || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;
    if (auth && !auth.currentUser) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    try {
      const hubQuery = collection(firestoreDb, HUB_RESPONSES_COLLECTION);
      unsubHub = onSnapshot(
        hubQuery,
        (snap) => {
          retryAttempt = 0;
          const fromHub: ListingResponseRecord[] = snap.docs.map((d) =>
            resolveResponseWithUserProfile({ ...(d.data() as ListingResponseRecord), id: d.data()?.id || d.id })
          );
          const sorted = fromHub.sort(
            (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
          );
          if (typeof window !== "undefined") {
            try {
              localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(sorted));
            } catch {}
          }
          callback(sorted);
        },
        (err) => {
          console.warn("Notice: hub_responses snapshot notice (will auto-recover):", err);
          unsubHub = null;
          if (!isDisposed && !retryTimer) {
            const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
            retryAttempt = Math.min(retryAttempt + 1, 5);
            retryTimer = setTimeout(() => {
              retryTimer = null;
              attachHubResponses();
            }, delay);
          }
        }
      );
    } catch (e) {
      console.warn("Failed to attach hub_responses real-time subscription:", e);
      unsubHub = null;
    }
  };

  attachHubResponses();
  if (auth) {
    authUnsub = onAuthStateChanged(auth, (fbUser) => {
      if (isDisposed) return;
      if (fbUser) {
        attachHubResponses();
      } else if (unsubHub) {
        unsubHub();
        unsubHub = null;
      }
    });
  }

  const handleLocalEvent = (e: any) => {
    if (e?.detail && Array.isArray(e.detail)) {
      callback(e.detail);
    }
  };

  const handleRecovery = () => {
    if (!isDisposed) attachHubResponses();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("src_listing_responses_updated", handleLocalEvent);
    window.addEventListener("online", handleRecovery);
    window.addEventListener("src_session_recovered", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (authUnsub) authUnsub();
    if (unsubHub) {
      unsubHub();
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("src_listing_responses_updated", handleLocalEvent);
      window.removeEventListener("online", handleRecovery);
      window.removeEventListener("src_session_recovered", handleRecovery);
    }
  };
}

/**
 * Subscribe to real-time responses in /hub_responses scoped strictly to ONE listing.
 * Returns a no-op (0 Firestore reads) when no listingId or listingSlug is provided.
 */
export function subscribeToSingleListingResponses(
  listingId: string | undefined,
  listingSlug: string | undefined,
  callback: (responses: ListingResponseRecord[]) => void
): () => void {
  const cleanId = String(listingId || "").trim();
  const cleanSlug = String(listingSlug || "").trim();
  if ((!cleanId && !cleanSlug) || !db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return () => {};
  }

  const keysHash = `${cleanId}::${cleanSlug}`;
  const deltaBucketKey = `hub:${keysHash}`;
  let cachedDocsMap: Record<string, ListingResponseRecord> = {};
  let lastSyncedMillis: number | null = null;
  let deltaFallback = false;
  let isDisposed = false;
  let unsubs: (() => void)[] = [];
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;
  const bucketDocs = new Map<string, Map<string, ListingResponseRecord>>();

  const emitMerged = (overrideDocs?: ListingResponseRecord[]) => {
    if (isDisposed) return;
    if (overrideDocs) {
      const sorted = overrideDocs
        .filter((d) => d && !(d as any).isDeleted)
        .map((d) => resolveResponseWithUserProfile(d))
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      callback(sorted);
      return;
    }
    const merged = new Map<string, ListingResponseRecord>();
    bucketDocs.forEach((m) => {
      m.forEach((val, key) => {
        if (!(val as any).isDeleted) merged.set(key, val);
      });
    });
    const sorted = Array.from(merged.values()).sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    callback(sorted);
  };

  const attachAll = () => {
    unsubs.forEach((u) => u());
    unsubs = [];
    if (isDisposed || !db) return;
    if (auth && !auth.currentUser) return;

    const colRef = collection(db, HUB_RESPONSES_COLLECTION);
    const useDelta = !deltaFallback && lastSyncedMillis !== null && Object.keys(cachedDocsMap).length > 0;
    const cursorTs = useDelta
      ? Timestamp.fromMillis(Math.max(0, lastSyncedMillis! - DELTA_OVERLAP_MS))
      : null;
    const totalExpectedBuckets = (cleanId ? 1 : 0) + (cleanSlug && cleanSlug !== cleanId ? 1 : 0);
    const initialSeedCompleted = new Set<string>();
    const initialSeedSeenIds = new Set<string>();

    const attachBucket = (key: string, q: ReturnType<typeof query>) => {
      const unsub = onSnapshot(
        q,
        async (snap) => {
          retryAttempt = 0;
          const rawItems: ListingResponseRecord[] = [];
          const map = new Map<string, ListingResponseRecord>();
          snap.docs.forEach((d) => {
            const raw = d.data() as ListingResponseRecord;
            const resolved = resolveResponseWithUserProfile({ ...raw, id: raw?.id || d.id });
            rawItems.push(resolved);
            if (!(resolved as any).isDeleted) {
              map.set(d.id, resolved);
            }
          });

          if (!deltaFallback) {
            const isSingleFullSeed = !useDelta && totalExpectedBuckets === 1 && !snap.metadata.fromCache;
            const res = await mergeDeltaDocs(deltaBucketKey, rawItems, {
              isConfirmedServer: !snap.metadata.hasPendingWrites && !snap.metadata.fromCache,
              isFullSeed: isSingleFullSeed,
              keysHash,
              currentDocsMap: cachedDocsMap,
              currentLastSyncedMillis: lastSyncedMillis,
            });
            cachedDocsMap = res.docsMap;
            lastSyncedMillis = res.lastSyncedMillis;

            if (!useDelta && totalExpectedBuckets > 1 && !snap.metadata.fromCache) {
              rawItems.forEach((it) => {
                if (it?.id && !(it as any).isDeleted) initialSeedSeenIds.add(it.id);
              });
              initialSeedCompleted.add(key);
              if (initialSeedCompleted.size >= totalExpectedBuckets) {
                const reconciled = await reconcileFullSeedBucket<ListingResponseRecord>(
                  deltaBucketKey,
                  initialSeedSeenIds,
                  keysHash
                );
                cachedDocsMap = reconciled.docsMap;
                lastSyncedMillis = reconciled.lastSyncedMillis;
                emitMerged(reconciled.docs);
                return;
              }
            }
            emitMerged(res.docs);
          } else {
            bucketDocs.set(key, map);
            emitMerged();
          }
        },
        (err: any) => {
          if (useDelta && (err?.code === "failed-precondition" || String(err?.message || "").includes("index"))) {
            console.warn("Delta index missing for hub_responses, falling back to full scoped query.");
            deltaFallback = true;
            attachAll();
            return;
          }
          console.warn(`Scoped hub_responses listener notice (${key}):`, err);
          if (!isDisposed && !retryTimer) {
            const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
            retryAttempt = Math.min(retryAttempt + 1, 5);
            retryTimer = setTimeout(() => {
              retryTimer = null;
              attachAll();
            }, delay);
          }
        }
      );
      unsubs.push(unsub);
    };

    if (cleanId) {
      const qId = cursorTs
        ? query(colRef, where("listingId", "==", cleanId), where("deltaServerAt", ">", cursorTs))
        : query(colRef, where("listingId", "==", cleanId));
      attachBucket("byId", qId);
    }
    if (cleanSlug && cleanSlug !== cleanId) {
      const qSlug = cursorTs
        ? query(colRef, where("listingSlug", "==", cleanSlug), where("deltaServerAt", ">", cursorTs))
        : query(colRef, where("listingSlug", "==", cleanSlug));
      attachBucket("bySlug", qSlug);
    }
  };

  let bucketReady = false;
  void (async () => {
    const bucket = await getDeltaBucket<ListingResponseRecord>(deltaBucketKey, keysHash);
    if (isDisposed) return;
    cachedDocsMap = bucket.docsMap;
    lastSyncedMillis = bucket.lastSyncedMillis;
    bucketReady = true;
    const initialDocs = Object.values(cachedDocsMap).filter((d: any) => d && d.isDeleted !== true);
    if (initialDocs.length > 0) {
      emitMerged(initialDocs);
    }
    attachAll();
  })();

  const authUnsub = auth
    ? onAuthStateChanged(auth, (fbUser) => {
        if (fbUser && !isDisposed && bucketReady && unsubs.length === 0) attachAll();
      })
    : () => {};

  const handleRecovery = () => {
    if (!isDisposed && bucketReady) attachAll();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    authUnsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
    }
    unsubs.forEach((u) => u());
  };
}

export function deleteStoredListingResponse(responseId: string, _listingId: string): void {
  const current = getStoredListingResponses();
  const target = current.find((r) => r.id === responseId);
  const updated = current.filter((r) => r.id !== responseId);

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(updated));
    } catch (e) {
      console.warn("localStorage quota exceeded for listing responses:", e);
    }

    try {
      window.dispatchEvent(
        new CustomEvent("src_listing_responses_updated", { detail: updated })
      );
    } catch {}
  }

  const firestoreDb = db;
  if (firestoreDb && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    const softDeletePayload = {
      isDeleted: true,
      deltaServerAt: serverTimestamp(),
      purgeAt: Timestamp.fromMillis(Date.now() + 14 * 24 * 60 * 60 * 1000),
    };
    setDoc(doc(firestoreDb, HUB_RESPONSES_COLLECTION, responseId), softDeletePayload, { merge: true }).catch(() => {});
    if (target?.ticketCode) {
      setDoc(doc(firestoreDb, HUB_RESPONSES_COLLECTION, `hub_sub_${target.ticketCode}`), softDeletePayload, { merge: true }).catch(() => {});
    }
  }
}

function matchesListingRef(
  recordListingId: string | undefined,
  recordListingSlug: string | undefined,
  targetId: string,
  targetSlug?: string
): boolean {
  if (targetId && recordListingId === targetId) return true;
  if (targetSlug && recordListingSlug && recordListingSlug === targetSlug) return true;
  if (targetSlug && recordListingId === targetSlug) return true;
  return false;
}

export function resolveTenureForListing(
  listing: Partial<ListingItem> | null | undefined,
  tenuresList?: CouncilTenure[]
): CouncilTenure | null {
  if (!listing || !Array.isArray(tenuresList) || tenuresList.length === 0) return null;
  const targetDate = listing.deadline || listing.startDate || listing.publishedAt;
  return resolveTenureForEvent(
    {
      date: targetDate,
      rawDate: targetDate,
      tenureId: listing.tenureId,
      tenureLabel: listing.tenureLabel,
    },
    tenuresList
  );
}

/**
 * Permanently deletes a Hub listing and cascades deletion to all associated
 * responses, poll ballots, and legacy Firestore mirrors.
 */
export async function deleteListingPermanentlyFromFirestore(
  listing: ListingItem,
  remainingListings: ListingItem[]
): Promise<void> {
  // 1. Persist updated listings array (removes listing from localStorage + /site_content/listings)
  await saveStoredListings(remainingListings);

  // 2. Remove matching responses from local cache & notify listeners
  const currentResponses = getStoredListingResponses();
  const filteredResponses = currentResponses.filter(
    (r) => !matchesListingRef(r.listingId, r.listingSlug, listing.id, listing.slug)
  );
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(filteredResponses));
    } catch {}
    try {
      window.dispatchEvent(
        new CustomEvent("src_listing_responses_updated", { detail: filteredResponses })
      );
    } catch {}
  }

  const firestoreDb = db;
  if (!firestoreDb || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) return;

  // 3. Delete all /hub_responses documents for this listing (by listingId and listingSlug)
  const deletedDocIds = new Set<string>();
  const hubQueries = [
    query(collection(firestoreDb, HUB_RESPONSES_COLLECTION), where("listingId", "==", listing.id)),
  ];
  if (listing.slug) {
    hubQueries.push(
      query(collection(firestoreDb, HUB_RESPONSES_COLLECTION), where("listingSlug", "==", listing.slug))
    );
  }
  const toDeleteHubIds: string[] = [];
  for (const q of hubQueries) {
    try {
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        if (!deletedDocIds.has(d.id)) {
          deletedDocIds.add(d.id);
          toDeleteHubIds.push(d.id);
        }
      }
    } catch (err) {
      console.warn("Notice cascade-deleting hub_responses:", err);
    }
  }
  const purgeAt = Timestamp.fromMillis(Date.now() + 14 * 24 * 60 * 60 * 1000);
  for (let i = 0; i < toDeleteHubIds.length; i += 400) {
    const batch = writeBatch(firestoreDb);
    toDeleteHubIds.slice(i, i + 400).forEach((id) =>
      batch.set(
        doc(firestoreDb, HUB_RESPONSES_COLLECTION, id),
        { isDeleted: true, deltaServerAt: serverTimestamp(), purgeAt },
        { merge: true }
      )
    );
    await batch.commit().catch(() => {});
  }

  // 4. Clean up legacy /site_content/responses_<id> & /site_content/listing_responses
  deleteDoc(doc(firestoreDb, "site_content", `responses_${listing.id}`)).catch(() => {});
  try {
    const legacyList = await getSiteContentFromFirestore<ListingResponseRecord[]>("listing_responses");
    if (Array.isArray(legacyList)) {
      const cleanedLegacy = legacyList.filter(
        (r) => !matchesListingRef(r.listingId, r.listingSlug, listing.id, listing.slug)
      );
      if (cleanedLegacy.length !== legacyList.length) {
        await saveSiteContentToFirestore("listing_responses", cleanedLegacy);
      }
    }
  } catch {}

  // 5. Clean up any legacy hub_sub_* / hub_poll_* docs in /registrations
  try {
    const legacyRegsQuery = query(
      collection(firestoreDb, "registrations"),
      where(documentId(), ">=", "hub_"),
      where(documentId(), "<=", "hub_\uf8ff")
    );
    const regSnap = await getDocs(legacyRegsQuery);
    const toDeleteLegacyIds: string[] = [];
    for (const d of regSnap.docs) {
      const data = d.data();
      const recId = data?.customAnswers?.listingId || data?.eventId;
      const recSlug = data?.customAnswers?.listingSlug;
      if (matchesListingRef(recId, recSlug, listing.id, listing.slug)) {
        toDeleteLegacyIds.push(d.id);
      }
    }
    for (let i = 0; i < toDeleteLegacyIds.length; i += 400) {
      const batch = writeBatch(firestoreDb);
      toDeleteLegacyIds.slice(i, i + 400).forEach((id) => batch.delete(doc(firestoreDb, "registrations", id)));
      await batch.commit().catch(() => {});
    }
  } catch (err) {
    console.warn("Notice cascade-deleting legacy hub registrations:", err);
  }
}

/**
 * Scans Firestore for orphaned Hub responses/ballots whose parent listing no longer exists
 * and deletes them from /hub_responses, /registrations (legacy), and /site_content/listing_responses.
 */
export async function purgeOrphanedListingDataFromFirestore(
  activeListings: ListingItem[]
): Promise<{
  deletedHubResponses: number;
  deletedLegacyRegs: number;
  deletedLegacySiteContent: number;
}> {
  const activeIds = new Set(activeListings.map((l) => l.id).filter(Boolean));
  const activeSlugs = new Set(activeListings.map((l) => l.slug).filter(Boolean));

  const isOrphaned = (listingId?: string, listingSlug?: string) => {
    if (listingId && activeIds.has(listingId)) return false;
    if (listingSlug && activeSlugs.has(listingSlug)) return false;
    if (listingId && activeSlugs.has(listingId)) return false;
    return true;
  };

  let deletedHubResponses = 0;
  let deletedLegacyRegs = 0;
  let deletedLegacySiteContent = 0;

  // 1. Clean localStorage cache
  const currentLocal = getStoredListingResponses();
  const keptLocal = currentLocal.filter((r) => !isOrphaned(r.listingId, r.listingSlug));
  if (typeof window !== "undefined" && keptLocal.length !== currentLocal.length) {
    try {
      localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(keptLocal));
    } catch {}
    try {
      window.dispatchEvent(
        new CustomEvent("src_listing_responses_updated", { detail: keptLocal })
      );
    } catch {}
  }

  const firestoreDb = db;
  if (!firestoreDb || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return { deletedHubResponses, deletedLegacyRegs, deletedLegacySiteContent };
  }

  // 2. Soft-delete orphaned /hub_responses docs so delta-synced clients prune them
  try {
    const snap = await getDocs(collection(firestoreDb, HUB_RESPONSES_COLLECTION));
    const purgeAt = Timestamp.fromMillis(Date.now() + 14 * 24 * 60 * 60 * 1000);
    for (const d of snap.docs) {
      const data = d.data() as ListingResponseRecord;
      if (!(data as any).isDeleted && isOrphaned(data?.listingId, data?.listingSlug)) {
        await setDoc(
          doc(firestoreDb, HUB_RESPONSES_COLLECTION, d.id),
          { isDeleted: true, deltaServerAt: serverTimestamp(), purgeAt },
          { merge: true }
        );
        deletedHubResponses++;
      }
    }
  } catch (err) {
    console.warn("Notice purging orphaned hub_responses:", err);
  }

  // 3. Purge orphaned legacy /registrations hub_* docs
  try {
    const legacyRegsQuery = query(
      collection(firestoreDb, "registrations"),
      where(documentId(), ">=", "hub_"),
      where(documentId(), "<=", "hub_\uf8ff")
    );
    const regSnap = await getDocs(legacyRegsQuery);
    for (const d of regSnap.docs) {
      const data = d.data();
      const recId = data?.customAnswers?.listingId || data?.eventId;
      const recSlug = data?.customAnswers?.listingSlug;
      if (isOrphaned(recId, recSlug)) {
        await deleteDoc(doc(firestoreDb, "registrations", d.id));
        deletedLegacyRegs++;
      }
    }
  } catch (err) {
    console.warn("Notice purging orphaned legacy hub registrations:", err);
  }

  // 4. Purge orphaned entries in /site_content/listing_responses
  try {
    const legacyList = await getSiteContentFromFirestore<ListingResponseRecord[]>("listing_responses");
    if (Array.isArray(legacyList)) {
      const cleaned = legacyList.filter((r) => !isOrphaned(r.listingId, r.listingSlug));
      const diff = legacyList.length - cleaned.length;
      if (diff > 0) {
        await saveSiteContentToFirestore("listing_responses", cleaned);
        deletedLegacySiteContent = diff;
      }
    }
  } catch (err) {
    console.warn("Notice purging orphaned legacy listing_responses:", err);
  }

  return { deletedHubResponses, deletedLegacyRegs, deletedLegacySiteContent };
}

