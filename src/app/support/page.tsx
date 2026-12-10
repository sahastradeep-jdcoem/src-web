"use client";

import React, { useState, useEffect, useMemo } from "react";
import Image from "next/image";
import Link from "next/link";
import { 
  MapPin, 
  Mail, 
  Instagram, 
  Linkedin, 
  Send, 
  CheckCircle2, 
  Clock, 
  ShieldCheck, 
  Sparkles,
  Loader2,
  ChevronDown
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Accordion } from "@/components/ui/Accordion";
import { submitContactFormToFirestore, cleanUndefined } from "@/lib/firebase/firestore";
import { fetchPublicCatalog } from "@/lib/publicCatalog";
import { getStoredEvents, getEventEffectiveStatus } from "@/lib/eventsStore";
import type { EventItem } from "@/types";
import { useAuth } from "@/context/AuthContext";
import { TicketAttachmentUploader } from "@/components/support/TicketAttachmentUploader";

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

const PAYMENT_PASS_ISSUE_SUBJECT = "Payment Done, Pass Not Received";

const SUBJECT_OPTIONS = [
  PAYMENT_PASS_ISSUE_SUBJECT,
  "Event Registration & Pass Query",
  "Club Membership & Auditions",
  "Sponsorship & Partnership Proposal",
  "Certificate & Verification Query",
  "Technical / Portal Support",
  "Feedback & Suggestions",
  "General Inquiry",
  "Other",
] as const;

