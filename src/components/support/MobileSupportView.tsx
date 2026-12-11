"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Instagram,
  LifeBuoy,
  Linkedin,
  Loader2,
  Mail,
  MapPin,
  Pencil,
  Send,
  Ticket,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Accordion } from "@/components/ui/Accordion";
import { TicketAttachmentUploader } from "@/components/support/TicketAttachmentUploader";
import { cn } from "@/lib/utils";

export interface SupportTopicOption {
  value: string;
  shortLabel: string;
  isPriority?: boolean;
}

export interface SupportViewProps {
  user: {
    uid?: string;
    displayName?: string | null;
    email?: string | null;
    department?: string | null;
  } | null;
  topicOptions: readonly SupportTopicOption[];
  activeEvents: Array<{ id: string; label: string }>;
  isLoadingEvents: boolean;
  faqs: Array<{ id: string; title: string; content: string }>;
  formState: {
    name: string;
    email: string;
    department: string;
    subject: string;
    message: string;
  };
  setFormState: React.Dispatch<
    React.SetStateAction<{
      name: string;
      email: string;
      department: string;
      subject: string;
      message: string;
    }>
  >;
  customSubject: string;
  setCustomSubject: (v: string) => void;
  selectedEventId: string;
  setSelectedEventId: (v: string) => void;
  utrNumber: string;
  setUtrNumber: (v: string) => void;
  attachments: string[];
  setAttachments: (urls: string[]) => void;
  isPaymentPassIssue: boolean;
  isSubmitting: boolean;
  submitError: string | null;
  submitted: boolean;
  submittedTicketCode: string | null;
  onResetSubmitted: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onSelectTopic: (topic: string) => void;
}

