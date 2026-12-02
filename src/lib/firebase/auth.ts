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
 * 1-Click Google Sign-In with real Google Account Selector
 */
export async function signInWithGoogle(): Promise<AuthUserProfile | null> {
  if (!auth) {
    throw new Error("Firebase Authentication is not initialized.");
  }

  try {
    const result = await signInWithPopup(auth, googleProvider);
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

    // Full profile assembly and non-stripping local storage caching is handled centrally by AuthContext
    return profile;
  } catch (error: any) {
    console.error("Google Sign-In Error:", error);

    if (error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request") {
      // User closed the popup intentionally
      return null;
    }

    if (error.code === "auth/unauthorized-domain") {
      const hostname = typeof window !== "undefined" ? window.location.hostname : "this domain";
      throw new Error(
        `Domain '${hostname}' is not authorized in Firebase Console. Please add '${hostname}' in Firebase Console -> Authentication -> Settings -> Authorized Domains.`
      );
    }

    if (error.code === "auth/popup-blocked") {
      // If popup was blocked by browser, try redirect method
      try {
        await signInWithRedirect(auth, googleProvider);
        return null;
      } catch (redirectErr: any) {
        throw new Error("Google Sign-In popup was blocked by your browser. Please allow popups for this site.");
      }
    }

    throw new Error(error.message || "Failed to sign in with Google. Please try again.");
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