export default function ContactPage() {
  const { user } = useAuth();
  const [submitted, setSubmitted] = useState(false);
  const [submittedTicketCode, setSubmittedTicketCode] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [customSubject, setCustomSubject] = useState("");
  const [eventsList, setEventsList] = useState<EventItem[]>([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [utrNumber, setUtrNumber] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [formState, setFormState] = useState({
    name: "",
    email: "",
    department: "Computer Science & Engineering",
    subject: "",
    message: "",
  });

  const isPaymentPassIssue = formState.subject === PAYMENT_PASS_ISSUE_SUBJECT;

  useEffect(() => {
    let active = true;
    const cached = getStoredEvents();
    if (cached.length > 0) {
      setEventsList(cached);
    } else {
      setIsLoadingEvents(true);
    }

    fetchPublicCatalog("events")
      .then((cat) => {
        if (!active) return;
        if (Array.isArray(cat?.events) && cat.events.length > 0) {
          setEventsList(cat.events as EventItem[]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsLoadingEvents(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const activeEvents = useMemo(() => {
    const byId = new Map(eventsList.map((evt) => [evt.id, evt]));
    return eventsList
      .filter(
        (e) =>
          Boolean(e?.name && typeof e.name === "string" && e.name.trim().length > 0) &&
          e.isLive !== false &&
          e.status !== "draft" &&
          !e.isCancelled &&
          e.status !== "Cancelled" &&
          getEventEffectiveStatus(e) !== "Completed"
      )
      .map((e) => {
        const parent = e.parentEventId ? byId.get(e.parentEventId) : undefined;
        return {
          id: e.id,
          label: parent ? `${parent.name} — ${e.name}` : e.name,
        };
      });
  }, [eventsList]);

  useEffect(() => {
    if (user) {
      setFormState((prev) => ({
        ...prev,
        name: prev.name || user.displayName || `${user.firstName || ""} ${user.lastName || ""}`.trim(),
        email: prev.email || user.email || "",
        department: prev.department || user.department || "Computer Science & Engineering",
      }));
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitError(null);

    const resolvedSubject =
      formState.subject === "Other" ? customSubject.trim() : formState.subject.trim();
    const selectedEvent = activeEvents.find((evt) => evt.id === selectedEventId);
    const trimmedUtr = utrNumber.trim();
    const resolvedMessage = isPaymentPassIssue
      ? `Event: ${selectedEvent?.label || selectedEventId}\nUTR Number: ${trimmedUtr}`
      : formState.message.trim();

    // Basic validation
    if (
      !formState.name.trim() ||
      !formState.email.trim() ||
      !resolvedSubject ||
      (isPaymentPassIssue ? !selectedEventId || !trimmedUtr : !resolvedMessage)
    ) {
      setSubmitError(
        isPaymentPassIssue && (!selectedEventId || !trimmedUtr)
          ? "Please select an active event and enter your 12-character UTR / Transaction Reference Number."
          : "Please fill in all required fields."
      );
      setIsSubmitting(false);
      return;
    }

    if (isPaymentPassIssue && trimmedUtr.length !== 12) {
      setSubmitError("UTR / Transaction Reference Number must be exactly 12 characters.");
      setIsSubmitting(false);
      return;
    }

    // Email format validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formState.email.trim())) {
      setSubmitError("Please enter a valid email address.");
      setIsSubmitting(false);
      return;
    }

    try {
      const { getCurrentIdToken } = await import("@/lib/firebase/auth");
      const token = await getCurrentIdToken(false).catch(() => null);
      const selectedEventObj = eventsList.find((evt) => evt.id === selectedEventId);

      const res = await fetch("/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          name: formState.name.trim(),
          email: formState.email.trim().toLowerCase(),
          department: formState.department,
          btId: user?.btId || "",
          subject: resolvedSubject,
          message: resolvedMessage,
          utrNumber: isPaymentPassIssue ? trimmedUtr : "",
          eventId: isPaymentPassIssue ? selectedEventId : "",
          eventName: isPaymentPassIssue ? (selectedEvent?.label || selectedEventId) : "",
          organizerClubSlug: isPaymentPassIssue ? (selectedEventObj?.organizerClubSlug || "") : "",
          attachments,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 400 || res.status === 429) {
          setSubmitError(data?.error || "Could not submit your message.");
          setIsSubmitting(false);
          return;
        }
        // Fallback to direct Firestore client write if API is unreachable
        const submissionId = `contact_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
        const submission = cleanUndefined({
          id: submissionId,
          name: formState.name.trim(),
          email: formState.email.trim().toLowerCase(),
          department: formState.department,
          subject: resolvedSubject,
          message: resolvedMessage,
          utrNumber: isPaymentPassIssue ? trimmedUtr : "",
          ...(isPaymentPassIssue
            ? {
                eventId: selectedEventId,
                eventName: selectedEvent?.label || selectedEventId,
              }
            : {}),
          submittedAt: new Date().toISOString(),
          status: "new",
        });
        await submitContactFormToFirestore(submission);
        setSubmittedTicketCode(submissionId.slice(0, 12).toUpperCase());
      } else {
        setSubmittedTicketCode(data.ticketCode || data.id || null);
      }

      setSubmitted(true);
      setCustomSubject("");
      setSelectedEventId("");
      setUtrNumber("");
      setAttachments([]);
      setFormState({ name: "", email: "", department: "Computer Science & Engineering", subject: "", message: "" });
    } catch (err) {
      console.error("Contact form submission failed:", err);
      setSubmitError("Failed to send your message. Please try again or email us directly at srcjdcoem@gmail.com.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const faqs = [
    {
      id: "faq-1",
      title: "How do I register for Prarambh or other council showcases?",
      content:
        "You can register directly through our online event portal at /events. Select your target showcase, choose Individual or Team entry, review your credentials, and download your verified QR Digital Pass instantly.",
    },
    {
      id: "faq-2",
      title: "How can I join one of the 12 Student Clubs?",
      content:
        "Club recruitment drives and open auditions take place following the Prarambh assembly. You can also connect with the respective Club Head listed on the /clubs directory.",
    },
    {
      id: "faq-3",
      title: "Where is the SRC Secretariat Office located on campus?",
      content:
        "The central Student Representative Council Secretariat is located on the Ground Floor of the Main Administrative Block, JDCOEM Campus, Katol Road, Nagpur.",
    },
    {
      id: "faq-4",
      title: "Are inter-college participants allowed in Prarambh fests?",
      content:
        "Yes! Flagship events and competitions invite active collegiate delegations across Maharashtra and Central India.",
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] py-6 sm:py-12 px-4 sm:px-6 lg:px-8 space-y-10 sm:space-y-16">
      <div className="max-w-7xl mx-auto space-y-10 sm:space-y-16">
        
        {/* Page Header */}
        <div className="space-y-4 max-w-3xl">
          <Badge variant="orange" size="md">
            SECRETARIAT DESK
          </Badge>
          <h1 className="font-extrabold text-4xl sm:text-6xl text-[#0F172A] tracking-tight uppercase leading-none">
            LET&apos;S <span className="text-[#E78023]">CONNECT.</span>
          </h1>
          <p className="text-base sm:text-lg text-slate-600 font-medium">
            Reach out to the Student Representative Council of JD College of Engineering & Management for queries, sponsorships, club collaborations, and grievance redressals.
          </p>
        </div>

        {/* Contact Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          
          {/* Left Column: Campus & Council Coordinates */}
          <div className="space-y-6">
            
            {/* Campus Info Card */}
            <div className="p-5 sm:p-8 rounded-3xl bg-white border border-slate-200 space-y-6 shadow-sm">
              <div className="flex items-center gap-4">
                <div className="relative h-14 w-14 rounded-2xl bg-slate-50 p-2 border border-slate-200 shrink-0">
                  <Image
                    src="/assets/SRC Logo.png"
                    alt="SRC Emblem"
                    fill
                    className="object-contain p-1"
                  />
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#E78023]">
                    Secretariat
                  </span>
                  <h3 className="font-bold text-lg text-[#17458F]">
                    SAHASTRADEEP
                  </h3>
                  <p className="text-xs text-slate-500">SRC • JDCOEM Nagpur</p>
                </div>
              </div>

              <div className="space-y-4 text-xs text-slate-600 border-t border-slate-100 pt-4 font-medium">
                <div className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-[#E78023] shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900 block font-bold">Campus Address</strong>
                    <span>JD College of Engineering & Management, Khandala, Katol Road, Nagpur, Maharashtra — 441501</span>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Mail className="w-4 h-4 text-[#E78023] shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900 block font-bold">Official Email</strong>
                    <a href="mailto:srcjdcoem@gmail.com" className="hover:text-[#17458F] transition-colors">
                      srcjdcoem@gmail.com
                    </a>
                  </div>
                </div>


                <div className="flex items-start gap-3">
                  <Clock className="w-4 h-4 text-[#17458F] shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-900 block font-bold">Council Office Hours</strong>
                    <span>Monday – Saturday: 10:00 AM – 05:30 PM IST</span>
                  </div>
                </div>
              </div>

              {/* Social Channels */}
              <div className="pt-4 border-t border-slate-100 flex items-center gap-3">
                <a
                  href="https://www.instagram.com/jdcoem.src"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-3 rounded-xl bg-slate-50 hover:bg-[#E78023] text-slate-600 hover:text-white border border-slate-200 transition-colors shadow-xs"
                  aria-label="Instagram"
                >
                  <Instagram className="w-4 h-4" />
                </a>
                <a
                  href="https://www.linkedin.com/company/src-jdcoem/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-3 rounded-xl bg-slate-50 hover:bg-[#17458F] text-slate-600 hover:text-white border border-slate-200 transition-colors shadow-xs"
                  aria-label="LinkedIn"
                >
                  <Linkedin className="w-4 h-4" />
                </a>
                <a
                  href="https://www.youtube.com/@srcjdcoem"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-3 rounded-xl bg-slate-50 hover:bg-[#DC2626] text-slate-600 hover:text-white border border-slate-200 transition-colors shadow-xs"
                  aria-label="YouTube Channel"
                >
                  <YoutubeIcon className="w-4 h-4" />
                </a>
                <a
                  href="mailto:srcjdcoem@gmail.com"
                  className="p-3 rounded-xl bg-slate-50 hover:bg-[#3D406B] text-slate-600 hover:text-white border border-slate-200 transition-colors shadow-xs"
                  aria-label="Email SRC"
                >
                  <Mail className="w-4 h-4" />
                </a>
              </div>
            </div>

            {/* Campus Visual Map Card */}
            <div className="relative h-56 rounded-3xl overflow-hidden border border-slate-200 bg-white p-6 flex flex-col justify-between shadow-sm">
              <div className="relative z-10 space-y-1">
                <Badge variant="navy" size="sm">
                  JDCOEM CAMPUS
                </Badge>
                <h4 className="font-bold text-[#17458F] text-base">
                  Katol Road, Nagpur
                </h4>
                <p className="text-xs text-slate-500 font-medium">
                  Sprawling 25-acre modern engineering campus.
                </p>
              </div>

              <div className="relative z-10 pt-4 flex items-center justify-between text-xs">
                <span className="text-[#E78023] font-bold">Directions via Google Maps</span>
                <MapPin className="w-4 h-4 text-[#E78023]" />
              </div>
            </div>

          </div>

          {/* Right 2 Columns: Query Form */}
          <div className="lg:col-span-2">
            <div className="p-8 sm:p-10 rounded-3xl bg-white border border-slate-200 space-y-6 shadow-sm">
              
              <div className="border-b border-slate-100 pb-4">
                <span className="text-xs font-bold uppercase tracking-wider text-[#E78023]">
                  SRC Support Desk
                </span>
                <h2 className="font-extrabold text-2xl sm:text-3xl text-[#17458F] uppercase mt-1">
                  RAISE A SUPPORT TICKET
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 font-medium">
                  We usually respond within 24–48 working hours. Track your ticket anytime in your Student Dashboard.
                </p>
              </div>

              {submitted ? (
                <div className="p-8 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-4">
                  <div className="inline-flex p-3 rounded-full bg-emerald-100 text-emerald-600">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <h3 className="font-bold text-xl text-emerald-900">
                    Support Ticket Created!
                  </h3>
                  {submittedTicketCode && (
                    <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-emerald-200 text-xs font-mono font-bold text-emerald-800">
                      Ticket Code: {submittedTicketCode}
                    </div>
                  )}
                  <p className="text-xs text-emerald-700 max-w-md mx-auto font-medium">
                    Thank you for reaching out. The SRC Secretariat team has received your support ticket and will follow up shortly.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <Link
                      href="/dashboard?tab=tickets"
                      className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-[#17458F] hover:bg-[#0E2F66] text-white text-xs font-bold uppercase tracking-wider transition-colors"
                    >
                      Track in Support Tickets
                    </Link>
                    <Button
                      onClick={() => {
                        setSubmitted(false);
                        setSubmittedTicketCode(null);
                      }}
                      variant="outline"
                      size="sm"
                      className="min-h-[44px]"
                    >
                      Raise Another Ticket
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <div className="space-y-2">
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

                    <div className="space-y-2">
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

                    <div className="space-y-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Department
                      </label>
                      <input
                        type="text"
                        value={formState.department}
                        onChange={(e) => setFormState({ ...formState, department: e.target.value })}
                        placeholder="e.g. Computer Science"
                        className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-sm focus:outline-none focus:border-[#17458F]"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Subject *
                      </label>
                      <div className="relative">
                        <select
                          required
                          value={formState.subject}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFormState({ ...formState, subject: val });
                            if (val !== "Other") {
                              setCustomSubject("");
                            }
                            if (val !== PAYMENT_PASS_ISSUE_SUBJECT) {
                              setSelectedEventId("");
                              setUtrNumber("");
                            }
                          }}
                          className={`w-full min-h-[44px] appearance-none px-4 py-3 pr-10 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm focus:outline-none focus:border-[#17458F] ${
                            formState.subject ? "text-slate-900" : "text-slate-400"
                          }`}
                        >
                          <option value="" disabled>
                            Select a subject...
                          </option>
                          {SUBJECT_OPTIONS.map((option) => (
                            <option key={option} value={option} className="text-slate-900">
                              {option}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
                      </div>

                      {formState.subject === "Other" && (
                        <input
                          type="text"
                          required
                          value={customSubject}
                          onChange={(e) => setCustomSubject(e.target.value)}
                          placeholder="Specify your subject..."
                          className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:outline-none focus:border-[#17458F] mt-2"
                        />
                      )}
                    </div>
                  </div>

                  {isPaymentPassIssue ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          Select Active Event *
                        </label>
                        <div className="relative">
                          <select
                            required
                            value={selectedEventId}
                            onChange={(e) => setSelectedEventId(e.target.value)}
                            disabled={isLoadingEvents && activeEvents.length === 0}
                            className={`w-full min-h-[44px] appearance-none px-4 py-3 pr-10 rounded-xl bg-slate-50 border border-slate-200 text-base sm:text-sm focus:outline-none focus:border-[#17458F] ${
                              selectedEventId ? "text-slate-900" : "text-slate-400"
                            }`}
                          >
                            <option value="" disabled>
                              {isLoadingEvents && activeEvents.length === 0
                                ? "Loading active events..."
                                : activeEvents.length === 0
                                  ? "No active events available"
                                  : "Select an active event..."}
                            </option>
                            {activeEvents.map((evt) => (
                              <option key={evt.id} value={evt.id} className="text-slate-900">
                                {evt.label}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                            UTR / Transaction Reference No. *
                          </label>
                          <span className="text-[11px] font-mono font-semibold text-slate-400">
                            {utrNumber.length}/12
                          </span>
                        </div>
                        <input
                          type="text"
                          required
                          minLength={12}
                          maxLength={12}
                          value={utrNumber}
                          onChange={(e) => setUtrNumber(e.target.value.replace(/\s+/g, "").slice(0, 12))}
                          placeholder="e.g. 412345678901"
                          className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm font-mono focus:outline-none focus:border-[#17458F]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Message Content *
                      </label>
                      <textarea
                        rows={5}
                        required
                        value={formState.message}
                        onChange={(e) => setFormState({ ...formState, message: e.target.value })}
                        placeholder="Write your detailed query or proposal here..."
                        className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:outline-none focus:border-[#17458F] resize-none"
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
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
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
                          <span>Sending...</span>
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

        {/* FAQs SECTION */}
        <section className="space-y-8 max-w-4xl mx-auto pt-8">
          <div className="space-y-2 text-center">
            <Badge variant="orange" size="md">
              FREQUENT INQUIRIES
            </Badge>
            <h2 className="font-extrabold text-3xl sm:text-4xl text-[#0F172A] uppercase">
              COUNCIL FAQS
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              Common questions about registration, council representation, and club activities.
            </p>
          </div>

          <Accordion items={faqs} />
        </section>

      </div>
    </div>
  );
}
