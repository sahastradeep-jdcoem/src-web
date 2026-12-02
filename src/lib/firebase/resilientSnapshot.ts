import { onSnapshot, Query, DocumentReference, QuerySnapshot, DocumentSnapshot, FirestoreError } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./config";

export interface ResilientSnapshotOptions {
  /** If true, waits for Firebase Auth (`auth.currentUser`) before attaching the listener. Defaults to true. */
  requireAuth?: boolean;
  /** Optional error callback invoked when an error occurs (listener will still auto-recover). */
  onError?: (error: FirestoreError) => void;
}

/**
 * Attaches a Firestore `onSnapshot` listener with automatic error recovery:
 * - Waits for Firebase Auth readiness when `requireAuth` is true.
 * - Detaches cleanly when signed out and re-attaches when signed in.
 * - Retries with exponential backoff (2s -> 4s -> 8s -> 16s -> 30s) on transient/permission errors.
 * - Immediately re-attaches on browser `online` or `src_session_recovered` events.
 */
export function subscribeWithRecovery<T = QuerySnapshot>(
  target: Query<any> | DocumentReference<any>,
  onNext: (snapshot: T) => void,
  options: ResilientSnapshotOptions = {}
): () => void {
  const { requireAuth = true, onError } = options;

  let isDisposed = false;
  let activeUnsub: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const attach = () => {
    if (isDisposed || activeUnsub) return;
    if (requireAuth && auth && !auth.currentUser) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }

    try {
      activeUnsub = onSnapshot(
        target as any,
        (snapshot: any) => {
          retryAttempt = 0;
          onNext(snapshot as T);
        },
        (error: FirestoreError) => {
          activeUnsub = null;
          onError?.(error);
          if (!isDisposed && !retryTimer) {
            const delay = Math.min(30000, 2000 * Math.pow(2, retryAttempt));
            retryAttempt = Math.min(retryAttempt + 1, 5);
            retryTimer = setTimeout(() => {
              retryTimer = null;
              attach();
            }, delay);
          }
        }
      );
    } catch (err) {
      activeUnsub = null;
      onError?.(err as FirestoreError);
    }
  };

  attach();

  const authUnsub =
    requireAuth && auth
      ? onAuthStateChanged(auth, (fbUser) => {
          if (isDisposed) return;
          if (fbUser) {
            attach();
          } else if (activeUnsub) {
            activeUnsub();
            activeUnsub = null;
          }
        })
      : () => {};

  const handleRecovery = () => {
    if (!isDisposed) {
      attach();
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleRecovery);
    window.addEventListener("src_session_recovered", handleRecovery);
  }

  return () => {
    isDisposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (activeUnsub) activeUnsub();
    authUnsub();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleRecovery);
      window.removeEventListener("src_session_recovered", handleRecovery);
    }
  };
}
