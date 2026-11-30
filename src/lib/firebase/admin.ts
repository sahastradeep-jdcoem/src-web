import { initializeApp, getApps, cert, applicationDefault, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getAuth, type Auth } from "firebase-admin/auth";

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;
let cachedAuth: Auth | null = null;

function parseServiceAccountKey(raw: string): Record<string, any> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith("{")) {
      return JSON.parse(trimmed);
    }
    const decoded = Buffer.from(trimmed, "base64").toString("utf8");
    if (decoded.trim().startsWith("{")) {
      return JSON.parse(decoded);
    }
  } catch (err) {
    console.error("[FIREBASE_ADMIN] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY:", err);
  }
  return null;
}

export function isAdminSdkConfigured(): boolean {
  return Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
    process.env.FIRESTORE_EMULATOR_HOST?.trim()
  );
}

export function getAdminApp(): App | null {
  if (typeof window !== "undefined") {
    throw new Error("firebase-admin cannot be imported or executed in browser context");
  }
  if (cachedApp) return cachedApp;
  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = existing[0];
    return cachedApp;
  }

  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "src-jdcoem";
  const rawKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

  if (rawKey) {
    const parsed = parseServiceAccountKey(rawKey);
    if (parsed) {
      try {
        cachedApp = initializeApp({
          credential: cert(parsed as any),
          projectId: parsed.project_id || projectId,
        });
        return cachedApp;
      } catch (err) {
        console.error("[FIREBASE_ADMIN] Failed to initializeApp with FIREBASE_SERVICE_ACCOUNT_KEY:", err);
      }
    }
  }

  if (process.env.FIRESTORE_EMULATOR_HOST) {
    cachedApp = initializeApp({ projectId });
    return cachedApp;
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    cachedApp = initializeApp({
      credential: applicationDefault(),
      projectId,
    });
    return cachedApp;
  }

  return null;
}

export function getAdminDb(): Firestore | null {
  if (cachedDb) return cachedDb;
  const app = getAdminApp();
  if (!app) return null;
  cachedDb = getFirestore(app);
  return cachedDb;
}

export function getAdminAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const app = getAdminApp();
  if (!app) return null;
  cachedAuth = getAuth(app);
  return cachedAuth;
}
