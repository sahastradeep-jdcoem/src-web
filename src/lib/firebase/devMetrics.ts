/**
 * Development-only Firestore operation tracker.
 * Disabled in production (`NODE_ENV !== "development"`), logs zero PII,
 * and never triggers any Firebase operations.
 */

export type FirestoreOpType = "read" | "write" | "delete" | "listener_attach" | "listener_emit";

interface DevMetricsState {
  reads: number;
  writes: number;
  deletes: number;
  listenersAttached: number;
  listenerEmits: number;
  bySource: Record<string, { reads: number; writes: number; listeners: number }>;
}

const isDev = process.env.NODE_ENV === "development";

const state: DevMetricsState = {
  reads: 0,
  writes: 0,
  deletes: 0,
  listenersAttached: 0,
  listenerEmits: 0,
  bySource: {},
};

export function trackFirestoreOp(
  type: FirestoreOpType,
  source: string,
  count = 1
): void {
  if (!isDev) return;
  const key = source || "unknown";
  if (!state.bySource[key]) {
    state.bySource[key] = { reads: 0, writes: 0, listeners: 0 };
  }
  if (type === "read") {
    state.reads += count;
    state.bySource[key].reads += count;
  } else if (type === "write") {
    state.writes += count;
    state.bySource[key].writes += count;
  } else if (type === "delete") {
    state.deletes += count;
  } else if (type === "listener_attach") {
    state.listenersAttached += count;
    state.bySource[key].listeners += count;
  } else if (type === "listener_emit") {
    state.listenerEmits += count;
    state.bySource[key].reads += count;
  }

  if (typeof window !== "undefined") {
    (window as any).__SRC_FIREBASE_METRICS__ = state;
  }
}

export function getDevFirestoreMetrics(): DevMetricsState | null {
  if (!isDev) return null;
  return state;
}
