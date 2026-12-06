export type EventCategory = 
  | "Cultural"
  | "Technical"
  | "Sports"
  | "Competitions"
  | "Workshops"
  | "Fest";

export type EventStatus = "Registration Open" | "Registration Closed" | "Upcoming" | "Coming Soon" | "Dates Coming Soon (Open)" | "Completed" | "Cancelled" | "draft";

export type TargetAudience = "jdcoem_only" | "inter_college";

export interface EventScheduleItem {
  time: string;
  title: string;
  description: string;
  venue: string;
}

export interface EventPrize {
  position: "Winner" | "Runner Up" | "Second Runner Up" | string;
  amount: string;
  perks: string[];
  tierType?: "podium" | "title" | "special";
  customLabel?: string;
}

export type SrcFormFieldType = 
  | "short_text" 
  | "long_text" 
  | "multiple_choice" 
  | "checkboxes" 
  | "dropdown" 
  | "linear_scale"
  | "note"
  | "section"
  | "whatsapp_link";

export type SrcFormQuestionType = SrcFormFieldType;
export type CustomQuestionType = SrcFormFieldType;

export interface SrcFormField {
  id: string;
  type: SrcFormFieldType;
  question: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  options?: string[]; // For multiple_choice, checkboxes, dropdown
  noteContent?: string; // For "note" / important announcement banners
  sectionId?: string; // Which section this question belongs to
  goToSection?: Record<string, string>; // Option-level routing: optionValue -> targetSectionId | "next" | "submit"
  afterSection?: "next" | "submit" | string; // For section headers: where to go after this section (default: "next")
  // Linear Scale config (type === "linear_scale")
  scaleMin?: number;      // 0 or 1 (default: 1)
  scaleMax?: number;      // 2 to 10 (default: 5)
  scaleMinLabel?: string; // Optional label for min value (e.g. "Can do better")
  scaleMaxLabel?: string; // Optional label for max value (e.g. "Excellent")
  // WhatsApp Group Link inline element (type === "whatsapp_link")
  waGroupUrl?: string;   // e.g. https://chat.whatsapp.com/inviteCode
  waGroupName?: string;  // Display name shown on the join card
}

export interface SrcFormSection {
  id: string;
  title: string;
  description?: string;
  afterSection?: "next" | "submit" | string;
}

// Aliases for SRC Forms codebase compatibility and Firestore data serialization
export type SrcFormQuestion = SrcFormField;
export type CustomQuestion = SrcFormField;

export interface EventCoordinatorContact {
  id?: string;
  name?: string;
  role?: string;
  phone?: string;
}

export interface EventItem {
  id: string;
  slug: string;
  name: string;
  tagline?: string;
  category: EventCategory;
  date: string;
  rawDate?: string; // ISO format (YYYY-MM-DD) for start date
  endDate?: string; // Formatted end date string
  rawEndDate?: string; // ISO format (YYYY-MM-DD) for end date
  isMultiDay?: boolean; // True when event spans multiple days
  time: string;
  venue: string;
  organizer: string;
  organizerClubSlug?: string;
  collaboratingClubs?: {
    id?: string;
    name: string;
    slug: string;
  }[];
  coOrganizers?: string[]; // Quick list of collaborating entity names
  status: EventStatus;
  isLive?: boolean;
  isFeatured?: boolean;
  poster: string; // Base / fallback poster
  posterImage?: string; // Vertical portrait poster (3:4 or 4:5) for official notices & sidebar
  cardImage?: string; // Landscape card thumbnail (16:9) for event listings & dashboard
  headerImage?: string; // Ultra-wide cinematic banner (21:9) for event page backdrop
  description: string;
  about: string;
  whatToExpect: string[];
  rules: string[];
  hasSchedule?: boolean;
  hasPrizes?: boolean;
  schedule: EventScheduleItem[];
  prizes: EventPrize[];
  teamType: "Individual" | "Team" | "Both";
  maxTeamSize?: number;
  minTeamSize?: number;
  eligibleDepartments?: string[]; // Specific academic departments permitted to register (empty or undefined = all allowed)
  eligibleYears?: string[]; // Specific study years permitted to register (empty or undefined = all allowed)
  noRegistrationRequired?: boolean; // True if event does not require portal registration (open walk-in / informational)
  maxRegistrations?: number; // Optional response cap; auto-shifts event status to Registration Closed once reached
  registrationStartDate?: string;
  registrationDeadline?: string;
  registrationCloseTime?: string; // Optional 24h HH:mm close time on the registrationDeadline date
  entryFee?: string;
  isPaid?: boolean;
  feeAmount?: number; // Base fee per person in INR
  teamFeeAmount?: number; // Optional flat fee for entire team in INR
  feePricingModel?: "per_person" | "per_team";
  coordinatorContact?: EventCoordinatorContact;
  coordinatorContacts?: EventCoordinatorContact[];
  customQuestions?: SrcFormField[]; // SRC Forms fields
  whatsappGroupUrl?: string; // Optional WhatsApp community / group join link shown after registration
  whatsappGroupName?: string; // Optional friendly group name
  isParentFest?: boolean;
  parentEventId?: string;
  parentEventSlug?: string;
  parentEventName?: string;
  subEventBadge?: string;
  targetAudience?: TargetAudience; // "jdcoem_only" | "inter_college"
  isInterCollege?: boolean;
  isCancelled?: boolean;
  cancelledAt?: string;
  cancellationNotice?: string;
  tenureId?: string;
  tenureLabel?: string;
  gateCheckInBtIds?: string[]; // Student BT IDs granted temporary pass check-in access (ends 1 day post completion)
  eventAccessBtIds?: string[]; // Student BT IDs granted Event Coordinator console access (event details, registrations, payments)
}

