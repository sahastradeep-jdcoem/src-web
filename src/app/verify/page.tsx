"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { 
  ShieldCheck, 
  Search, 
  QrCode, 
  UserCheck, 
  ArrowRight, 
  CheckCircle2, 
  Clock, 
  Sparkles,
  Users,
  AlertCircle,
  Lock
} from "lucide-react";
import { 
  isTestPassRecord, 
  isHubRecord, 
  StudentRegistrationRecord 
} from "@/lib/firebase/firestore";
import { db } from "@/lib/firebase/config";
import { collection, query, where, limit, getDocs, getCountFromServer } from "firebase/firestore";
import { useAuth } from "@/context/AuthContext";
import { Badge } from "@/components/ui/Badge";
import { MetricValueLoader } from "@/components/ui/LoadingPrimitives";
import { EventItem } from "@/types";
import { fetchPublicCatalog } from "@/lib/publicCatalog";
import { 
  getStoredEvents, 
  hasEventGateCheckInAccess,
  getGateCheckInAccessStatus 
} from "@/lib/eventsStore";

export default function GateScannerHubPage() {
  const router = useRouter();
  const { user, isAdmin } = useAuth();
  const [passInput, setPassInput] = useState("");
  const [recentCheckedIn, setRecentCheckedIn] = useState<StudentRegistrationRecord[]>([]);
  const [stats, setStats] = useState({ total: 0, checkedIn: 0, pending: 0 });
  const [events, setEvents] = useState<EventItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Compute events where the current logged-in user is an authorized gatekeeper
  const gatekeeperEvents = React.useMemo(() => {
    if (!user?.btId) return [];
    return events.filter((evt) => hasEventGateCheckInAccess(evt, user.btId, false));
  }, [events, user?.btId]);

  useEffect(() => {
    let isCurrent = true;
    setEvents(getStoredEvents());
    fetchPublicCatalog("events")
      .then((cat) => {
        if (isCurrent && Array.isArray(cat.events)) setEvents(cat.events);
      })
      .catch(() => {});
    const onUpdated = () => {
      if (isCurrent) setEvents(getStoredEvents());
    };
    window.addEventListener("src_events_updated", onUpdated);
    return () => {
      isCurrent = false;
      window.removeEventListener("src_events_updated", onUpdated);
    };
  }, []);

  useEffect(() => {
    if (!isAdmin && gatekeeperEvents.length === 0) {
      setIsLoading(false);
      return;
    }

    let isCurrent = true;
    const loadStats = async () => {
      try {
        if (!db || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
          const rawLocal = JSON.parse(localStorage.getItem("src_local_registrations") || "[]");
          const local = Array.isArray(rawLocal)
            ? rawLocal.filter((r: any) => !isTestPassRecord(r) && !isHubRecord(r))
            : [];
          const checkedInCount = local.filter((r: any) => r.status === "CHECKED_IN").length;
          if (isCurrent) {
            setStats({
              total: local.length,
              checkedIn: checkedInCount,
              pending: Math.max(0, local.length - checkedInCount),
            });
            setRecentCheckedIn(local.filter((r: any) => r.status === "CHECKED_IN").slice(0, 5));
          }
          return;
        }

        const regsCol = collection(db, "registrations");
        const [totalSnap, checkedInSnap, recentSnap] = await Promise.all([
          getCountFromServer(regsCol),
          getCountFromServer(query(regsCol, where("status", "==", "CHECKED_IN"))),
          getDocs(query(regsCol, where("status", "==", "CHECKED_IN"), limit(5))),
        ]);

        const total = Number(totalSnap.data().count || 0);
        const checkedIn = Number(checkedInSnap.data().count || 0);
        const recent = recentSnap.docs
          .map((d) => ({ id: d.id, ...d.data() } as StudentRegistrationRecord))
          .filter((r) => !(r as any).isDeleted && !isTestPassRecord(r) && !isHubRecord(r));

        if (isCurrent) {
          setStats({
            total,
            checkedIn,
            pending: Math.max(0, total - checkedIn),
          });
          setRecentCheckedIn(recent);
        }
      } catch (e) {
        console.warn("Could not load registration stats", e);
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    };

    loadStats();
    return () => {
      isCurrent = false;
    };
  }, [isAdmin, gatekeeperEvents.length]);

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passInput.trim()) return;

    // Handle direct ID, legacy SRC:PASS: tokens, or full URLs from scanners
    let id = passInput.trim();
    if (id.startsWith("SRC:PASS:")) {
      id = id.replace("SRC:PASS:", "").trim();
    }
    if (id.includes("/verify/")) {
      id = id.split("/verify/")[1].split("?")[0];
    } else if (id.includes("passId=")) {
      const match = id.match(/passId=([^&]+)/);
      if (match) id = match[1];
    }

    // Check for certificate ID
    if (id.startsWith("cert_") || id.includes("CERT") || id.startsWith("SRC/")) {
      router.push(`/verify/certificate/${encodeURIComponent(id)}`);
      return;
    }

    router.push(`/verify/${encodeURIComponent(id)}`);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col items-center justify-start p-4 sm:p-6 lg:p-10 font-sans">
      <div className="w-full max-w-xl space-y-6">
        
        {/* Header */}
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-[#17458F] transition-colors"
          >
            &larr; SRC JDCOEM
          </Link>
          <span className={`px-3.5 py-1.5 rounded-full border text-[11px] font-bold flex items-center gap-1.5 shadow-xs ${
            isAdmin 
              ? "bg-emerald-50 border-emerald-200 text-emerald-800" 
              : gatekeeperEvents.length > 0
              ? "bg-emerald-50 border-emerald-300 text-emerald-800"
              : "bg-blue-50 border-blue-200 text-[#17458F]"
          }`}>
            {isAdmin ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            ) : gatekeeperEvents.length > 0 ? (
              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-[#E78023]" />
            )}
            <span>
              {isAdmin 
                ? "Admin Gatekeeper Scanner" 
                : gatekeeperEvents.length > 0 
                ? `Authorized Gatekeeper (${user?.btId?.toUpperCase()})` 
                : "Public Pass Authenticator"}
            </span>
          </span>
        </div>

        {/* Assigned Gatekeeper Duty Banner */}
        {!isAdmin && gatekeeperEvents.length > 0 && (
          <div className="rounded-3xl bg-emerald-50 border border-emerald-200 p-5 space-y-3 shadow-xs text-left animate-in fade-in">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-xl bg-emerald-600 text-white shadow-xs">
                  <UserCheck className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="font-heading font-extrabold text-sm text-emerald-950">
                    Official Gate Check-In Clearance
                  </h3>
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Account authorized to authenticate and check in event delegates.
                  </p>
                </div>
              </div>
              <Badge variant="success" size="sm">
                {gatekeeperEvents.length} {gatekeeperEvents.length === 1 ? "Event" : "Events"}
              </Badge>
            </div>

            <div className="space-y-1.5 pt-1">
              {gatekeeperEvents.map((evt) => {
                const status = getGateCheckInAccessStatus(evt, user?.btId, false);
                return (
                  <div key={evt.id} className="p-3 rounded-2xl bg-white/90 border border-emerald-200/80 flex items-center justify-between text-xs gap-3">
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900 block truncate">{evt.name}</span>
                      <span className="text-[10px] text-slate-500 font-medium">
                        {status.expiresAt 
                          ? `Access expires 1 day post-event: ${status.expiresAt.toLocaleDateString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` 
                          : "Temporary Gate Clearance Active"}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono font-extrabold text-emerald-800 bg-emerald-100/80 px-2 py-0.5 rounded-md uppercase tracking-wider shrink-0">
                      CLEARANCE ACTIVE
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Hero Portal Card */}
        <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-sm relative overflow-hidden">
          <div className="w-16 h-16 rounded-3xl bg-[#E78023]/10 border border-[#E78023]/30 flex items-center justify-center mx-auto text-[#E78023]">
            <QrCode className="w-8 h-8" />
          </div>

          <div className="space-y-1">
            <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-slate-900 tracking-tight">
              Pass Verification &amp; Check-In
            </h1>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed font-medium">
              {isAdmin 
                ? "Scan participant QR passes to verify authenticity and record gate attendance in real time." 
                : gatekeeperEvents.length > 0
                ? "Scan or enter delegate QR passes to authenticate credentials and record gate check-in attendance."
                : "Scan participant QR passes with your smartphone camera to verify official event accreditation."}
            </p>
          </div>

          {/* Quick Stats Bar */}
          <div className="grid grid-cols-3 gap-2 pt-2 text-center">
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-mono text-slate-500 uppercase font-bold">Total Passes</span>
              <p className="font-extrabold text-lg text-slate-900 font-heading">
                <MetricValueLoader isLoading={isLoading} value={stats.total} hasCachedValue={!isLoading} />
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
              <span className="text-[10px] font-mono text-emerald-700 uppercase font-bold">Checked In</span>
              <p className="font-extrabold text-lg text-emerald-700 font-heading">
                <MetricValueLoader isLoading={isLoading} value={stats.checkedIn} hasCachedValue={!isLoading} />
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-blue-50 border border-blue-200">
              <span className="text-[10px] font-mono text-[#17458F] uppercase font-bold">Pending</span>
              <p className="font-extrabold text-lg text-[#17458F] font-heading">
                <MetricValueLoader isLoading={isLoading} value={stats.pending} hasCachedValue={!isLoading} />
              </p>
            </div>
          </div>
        </div>

        {/* Manual Pass ID / URL Lookup Form */}
        <form onSubmit={handleLookup} className="rounded-3xl bg-white border border-slate-200 p-6 space-y-4 shadow-sm">
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-[#E78023]" />
              <span>Verify Pass by ID or Token</span>
            </label>
            <p className="text-[11px] text-slate-500 font-medium">
              Enter Pass ID (e.g. <code className="text-[#E78023] font-bold">reg-...</code>) or Certificate ID (e.g. <code className="text-[#17458F] font-bold">SRC/2026-27/...</code>):
            </p>
          </div>

          <div className="relative">
            <input
              type="text"
              required
              value={passInput}
              onChange={(e) => setPassInput(e.target.value)}
              placeholder="Paste Pass ID, Certificate Number, or Scan URL..."
              className="w-full pl-4 pr-14 py-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-base sm:text-sm font-mono text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#E78023] focus:bg-white transition-all"
            />
            <button
              type="submit"
              aria-label="Verify pass"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-2 flex items-center justify-center rounded-xl bg-[#E78023] hover:bg-[#D26E17] text-white transition-colors cursor-pointer shadow-xs"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="submit"
            className="w-full py-3.5 rounded-2xl bg-[#17458F] hover:bg-[#123670] text-white font-extrabold text-xs uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-[#E78023]" />
            <span>Verify &amp; Open Accreditation</span>
          </button>
        </form>

        {/* Recent Check-Ins List */}
        {recentCheckedIn.length > 0 && (
          <div className="rounded-3xl bg-white border border-slate-200 p-6 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Recent Gate Check-Ins</span>
              </span>
              <span className="text-[10px] text-slate-400 font-mono font-bold">Live Roster</span>
            </div>

            <div className="space-y-2">
              {recentCheckedIn.map((r) => (
                <Link
                  key={r.id}
                  href={`/verify/${r.id}`}
                  className="p-3 rounded-2xl bg-slate-50 hover:bg-blue-50/60 border border-slate-200/80 flex items-center justify-between text-xs transition-colors group"
                >
                  <div className="space-y-0.5">
                    <span className="font-bold text-slate-900 block group-hover:text-[#17458F] transition-colors">
                      {r.leaderName}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {r.eventTitle || r.eventId} • {r.department}
                    </span>
                  </div>
                  <Badge variant="success" size="sm">
                    CHECKED IN
                  </Badge>
                </Link>
              ))}
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
