"use client";

import React, { useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { 
  CheckCircle2, 
  Download, 
  Calendar as CalendarIcon, 
  QrCode, 
  ShieldCheck, 
  ArrowRight, 
  Sparkles, 
  Check,
  RefreshCw,
  Share2,
  ExternalLink,
  Clock
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { downloadPassAsImage } from "@/lib/passExport";
import { ScannableQRCode } from "@/components/ui/ScannableQRCode";
import { cn } from "@/lib/utils";
import { getDepartmentShortName } from "@/lib/departmentsStore";

function formatPassDepartment(dept?: string): string {
  if (!dept) return "";
  if (dept.includes("•")) {
    const parts = dept.split("•").map((p) => p.trim());
    const last = parts[parts.length - 1];
    parts[parts.length - 1] = getDepartmentShortName(last) || last;
    return parts.join(" • ");
  }
  return getDepartmentShortName(dept) || dept;
}

function formatPassTeamMember(member: string): string {
  const match = member.match(/^(.*?)\s*\((.+)\)$/);
  if (!match) return member;
  const [, name, meta] = match;
  const shortMeta = getDepartmentShortName(meta) || meta;
  return `${name} (${shortMeta})`;
}

function formatPassDate(dateStr?: string): string {
  if (!dateStr) return "Event Day";
  const trimmed = dateStr.trim();
  // If already a clean human-readable date string, return it as-is
  if (!trimmed.includes("T") && isNaN(Number(trimmed)) && !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
    }
  } catch {}
  return trimmed;
}

export interface TicketPassProps {
  registrationId: string;
  eventName: string;
  eventDate: string;
  eventVenue: string;
  participantName: string;
  department?: string;
  year?: string;
  teamType?: "Individual" | "Team";
  teamName?: string;
  teamMembers?: string[];
  ticketCode: string;
  parentEventName?: string;
  subEventBadge?: string;
  status?: string;
  cancellationNotice?: string;
  paymentStatus?: string;
  paymentId?: string;
  mode?: "registration" | "dashboard";
  onClose?: () => void;
}

export function TicketPass({
  registrationId,
  eventName,
  eventDate,
  eventVenue,
  participantName,
  department = "Engineering & Technology",
  year = "2nd Year",
  teamType = "Individual",
  teamName,
  teamMembers,
  ticketCode,
  parentEventName,
  subEventBadge,
  status = "CONFIRMED",
  cancellationNotice,
  paymentStatus,
  paymentId,
  mode = "registration",
  onClose,
}: TicketPassProps) {
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const handleDownloadImage = async () => {
    setIsDownloading(true);
    try {
      const res = await downloadPassAsImage(
        "src-delegate-pass-card",
        `${registrationId}-${eventName.replace(/\s+/g, "_")}_Pass.png`
      );
      if (res.success) {
        setDownloadSuccess(true);
        setTimeout(() => setDownloadSuccess(false), 3000);
        if (res.isMobile && res.imageUrl) {
          setPreviewImage(res.imageUrl);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsDownloading(false);
    }
  };

  const handleAddToCalendar = () => {
    const title = encodeURIComponent(`JDCOEM SRC: ${eventName}`);
    const details = encodeURIComponent(`Registration ID: ${registrationId}\nParticipant: ${participantName}\nVenue: ${eventVenue}`);
    const location = encodeURIComponent(eventVenue);
    const googleCalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&details=${details}&location=${location}`;
    window.open(googleCalUrl, "_blank");
  };

  return (
    <div className={cn("w-full max-w-3xl min-w-0 mx-auto", mode === "dashboard" ? "space-y-0" : "space-y-6 sm:space-y-8")}>
      {/* Top Banner - only on registration completion page */}
      {mode !== "dashboard" && (
        paymentStatus === "PENDING" ? (
          <div className="text-center space-y-3">
            <div className="inline-flex items-center justify-center p-3 rounded-full bg-amber-50 border border-amber-300 text-amber-600 mb-2 animate-pulse">
              <Clock className="w-10 h-10" />
            </div>
            <h2 className="font-extrabold text-3xl sm:text-5xl text-[#0F172A] tracking-tight font-heading">
              PAYMENT UNDER REVIEW
            </h2>
            <p className="text-base sm:text-lg text-slate-600 max-w-xl mx-auto font-medium font-sans">
              Your registration for <strong className="text-[#E78023]">{eventName}</strong> has been received. Treasurer is verifying UTR <strong className="font-mono text-slate-900">{paymentId}</strong>.
            </p>
          </div>
        ) : (
          <div className="text-center space-y-3">
            <div className="inline-flex items-center justify-center p-3 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 mb-2">
              <CheckCircle2 className="w-10 h-10" />
            </div>
            <h2 className="font-extrabold text-3xl sm:text-5xl text-[#0F172A] tracking-tight font-heading">
              YOU&apos;RE IN.
            </h2>
            <p className="text-base sm:text-lg text-slate-600 max-w-xl mx-auto font-medium font-sans">
              Your official registration for <strong className="text-[#E78023]">{eventName}</strong> has been confirmed.
            </p>
          </div>
        )
      )}

      {/* Official Digital Ticket Pass Card (Exportable Target) */}
      <div className={cn(
        "w-full max-w-full min-w-0",
        mode === "dashboard" ? "py-0" : "py-2"
      )}>
        <div
          id="src-delegate-pass-card"
          className="relative w-full sm:w-[680px] md:w-[720px] max-w-full rounded-2xl sm:rounded-3xl bg-white border border-slate-200/90 shadow-xl overflow-hidden text-left mx-auto font-sans"
        >
          {/* Cancelled / Refunded Pass Watermark Overlay */}
          {(status === "CANCELLED" || paymentStatus === "REFUNDED") && (
            <div className="absolute inset-0 bg-white/70 backdrop-blur-[1px] z-20 flex items-center justify-center pointer-events-none p-6">
              <div className="rotate-[-10deg] border-4 border-rose-600 px-6 sm:px-8 py-3 sm:py-4 rounded-2xl bg-rose-50/95 shadow-2xl text-center space-y-1 max-w-xs sm:max-w-sm">
                <span className="font-heading font-black text-xl sm:text-3xl text-rose-600 tracking-widest block uppercase">
                  {paymentStatus === "REFUNDED" ? "REFUNDED • VOID" : "CANCELLED • VOID"}
                </span>
                <span className="text-[10px] sm:text-[11px] font-bold text-rose-800 tracking-wider block uppercase font-mono">
                  {paymentStatus === "REFUNDED" ? "Fee Refunded • Admission Inactivated" : "Accreditation Inactivated"}
                </span>
                {cancellationNotice && paymentStatus !== "REFUNDED" && (
                  <p className="text-[10px] sm:text-xs font-medium text-rose-900 pt-1 leading-snug line-clamp-3">
                    {cancellationNotice}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Ticket Top Strip */}
          <div 
            data-pass-header
            className="bg-[#17458F] px-4 py-3 sm:px-7 sm:py-4.5 flex flex-row items-center justify-between gap-3 sm:gap-4 rounded-t-[23px]"
          >
            <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
              <div className="rounded-xl bg-white p-1 shrink-0 flex items-center justify-center overflow-hidden h-9 w-9 sm:h-11 sm:w-11">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/assets/SRC Logo.png"
                  alt="SRC Logo"
                  width={44}
                  height={44}
                  className="w-full h-full object-contain"
                  crossOrigin="anonymous"
                />
              </div>
              <div className="min-w-0">
                <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-[#E78023] block leading-tight">
                  Official Delegate Pass
                </span>
                <h3 className="font-bold text-white font-sans text-base sm:text-xl leading-snug pb-0.5 truncate sm:overflow-visible">
                  SAHASTRADEEP
                </h3>
                <p className="text-[9px] sm:text-[11px] text-slate-200 leading-tight truncate sm:overflow-visible">Student Representative Council • JDCOEM</p>
              </div>
            </div>

            <div data-pass-id-block className="text-right shrink-0 whitespace-nowrap">
              <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-slate-200 block leading-tight whitespace-nowrap">
                Pass ID
              </span>
              <p className="font-mono font-bold text-[#E78023] text-xs sm:text-base leading-tight whitespace-nowrap">
                {registrationId}
              </p>
            </div>
          </div>

          {/* Ticket Perforation Notch */}
          <div className="relative flex items-center justify-between px-3 sm:px-5 py-2 bg-slate-50/80">
            <div className="w-4 h-4 sm:w-5 sm:h-5 -ml-4 sm:-ml-7 rounded-full bg-white border border-slate-200 shrink-0" />
            <div className="w-full border-t-2 border-dashed border-slate-300 mx-3 sm:mx-4" />
            <div className="w-4 h-4 sm:w-5 sm:h-5 -mr-4 sm:-mr-7 rounded-full bg-white border border-slate-200 shrink-0" />
          </div>

          {/* Ticket Body - Responsive: Stacked on mobile, side-by-side on desktop */}
          <div 
            data-pass-body
            className="flex flex-col sm:flex-row items-stretch sm:items-start justify-between bg-white p-4 sm:p-7 gap-5 sm:gap-6"
          >
            {/* Main Info */}
            <div className="flex-1 min-w-0 space-y-3 sm:space-y-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span
                    data-pass-event-label
                    className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider sm:tracking-widest text-[#E78023] block leading-normal whitespace-nowrap"
                  >
                    Event Selection
                  </span>
                  {parentEventName && (
                    <span className="text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                      🎪 Part of {parentEventName}
                    </span>
                  )}
                  {subEventBadge && (
                    <span className="text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-900 text-white">
                      {subEventBadge}
                    </span>
                  )}
                </div>
                <h4 className="font-extrabold text-[#0F172A] mt-0.5 font-sans text-lg sm:text-2xl leading-snug pb-0.5 break-words">
                  {eventName}
                </h4>
                <p className="text-slate-500 font-medium text-xs mt-0.5 leading-normal">
                  {formatPassDate(eventDate)} • {eventVenue}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:gap-4 text-xs pt-0.5">
                <div className="min-w-0">
                  <span className="text-slate-500 uppercase font-bold text-[9px] sm:text-[10px] block leading-normal">
                    Participant
                  </span>
                  <p className="font-bold text-slate-900 text-xs sm:text-sm font-sans leading-snug pb-0.5 overflow-visible break-words">{participantName}</p>
                  <p className="text-slate-600 text-[10px] sm:text-[11px] font-medium leading-normal pb-0.5 overflow-visible break-words">{formatPassDepartment(department)} ({year})</p>
                </div>

                <div className="min-w-0">
                  <span className="text-slate-500 uppercase font-bold text-[9px] sm:text-[10px] block leading-normal">
                    Category / Squad
                  </span>
                  <p className="font-bold text-slate-900 text-xs sm:text-sm font-sans leading-snug pb-0.5 overflow-visible break-words">
                    {teamType === "Team" ? teamName || "Team Entry" : "Individual Entry"}
                  </p>
                  <Badge 
                    data-pass-status-badge
                    variant={status === "CHECKED_IN" ? "success" : (status === "CANCELLED" || paymentStatus === "REFUNDED") ? "rose" : paymentStatus === "PENDING" ? "warning" : "orange"} 
                    size="sm" 
                    className="mt-1 text-[9px] sm:text-[10px] py-1 px-2 sm:px-2.5 font-bold uppercase tracking-wider leading-none"
                  >
                    {paymentStatus === "REFUNDED" ? "REFUNDED" : paymentStatus === "PENDING" ? "PENDING REVIEW" : (status || "CONFIRMED")}
                  </Badge>
                </div>
              </div>

              {teamMembers && teamMembers.length > 0 && (
                <div className="border-t border-slate-100 font-medium pt-2.5 mt-2">
                  <span className="text-[9px] sm:text-[10px] text-slate-500 uppercase font-bold tracking-wider block leading-normal">
                    Roster Members:
                  </span>
                  <p className="text-slate-700 text-xs mt-0.5 leading-relaxed font-sans break-words overflow-visible">
                    {teamMembers.map(formatPassTeamMember).join(" • ")}
                  </p>
                </div>
              )}
            </div>

            {/* Visual Scannable QR Code & Verification Block */}
            <div 
              data-pass-qr-block
              className="w-full sm:w-44 shrink-0 p-3.5 sm:p-4 flex flex-col items-center justify-center rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-2"
            >
              <div className="relative p-1.5 bg-white rounded-xl shadow-xs border border-slate-200 flex items-center justify-center overflow-hidden">
                <ScannableQRCode
                  value={
                    typeof window !== "undefined"
                      ? `${window.location.origin}/verify/${encodeURIComponent(registrationId)}`
                      : `https://srcjdcoem.in/verify/${encodeURIComponent(registrationId)}`
                  }
                  size={112}
                  level="H"
                  includeMargin={true}
                  fgColor="#0F172A"
                  bgColor="#FFFFFF"
                  renderAs="canvas"
                />
              </div>

              <div className="space-y-0.5">
                <span className="font-mono text-xs font-bold text-[#E78023] block tracking-wider leading-snug py-0.5 overflow-visible">
                  {ticketCode}
                </span>
                <p className="text-[9px] sm:text-[10px] text-slate-500 font-semibold flex items-center justify-center gap-1 leading-normal overflow-visible">
                  {paymentStatus === "REFUNDED" ? (
                    <span className="text-rose-700 font-bold">Pass Voided (Refunded)</span>
                  ) : paymentStatus === "PENDING" ? (
                    <>
                      <Clock className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                      <span className="text-amber-700 font-bold">Awaiting Verification</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                      <span>Scan for Gate Check-In</span>
                    </>
                  )}
                </p>
              </div>
            </div>
          </div>

          {/* Ticket Bottom Endorsement Footer */}
          <div 
            data-pass-footer
            className="bg-slate-50/90 border-t border-slate-200/80 px-4 py-3 sm:px-7 sm:py-4 text-[10px] sm:text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-between font-medium gap-1 sm:gap-2 leading-normal rounded-b-[23px] text-center sm:text-left"
          >
            <p className="leading-normal overflow-visible">Entry permitted only with valid physical College ID card.</p>
            <p className="font-semibold text-slate-700 shrink-0 overflow-visible">JDCOEM • Sahastradeep</p>
          </div>
        </div>
      </div>

      {/* Action Buttons - Only on standalone registration completion page */}
      {mode !== "dashboard" && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 sm:gap-4 pt-2 sm:pt-4">
          {/* 1-Click Save Pass Image to Gallery (Desktop / Tablet) */}
          <Button
            onClick={handleDownloadImage}
            disabled={isDownloading}
            variant="primary"
            size="md"
            className="w-full sm:w-auto gap-2 shadow-lg shadow-[#17458F]/20 font-semibold"
          >
            {isDownloading ? (
              <span key="bottom-loading" className="inline-flex items-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[#E78023]" />
                <span>Generating High-Res Pass...</span>
              </span>
            ) : downloadSuccess ? (
              <span key="bottom-success" className="inline-flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-300" />
                <span>Pass Saved!</span>
              </span>
            ) : (
              <span key="bottom-idle" className="inline-flex items-center gap-2">
                <Download className="w-4 h-4" />
                <span>Save Pass to Phone (PNG)</span>
              </span>
            )}
          </Button>

          <Button
            onClick={handleAddToCalendar}
            variant="outline"
            size="md"
            className="w-full sm:w-auto gap-2 font-semibold"
          >
            <CalendarIcon className="w-4 h-4 text-[#E78023]" />
            <span>Add to Calendar</span>
          </Button>

          <Link href="/dashboard" className="w-full sm:w-auto">
            <Button
              variant="outline"
              size="md"
              className="w-full gap-2 text-[#17458F] border-[#17458F]/30 font-semibold"
            >
              <span>Student Dashboard</span>
              <ArrowRight className="w-4 h-4" />
            </Button>
          </Link>
        </div>
      )}

      {/* Mobile Photo Save & Share Dialog */}
      {previewImage && (
        <Modal
          isOpen={!!previewImage}
          onClose={() => setPreviewImage(null)}
          title="Official Delegate Pass Ready"
          subtitle="Save directly to your phone gallery or share via WhatsApp"
          maxWidth="lg"
        >
          <div className="space-y-5 text-center">
            <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-md bg-slate-50 p-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewImage}
                alt="Official Delegate Pass"
                className="w-full h-auto object-contain rounded-xl"
              />
            </div>

            <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-xs font-semibold">
              💡 <strong>Mobile Save Tip:</strong> Tap and hold the pass image above to select <strong>&quot;Save to Photos&quot;</strong>, or use the Share button below.
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <Button
                variant="primary"
                size="md"
                onClick={async () => {
                  try {
                    const res = await fetch(previewImage);
                    const blob = await res.blob();
                    const file = new File([blob], `${registrationId}_Pass.png`, { type: "image/png" });
                    if (typeof navigator !== "undefined" && navigator.canShare && navigator.canShare({ files: [file] })) {
                      await navigator.share({
                        files: [file],
                        title: "SRC Official Delegate Pass",
                        text: `My Official Delegate Pass for ${eventName} (${registrationId})`,
                      });
                    } else if (typeof navigator !== "undefined" && navigator.share) {
                      await navigator.share({
                        title: "SRC Official Delegate Pass",
                        url: window.location.href,
                      });
                    }
                  } catch (e) {
                    console.warn(e);
                  }
                }}
                className="w-full sm:w-auto gap-2 bg-[#E78023] hover:bg-[#D26E17] text-white shadow-md"
              >
                <Share2 className="w-4 h-4" />
                <span>Share / Save Image</span>
              </Button>

              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  const w = window.open("");
                  w?.document.write(`<img src="${previewImage}" style="max-width:100%; height:auto;" />`);
                }}
                className="w-full sm:w-auto gap-2"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Open Full Image</span>
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={() => setPreviewImage(null)}
                className="w-full sm:w-auto"
              >
                Done
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