export interface ClubLeader {
  id?: string;
  name: string;
  role: string;
  roleType?: "lead" | "coLead";
  department: string;
  year: string;
  avatar: string;
  btId?: string;
  bio?: string;
  email?: string;
  linkedin?: string;
  clubId?: string;
  clubSlug?: string;
  clubName?: string;
  clubIds?: string[];
  clubSlugs?: string[];
  clubNames?: string[];
}

export interface ClubMember {
  id?: string;
  btId: string;
  name?: string;
  department?: string;
  year?: string;
  addedAt?: string;
}

export interface ClubItem {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  category: string;
  description: string;
  mission: string;
  iconName: string;
  memberCount: number;
  established: string;
  heroImage: string; // Base / fallback hero
  headerImage?: string; // Ultra-wide cinematic banner (21:9) for club detail page header
  cardImage?: string; // Landscape card thumbnail (16:9) for club directory grid
  logoImage?: string; // Square (1:1) club emblem / insignia logo
  lead?: ClubLeader;
  coLead?: ClubLeader;
  coLeads?: ClubLeader[];
  leaders?: ClubLeader[];
  members?: ClubMember[];
  upcomingEvents?: string[];
  pastHighlights: string[];
  galleryImages: string[];
  isLive?: boolean;
  isCommittee?: boolean; // True for non-chartered council committees (e.g. Hosting Committee)
  status?: "active" | "draft" | string;
  order?: number;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  designation?: string;
  level?: string;
  category?: string;
  department: string;
  year?: string;
  avatar: string;
  bio?: string;
  linkedin?: string;
  email?: string;
  order?: number;
  badgeNumber?: string;
  btId?: string; // College BT ID for designation badge linkage
  clubSlug?: string; // Optional slug to navigate to club profile
  clubSlugs?: string[]; // Multiple clubs if 1 person leads 2/3 clubs
  clubNames?: string[]; // Names of multiple clubs
  clubId?: string;
  clubIds?: string[];
  clubs?: { id: string; name: string; slug: string }[];
  isLive?: boolean;
}

export interface InstitutionalPillar {
  id: string;
  name: string;
  designation: string;
  department: string;
  avatar: string;
  quote?: string;
  email?: string;
  linkedin?: string;
  order: number;
}

export interface RegistrationRecord {
  id: string;
  registrationId: string;
  eventSlug: string;
  eventName: string;
  participantName: string;
  email: string;
  phone: string;
  department: string;
  year: string;
  teamType: "Individual" | "Team";
  teamName?: string;
  teamMembers?: string[];
  registeredAt: string;
  createdAt?: string | Date | { seconds: number; nanoseconds?: number };
  paidAt?: string;
  status: "CONFIRMED" | "PENDING" | "COMPLETED" | "CHECKED_IN" | "CANCELLED";
  paymentStatus?: "FREE" | "PAID" | "PENDING" | "FAILED" | "REFUNDED";
  paymentId?: string;
  orderId?: string;
  amountPaid?: number;
  ticketCode: string;
  qrPayload: string;
  btId?: string;
  collegeName?: string;
  city?: string;
  customBranch?: string;
  userType?: string;
  isCollegeStudent?: boolean;
  parentEventName?: string;
  parentEventId?: string;
  subEventBadge?: string;
  customAnswers?: Record<string, string | number | boolean | string[] | { question?: string; answer?: any; type?: string; options?: string[] } | any>;
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  refundId?: string;
  refundStatus?: "INITIATED" | "PROCESSED" | "FAILED";
  refundAmount?: number;
  refundedAt?: string;
  refundArn?: string;
  refundNote?: string;
  refundInitiatedBy?: string;
  refundMode?: string;
  eventId?: string;
  tenureId?: string;
  verifiedBy?: string;
  verifiedAt?: string;
}

export interface GalleryPhoto {
  id: string;
  title: string;
  category: string;
  imageUrl: string;
  date: string;
  caption: string;
  aspectRatio?: "landscape" | "portrait" | "square";
}
