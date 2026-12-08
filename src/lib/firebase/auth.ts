import { 
  signInWithPopup, 
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider, 
  signOut as firebaseSignOut,
  onAuthStateChanged,
  onIdTokenChanged,
  User
} from "firebase/auth";
import { auth } from "./config";

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: "select_account",
});

export interface AuthUserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  isCollegeStudent: boolean;
}

/**
 * Detects embedded mobile in-app WebViews (WhatsApp, Instagram, Facebook, LinkedIn, Telegram, etc.)
 * where Google OAuth popups are commonly blocked or fail with auth/network-request-failed.
 */
export function isInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /(Instagram|FBAN|FBAV|WhatsApp|LinkedInApp|Line\/|Snapchat|Twitter|Telegram|MicroMessenger|\bwv\b)/i.test(ua);
}

/**
 * Detects mobile/touch browsers where redirect OAuth is more reliable than popups on flaky networks.
 */
export function isMobileDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") ||
    window.matchMedia?.("(pointer: coarse)")?.matches === true
  );
}

function mapFirebaseAuthError(error: any): string {
  const code = error?.code || "";
  if (code === "auth/network-request-failed") {
    if (isInAppBrowser()) {
      return "In-app browsers (WhatsApp / Instagram) often block Google Sign-In. Please copy this link and open it in Chrome or Safari.";
    }
    return "Network connection dropped during Google Sign-In. Please check your internet/VPN or disable Private DNS/Ad-Blocker, or try Alternate Sign-In below.";
  }
  if (code === "auth/popup-blocked") {
    return "Your browser blocked the Google Sign-In popup. Please allow popups or use Alternate Sign-In below.";
  }
  if (code === "auth/web-storage-unsupported") {
    return "Browser cookies/storage are disabled. Please enable cookies or open in a standard Chrome/Safari tab.";
  }
  if (code === "auth/unauthorized-domain") {
    const hostname = typeof window !== "undefined" ? window.location.hostname : "this domain";
    return `Domain '${hostname}' is not authorized in Firebase Console. Please add '${hostname}' in Firebase Console -> Authentication -> Settings -> Authorized Domains.`;
  }
  return error?.message || "Failed to sign in with Google. Please try again.";
}

/**
 * Trigger full-page Google OAuth redirect (used as fallback when popups fail on mobile/network).
 */
export async function signInWithGoogleRedirect(): Promise<void> {
  if (!auth) {
    throw new Error("Firebase Authentication is not initialized.");
  }
  await signInWithRedirect(auth, googleProvider);
}

/**
 * 1-Click Google Sign-In with real Google Account Selector, transient network retry,
 * and automatic mobile redirect fallback.
 */
export async function signInWithGoogle(): Promise<AuthUserProfile | null> {
  if (!auth) {
    throw new Error("Firebase Authentication is not initialized.");
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("You appear to be offline. Please connect to mobile data or Wi-Fi and try again.");
  }

  const attemptPopup = async () => {
    const result = await signInWithPopup(auth!, googleProvider);
    const user = result.user;
    const email = user.email || "";
    const isCollegeStudent = email.endsWith("@jdcoem.ac.in") || email.endsWith("@jdcoem.in");

    const profile: AuthUserProfile = {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
      isCollegeStudent,
    };
    return profile;
  };

  try {
    return await attemptPopup();
  } catch (error: any) {
    console.error("Google Sign-In Error:", error);

    if (error?.code === "auth/popup-closed-by-user" || error?.code === "auth/cancelled-popup-request") {
      return null;
    }

    // Retry once on transient network/internal errors (common on cellular 4G/5G handshakes)
    if (error?.code === "auth/network-request-failed" || error?.code === "auth/internal-error") {
      await new Promise((r) => setTimeout(r, 600));
      try {
        return await attemptPopup();
      } catch (retryErr: any) {
        if (retryErr?.code === "auth/popup-closed-by-user" || retryErr?.code === "auth/cancelled-popup-request") {
          return null;
        }
        error = retryErr;
      }
    }

    // Fallback to redirect on mobile when popup is blocked or drops network (outside embedded WebViews)
    if (
      (error?.code === "auth/popup-blocked" ||
        (isMobileDevice() && !isInAppBrowser() && error?.code === "auth/network-request-failed"))
    ) {
      try {
        await signInWithRedirect(auth, googleProvider);
        return null;
      } catch (redirectErr: any) {
        throw new Error(mapFirebaseAuthError(redirectErr));
      }
    }

    throw new Error(mapFirebaseAuthError(error));
  }
}

/**
 * Sign out user
 */
export async function signOut(): Promise<void> {
  try {
    if (auth) {
      await firebaseSignOut(auth);
    }
  } catch (error) {
    console.warn("Firebase sign-out notice", error);
  }
  localStorage.removeItem("src_auth_user");
}

/**
 * Subscribe to auth state changes directly from Firebase
 */
export function subscribeToAuth(callback: (user: AuthUserProfile | null) => void) {
  if (!auth) {
    callback(null);
    return () => {};
  }

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      const email = user.email || "";
      const profile: AuthUserProfile = {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoURL: user.photoURL,
        isCollegeStudent: email.endsWith("@jdcoem.ac.in") || email.endsWith("@jdcoem.in"),
      };
      callback(profile);
    } else {
      callback(null);
    }
  });
}

/**
 * Resolve any pending Google redirect sign-in result (when popup was blocked).
 */
export async function resolveGoogleRedirectResult(): Promise<AuthUserProfile | null> {
  if (!auth) return null;
  try {
    const result = await getRedirectResult(auth);
    if (!result?.user) return null;
    const user = result.user;
    const email = user.email || "";
    return {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
      isCollegeStudent: email.endsWith("@jdcoem.ac.in") || email.endsWith("@jdcoem.in"),
    };
  } catch (error) {
    console.warn("Google redirect sign-in notice:", error);
    return null;
  }
}

/**
 * Subscribe to Firebase ID token changes (sign-in, sign-out, token refresh).
 */
export function subscribeToIdToken(callback: (user: User | null) => void): () => void {
  if (!auth) {
    return () => {};
  }
  return onIdTokenChanged(auth, callback);
}

/**
 * Force or gently refresh the current Firebase ID token so Firestore & API calls
 * recover cleanly after browser sleep, idle tabs, or temporary network drops.
 */
export async function refreshCurrentUserToken(forceRefresh = false): Promise<boolean> {
  if (!auth?.currentUser) return false;
  try {
    await auth.currentUser.getIdToken(forceRefresh);
    return true;
  } catch (err) {
    if (!forceRefresh) {
      try {
        await auth.currentUser.getIdToken(true);
        return true;
      } catch (forceErr) {
        console.warn("Firebase token refresh failed:", forceErr);
        return false;
      }
    }
    console.warn("Firebase forced token refresh failed:", err);
    return false;
  }
}

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth?.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch (err) {
    console.warn("Failed to get current Firebase ID token:", err);
    return null;
  }
}
