export type TicketStatus =
  | "new"
  | "in_progress"
  | "awaiting_student"
  | "resolved"
  | "closed"
  | "archived";

export type TicketPriority = "low" | "normal" | "high" | "urgent";

export type TicketCategory =
  | "payment_pass"
  | "registration"
  | "club"
  | "certificate"
  | "sponsorship"
  | "technical"
  | "feedback"
  | "general";

export interface TicketMessage {
  id: string;
  senderRole: "student" | "admin" | "system";
  senderName: string;
  senderEmail?: string;
  body: string;
  attachments?: string[];
  internalOnly?: boolean;
  createdAt: string;
}

export interface TicketCannedReply {
  id: string;
  label: string;
  category?: TicketCategory;
  suggestedStatus?: TicketStatus;
  body: string;
}

export const TICKET_CANNED_REPLIES: TicketCannedReply[] = [
  {
    id: "utr_verified",
    label: "UTR Verified — Pass Issued",
    category: "payment_pass",
    suggestedStatus: "resolved",
    body: "We have verified your UTR transaction against our bank settlement ledger and confirmed your registration. Your QR Digital Pass is now active in your Student Dashboard under the 'My Passes' tab.",
  },
  {
    id: "utr_not_found",
    label: "UTR Not Found — Request Screenshot",
    category: "payment_pass",
    suggestedStatus: "awaiting_student",
    body: "We could not locate this 12-digit UTR in our received payment logs yet. Please reply to this ticket with a clear screenshot of your UPI transaction receipt showing the UTR, amount, and timestamp so our Treasury team can investigate.",
  },
  {
    id: "btid_correction",
    label: "BT ID / Profile Correction Guide",
    category: "registration",
    suggestedStatus: "awaiting_student",
    body: "To update your name, department, or BT ID, please open your Student Dashboard, click 'Edit Profile', save your updated details, and let us know if any existing pass needs to be refreshed.",
  },
  {
    id: "certificate_guide",
    label: "Certificate Download & Verification",
    category: "certificate",
    suggestedStatus: "resolved",
    body: "Certificates for completed events are published directly to your Student Dashboard under the 'Certificates' tab once attendance is finalized by the organizing club. You can also verify any certificate ID at /verify.",
  },
  {
    id: "forwarded_to_club",
    label: "Forwarded to Organizing Club",
    category: "club",
    suggestedStatus: "in_progress",
    body: "Your query has been routed to the respective Club Owner / Event Coordinator for review. We will update this ticket as soon as they respond.",
  },
];

export function classifyTicketSubject(subject: string): {
  category: TicketCategory;
  priority: TicketPriority;
  assignedRole: string;
} {
  const s = (subject || "").toLowerCase();
  if (s.includes("payment done") || s.includes("utr") || s.includes("pass not received")) {
    return { category: "payment_pass", priority: "high", assignedRole: "TREASURER" };
  }
  if (s.includes("registration") || s.includes("pass")) {
    return { category: "registration", priority: "normal", assignedRole: "EVENT_COORDINATOR" };
  }
  if (s.includes("club") || s.includes("audition")) {
    return { category: "club", priority: "normal", assignedRole: "CLUB_OWNER" };
  }
  if (s.includes("certificate") || s.includes("verification")) {
    return { category: "certificate", priority: "normal", assignedRole: "PROTOCOL_OFFICER" };
  }
  if (s.includes("sponsorship") || s.includes("partnership")) {
    return { category: "sponsorship", priority: "normal", assignedRole: "PUBLIC_RELATIONS_OFFICER" };
  }
  if (s.includes("technical") || s.includes("portal") || s.includes("bug")) {
    return { category: "technical", priority: "high", assignedRole: "OWNER" };
  }
  if (s.includes("feedback") || s.includes("suggestion")) {
    return { category: "feedback", priority: "low", assignedRole: "OWNER" };
  }
  return { category: "general", priority: "normal", assignedRole: "OWNER" };
}

export function generateTicketCode(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `TKT-${num}`;
}

export function getDisplayTicketCode(id?: string, ticketCode?: string): string {
  if (ticketCode && ticketCode.trim()) return ticketCode.trim().toUpperCase();
  if (!id) return "TKT-000000";
  // Deterministic 6-digit code from legacy document ID
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) % 900000;
  }
  const num = 100000 + Math.abs(hash);
  return `TKT-${num}`;
}
