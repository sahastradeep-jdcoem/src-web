export interface UserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  name?: string;
  photoURL: string | null;
  role: "STUDENT" | "COUNCIL_ADMIN" | "FACULTY" | "GUEST" | "OWNER";
  userType?: "JDCOEM_STUDENT" | "FACULTY" | "EXTERNAL_STUDENT";
  isCollegeStudent: boolean; // true for JDCOEM students, false for external delegates
  
  // Common fields
  firstName?: string;
  lastName?: string;
  phone?: string;
  profileCompleted?: boolean;

  // JDCOEM Student fields
  btId?: string; // Official BT ID (e.g. BT210036CS)
  department?: string;
  year?: string; // Year of study (e.g. 1st Year, 2nd Year, 3rd Year, 4th Year)
  designationBadge?: string; // e.g. "President", "Mentor", "Head • Coding Club"
  isCouncilOfficer?: boolean;

  // Faculty / Academic Staff fields
  title?: string; // Prof., Dr., Mr., Ms., Mrs.
  facultyDesignation?: string; // Assistant Professor, Associate Professor, Professor, HOD, Dean, etc.
  facultyDepartment?: string;
  facultyApprovalStatus?: "pending" | "approved" | "rejected";
  facultyApprovedAt?: string;
  facultyApprovedBy?: string;
  employeeId?: string;

  // External / Non-JDCOEM Student fields
  collegeName?: string; // e.g. "VNIT Nagpur", "RCOEM", "GHRCE"
  city?: string; // e.g. "Nagpur", "Pune", "Mumbai"
  degree?: string; // e.g. "B.Tech - Bachelor of Technology", "MBA", "BCA", etc.
  customBranch?: string; // e.g. "Computer Science & Design", "B.Sc Physics"

  // Student Voting & Engagement Ledger
  votedPolls?: Record<string, string>;

  // Account Lifecycle & Deletion
  isDeleted?: boolean;
  deletedAt?: string;
  status?: "active" | "deleted" | "pending";

  // Timestamps
  createdAt?: string | any;
  updatedAt?: string | any;
  registeredAt?: string;
  lastActive?: string;

  /** Firestore-authoritative admin scope. Never derive authorization from localStorage. */
  adminAccess?: import("@/types/rbac").AdminAccessAssignment;
  adminAccessManaged?: boolean;
}

export type AuthUser = UserProfile;

export interface AuthContextType {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthReady: boolean;
  isFirebaseAuthenticated: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  adminAccess: import("@/types/rbac").AdminAccessAssignment | null;
  isAuthModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  isProfileModalOpen: boolean;
  openProfileModal: () => void;
  closeProfileModal: () => void;
  pendingUserType: "JDCOEM_STUDENT" | "FACULTY" | "EXTERNAL_STUDENT" | null;
  setPendingUserType: (type: "JDCOEM_STUDENT" | "FACULTY" | "EXTERNAL_STUDENT" | null) => void;
  authError: string | null;
  clearAuthError: () => void;
  loginWithGoogle: (selectedUserType?: "JDCOEM_STUDENT" | "FACULTY" | "EXTERNAL_STUDENT") => Promise<void>;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  registerWithEmail: (email: string, pass: string, name: string) => Promise<void>;
  updateUserProfile: (data: Partial<UserProfile>) => Promise<void>;
  deleteAccount: () => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
}