export function MobileSupportView({
  user,
  topicOptions,
  activeEvents,
  isLoadingEvents,
  faqs,
  formState,
  setFormState,
  customSubject,
  setCustomSubject,
  selectedEventId,
  setSelectedEventId,
  utrNumber,
  setUtrNumber,
  attachments,
  setAttachments,
  isPaymentPassIssue,
  isSubmitting,
  submitError,
  submitted,
  submittedTicketCode,
  onResetSubmitted,
  onSubmit,
  onSelectTopic,
}: SupportViewProps) {
  const [mobileTab, setMobileTab] = useState<"ticket" | "desk">("ticket");
  const [isEditingIdentity, setIsEditingIdentity] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const hasPrefilledIdentity = Boolean(
    user && formState.name.trim() && formState.email.trim()
  );

  const handleCopyCode = async () => {
    if (!submittedTicketCode) return;
    try {
      await navigator.clipboard.writeText(submittedTicketCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {}
  };

  return (
    <div className="md:hidden min-h-screen bg-[#F8FAFC] text-[#0F172A] pt-4 pb-10 px-4 space-y-4">
      {/* Compact Mobile Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest text-[#E78023]">
            <LifeBuoy className="w-3.5 h-3.5" />
            <span>SRC Support Desk</span>
          </span>
          <h1 className="font-heading font-black text-2xl text-[#0F172A] tracking-tight uppercase">
            Support Tickets
          </h1>
        </div>
        <Link
          href={user ? "/dashboard?tab=tickets" : "/login"}
          className="min-h-[44px] px-3.5 rounded-xl bg-white border border-slate-200 text-[#17458F] text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs shrink-0"
        >
          <Ticket className="w-3.5 h-3.5" />
          <span>{user ? "My Tickets" : "Sign In"}</span>
        </Link>
      </div>

      {/* 2-Tab Segmented Switcher */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-200/70">
        <button
          type="button"
          onClick={() => setMobileTab("ticket")}
          className={cn(
            "min-h-[44px] rounded-xl text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer",
            mobileTab === "ticket"
              ? "bg-white text-[#17458F] shadow-xs"
              : "text-slate-600"
          )}
        >
          Raise Ticket
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("desk")}
          className={cn(
            "min-h-[44px] rounded-xl text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer",
            mobileTab === "desk"
              ? "bg-white text-[#17458F] shadow-xs"
              : "text-slate-600"
          )}
        >
          FAQs &amp; Desk
        </button>
      </div>

      {mobileTab === "ticket" ? (
        submitted ? (
          <div className="p-6 rounded-3xl bg-white border border-emerald-200 text-center space-y-4 shadow-xs">
            <div className="inline-flex p-3 rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h2 className="font-heading font-extrabold text-xl text-emerald-950">
                Support Ticket Created
              </h2>
              <p className="text-xs text-slate-600">
                The SRC team will respond within 24 to 48 working hours.
              </p>
            </div>
            {submittedTicketCode && (
              <button
                type="button"
                onClick={handleCopyCode}
                className="min-h-[44px] mx-auto px-4 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-mono font-extrabold text-emerald-800 inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{submittedTicketCode}</span>
                {copiedCode ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            <div className="space-y-2.5 pt-2">
              <Link
                href="/dashboard?tab=tickets"
                className="w-full min-h-[48px] rounded-2xl bg-[#17458F] text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2"
              >
                <span>Track in Support Tickets</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <button
                type="button"
                onClick={onResetSubmitted}
                className="w-full min-h-[44px] rounded-2xl bg-slate-100 text-slate-700 text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                Raise Another Ticket
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={onSubmit}
            className="p-4 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-5"
          >
            {/* Signed-In Identity Summary Pill or Full Inputs */}
            {hasPrefilledIdentity && !isEditingIdentity ? (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Submitting As
                  </p>
                  <p className="text-sm font-bold text-slate-900 truncate">
                    {formState.name}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {formState.email} • {formState.department}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditingIdentity(true)}
                  className="min-h-[44px] px-3 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#17458F] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                {hasPrefilledIdentity && (
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Your Details
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsEditingIdentity(false)}
                      className="text-xs font-bold text-[#17458F] cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                )}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.name}
                    onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                    placeholder="e.g. Aryan Sharma"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 focus:outline-none focus:border-[#17458F]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={formState.email}
                    onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                    placeholder="student@jdcoem.ac.in"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 focus:outline-none focus:border-[#17458F]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Department
                  </label>
                  <input
                    type="text"
                    value={formState.department}
                    onChange={(e) => setFormState({ ...formState, department: e.target.value })}
                    placeholder="e.g. Computer Science"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 focus:outline-none focus:border-[#17458F]"
                  />
                </div>
              </div>
            )}

            {/* Tactile Topic Pills */}
            <div className="space-y-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                Select Topic *
              </label>
              <div className="relative">
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 pr-6">
                  {topicOptions.map((topic) => {
                    const active = formState.subject === topic.value;
                    return (
                      <button
                        key={topic.value}
                        type="button"
                        onClick={() => onSelectTopic(topic.value)}
                        className={cn(
                          "min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors shrink-0 cursor-pointer",
                          active
                            ? "bg-[#17458F] text-white border-[#17458F]"
                            : topic.isPriority
                            ? "bg-amber-50 text-[#E78023] border-amber-200"
                            : "bg-slate-50 text-slate-700 border-slate-200"
                        )}
                      >
                        {topic.shortLabel}
                      </button>
                    );
                  })}
                </div>
                <div className="pointer-events-none absolute top-0 right-0 bottom-1 w-8 bg-gradient-to-l from-white to-transparent" />
              </div>
            </div>

            {formState.subject === "Other" && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Custom Subject *
                </label>
                <input
                  type="text"
                  required
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  placeholder="Enter your ticket subject"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 focus:outline-none focus:border-[#17458F]"
                />
              </div>
            )}

            {isPaymentPassIssue ? (
              <div className="space-y-4 p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Active Event *
                  </label>
                  <div className="relative">
                    <select
                      required
                      value={selectedEventId}
                      onChange={(e) => setSelectedEventId(e.target.value)}
                      className="w-full min-h-[44px] appearance-none px-3.5 py-2.5 pr-10 rounded-xl bg-white border border-slate-200 text-base text-slate-900 focus:outline-none focus:border-[#17458F]"
                    >
                      <option value="" disabled>
                        {isLoadingEvents
                          ? "Loading events..."
                          : activeEvents.length === 0
                          ? "No active events"
                          : "Select event..."}
                      </option>
                      {activeEvents.map((evt) => (
                        <option key={evt.id} value={evt.id}>
                          {evt.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    12-Character UTR Number *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={12}
                    minLength={12}
                    value={utrNumber}
                    onChange={(e) =>
                      setUtrNumber(e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase())
                    }
                    placeholder="e.g. 632819204112"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-base font-mono tracking-wider text-slate-900 focus:outline-none focus:border-[#17458F]"
                  />
                  <p className="text-[11px] text-slate-500">
                    {utrNumber.length}/12 characters from your UPI app receipt.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Describe Your Issue *
                </label>
                <textarea
                  rows={4}
                  required
                  value={formState.message}
                  onChange={(e) => setFormState({ ...formState, message: e.target.value })}
                  placeholder="Share details so we can help faster..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 focus:outline-none focus:border-[#17458F] resize-none"
                />
              </div>
            )}

            <TicketAttachmentUploader
              attachments={attachments}
              onChange={setAttachments}
              maxFiles={2}
              disabled={isSubmitting}
            />

            {submitError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
                {submitError}
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full min-h-[48px] justify-center gap-2"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Submitting...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Submit Support Ticket</span>
                </>
              )}
            </Button>
          </form>
        )
      ) : (
        <div className="space-y-4">
          {/* Compact Secretariat Card */}
          <div className="p-5 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="relative h-12 w-12 rounded-2xl bg-slate-50 border border-slate-200 shrink-0">
                <Image
                  src="/assets/SRC Logo.png"
                  alt="SRC Emblem"
                  fill
                  className="object-contain p-1.5"
                />
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#E78023]">
                  Secretariat
                </p>
                <h2 className="font-heading font-extrabold text-base text-[#17458F]">
                  SAHASTRADEEP • SRC JDCOEM
                </h2>
              </div>
            </div>

            <div className="space-y-3 text-xs text-slate-600 border-t border-slate-100 pt-3">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#E78023] shrink-0 mt-0.5" />
                <span>
                  JD College of Engineering &amp; Management, Katol Road, Nagpur 441501
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-[#E78023] shrink-0" />
                <a href="mailto:srcjdcoem@gmail.com" className="font-semibold text-[#17458F]">
                  srcjdcoem@gmail.com
                </a>
              </div>
              <div className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-[#17458F] shrink-0" />
                <span>Mon to Sat, 10:00 AM to 05:30 PM IST</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <a
                  href="https://www.instagram.com/jdcoem.src"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Instagram"
                  className="h-11 w-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600"
                >
                  <Instagram className="w-4 h-4" />
                </a>
                <a
                  href="https://www.linkedin.com/company/src-jdcoem/"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="LinkedIn"
                  className="h-11 w-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600"
                >
                  <Linkedin className="w-4 h-4" />
                </a>
              </div>
              <a
                href="https://maps.google.com/?q=JD+College+of+Engineering+and+Management+Nagpur"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-[#E78023] inline-flex items-center gap-1.5"
              >
                <span>Directions</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {/* Mobile FAQs */}
          <div className="space-y-3 pt-2">
            <h3 className="font-heading font-extrabold text-lg text-[#0F172A] uppercase px-1">
              Frequent Questions
            </h3>
            <Accordion items={faqs} />
          </div>
        </div>
      )}
    </div>
  );
}
