import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());

describe("Auth Session & Sync Reliability Invariants", () => {
  it("AuthContext clears cached user and localStorage when Firebase Auth emits null (no ghost session)", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/context/AuthContext.tsx"), "utf8");
    // Must never grant admin/owner from localStorage before Firebase Auth confirms
    assert.match(src, /parsed\.role\s*=\s*parsed\.role\s*===\s*"FACULTY"\s*\?\s*"FACULTY"\s*:\s*"STUDENT"/);
    assert.match(src, /parsed\.adminAccess\s*=\s*undefined/);

    // Must explicitly clear user and src_auth_user when fbUser is null
    assert.match(src, /setIsFirebaseAuthenticated\(false\);\s*setUser\(null\);/);
    assert.match(src, /localStorage\.removeItem\("src_auth_user"\)/);

    // Must expose isAuthReady, isFirebaseAuthenticated, and refreshSession
    assert.match(src, /isAuthReady/);
    assert.match(src, /isFirebaseAuthenticated/);
    assert.match(src, /refreshSession/);

    // Must gate isAdmin and isOwner on isFirebaseAuthenticated
    assert.match(src, /isAdmin:\s*isFirebaseAuthenticated\s*&&/);
    assert.match(src, /isOwner:\s*isFirebaseAuthenticated\s*&&/);
  });

  it("Firestore multiplexers clear dead unsubscribers on error and register global recovery hooks", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/firebase/firestore.ts"), "utf8");

    // usersMux and registrationsMux must clear unsubscriber on error
    assert.match(src, /usersMux\.unsubscriber\s*=\s*null/);
    assert.match(src, /registrationsMux\.unsubscriber\s*=\s*null/);
    assert.match(src, /currentMux\.unsubFirestore\s*=\s*null/);

    // Must wait for auth.currentUser before attaching authenticated collection listeners
    assert.match(src, /if\s*\(auth\s*&&\s*!auth\.currentUser\)\s*return;/);

    // Must have global recovery hooks for online, src_session_recovered, and onAuthStateChanged
    assert.match(src, /window\.addEventListener\("online",\s*recoverAllMultiplexers\)/);
    assert.match(src, /window\.addEventListener\("src_session_recovered",\s*recoverAllMultiplexers\)/);
    assert.match(src, /resetAuthenticatedMultiplexers\(\)/);
  });

  it("Certificates and Listings subscriptions implement error recovery and auth-aware attachment", () => {
    const certsSrc = fs.readFileSync(path.join(ROOT, "src/lib/certificatesStore.ts"), "utf8");
    const listingsSrc = fs.readFileSync(path.join(ROOT, "src/lib/listingsStore.ts"), "utf8");

    assert.match(certsSrc, /window\.addEventListener\("src_session_recovered",\s*handleRecovery\)/);
    assert.match(certsSrc, /scheduleRetry\(\)/);
    assert.match(listingsSrc, /window\.addEventListener\("src_session_recovered",\s*handleRecovery\)/);
    assert.match(listingsSrc, /unsubRegistrations\s*=\s*null/);
  });

  it("Admin pages gate Firestore listeners on isAuthReady and isFirebaseAuthenticated", () => {
    const pages = [
      "src/app/admin/page.tsx",
      "src/app/admin/registrations/page.tsx",
      "src/app/admin/certificates/page.tsx",
      "src/app/admin/inquiries/page.tsx",
    ];
    for (const rel of pages) {
      const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
      assert.match(
        content,
        /(!isAuthReady\s*\|\|\s*!isFirebaseAuthenticated\s*\|\|\s*!user\?\.uid|isAuthReady\s*&&\s*isFirebaseAuthenticated\s*&&\s*user\?\.uid)/,
        `${rel} must gate Firestore subscriptions on isAuthReady, isFirebaseAuthenticated, and user?.uid`
      );
    }
  });

  it("resilientSnapshot.ts exports subscribeWithRecovery with auth and network recovery", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/firebase/resilientSnapshot.ts"), "utf8");
    assert.match(src, /export function subscribeWithRecovery/);
    assert.match(src, /onAuthStateChanged/);
    assert.match(src, /src_session_recovered/);
    assert.match(src, /Math\.min\(30000,\s*2000\s*\*\s*Math\.pow\(2,\s*retryAttempt\)\)/);
  });
});
