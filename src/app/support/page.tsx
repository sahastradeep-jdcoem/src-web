"use client";

import React, { useState, useEffect, useMemo } from "react";
import { submitContactFormToFirestore, cleanUndefined } from "@/lib/firebase/firestore";
import { fetchPublicCatalog } from "@/lib/publicCatalog";
import { getStoredEvents, getEventEffectiveStatus } from "@/lib/eventsStore";
import { getCurrentTenure } from "@/lib/tenureStore";
import type { EventItem } from "@/types";
import { useAuth } from "@/context/AuthContext";
import {
  MobileSupportView,
  type SupportTopicOption,
} from "@/components/support/MobileSupportView";
import { DesktopSupportView } from "@/components/support/DesktopSupportView";

const PAYMENT_PASS_ISSUE_SUBJECT = "Payment Done, Pass Not Received";

const TOPIC_OPTIONS: readonly SupportTopicOption[] = [
  { value: PAYMENT_PASS_ISSUE_SUBJECT, shortLabel: "Payment / Pass Issue", isPriority: true },
  { value: "Event Registration & Pass Query", shortLabel: "Event Pass" },
  { value: "Club Membership & Auditions", shortLabel: "Clubs & Auditions" },
  { value: "Certificate & Verification Query", shortLabel: "Certificates" },
  { value: "Technical / Portal Support", shortLabel: "Tech Support" },
  { value: "Sponsorship & Partnership Proposal", shortLabel: "Sponsorship" },
  { value: "Feedback & Suggestions", shortLabel: "Feedback" },
  { value: "General Inquiry", shortLabel: "General" },
  { value: "Other", shortLabel: "Other" },
] as const;

const FAQS = [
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
      "Yes. Flagship events and competitions invite active collegiate delegations across Maharashtra and Central India.",
  },
];

export default function SupportPage() {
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
          label: parent ? `${parent.name} - ${e.name}` : e.name,
        };
      });
  }, [eventsList]);

  useEffect(() => {
    if (user) {
      setFormState((prev) => ({
        ...prev,
        name:
          prev.name ||
          user.displayName ||
          `${user.firstName || ""} ${user.lastName || ""}`.trim(),
        email: prev.email || user.email || "",
        department: prev.department || user.department || "Computer Science & Engineering",
      }));
    }
  }, [user]);

  const handleSelectTopic = (val: string) => {
    setFormState((prev) => ({ ...prev, subject: val }));
    setSubmitError(null);
    if (val !== "Other") {
      setCustomSubject("");
    }
    if (val !== PAYMENT_PASS_ISSUE_SUBJECT) {
      setSelectedEventId("");
      setUtrNumber("");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitError(null);

    if (!formState.subject.trim()) {
      setSubmitError("Please select a topic for your support ticket.");
      setIsSubmitting(false);
      return;
    }

    const resolvedSubject =
      formState.subject === "Other" ? customSubject.trim() : formState.subject.trim();
    const selectedEvent = activeEvents.find((evt) => evt.id === selectedEventId);
    const trimmedUtr = utrNumber.trim();
    const resolvedMessage = isPaymentPassIssue
      ? `Event: ${selectedEvent?.label || selectedEventId}\nUTR Number: ${trimmedUtr}`
      : formState.message.trim();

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
          tenureId: getCurrentTenure()?.id || "2026-2027",
          subject: resolvedSubject,
          message: resolvedMessage,
          utrNumber: isPaymentPassIssue ? trimmedUtr : "",
          eventId: isPaymentPassIssue ? selectedEventId : "",
          eventName: isPaymentPassIssue ? (selectedEvent?.label || selectedEventId) : "",
          organizerClubSlug: isPaymentPassIssue
            ? selectedEventObj?.organizerClubSlug || ""
            : "",
          attachments,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 400 || res.status === 429) {
          setSubmitError(data?.error || "Could not submit your support ticket.");
          setIsSubmitting(false);
          return;
        }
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
      setFormState((prev) => ({
        ...prev,
        subject: "",
        message: "",
      }));
    } catch (err) {
      console.error("Support ticket submission failed:", err);
      setSubmitError(
        "Failed to submit your ticket. Please try again or email us directly at srcjdcoem@gmail.com."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetSubmitted = () => {
    setSubmitted(false);
    setSubmittedTicketCode(null);
  };

  const sharedProps = {
    user,
    topicOptions: TOPIC_OPTIONS,
    activeEvents,
    isLoadingEvents,
    faqs: FAQS,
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
    onResetSubmitted: handleResetSubmitted,
    onSubmit: handleSubmit,
    onSelectTopic: handleSelectTopic,
  };

  return (
    <div className="overflow-x-clip">
      <MobileSupportView {...sharedProps} />
      <DesktopSupportView {...sharedProps} />
    </div>
  );
}
