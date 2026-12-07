"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { 
  Vote, 
  Briefcase, 
  Users, 
  UploadCloud, 
  ShieldAlert, 
  Calendar, 
  Plus, 
  Search, 
  Filter, 
  Trash2, 
  Eye,
  EyeOff, 
  CheckCircle2, 
  Clock, 
  AlertTriangle, 
  Download, 
  ExternalLink,
  ChevronRight,
  MessageSquare,
  Sparkles,
  Inbox,
  Pencil
} from "lucide-react";
import { 
  getStoredListings, 
  saveStoredListings, 
  subscribeToListings, 
  syncListingsFromFirestore,
  getStoredListingResponses,
  syncListingResponsesFromFirestore,
  subscribeToListingResponses,
  saveStoredListingResponse,
  deleteStoredListingResponse,
  deleteListingPermanentlyFromFirestore,
  resolveTenureForListing,
  RESPONSES_STORAGE_KEY,
  getPollStats
} from "@/lib/listingsStore";
import { saveSiteContentToFirestore } from "@/lib/firebase/firestore";
import { db } from "@/lib/firebase/config";
import { doc, deleteDoc } from "firebase/firestore";
import { ListingItem, ListingType, ListingPillar, ListingStatus, ListingResponseRecord, TargetAudience } from "@/types/listings";
import { CreateListingModal } from "@/components/admin/listings/CreateListingModal";
import { ListingResponsesView } from "@/components/admin/listings/ListingResponsesView";
import { EventFormModal, EventFormData, formatDateToReadable } from "@/components/admin/events/EventFormModal";
import { getStoredEvents, saveStoredEvents, subscribeToEvents } from "@/lib/eventsStore";
import { getStoredClubs, withHostingCommitteeClub } from "@/lib/councilStore";
import { getStoredTenures, syncTenuresFromFirestore, subscribeToTenures, CouncilTenure } from "@/lib/tenureStore";
import { getActiveTenure } from "@/lib/tenureEngine";
import { syncUsersFromFirestore } from "@/lib/usersStore";
import { EventItem } from "@/types";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { isEntityOwnedByClub } from "@/types/rbac";
import { SyncingPill } from "@/components/ui/LoadingPrimitives";

