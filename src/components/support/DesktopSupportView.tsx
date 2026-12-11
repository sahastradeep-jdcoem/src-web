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
  ShieldCheck,
  Ticket,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Accordion } from "@/components/ui/Accordion";
import { TicketAttachmentUploader } from "@/components/support/TicketAttachmentUploader";
import type { SupportViewProps } from "@/components/support/MobileSupportView";
import { cn } from "@/lib/utils";

function YoutubeIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17" />
      <polygon points="10 15 15 12 10 9 10 15" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function DesktopSupportView({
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
    <div className="hidden md:block min-h-screen bg-[#F8FAFC] text-[#0F172A] pt-10 pb-16 px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-12">
        {/* Editorial Header Bar */}
        <div className="flex items-end justify-between gap-6 border-b border-slate-200 pb-8">
          <div className="space-y-3 max-w-2xl">
            <Badge variant="orange" size="md">
              SRC SUPPORT DESK
            </Badge>
            <h1 className="font-heading font-black text-5xl text-[#0F172A] tracking-tight uppercase leading-none">
              SUPPORT <span className="text-[#E78023]">TICKETS.</span>
            </h1>
            <p className="text-base text-slate-600 font-medium max-w-xl">
              Raise a ticket for payment UTR verification, event passes, club queries, or portal help, and track live responses in your dashboard.
            </p>
          </div>

          <Link
            href={user ? "/dashboard?tab=tickets" : "/login"}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white border border-slate-200 hover:border-[#17458F] text-[#17458F] text-xs font-bold uppercase tracking-wider shadow-xs transition-colors shrink-0"
          >
            <Ticket className="w-4 h-4" />
            <span>{user ? "Track My Tickets" : "Sign In to Track Tickets"}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {/* 12-Column Asymmetric Workspace */}
        <div className="grid grid-cols-12 gap-8 items-start">
          {/* Left Sticky Coordinate & SLA Column */}
          <div className="col-span-5 space-y-5 sticky top-24">
            <div className="p-7 rounded-3xl bg-white border border-slate-200 space-y-6 shadow-xs">
              <div className="flex items-center gap-4">
                <div className="relative h-14 w-14 rounded-2xl bg-slate-50 border border-slate-200 shrink-0">
                  <Image
                    src="/assets/SRC Logo.png"
                    alt="SRC Emblem"
                    fill
                    className="object-contain p-2"
                  />
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#E78023]">
                    Secretariat Office
                  </span>
                  <h2 className="font-heading font-extrabold text-lg text-[#17458F]">
                    SAHASTRADEEP
                  </h2>
                  <p className="text-xs text-slate-500">SRC • JDCOEM Nagpur</p>
                </div>
              </div>

              <div className="space-y-4 text-xs text-slate-600 border-t border-slate-100 pt-5 font-medium">
                <div className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-[#E78023] shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900 block font-bold">Campus Address</strong>
                    <span>
                      JD College of Engineering &amp; Management, Khandala, Katol Road, Nagpur, Maharashtra 441501
                    </span>
                    <a
                      href="https://maps.google.com/?q=JD+College+of+Engineering+and+Management+Nagpur"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 mt-1 text-[#E78023] font-bold hover:underline"
                    >
                      <span>Open in Google Maps</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Mail className="w-4 h-4 text-[#E78023] shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900 block font-bold">Official Desk Email</strong>
                    <a href="mailto:srcjdcoem@gmail.com" className="hover:text-[#17458F] transition-colors">
                      srcjdcoem@gmail.com
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Clock className="w-4 h-4 text-[#17458F] shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900 block font-bold">Council Office Hours</strong>
                    <span>Monday to Saturday: 10:00 AM to 05:30 PM IST</span>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center gap-2.5">
                <a
                  href="https://www.instagram.com/jdcoem.src"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2.5 rounded-xl bg-slate-50 hover:bg-[#E78023] text-slate-600 hover:text-white border border-slate-200 transition-colors"
                  aria-label="Instagram"
                >
                  <Instagram className="w-4 h-4" />
                </a>
                <a
                  href="https://www.linkedin.com/company/src-jdcoem/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2.5 rounded-xl bg-slate-50 hover:bg-[#17458F] text-slate-600 hover:text-white border border-slate-200 transition-colors"
                  aria-label="LinkedIn"
                >
                  <Linkedin className="w-4 h-4" />
                </a>
                <a
                  href="https://www.youtube.com/@srcjdcoem"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2.5 rounded-xl bg-slate-50 hover:bg-[#DC2626] text-slate-600 hover:text-white border border-slate-200 transition-colors"
                  aria-label="YouTube"
                >
                  <YoutubeIcon className="w-4 h-4" />
                </a>
                <a
                  href="mailto:srcjdcoem@gmail.com"
                  className="p-2.5 rounded-xl bg-slate-50 hover:bg-[#3D406B] text-slate-600 hover:text-white border border-slate-200 transition-colors"
                  aria-label="Email SRC"
                >
                  <Mail className="w-4 h-4" />
                </a>
              </div>
            </div>

            {/* Resolution SLA Note */}
            <div className="p-5 rounded-3xl bg-white border border-slate-200 flex items-start gap-3.5 shadow-xs">
              <div className="h-10 w-10 rounded-2xl bg-blue-50 text-[#17458F] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="space-y-0.5 text-xs">
                <p className="font-bold text-slate-900">24 to 48 Hour Response SLA</p>
                <p className="text-slate-500 leading-relaxed">
                  Every ticket gets a <code className="font-mono font-semibold text-[#17458F]">TKT-XXXXXX</code> reference code and sends email updates from <span className="font-semibold text-slate-700">srcjdcoem@gmail.com</span>.
                </p>
              </div>
            </div>
          </div>

          {/* Right Primary Ticket Workspace */}
          <div className="col-span-7">
            <div className="p-8 lg:p-10 rounded-3xl bg-white border border-slate-200 shadow-xs space-y-6">
              <div className="border-b border-slate-100 pb-4 flex items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#E78023] inline-flex items-center gap-1.5">
                    <LifeBuoy className="w-3.5 h-3.5" />
                    <span>New Support Request</span>
                  </span>
                  <h2 className="font-heading font-extrabold text-2xl text-[#17458F] uppercase mt-1">
                    Raise a Support Ticket
                  </h2>
                </div>
              </div>

              {submitted ? (
                <div className="p-8 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-4">
                  <div className="inline-flex p-3 rounded-full bg-emerald-100 text-emerald-700">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <h3 className="font-heading font-bold text-xl text-emerald-950">
                    Support Ticket Created!
                  </h3>
                  {submittedTicketCode && (
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white border border-emerald-200 text-xs font-mono font-bold text-emerald-800 cursor-pointer"
                    >
                      <span>Ticket Code: {submittedTicketCode}</span>
                      {copiedCode ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                  <p className="text-xs text-emerald-800 max-w-md mx-auto font-medium">
                    Thank you for reaching out. Our team has received your ticket and will reply shortly.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <Link
                      href="/dashboard?tab=tickets"
                      className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-[#17458F] hover:bg-[#0E2F66] text-white text-xs font-bold uppercase tracking-wider transition-colors"
                    >
                      Track in Support Tickets
                    </Link>
                    <Button onClick={onResetSubmitted} variant="outline" size="sm">
                      Raise Another Ticket
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={onSubmit} className="space-y-6">
                  {/* Signed-in Identity Bar */}
                  {hasPrefilledIdentity && !isEditingIdentity ? (
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Authenticated Student Profile
                        </p>
                        <p className="text-sm font-bold text-slate-900 mt-0.5 truncate">
                          {formState.name} <span className="text-slate-400 font-normal">•</span>{" "}
                          <span className="text-[#17458F] font-semibold">{formState.email}</span>
                        </p>
                        <p className="text-xs text-slate-500 truncate">{formState.department}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsEditingIdentity(true)}
                        className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#17458F] text-xs font-bold text-[#17458F] inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {hasPrefilledIdentity && (
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                            Sender Details
                          </span>
                          <button
                            type="button"
                            onClick={() => setIsEditingIdentity(false)}
                            className="text-xs font-bold text-[#17458F] hover:underline cursor-pointer"
                          >
                            Collapse Details
                          </button>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                            Your Full Name *
                          </label>
                          <input
                            type="text"
                            required
                            value={formState.name}
                            onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                            placeholder="e.g. Aryan Sharma"
                            className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-[#17458F]"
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
                            className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-[#17458F]"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          Department
                        </label>
                        <input
                          type="text"
                          value={formState.department}
                          onChange={(e) =>
                            setFormState({ ...formState, department: e.target.value })
                          }
                          placeholder="e.g. Computer Science & Engineering"
                          className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-[#17458F]"
                        />
                      </div>
                    </div>
                  )}

                  {/* Topic Dropdown */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                      Topic *
                    </label>
                    <div className="relative">
                      <select
                        required
                        value={formState.subject}
                        onChange={(e) => onSelectTopic(e.target.value)}
                        className={cn(
                          "w-full min-h-[44px] appearance-none px-4 py-3 pr-10 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-[#17458F]",
                          formState.subject ? "text-slate-900 font-medium" : "text-slate-400"
                        )}
                      >
                        <option value="" disabled>
                          Select a topic...
                        </option>
                        {topicOptions.map((topic) => (
                          <option key={topic.value} value={topic.value} className="text-slate-900">
                            {topic.value}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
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
                        placeholder="e.g. Request for Event Collaboration"
                        className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-[#17458F]"
                      />
                    </div>
                  )}

                  {isPaymentPassIssue ? (
                    <div className="grid grid-cols-2 gap-4 p-5 rounded-2xl bg-amber-50/70 border border-amber-200">
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-800">
                          Select Active Event *
                        </label>
                        <div className="relative">
                          <select
                            required
                            value={selectedEventId}
                            onChange={(e) => setSelectedEventId(e.target.value)}
                            className="w-full appearance-none px-4 py-3 pr-10 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-[#17458F]"
                          >
                            <option value="" disabled>
                              {isLoadingEvents
                                ? "Loading active events..."
                                : activeEvents.length === 0
                                ? "No active events available"
                                : "Select an active event..."}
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
                          UTR / Transaction Ref *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={12}
                          minLength={12}
                          value={utrNumber}
                          onChange={(e) =>
                            setUtrNumber(
                              e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase()
                            )
                          }
                          placeholder="12-character UTR"
                          className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 text-slate-900 text-sm font-mono tracking-wider focus:outline-none focus:border-[#17458F]"
                        />
                        <p className="text-[11px] text-slate-500">
                          {utrNumber.length}/12 characters
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Message Content *
                      </label>
                      <textarea
                        rows={5}
                        required
                        value={formState.message}
                        onChange={(e) => setFormState({ ...formState, message: e.target.value })}
                        placeholder="Write your detailed query or proposal here..."
                        className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-[#17458F] resize-none"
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
                    <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
                      {submitError}
                    </div>
                  )}

                  <div className="flex justify-end pt-2">
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      className="gap-2"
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
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>

        {/* FAQs Section */}
        <section className="space-y-6 max-w-4xl mx-auto pt-6">
          <div className="space-y-2 text-center">
            <Badge variant="orange" size="md">
              FREQUENT INQUIRIES
            </Badge>
            <h2 className="font-heading font-extrabold text-3xl text-[#0F172A] uppercase">
              Council FAQs
            </h2>
            <p className="text-sm text-slate-600">
              Common questions about registration, council representation, and club activities.
            </p>
          </div>

          <Accordion items={faqs} />
        </section>
      </div>
    </div>
  );
}
