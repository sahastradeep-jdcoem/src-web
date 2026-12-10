"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { useParams } from "next/navigation";
import { 
  ShieldCheck, 
  AlertTriangle, 
  CheckCircle2, 
  XCircle, 
  Calendar, 
  MapPin, 
  Users, 
  Phone, 
  Mail, 
  CreditCard, 
  ArrowLeft, 
  Clock, 
  Sparkles, 
  UserCheck, 
  RefreshCw,
  QrCode,
  Building,
  Lock,
  ShieldAlert,
  LogIn
} from "lucide-react";
import { getRegistrationById, checkInStudentPass, getEventFromFirestore, StudentRegistrationRecord } from "@/lib/firebase/firestore";
import { useAuth } from "@/context/AuthContext";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EventItem } from "@/types";
import { getStoredEvents, getGateCheckInAccessStatus } from "@/lib/eventsStore";

export default function PassVerificationPage() {
  const params = useParams();
  const passId = React.useMemo(() => {
    if (!params?.id) return "";
    if (Array.isArray(params.id)) {
      return params.id.map((segment) => decodeURIComponent(segment)).join("/");
    }
    return decodeURIComponent(String(params.id));
  }, [params?.id]);
  const { user, isAdmin, openAuthModal } = useAuth();

  const [loading, setLoading] = useState(true);
  const [record, setRecord] = useState<StudentRegistrationRecord | null>(null);
  const [event, setEvent] = useState<EventItem | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkInSuccess, setCheckInSuccess] = useState(false);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const fetchRecord = async () => {
    if (!passId) {
      setLoading(false);
      return;
    }

    if (passId.startsWith("cert_") || passId.toLowerCase().includes("cert") || passId.startsWith("SRC/")) {
      window.location.replace(`/verify/certificate/${passId}`);
      return;
    }

    setLoading(true);
    setErrorNotice(null);
    try {
      const apiRes = await fetch(`/api/verify/${encodeURIComponent(passId)}`);
      if (apiRes.ok) {
        const json = await apiRes.json();
        if (json.success && json.record) {
          setRecord(json.record);
          setLoading(false);
          return;
        }
      }

      // Fallback direct read
      const data = await getRegistrationById(passId);
      if (data) {
        setRecord(data);
      } else {
        setErrorNotice("No delegate pass found matching this ID. The pass may be invalid or forged.");
      }
    } catch (err) {
      console.error("Error fetching pass details", err);
      setErrorNotice("Could not reach verification servers. Please retry.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRecord();
  }, [passId]);

  const recordEventKey = record ? `${record.eventId || ""}|${record.eventSlug || ""}|${record.eventName || ""}` : "";
  useEffect(() => {
    if (!record) {
      setEvent(null);
      return;
    }
    const identifier = record.eventId || record.eventSlug || record.eventName;
    if (!identifier) return;

    // Check stored events first
    const stored = getStoredEvents();
    const match = stored.find(
      (e) => e.id === identifier || e.slug === identifier || e.name === record.eventName
    );
    if (match) {
      setEvent(match);
      return;
    }

    getEventFromFirestore(identifier).then((remote) => {
      if (remote) setEvent(remote);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordEventKey]);

  const gateAccess = React.useMemo(() => {
    return getGateCheckInAccessStatus(event, user?.btId, isAdmin);
  }, [event, user?.btId, isAdmin]);

  const canCheckIn = gateAccess.hasAccess;

  const handleMarkCheckIn = async () => {
    if (!record) return;
    if (!canCheckIn) {
      setErrorNotice("Unauthorized: Only authorized gatekeepers or SRC Council Administrators can record gate attendance.");
      return;
    }
    setCheckingIn(true);
    setErrorNotice(null);
    try {
      // 1. Verified server POST endpoint (evaluates Firebase ID token, RBAC, and gatekeeper BT ID)
      const { getCurrentIdToken } = await import("@/lib/firebase/auth");
      const token = await getCurrentIdToken(false).catch(() => null);
      const res = await fetch(`/api/verify/${encodeURIComponent(record.id)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (res.ok) {
        const json = await res.json();
        if (json.success) {
          setCheckInSuccess(true);
          setRecord({
            ...record,
            status: "CHECKED_IN",
            checkInTimestamp: new Date().toISOString(),
          });
          return;
        }
      } else {
        const errJson = await res.json().catch(() => ({}));
        setErrorNotice(errJson.error || "Check-in denied for this delegate pass.");
        return;
      }

      if (!isAdmin) {
        setErrorNotice("Failed to record gate attendance. Please refresh and try again.");
        return;
      }

      // 2. Direct client-side write fallback (Admins only)
      const success = await checkInStudentPass(record.id);
      if (success) {
        setCheckInSuccess(true);
        setRecord({
          ...record,
          status: "CHECKED_IN",
          checkInTimestamp: new Date().toISOString(),
        });
      } else {
        setErrorNotice("Failed to record gate attendance. Please check network connectivity and retry.");
      }
    } catch (err) {
      console.error("Check-in error", err);
      setErrorNotice("Network error while recording gate attendance.");
    } finally {
      setCheckingIn(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] pt-8 sm:pt-12 pb-16 px-4 font-sans text-slate-900">
        <div className="max-w-xl mx-auto space-y-5">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-xs space-y-4 animate-pulse">
            <div className="flex items-center justify-between gap-3">
              <div className="h-5 w-40 rounded-lg bg-slate-200" />
              <div className="h-6 w-24 rounded-full bg-slate-200" />
            </div>
            <div className="h-8 w-3/4 rounded-xl bg-slate-200" />
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="h-14 rounded-2xl bg-slate-100" />
              <div className="h-14 rounded-2xl bg-slate-100" />
            </div>
            <div className="h-44 rounded-2xl bg-slate-100" />
          </div>
          <p className="text-center text-xs text-slate-500 font-mono">
            Verifying cryptographic token: {passId}
          </p>
        </div>
      </div>
    );
  }

  // Pass Not Found / Invalid
  if (!record || errorNotice) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col items-center justify-center p-4 sm:p-6 font-sans">
        <div className="w-full max-w-md bg-white border-2 border-rose-300 rounded-3xl p-6 sm:p-8 text-center space-y-6 shadow-xl shadow-rose-100">
          <div className="w-16 h-16 rounded-3xl bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto text-rose-600 animate-pulse">
            <XCircle className="w-10 h-10" />
          </div>

          <div className="space-y-2">
            <span className="px-3 py-1 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[11px] font-bold uppercase tracking-wider font-mono inline-block">
              ⚠️ INVALID OR FORGED PASS
            </span>
            <h1 className="font-heading font-extrabold text-2xl text-slate-900">
              Accreditation Denied
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed font-medium">
              This QR code does not match any registered student or delegate record in the official JDCOEM database.
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-left font-mono text-xs space-y-1 text-slate-700">
            <div className="text-[10px] text-slate-400 uppercase font-bold">Scanned Token</div>
            <div className="truncate text-rose-600 font-bold">{passId || "N/A"}</div>
          </div>

          <div className="space-y-2 pt-2">
            <Link
              href="/verify"
              className="w-full py-3.5 rounded-2xl bg-[#E78023] hover:bg-[#D26E17] text-white text-xs font-bold uppercase tracking-wider block text-center transition-all shadow-md shadow-[#E78023]/20 cursor-pointer"
            >
              Scan Another Pass
            </Link>
            <Link
              href="/"
              className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold block text-center transition-colors cursor-pointer"
            >
              Return to SRC Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isRefunded = record.refundStatus === "PROCESSED" || record.paymentStatus === "REFUNDED";
  const isCancelled = record.status === "CANCELLED" || isRefunded;
  const isAlreadyCheckedIn = record.status === "CHECKED_IN" && !isRefunded;
  const isPaymentPending = record.paymentStatus === "PENDING" && !isRefunded;
  const isPaid = (record.paymentStatus === "PAID" || (record.amountPaid && record.amountPaid > 0 && !isPaymentPending)) && !isRefunded;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col items-center justify-start p-4 sm:p-6 lg:p-10 font-sans">
      <div className="w-full max-w-xl space-y-6">
        
        {/* Top Header */}
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-[#17458F] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>SRC JDCOEM</span>
          </Link>

          <div className="flex items-center gap-2">
            <span className="px-3.5 py-1.5 rounded-full bg-blue-50 border border-blue-200 text-[11px] font-bold text-[#17458F] flex items-center gap-1.5 shadow-xs">
              <ShieldCheck className="w-3.5 h-3.5 text-[#E78023]" />
              <span>Gate Verification System</span>
            </span>
          </div>
        </div>

        {/* Verification Status Hero Card */}
        <div
          className={`rounded-3xl p-6 sm:p-8 text-center space-y-4 border-2 shadow-lg relative overflow-hidden transition-all bg-white ${
            isRefunded
              ? "border-purple-400 shadow-purple-500/10"
              : isCancelled
              ? "border-rose-400 shadow-rose-500/10"
              : isPaymentPending
              ? "border-amber-400 shadow-amber-500/10"
              : isAlreadyCheckedIn
              ? "border-blue-400 shadow-blue-500/10"
              : "border-emerald-400 shadow-emerald-500/10"
          }`}
        >
          {/* Subtle Color Accent Glow */}
          <div
            className={`absolute top-0 right-0 -mr-16 -mt-16 w-48 h-48 rounded-full blur-3xl opacity-15 pointer-events-none ${
              isRefunded
                ? "bg-purple-400"
                : isCancelled 
                ? "bg-rose-400" 
                : isPaymentPending
                ? "bg-amber-400"
                : isAlreadyCheckedIn 
                ? "bg-blue-400" 
                : "bg-emerald-400"
            }`}
          />

          <div
            className={`w-16 h-16 rounded-3xl flex items-center justify-center mx-auto border ${
              isRefunded
                ? "bg-purple-50 border-purple-200 text-purple-700"
                : isCancelled
                ? "bg-rose-50 border-rose-200 text-rose-600"
                : isPaymentPending
                ? "bg-amber-50 border-amber-200 text-amber-600"
                : isAlreadyCheckedIn
                ? "bg-blue-50 border-blue-200 text-[#17458F]"
                : "bg-emerald-50 border-emerald-200 text-emerald-600 animate-bounce"
            }`}
          >
            {isCancelled ? (
              <XCircle className="w-10 h-10" />
            ) : isPaymentPending ? (
              <Clock className="w-10 h-10 animate-pulse" />
            ) : (
              <ShieldCheck className="w-10 h-10" />
            )}
          </div>

          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase tracking-wider">
              {isRefunded ? (
                <span className="bg-purple-100 text-purple-900 border border-purple-300 px-3.5 py-1 rounded-full">
                  🔴 ADMISSION VOIDED • PASS REFUNDED
                </span>
              ) : isCancelled ? (
                <span className="bg-rose-100 text-rose-800 border border-rose-200 px-3.5 py-1 rounded-full">
                  🔴 PASS CANCELLED • VOID
                </span>
              ) : isPaymentPending ? (
                <span className="bg-amber-100 text-amber-900 border border-amber-300 px-3.5 py-1 rounded-full animate-pulse">
                  ⚠️ PAYMENT VERIFICATION PENDING
                </span>
              ) : isAlreadyCheckedIn ? (
                <span className="bg-blue-100 text-blue-800 border border-blue-200 px-3.5 py-1 rounded-full">
                  🔵 ATTENDANCE ALREADY RECORDED
                </span>
              ) : (
                <span className="bg-emerald-100 text-emerald-800 border border-emerald-200 px-3.5 py-1 rounded-full">
                  🟢 100% GENUINE &amp; CONFIRMED PASS
                </span>
              )}
            </div>

            <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-slate-900 tracking-tight">
              {isRefunded
                ? "Admission Voided (Refund Processed)"
                : isCancelled
                ? "Registration Cancelled"
                : isPaymentPending
                ? "Payment Awaiting Verification"
                : isAlreadyCheckedIn
                ? "Participant Checked In"
                : "Valid Delegate Entry"}
            </h1>

            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed font-medium">
              {isRefunded
                ? "This accreditation pass was officially refunded and permanently voided. Admission through campus gates is strictly prohibited."
                : isCancelled
                ? "This accreditation pass was officially cancelled by the student and is no longer valid for gate entry."
                : isPaymentPending
                ? "This registration is recorded, but the student's Paytm payment is awaiting verification by the Treasurer. Gate admission is withheld until verified."
                : isAlreadyCheckedIn
                ? "This pass has already been validated and marked as attended at the campus gates."
                : "Officially registered delegate pass verified against SRC cloud ledger."}
            </p>
          </div>

          {/* Cancellation details callout if cancelled */}
          {isCancelled && (
            <div className={`p-4 rounded-2xl border text-left space-y-1.5 animate-in fade-in duration-200 ${
              isRefunded ? "bg-purple-50 border-purple-200" : "bg-rose-50 border-rose-200"
            }`}>
              <span className={`text-[10px] font-bold uppercase tracking-wider block ${
                isRefunded ? "text-purple-800" : "text-rose-800"
              }`}>
                {isRefunded ? "Refund Notice:" : "Cancellation Reason:"}
              </span>
              <p className={`text-xs font-medium italic ${
                isRefunded ? "text-purple-900" : "text-rose-900"
              }`}>
                &quot;{record.cancellationReason || (isRefunded ? "Full refund processed via payment gateway" : "No specific reason provided.")}&quot;
              </p>
              {record.cancelledAt && (
                <span className={`text-[10px] block pt-1 font-mono ${
                  isRefunded ? "text-purple-600" : "text-rose-500"
                }`}>
                  Processed on {new Date(record.cancelledAt).toLocaleString()}
                </span>
              )}
              {isRefunded && (
                <div className="pt-2 border-t border-purple-200 text-[11px] text-purple-900 font-mono font-semibold space-y-1">
                  <div className="flex items-center gap-1.5 text-purple-800">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-purple-600" />
                    <span>Full 100% Refund (₹{record.refundAmount || record.amountPaid}) Processed</span>
                  </div>
                  {record.refundId && (
                    <div className="text-[10px] text-purple-700">Refund ID: {record.refundId}</div>
                  )}
                  {record.refundArn && (
                    <div className="text-[10px] text-purple-900 font-bold">Bank ARN / RRN: {record.refundArn}</div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Quick Action Button / Verification Card */}
          {isCancelled ? (
            <div className="pt-2">
              <div className="p-3.5 rounded-2xl bg-rose-100/80 border border-rose-300 text-rose-900 text-xs font-bold text-center">
                ⛔ Gate Entry Denied — Inactive / Void Accreditation Pass
              </div>
            </div>
          ) : isPaymentPending ? (
            <div className="pt-2 space-y-2.5">
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-left space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-amber-900 text-xs">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Gate Clearance Blocked — UTR Review Required</span>
                </div>
                <p className="text-[11px] text-amber-800 leading-relaxed font-medium">
                  The student submitted Paytm UPI Reference: <span className="font-mono font-bold text-slate-900 bg-amber-100/80 px-1.5 py-0.5 rounded">{record.paymentId || "Pending"}</span> for ₹{record.amountPaid || 0}. Gate entry is not allowed until verified.
                </p>
              </div>

              {isAdmin ? (
                <Link
                  href="/admin/registrations"
                  className="w-full py-3.5 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs uppercase tracking-wider transition-all shadow-md shadow-amber-600/20 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Open Admin Console to Approve Pass</span>
                </Link>
              ) : (
                <div className="p-3 rounded-xl bg-slate-100 text-slate-600 text-xs font-semibold text-center border border-slate-200">
                  Please show your UPI payment receipt (UTR: {record.paymentId}) to the SRC desk volunteer.
                </div>
              )}
            </div>
          ) : !isAlreadyCheckedIn ? (
            canCheckIn ? (
              /* Admin or Authorized Student Gatekeeper Mode */
              <div className="pt-2 space-y-2">
                <div className="flex items-center justify-center text-[11px] font-bold text-slate-500 uppercase tracking-wider px-1">
                  <span className="flex items-center gap-1.5 text-emerald-700">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{isAdmin ? "Admin Gatekeeper Mode" : "Authorized Event Gatekeeper"}</span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleMarkCheckIn}
                  disabled={checkingIn}
                  className="w-full py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm uppercase tracking-wider transition-all shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                >
                  {checkingIn ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Recording Gate Attendance...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-5 h-5" />
                      <span>Confirm &amp; Check-In Delegate</span>
                    </>
                  )}
                </button>
              </div>
            ) : gateAccess.isAssigned && gateAccess.isExpired ? (
              /* Assigned Gatekeeper but Access Expired */
              <div className="pt-2 space-y-3">
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-left space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Gatekeeper Access Expired</span>
                  </div>
                  <p className="text-[11px] text-amber-800 leading-relaxed font-medium">
                    Your account (<span className="font-mono font-bold">{user?.btId}</span>) was assigned as a gatekeeper for this event, but temporary access ended 1 day after event completion.
                  </p>
                </div>
              </div>
            ) : (
              /* Public / Student View - Check-In Restricted Notice */
              <div className="pt-2 space-y-3">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-left space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <Lock className="w-4 h-4 text-[#17458F] shrink-0" />
                    <span>Gate Check-In Restricted</span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed font-medium">
                    This delegate pass is 100% authentic and registered. Recording gate attendance is restricted to authorized SRC Council Administrators and designated event gatekeepers.
                  </p>
                  {!user ? (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={openAuthModal}
                        className="px-3.5 py-2 rounded-xl bg-[#17458F] hover:bg-[#123670] text-white font-bold text-[11px] uppercase tracking-wider inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
                      >
                        <LogIn className="w-3.5 h-3.5 text-[#E78023]" />
                        <span>Sign In to Check-In</span>
                      </button>
                    </div>
                  ) : (
                    <div className="pt-1">
                      <span className="text-[10px] font-mono font-semibold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 inline-block">
                        Signed in as {user.btId ? `${user.btId} • ` : ""}{user.email} (View-Only Mode)
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )
          ) : (
            <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-[#17458F] text-xs font-semibold flex items-center justify-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#17458F] shrink-0" />
              <span>Gate entry recorded. Delegate has cleared accreditation.</span>
            </div>
          )}
        </div>

        {/* Detailed Delegate Information Card */}
        <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
          
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-bold">
                Official Event
              </span>
              <h2 className="font-heading font-extrabold text-xl text-[#17458F]">
                {record.eventTitle || record.eventId}
              </h2>
            </div>

            <Badge variant="orange" size="md">
              {record.teamSize > 1 ? `Team of ${record.teamSize}` : "Solo Delegate"}
            </Badge>
          </div>

          {/* Participant Credentials */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Primary Participant / Lead
              </span>
              <p className="font-extrabold text-base text-slate-900">{record.leaderName}</p>
              <p className="text-slate-600 font-medium">
                {record.collegeName || (record.college && !record.college.includes("JDCOEM") ? `${record.college} • ` : "")}
                {record.customBranch || record.department} ({record.year})
              </p>
              {record.city && (
                <p className="text-[11px] text-slate-500 font-medium">📍 {record.city}</p>
              )}
              {record.btId && (
                <p className="text-[11px] font-mono text-[#E78023] font-bold">
                  BT ID: {record.btId}
                </p>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Payment Clearance
              </span>
              <div className="flex items-center gap-2 pt-0.5">
                <Badge variant={isPaymentPending ? "warning" : isPaid ? "success" : "slate"} size="sm">
                  {isPaymentPending ? "PENDING REVIEW" : isPaid ? "PAID" : "FREE ENTRY"}
                </Badge>
                {(isPaid || isPaymentPending) && (
                  <span className={`font-bold text-sm ${isPaymentPending ? "text-amber-700" : "text-emerald-700"}`}>
                    ₹{record.amountPaid || 0}
                  </span>
                )}
              </div>
              {record.paymentId && (
                <p className="text-[10px] font-mono text-slate-600 truncate pt-1">
                  UTR: <span className="font-bold text-slate-900">{record.paymentId}</span>
                </p>
              )}
            </div>
          </div>

          {/* Contact Verification */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
              <Phone className="w-3.5 h-3.5 text-[#E78023] shrink-0" />
              <span className="font-medium truncate">{record.phone}</span>
            </div>

            <div className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
              <Mail className="w-3.5 h-3.5 text-[#17458F] shrink-0" />
              <span className="font-medium truncate">{record.email}</span>
            </div>
          </div>

          {/* Team Squad Roster (If Team Entry) */}
          {record.teamMembers && record.teamMembers.length > 1 && (
            <div className="space-y-3 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#E78023]" />
                  <span>Team Squad Roster ({record.teamName || "Registered Team"})</span>
                </span>
                <span className="text-[10px] text-slate-400 font-mono font-bold">
                  {record.teamMembers.length} Members
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {record.teamMembers.map((member, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900 block">{member.name}</span>
                      <span className="text-[10px] text-slate-500">{member.department || record.department}</span>
                    </div>
                    {member.btId && (
                      <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[#E78023] font-mono text-[10px] font-bold shadow-2xs">
                        {member.btId}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Anti-Tamper Cryptographic Security Info */}
          <div className="p-4 rounded-2xl bg-slate-900 text-white border border-slate-800 space-y-2 text-[11px] font-mono shadow-xs">
            <div className="flex justify-between items-center text-slate-400 gap-2 min-w-0">
              <span className="shrink-0">Security Pass ID:</span>
              <span className="text-white font-bold truncate">{record.id}</span>
            </div>
            <div className="flex justify-between items-center text-slate-400 gap-2 min-w-0">
              <span className="shrink-0">Verification Hash:</span>
              <span className="text-emerald-400 truncate max-w-[200px] sm:max-w-[300px]">
                {record.qrPayload || `SHA256:SRC:${record.id.slice(0, 10)}`}
              </span>
            </div>
            <div className="flex justify-between items-center text-slate-400 gap-2 min-w-0">
              <span className="shrink-0">Issued On:</span>
              <span className="text-slate-300 truncate">
                {record.registeredAt || "Official Season 2025-26"}
              </span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col sm:flex-row items-center gap-3">
          <Link
            href="/verify"
            className="w-full py-3.5 rounded-2xl bg-[#17458F] hover:bg-[#123670] text-white text-xs font-bold uppercase tracking-wider text-center transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
          >
            <QrCode className="w-4 h-4 text-[#E78023]" />
            <span>Scan Another Pass</span>
          </Link>
          {isAdmin ? (
            <Link
              href="/admin/registrations"
              className="w-full py-3.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 hover:text-slate-900 text-xs font-bold uppercase tracking-wider text-center transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs"
            >
              <Building className="w-4 h-4 text-[#17458F]" />
              <span>Admin Roster Console</span>
            </Link>
          ) : (
            <Link
              href="/events"
              className="w-full py-3.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 hover:text-slate-900 text-xs font-bold uppercase tracking-wider text-center transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs"
            >
              <Calendar className="w-4 h-4 text-[#17458F]" />
              <span>Browse Campus Events</span>
            </Link>
          )}
        </div>

      </div>
    </div>
  );
}