export default function AdminListingsPage() {
  const { adminAccess } = useAuth();
  const isClubOwner = adminAccess?.role === "CLUB_OWNER" && adminAccess.active !== false;
  const [listings, setListings] = useState<ListingItem[]>([]);
  const [responses, setResponses] = useState<ListingResponseRecord[]>([]);
  const [selectedPillar, setSelectedPillar] = useState<ListingPillar | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isCreateEventOpen, setIsCreateEventOpen] = useState(false);
  const [eventsList, setEventsList] = useState<EventItem[]>([]);
  const [clubsList, setClubsList] = useState<any[]>([]);
  const [tenuresList, setTenuresList] = useState<CouncilTenure[]>(() => {
    if (typeof window !== "undefined") {
      try {
        return getStoredTenures();
      } catch {}
    }
    return [];
  });
  const [userSelectedTenure, setUserSelectedTenure] = useState(false);
  const [selectedTenureId, setSelectedTenureId] = useState<string>(() => {
    return getActiveTenure().id;
  });
  const [pendingUploads, setPendingUploads] = useState(0);
  const [isCloudSyncing, setIsCloudSyncing] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const clubsWithCommittee = useMemo(() => withHostingCommitteeClub(clubsList), [clubsList]);

  const scopedClubsList = useMemo(() => isClubOwner
    ? clubsWithCommittee.filter((club) => isEntityOwnedByClub(club, adminAccess))
    : clubsWithCommittee, [clubsWithCommittee, isClubOwner, adminAccess]);

  const clubOwnerScope = isClubOwner && scopedClubsList.length === 1
    ? { slug: scopedClubsList[0].slug, name: scopedClubsList[0].name }
    : undefined;

  // Inspection Modal for Responses (Applications / Submissions / Grievances / Polls)
  const [inspectingListing, setInspectingListing] = useState<ListingItem | null>(null);
  const [listingToDelete, setListingToDelete] = useState<ListingItem | null>(null);
  const [editingListing, setEditingListing] = useState<ListingItem | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  const handleUploadStateChange = (uploading: boolean) => {
    setPendingUploads((prev) => Math.max(0, prev + (uploading ? 1 : -1)));
  };

  useEffect(() => {
    setListings(getStoredListings());
    setResponses(getStoredListingResponses());
    setEventsList(getStoredEvents());
    setClubsList(getStoredClubs());

    // CRITICAL: Sync from Firestore on mount to get submissions from other devices
    syncListingsFromFirestore().then((data) => { 
      if (data && Array.isArray(data)) {
        setListings(data);
        setInspectingListing((prev) => prev ? data.find((l) => l.id === prev.id || l.slug === prev.slug) || prev : null);
      }
    });

    const unsubListings = subscribeToListings((data) => {
      if (data && Array.isArray(data)) {
        setListings(data);
        setInspectingListing((prev) => prev ? data.find((l) => l.id === prev.id || l.slug === prev.slug) || prev : null);
      }
      setIsCloudSyncing(false);
    });

    // Single real-time listener on /hub_responses (initial snapshot + live updates)
    const unsubResponses = subscribeToListingResponses((data) => {
      if (data && Array.isArray(data)) setResponses(data);
    });

    const unsubEvents = subscribeToEvents((data) => {
      if (data && Array.isArray(data)) setEventsList(data);
    });

    syncTenuresFromFirestore().then((tenures) => {
      if (tenures && tenures.length > 0) {
        setTenuresList(tenures);
        if (!userSelectedTenure) {
          const latest = tenures.find((t) => t.isCurrent) || tenures.find((t) => t.status === "active") || tenures[0];
          if (latest) setSelectedTenureId(latest.id);
        }
      }
    });

    const unsubTenures = subscribeToTenures((tenures) => {
      if (tenures && tenures.length > 0) {
        setTenuresList(tenures);
        if (!userSelectedTenure) {
          const latest = tenures.find((t) => t.isCurrent) || tenures.find((t) => t.status === "active") || tenures[0];
          if (latest) setSelectedTenureId(latest.id);
        }
      }
    });

    const handleTenureUpdate = () => {
      const tenures = getStoredTenures();
      setTenuresList(tenures);
      if (!userSelectedTenure && tenures.length > 0) {
        const latest = tenures.find((t) => t.isCurrent) || tenures.find((t) => t.status === "active") || tenures[0];
        if (latest) setSelectedTenureId(latest.id);
      }
    };

    const handleResponsesUpdate = (e: any) => {
      setResponses(e?.detail || getStoredListingResponses());
    };

    const handleUsersUpdate = () => {
      setResponses(getStoredListingResponses());
    };

    const handleEventsUpdate = (e?: any) => {
      if (e?.detail && Array.isArray(e.detail)) {
        setEventsList(e.detail);
      } else {
        setEventsList(getStoredEvents());
      }
      setClubsList(getStoredClubs());
    };

    window.addEventListener("src_listing_responses_updated", handleResponsesUpdate);
    window.addEventListener("src_users_updated", handleUsersUpdate);
    window.addEventListener("src_events_updated", handleEventsUpdate);
    window.addEventListener("src_clubs_updated", handleEventsUpdate);
    window.addEventListener("src_tenure_changed", handleTenureUpdate);
    window.addEventListener("src_tenures_updated", handleTenureUpdate);
    return () => {
      unsubListings();
      unsubResponses();
      unsubEvents();
      unsubTenures();
      window.removeEventListener("src_listing_responses_updated", handleResponsesUpdate);
      window.removeEventListener("src_users_updated", handleUsersUpdate);
      window.removeEventListener("src_events_updated", handleEventsUpdate);
      window.removeEventListener("src_clubs_updated", handleEventsUpdate);
      window.removeEventListener("src_tenure_changed", handleTenureUpdate);
      window.removeEventListener("src_tenures_updated", handleTenureUpdate);
    };
  }, [userSelectedTenure]);

  const showToast = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3500);
  };

  const handleCreateEventSubmit = (formData: EventFormData) => {
    if (isClubOwner && !isEntityOwnedByClub({ organizerClubSlug: formData.organizerClubSlug }, adminAccess)) {
      showToast("Club Owners can only create events under their assigned clubs.");
      return;
    }
    const cleanWhatToExpect = Array.from(new Set(formData.whatToExpect.map((s) => s.trim()).filter(Boolean)));
    const cleanRules = Array.from(new Set(formData.rules.map((s) => s.trim()).filter(Boolean)));
    const regDeadlineFormatted = formData.registrationDeadline
      ? formatDateToReadable(formData.registrationDeadline)
      : "TBD";

    const entryFeeText = formData.isPaid
      ? (formData.feePricingModel === "per_team" && formData.teamFeeAmount 
          ? `₹${formData.teamFeeAmount} / team`
          : `₹${formData.feeAmount} / person`)
      : "Free Entry";

    const defaultFallback = "https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?q=80&w=800&auto=format&fit=crop";
    const primaryPoster = formData.posterImage || formData.cardImage || formData.headerImage || formData.poster || defaultFallback;

    const randSuffix = Math.random().toString(36).substring(2, 6);
    const created: EventItem = {
      id: `evt-${Date.now()}-${randSuffix}`,
      slug: `${formData.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${randSuffix}`,
      name: formData.name,
      category: formData.category as any,
      date: formData.date || "TBD 2026",
      time: "10:00 AM IST",
      venue: formData.venue,
      organizer: formData.organizer || (clubOwnerScope?.name || "SRC JDCOEM"),
      organizerClubSlug: formData.organizerClubSlug || (clubOwnerScope?.slug || (formData.organizer === "SRC JDCOEM" ? "src-council" : undefined)),
      collaboratingClubs: formData.collaboratingClubs && formData.collaboratingClubs.length > 0 ? formData.collaboratingClubs : undefined,
      coOrganizers: formData.collaboratingClubs && formData.collaboratingClubs.length > 0 ? formData.collaboratingClubs.map((c) => c.name) : undefined,
      status: formData.status,
      poster: primaryPoster,
      cardImage: formData.cardImage || primaryPoster,
      posterImage: formData.posterImage || primaryPoster,
      headerImage: formData.headerImage || formData.cardImage || primaryPoster,
      description: formData.description,
      about: formData.about || formData.description,
      whatToExpect: cleanWhatToExpect.length > 0 ? cleanWhatToExpect : ["High-impact collegiate showcase"],
      rules: cleanRules.length > 0 ? cleanRules : ["College ID mandatory"],
      hasSchedule: Boolean(formData.hasSchedule),
      hasPrizes: Boolean(formData.hasPrizes),
      schedule: formData.hasSchedule ? (formData.schedule || []) : [],
      prizes: formData.hasPrizes ? (formData.prizes || []) : [],
      teamType: formData.teamType,
      minTeamSize: formData.teamType !== "Individual" ? formData.minTeamSize : undefined,
      maxTeamSize: formData.teamType !== "Individual" ? formData.maxTeamSize : undefined,
      registrationStartDate: formData.registrationStartDate || new Date().toISOString().split("T")[0],
      registrationDeadline: regDeadlineFormatted,
      entryFee: entryFeeText,
      isPaid: formData.isPaid,
      feeAmount: formData.isPaid ? Number(formData.feeAmount) || 0 : 0,
      teamFeeAmount: formData.isPaid && formData.feePricingModel === "per_team" ? Number(formData.teamFeeAmount) || 0 : undefined,
      feePricingModel: formData.isPaid ? formData.feePricingModel : undefined,
      customQuestions: formData.customQuestions && formData.customQuestions.length > 0 ? formData.customQuestions : undefined,
      isParentFest: formData.isParentFest,
      parentEventId: formData.parentEventId || undefined,
      parentEventSlug: formData.parentEventSlug || undefined,
      parentEventName: formData.parentEventName || undefined,
      subEventBadge: formData.subEventBadge || undefined,
      targetAudience: formData.targetAudience || "inter_college",
      isInterCollege: formData.targetAudience === "inter_college",
    };

    const updatedEvents = [created, ...eventsList];
    setEventsList(updatedEvents);
    saveStoredEvents(updatedEvents);

    const newListing: ListingItem = {
      id: `list-${created.id}`,
      slug: created.slug,
      title: created.name,
      pillar: "events",
      type: "event",
      status: created.status === "draft" ? "draft" : "active",
      isLive: created.isLive !== false,
      targetAudience: created.targetAudience || "inter_college",
      isInterCollege: created.isInterCollege !== false,
      summary: created.description || created.name,
      description: created.about || created.description || created.name,
      organizer: created.organizer,
      coverImage: created.cardImage || created.poster || created.headerImage || "",
      deadline: created.registrationDeadline || created.date,
      customQuestions: created.customQuestions,
    };
    const currentListings = getStoredListings();
    const updatedListings = [newListing, ...currentListings.filter((l) => l.slug !== newListing.slug && l.id !== newListing.id)];
    saveStoredListings(updatedListings);
    setListings(updatedListings);

    setIsCreateEventOpen(false);
    showToast(`Event "${created.name}" published successfully.`);
  };

  // Listings scoped to the selected tenure (other tenures are not loaded until selected)
  const tenureFilteredListings = useMemo(() => {
    const scoped = isClubOwner
      ? listings.filter((item) => isEntityOwnedByClub(item, adminAccess))
      : listings;

    if (selectedTenureId === "all") return scoped;

    const matchedTenure = tenuresList.find((t) => t.id === selectedTenureId);
    if (!matchedTenure) {
      return scoped.filter((item) => {
        const resolved = resolveTenureForListing(item, tenuresList);
        return resolved ? resolved.id === selectedTenureId : item.tenureId === selectedTenureId;
      });
    }

    if (matchedTenure.isCurrent || matchedTenure.status === "active") {
      return scoped.filter((item) => {
        const resolved = resolveTenureForListing(item, tenuresList);
        return resolved ? resolved.id === matchedTenure.id : (item.tenureId === matchedTenure.id || !item.tenureId);
      });
    }

    return scoped.filter((item) => {
      const resolved = resolveTenureForListing(item, tenuresList);
      return resolved ? resolved.id === matchedTenure.id : item.tenureId === matchedTenure.id;
    });
  }, [listings, selectedTenureId, tenuresList, isClubOwner, adminAccess]);

  const filteredListings = useMemo(() => {
    return tenureFilteredListings.filter((item) => {
      if (selectedPillar !== "all") {
        if (selectedPillar === "forms" || selectedPillar === "applications") {
          const isFormItem = item.pillar === "forms" || item.pillar === "applications" || item.type === "forms" || item.type === "application";
          if (!isFormItem) return false;
        } else if (item.pillar !== selectedPillar) {
          return false;
        }
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const displayType = (item.type === "application" || item.type === "forms" || item.pillar === "applications" || item.pillar === "forms") ? "forms" : item.type.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.type.toLowerCase().includes(q) ||
          displayType.includes(q) ||
          item.organizer.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tenureFilteredListings, selectedPillar, searchQuery]);

  // Responses belonging to the actively inspected listing
  const activeListingResponses = useMemo(() => {
    if (!inspectingListing) return [];
    return responses.filter(
      (r) =>
        (Boolean(r.listingId && inspectingListing.id) && r.listingId === inspectingListing.id) ||
        (Boolean(r.listingSlug && inspectingListing.slug) && r.listingSlug === inspectingListing.slug)
    );
  }, [inspectingListing, responses]);

  const handleDeleteListing = async (item: ListingItem) => {
    if (isClubOwner && !isEntityOwnedByClub(item, adminAccess)) {
      showToast("Club Owners can only manage listings for their assigned club.");
      return;
    }
    const updated = listings.filter((l) => l.id !== item.id);
    setListings(updated);
    setResponses((prev) =>
      prev.filter(
        (r) =>
          r.listingId !== item.id &&
          (!item.slug || (r.listingSlug !== item.slug && r.listingId !== item.slug))
      )
    );
    setListingToDelete(null);
    await deleteListingPermanentlyFromFirestore(item, updated);
    showToast(`Permanently deleted "${item.title}" and all its Firebase data.`);
  };

  const handleToggleStatus = (item: ListingItem) => {
    if (isClubOwner && !isEntityOwnedByClub(item, adminAccess)) {
      showToast("Club Owners can only manage listings for their assigned club.");
      return;
    }
    const isCurrentlyClosed = item.status === "closed" || item.isAcceptingResponses === false;
    const nextStatus: ListingStatus = isCurrentlyClosed ? "active" : "closed";
    const nextAccepting = isCurrentlyClosed;
    const updated = listings.map((l) => (l.id === item.id ? { ...l, status: nextStatus, isAcceptingResponses: nextAccepting } : l));
    setListings(updated as ListingItem[]);
    saveStoredListings(updated as ListingItem[]);
    showToast(`Marked "${item.title}" as ${nextAccepting ? "ACCEPTING RESPONSES" : "RESPONSES CLOSED"}.`);
  };

  const handleToggleAcceptingResponses = (accepting: boolean) => {
    if (!liveInspectingListing) return;
    if (isClubOwner && !isEntityOwnedByClub(liveInspectingListing, adminAccess)) {
      showToast("Club Owners can only manage listings for their assigned club.");
      return;
    }
    const nextStatus: ListingStatus = accepting ? "active" : "closed";
    const updated = listings.map((l) => (l.id === liveInspectingListing.id ? { ...l, status: nextStatus, isAcceptingResponses: accepting } : l));
    setListings(updated as ListingItem[]);
    saveStoredListings(updated as ListingItem[]);
    showToast(`Form "${liveInspectingListing.title}" is now ${accepting ? "ACCEPTING RESPONSES" : "RESPONSES CLOSED"}.`);
  };

  const handleToggleAudience = (item: ListingItem) => {
    if (isClubOwner && !isEntityOwnedByClub(item, adminAccess)) {
      showToast("Club Owners can only manage listings for their assigned club.");
      return;
    }
    const nextAudience: TargetAudience = item.targetAudience === "jdcoem_only" ? "inter_college" : "jdcoem_only";
    const updated = listings.map((l) => (l.id === item.id ? { ...l, targetAudience: nextAudience, isInterCollege: nextAudience === "inter_college" } : l));
    setListings(updated as ListingItem[]);
    saveStoredListings(updated as ListingItem[]);
    showToast(`Updated audience for "${item.title}" to ${nextAudience === "inter_college" ? "INTER-COLLEGE" : "JDCOEM ONLY"}.`);
  };

  const handleUpdateResponseStatus = (
    respId: string, 
    newStatus: "approved" | "rejected" | "resolved" | "reviewed"
  ) => {
    const target = responses.find((r) => r.id === respId);
    if (!target) return;
    if (isClubOwner && liveInspectingListing && !isEntityOwnedByClub(liveInspectingListing, adminAccess)) {
      showToast("Club Owners can only update responses for their assigned club.");
      return;
    }

    const updatedRecord: ListingResponseRecord = {
      ...target,
      status: newStatus,
      updatedAt: new Date().toISOString(),
    };
    saveStoredListingResponse(updatedRecord);
    setResponses((prev) => prev.map((r) => (r.id === respId ? updatedRecord : r)));
    showToast(`Candidate status updated to ${newStatus.toUpperCase()}`);
  };

  const handleDeleteResponse = (respId: string) => {
    if (!inspectingListing) return;
    if (isClubOwner && !isEntityOwnedByClub(inspectingListing, adminAccess)) {
      showToast("Club Owners can only delete responses for their assigned club.");
      return;
    }
    deleteStoredListingResponse(respId, inspectingListing.id);
    setResponses((prev) => prev.filter((r) => r.id !== respId));
    showToast("Response record deleted successfully.");
  };

  const handleResetPollVotes = (item: ListingItem) => {
    if (item.type !== "poll" || !item.pollConfig) return;
    if (isClubOwner && !isEntityOwnedByClub(item, adminAccess)) {
      showToast("Club Owners can only reset votes for their assigned club's polls.");
      return;
    }
    const confirmed = window.confirm(
      `Are you sure you want to reset all votes for "${item.title}" to 0? This cannot be undone.`
    );
    if (!confirmed) return;

    const resetPollConfig = {
      ...item.pollConfig,
      totalVotes: 0,
      options: item.pollConfig.options.map((opt) => ({
        ...opt,
        votes: 0,
      })),
    };

    const updatedItem: ListingItem = {
      ...item,
      pollConfig: resetPollConfig,
    };

    const updated = listings.map((l) => (l.id === item.id ? updatedItem : l));
    setListings(updated);
    saveStoredListings(updated);

    // Clear existing ballot records for this poll from state, localStorage, and Firestore
    const remainingResponses = responses.filter(
      (r) =>
        (!r.listingId || !item.id || r.listingId !== item.id) &&
        (!r.listingSlug || !item.slug || r.listingSlug !== item.slug)
    );
    setResponses(remainingResponses);
    try {
      localStorage.setItem(RESPONSES_STORAGE_KEY, JSON.stringify(remainingResponses));
    } catch {}

    // Delete any poll ballot documents in /hub_responses for this poll
    const firestoreDb = db;
    if (firestoreDb) {
      const pollBallotsToDelete = responses.filter(
        (r) =>
          ((Boolean(r.listingId && item.id) && r.listingId === item.id) ||
           (Boolean(r.listingSlug && item.slug) && r.listingSlug === item.slug)) &&
          (r.listingType === "poll" || r.id?.startsWith("hub_poll_"))
      );
      pollBallotsToDelete.forEach((b) => {
        deleteDoc(doc(firestoreDb, "hub_responses", b.id)).catch(() => {});
      });
    }

    if (inspectingListing && inspectingListing.id === item.id) {
      setInspectingListing(updatedItem);
    }
    showToast(`All votes for "${item.title}" have been reset to 0.`);
  };

  const handleExportExcel = async () => {
    if (!inspectingListing) return;
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();

      const targetListing = liveInspectingListing || inspectingListing;

      const formatGoogleFormsTimestamp = (dateVal?: string | number | Date | null) => {
        let dateObj: Date | null = null;
        if (dateVal) {
          dateObj = new Date(dateVal);
        }
        if (!dateObj || isNaN(dateObj.getTime())) {
          dateObj = new Date();
        }
        const month = dateObj.getMonth() + 1;
        const day = dateObj.getDate();
        const year = dateObj.getFullYear();
        const hours = String(dateObj.getHours()).padStart(2, "0");
        const minutes = String(dateObj.getMinutes()).padStart(2, "0");
        const seconds = String(dateObj.getSeconds()).padStart(2, "0");
        return `${month}/${day}/${year} ${hours}:${minutes}:${seconds}`;
      };

      const sanitizeExcelCell = (val: any): any => {
        if (typeof val === "number" || typeof val === "boolean") return val;
        if (val === null || val === undefined) return "";
        const str = String(val);
        if (/^[=+\-@\t\r]/.test(str)) {
          return `'${str}`;
        }
        return str;
      };

      if (targetListing.type === "poll" && targetListing.pollConfig) {
        const { computedOptions, totalVotes } = getPollStats(targetListing, responses);
        const sortedOptions = [...computedOptions].sort((a, b) => b.votes - a.votes);
        const pollRows = sortedOptions.map((opt, idx) => {
          const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
          return {
            "Rank": idx + 1,
            "Option Choice": sanitizeExcelCell(opt.text),
            "Votes Counted": opt.votes,
            "Percentage Share": `${pct}%`,
            "Total Ballots": totalVotes,
            "Status": (targetListing.status || "ACTIVE").toUpperCase(),
          };
        });
        const pollWs = XLSX.utils.json_to_sheet(pollRows);
        XLSX.utils.book_append_sheet(wb, pollWs, "Poll Results");
      }

      if (activeListingResponses.length > 0 || targetListing.type !== "poll") {
        const isPoll = targetListing.type === "poll";

        // Form questions strictly in defined order, excluding section headers, notes, and whatsapp links
        const formQuestions = (targetListing.customQuestions || []).filter(
          (q) => q.type !== "section" && q.type !== "note" && q.type !== "whatsapp_link"
        );

        // Ensure unique column headers in case identical prompts exist in form
        const seenHeaders = new Map<string, number>();
        const uniqueQHeaders = formQuestions.map((q, idx) => {
          const baseTitle = q.question?.trim() || `Question ${idx + 1}`;
          const count = seenHeaders.get(baseTitle) || 0;
          seenHeaders.set(baseTitle, count + 1);
          const header = count > 0 ? `${baseTitle} (${count + 1})` : baseTitle;
          return { id: q.id, header };
        });

        const exportRows = activeListingResponses.map((r) => {
          if (isPoll) {
            const votedChoice = Object.values(r.answers || {})[0] || (r.selectedOptionIds && r.selectedOptionIds[0]) || "Recorded Vote";
            return {
              "Timestamp": sanitizeExcelCell(formatGoogleFormsTimestamp(r.createdAt || (r as any).submittedAt)),
              "Ballot ID": sanitizeExcelCell(r.id),
              "Student / Voter Name": sanitizeExcelCell(r.userName || "Anonymous Voter"),
              "Email Address": sanitizeExcelCell(r.userEmail || "N/A"),
              "College / BT ID": sanitizeExcelCell(r.btId || "N/A"),
              "Department": sanitizeExcelCell(r.userDepartment || "N/A"),
              "Academic Year": sanitizeExcelCell(r.userYear || "N/A"),
              "Selected Option Choice": sanitizeExcelCell(votedChoice),
              "Ballot Status": sanitizeExcelCell((r.status || "APPROVED").toUpperCase()),
            };
          }

          // Non-poll form responses: Timestamp at the very start, no "Submitted Date"
          const flatRow: Record<string, any> = {
            "Timestamp": sanitizeExcelCell(formatGoogleFormsTimestamp(r.createdAt || (r as any).submittedAt)),
            "Ticket / Ref ID": sanitizeExcelCell(r.ticketCode || r.id),
            "Candidate Name": sanitizeExcelCell(r.userName || "Anonymous"),
            "Email Address": sanitizeExcelCell(r.userEmail || "N/A"),
            "Department": sanitizeExcelCell(r.userDepartment || "N/A"),
            "Year": sanitizeExcelCell(r.userYear || "N/A"),
            "BT ID": sanitizeExcelCell(r.btId || "N/A"),
            "Status": sanitizeExcelCell((r.status || "PENDING").toUpperCase()),
            "Submission Link": sanitizeExcelCell(r.submissionLink || "N/A"),
          };

          // Append questions strictly in their defined form order
          uniqueQHeaders.forEach((qh) => {
            const ansVal = r.answers ? r.answers[qh.id] : undefined;
            flatRow[qh.header] = sanitizeExcelCell(
              ansVal !== undefined && ansVal !== null && ansVal !== ""
                ? (Array.isArray(ansVal)
                    ? ansVal.join(", ")
                    : typeof ansVal === "object"
                    ? JSON.stringify(ansVal)
                    : String(ansVal))
                : "—"
            );
          });

          // Also capture any legacy/extra question keys not in current question definition
          if (r.answers) {
            Object.entries(r.answers).forEach(([qKey, ansVal]) => {
              const alreadyIncluded = uniqueQHeaders.some((qh) => qh.id === qKey);
              if (!alreadyIncluded) {
                const extraHeader = `Extra: ${qKey}`;
                flatRow[extraHeader] = sanitizeExcelCell(
                  ansVal !== undefined && ansVal !== null && ansVal !== ""
                    ? (Array.isArray(ansVal) ? ansVal.join(", ") : String(ansVal))
                    : "—"
                );
              }
            });
          }

          return flatRow;
        });

        const ws = XLSX.utils.json_to_sheet(exportRows);

        // Auto-fit column widths for crisp Excel viewing
        if (exportRows.length > 0) {
          const colKeys = Object.keys(exportRows[0]);
          ws["!cols"] = colKeys.map((k) => {
            const maxLen = Math.max(
              k.length,
              ...exportRows.map((row) => String(row[k] !== undefined && row[k] !== null ? row[k] : "").length)
            );
            return { wch: Math.min(Math.max(maxLen + 3, 12), 48) };
          });
        }

        XLSX.utils.book_append_sheet(wb, ws, targetListing.type === "poll" ? "Voter Log" : "Responses");
      }

      const cleanFileSlug = targetListing.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "") || targetListing.slug || "listing-report";
      XLSX.writeFile(wb, `${cleanFileSlug}-report.xlsx`);
      showToast("Excel spreadsheet downloaded successfully.");
    } catch (err) {
      console.error(err);
      showToast("Failed to export Excel spreadsheet.");
    }
  };

  const liveInspectingListing = useMemo(() => {
    if (!inspectingListing) return null;
    return listings.find((l) => l.id === inspectingListing.id || l.slug === inspectingListing.slug) || inspectingListing;
  }, [inspectingListing, listings]);

  const handleToggleApprovalWorkflow = (enabled: boolean) => {
    if (!liveInspectingListing) return;
    if (isClubOwner && !isEntityOwnedByClub(liveInspectingListing, adminAccess)) {
      showToast("Club Owners can only manage listings for their assigned club.");
      return;
    }
    const updated: ListingItem = { ...liveInspectingListing, requiresApproval: enabled };
    const nextListings = listings.map((l) => (l.id === updated.id ? updated : l));
    setListings(nextListings);
    setInspectingListing(updated);
    saveStoredListings(nextListings);
    showToast(
      enabled
        ? `Response Approval Workflow enabled for "${updated.title}".`
        : `Approval workflow disabled for "${updated.title}". Responses are now auto-recorded.`
    );
  };

  const handleEditInspectingListing = () => {
    if (!liveInspectingListing) return;
    if (isClubOwner && !isEntityOwnedByClub(liveInspectingListing, adminAccess)) {
      showToast("Club Owners can only manage listings for their assigned club.");
      return;
    }
    setEditingListing(liveInspectingListing);
    setIsEditModalOpen(true);
  };

  return (
    <div className="space-y-8 font-sans text-left">
      
      {/* Toast Alert */}
      {notice && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 shadow-xs animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {liveInspectingListing ? (
        <ListingResponsesView
          listing={liveInspectingListing}
          responses={activeListingResponses}
          onBack={() => setInspectingListing(null)}
          onUpdateStatus={handleUpdateResponseStatus}
          onDeleteResponse={handleDeleteResponse}
          onExportExcel={handleExportExcel}
          onResetPollVotes={() => handleResetPollVotes(liveInspectingListing)}
          onToggleApprovalWorkflow={handleToggleApprovalWorkflow}
          onToggleAcceptingResponses={handleToggleAcceptingResponses}
          onEditListing={handleEditInspectingListing}
        />
      ) : (
        <>
          {/* Header Strip */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-6">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-black uppercase tracking-tight">
              Engagement &amp; Hub Studio
            </h1>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-50 border border-slate-200 shadow-2xs">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              <span className="font-bold text-[#17458F] tabular-nums text-xs">{tenureFilteredListings.length}</span>
              <span className="text-slate-500 font-medium text-xs">Active Listings</span>
            </div>
            <SyncingPill isSyncing={isCloudSyncing} label="Syncing hub & responses..." />
          </div>
          <p className="text-xs text-slate-500 font-medium">
            Manage live student polls, applications, fellowships, contest file drives, and confidential grievance desks.
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
          <Link
            href="/hub"
            target="_blank"
            className="h-9 px-3.5 rounded-xl border border-slate-200/90 bg-white hover:bg-slate-50 hover:border-slate-300 text-slate-700 hover:text-[#17458F] text-xs font-medium tracking-normal flex items-center gap-1.5 transition-all shadow-2xs"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>View Public Hub</span>
          </Link>
          <button
            onClick={() => setIsCreateModalOpen(true)}
            className="h-9 px-3.5 sm:px-4 rounded-xl bg-gradient-to-r from-[#17458F] to-[#123670] hover:from-[#123670] hover:to-[#0c2650] text-white text-xs font-semibold tracking-normal transition-all duration-200 shadow-xs hover:shadow-md hover:shadow-[#17458F]/20 active:scale-[0.98] cursor-pointer inline-flex items-center justify-center gap-2"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white/95" />
            <span>+ Create Listing</span>
          </button>
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          
          {/* Pillar Filters */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "all", label: "All Items" },
              { id: "voice", label: "📊 Polls" },
              { id: "opportunities", label: "💡 Opportunities" },
              { id: "forms", label: "📝 Forms" },
              { id: "submissions", label: "📤 Contests" },
              { id: "community", label: "🐞 Grievances" },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setSelectedPillar(tab.id as any)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
                  selectedPillar === tab.id
                    ? "bg-[#17458F] text-white shadow-xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tenure Filter & Search Box */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full md:w-auto">
            <div className="relative">
              <select
                value={selectedTenureId}
                onChange={(e) => {
                  setUserSelectedTenure(true);
                  setSelectedTenureId(e.target.value);
                }}
                className="h-9 pl-3 pr-8 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:border-[#17458F] transition-colors cursor-pointer appearance-none shadow-2xs w-full sm:w-auto"
              >
                <option value="all">All Tenures</option>
                {tenuresList.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.tenureNumber} ({t.label})
                  </option>
                ))}
              </select>
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <div className="relative w-full md:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, type, or entity..."
                className="w-full h-9 pl-10 pr-4 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:border-[#17458F]"
              />
            </div>
          </div>
        </div>

        {/* Listings Table View */}
        <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-xs">
          {filteredListings.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-200 mx-auto flex items-center justify-center text-slate-400">
                <Inbox className="w-6 h-6" />
              </div>
              <h3 className="font-heading font-bold text-base text-slate-800">
                No Listings Found
              </h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                There are no active student engagement listings matching this category. Click &quot;+ Create Listing&quot; to launch a new engagement primitive.
              </p>
            </div>
          ) : (
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3.5 px-6">Listing Title</th>
                  <th className="py-3.5 px-6">Type &amp; Pillar</th>
                  <th className="py-3.5 px-6">Organizing Entity</th>
                  <th className="py-3.5 px-6">Responses / Votes</th>
                  <th className="py-3.5 px-6">Audience</th>
                  <th className="py-3.5 px-6">Status</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {filteredListings.map((item) => {
                  const pollBallots = responses.filter(
                    (r) =>
                      (Boolean(r.listingId && item.id) && r.listingId === item.id) ||
                      (Boolean(r.listingSlug && item.slug) && r.listingSlug === item.slug)
                  );
                  const respCount = pollBallots.length;
                  const voteCount = item.type === "poll"
                    ? getPollStats(item, responses).totalVotes
                    : respCount;

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-4 px-6">
                        <span className="font-bold text-slate-900 block text-sm">{item.title}</span>
                        <span className="text-[11px] text-slate-400 line-clamp-1">{item.summary}</span>
                      </td>

                      <td className="py-4 px-6">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold uppercase tracking-wider">
                            {item.type === "application" || item.type === "forms" || item.pillar === "applications" || item.pillar === "forms"
                              ? "FORMS"
                              : item.type}
                          </span>
                        </div>
                      </td>

                      <td className="py-4 px-6 text-slate-700 font-semibold">
                        {item.organizer}
                      </td>

                      <td className="py-4 px-6">
                        {item.type === "poll" ? (
                          <span className="font-bold text-[#17458F] font-mono">
                            {voteCount} Votes
                          </span>
                        ) : (
                          <span className="font-bold text-slate-700 font-mono">
                            {respCount} Submissions
                          </span>
                        )}
                      </td>

                      <td className="py-4 px-6">
                        <button
                          type="button"
                          onClick={() => handleToggleAudience(item)}
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer border ${
                            item.targetAudience === "jdcoem_only"
                              ? "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                              : "bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100"
                          }`}
                          title="Click to toggle between JDCOEM Only and Inter-College"
                        >
                          {item.targetAudience === "jdcoem_only" ? "🎓 JDCOEM Only" : "🌐 Inter-College"}
                        </button>
                      </td>

                      <td className="py-4 px-6">
                        {item.status === "draft" || item.isLive === false ? (
                          <div className="flex items-center gap-1.5">
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-50 text-amber-700 border border-amber-300">
                              📝 Draft
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const updated = listings.map((l) =>
                                  l.id === item.id
                                    ? { ...l, status: "active" as const, isLive: true, isAcceptingResponses: true, publishedAt: l.publishedAt || new Date().toISOString() }
                                    : l
                                );
                                saveStoredListings(updated);
                                showToast(`"${item.title}" published live.`);
                              }}
                              className="px-2 py-0.5 rounded-md bg-[#17458F] hover:bg-[#123670] text-white text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer"
                              title="Publish this draft live now"
                            >
                              Publish Live
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(item)}
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer border ${
                              item.status !== "closed" && item.isAcceptingResponses !== false
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                : "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100"
                            }`}
                            title={
                              item.status !== "closed" && item.isAcceptingResponses !== false
                                ? "Currently accepting responses. Click to stop accepting responses."
                                : "Responses closed. Click to resume accepting responses."
                            }
                          >
                            {item.status !== "closed" && item.isAcceptingResponses !== false ? "● Active" : "○ Closed"}
                          </button>
                        )}
                      </td>

                      <td className="py-4 px-6 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const isDraft = item.isLive === false || item.status === "draft";
                              const updated = listings.map((l) =>
                                l.id === item.id
                                  ? {
                                      ...l,
                                      isLive: isDraft ? true : false,
                                      status: (isDraft ? "active" : "draft") as any,
                                      ...(isDraft && !l.publishedAt ? { publishedAt: new Date().toISOString() } : {}),
                                    }
                                  : l
                              );
                              saveStoredListings(updated);
                              showToast(
                                isDraft
                                  ? `"${item.title}" is now live.`
                                  : `"${item.title}" has been unlisted from public view.`
                              );
                            }}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              item.isLive === false || item.status === "draft"
                                ? "bg-amber-50 hover:bg-amber-100 text-amber-600"
                                : "bg-emerald-50 hover:bg-emerald-100 text-emerald-600"
                            }`}
                            title={
                              item.isLive === false || item.status === "draft"
                                ? "Listing is unlisted — click to publish live"
                                : "Listing is live — click to unlist from public view"
                            }
                          >
                            {item.isLive === false || item.status === "draft" ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingListing(item);
                              setIsEditModalOpen(true);
                            }}
                            className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#E78023] transition-colors cursor-pointer"
                            title="Edit Listing"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setInspectingListing(item)}
                            className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#17458F] transition-colors cursor-pointer"
                            title="Inspect Submissions / Votes"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setListingToDelete(item)}
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 transition-colors cursor-pointer"
                            title="Delete Listing"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      </>
      )}

      {/* CREATE LISTING MODAL */}
      {isCreateModalOpen && (
        <CreateListingModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          onOpenEventModal={() => {
            setIsCreateModalOpen(false);
            setIsCreateEventOpen(true);
          }}
          onSuccess={(item) => {
            setListings([item, ...listings]);
            showToast(`Published "${item.title}" successfully.`);
          }}
          clubOwnerScope={clubOwnerScope}
          clubsList={clubsList}
        />
      )}

      {/* EDIT LISTING MODAL */}
      {isEditModalOpen && editingListing && (
        <CreateListingModal
          isOpen={isEditModalOpen}
          onClose={() => {
            setIsEditModalOpen(false);
            setEditingListing(null);
          }}
          mode="edit"
          initialData={editingListing}
          onSuccess={(updated) => {
            setListings((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
            showToast(`Listing "${updated.title}" updated successfully.`);
            setIsEditModalOpen(false);
            setEditingListing(null);
          }}
          clubOwnerScope={clubOwnerScope}
          clubsList={clubsList}
        />
      )}

      {/* CREATE EVENT MODAL (OFFICIAL 5-SECTION EVENT STUDIO) */}
      {isCreateEventOpen && (
        <EventFormModal
          isOpen={isCreateEventOpen}
          onClose={() => setIsCreateEventOpen(false)}
          mode="create"
          eventsList={eventsList}
          clubsList={clubsList}
          allClubsList={clubsList}
          clubOwnerScope={clubOwnerScope}
          onSubmit={handleCreateEventSubmit}
          pendingUploads={pendingUploads}
          onUploadStateChange={handleUploadStateChange}
        />
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {listingToDelete && (
        <Modal
          isOpen={!!listingToDelete}
          onClose={() => setListingToDelete(null)}
          title="Delete Listing"
          subtitle="Are you sure you want to remove this engagement listing?"
          maxWidth="md"
        >
          <div className="space-y-6 pt-2">
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-bold">This will permanently remove:</p>
                <p className="font-semibold text-rose-800 text-sm">{listingToDelete.title}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3">
              <Button variant="outline" size="sm" onClick={() => setListingToDelete(null)}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" onClick={() => handleDeleteListing(listingToDelete)}>
                Confirm Deletion
              </Button>
            </div>
          </div>
        </Modal>
      )}


    </div>
  );
}
