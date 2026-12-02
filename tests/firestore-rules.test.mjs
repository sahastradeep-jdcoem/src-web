import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
} from "firebase/firestore";

const PROJECT_ID = "src-jdcoem-test";
const RULES_PATH = path.resolve(process.cwd(), "firestore.rules");

let testEnv;

test.before(async () => {
  const rules = fs.readFileSync(RULES_PATH, "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: "127.0.0.1",
      port: 8080,
    },
  });
});

test.after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    // Seed OWNER
    await setDoc(doc(db, "access_control", "owner-uid"), {
      uid: "owner-uid",
      active: true,
      accessLevel: "OWNER",
      permissions: ["all"],
      assignments: [{ role: "OWNER", active: true, permissions: ["all"] }],
      schemaVersion: 2,
    });

    // Seed ADMIN
    await setDoc(doc(db, "access_control", "admin-uid"), {
      uid: "admin-uid",
      active: true,
      accessLevel: "ADMIN",
      permissions: ["events_manage", "users_manage", "certificates_manage", "payments"],
      assignments: [{ role: "ADMIN", active: true, permissions: ["events_manage", "users_manage"] }],
      schemaVersion: 2,
    });

    // Seed CLUB_OWNER (music-club only)
    await setDoc(doc(db, "access_control", "music-owner-uid"), {
      uid: "music-owner-uid",
      active: true,
      accessLevel: "CLUB_OWNER",
      permissions: ["club_manage", "events_manage", "club_registrations", "certificates_manage", "payments"],
      clubIds: ["music-1"],
      clubSlugs: ["music-club"],
      assignments: [{ role: "CLUB_OWNER", active: true, clubSlugs: ["music-club"] }],
      schemaVersion: 2,
    });

    // Seed POSITION_SPECIFIC roles
    await setDoc(doc(db, "access_control", "treasurer-uid"), {
      uid: "treasurer-uid",
      active: true,
      accessLevel: "POSITION_SPECIFIC",
      permissions: ["payments"],
      assignments: [{ role: "TREASURER", active: true, permissions: ["payments"] }],
      schemaVersion: 2,
    });

    await setDoc(doc(db, "access_control", "editor-uid"), {
      uid: "editor-uid",
      active: true,
      accessLevel: "POSITION_SPECIFIC",
      permissions: ["gallery_manage"],
      assignments: [{ role: "CHIEF_EDITOR", active: true, permissions: ["gallery_manage"] }],
      schemaVersion: 2,
    });

    await setDoc(doc(db, "access_control", "protocol-uid"), {
      uid: "protocol-uid",
      active: true,
      accessLevel: "POSITION_SPECIFIC",
      permissions: ["src_operations"],
      assignments: [{ role: "PROTOCOL_OFFICER", active: true, permissions: ["src_operations"] }],
      schemaVersion: 2,
    });

    await setDoc(doc(db, "access_control", "pro-uid"), {
      uid: "pro-uid",
      active: true,
      accessLevel: "POSITION_SPECIFIC",
      permissions: ["users_manage", "inquiries_manage"],
      assignments: [{ role: "PUBLIC_RELATIONS_OFFICER", active: true, permissions: ["users_manage", "inquiries_manage"] }],
      schemaVersion: 2,
    });

    // Seed REVOKED admin
    await setDoc(doc(db, "access_control", "revoked-uid"), {
      uid: "revoked-uid",
      active: false,
      accessLevel: "ADMIN",
      permissions: ["all"],
      assignments: [{ role: "ADMIN", active: false, permissions: ["all"] }],
      schemaVersion: 2,
    });

    // Seed users
    await setDoc(doc(db, "users", "student-1"), {
      uid: "student-1",
      email: "student1@jdcoem.ac.in",
      btId: "BT240001CS",
      role: "STUDENT",
    });
    await setDoc(doc(db, "users", "student-2"), {
      uid: "student-2",
      email: "student2@jdcoem.ac.in",
      btId: "BT240002CS",
      role: "STUDENT",
    });

    // Seed events
    await setDoc(doc(db, "events", "evt-music"), {
      id: "evt-music",
      slug: "evt-music",
      name: "Battle of Bands",
      organizerClubSlug: "music-club",
      eventAccessBtIds: [],
    });
    await setDoc(doc(db, "events", "evt-dance"), {
      id: "evt-dance",
      slug: "evt-dance",
      name: "Groove Fest",
      organizerClubSlug: "dance-club",
      eventAccessBtIds: [],
    });

    // Seed registrations
    await setDoc(doc(db, "registrations", "reg-1"), {
      id: "reg-1",
      email: "student1@jdcoem.ac.in",
      eventId: "evt-music",
      organizerClubSlug: "music-club",
      paymentStatus: "FREE",
    });
    await setDoc(doc(db, "registrations", "reg-2"), {
      id: "reg-2",
      email: "student2@jdcoem.ac.in",
      eventId: "evt-dance",
      organizerClubSlug: "dance-club",
      paymentStatus: "FREE",
    });

    // Seed certificates
    await setDoc(doc(db, "certificates", "cert-dance"), {
      id: "cert-dance",
      email: "student2@jdcoem.ac.in",
      eventId: "evt-dance",
      organizerClubSlug: "dance-club",
      status: "PUBLISHED",
    });

    // Seed contact inquiry
    await setDoc(doc(db, "contact_submissions", "inq-1"), {
      id: "inq-1",
      name: "Visitor",
      email: "visitor@example.com",
      status: "new",
    });

    // Seed legacy admin_access in site_content
    await setDoc(doc(db, "site_content", "admin_access"), {
      payload: [{ email: "secret@jdcoem.ac.in", role: "OWNER" }],
    });
  });
});

test("Student: cannot self-promote, spoof BT ID, write access_control, read all registrations, or read site_content/admin_access", async () => {
  const s1 = testEnv.authenticatedContext("student-1", { email: "student1@jdcoem.ac.in" }).firestore();
  const sNew = testEnv.authenticatedContext("student-new", { email: "new@jdcoem.ac.in" }).firestore();

  // Cannot create profile with OWNER/ADMIN/COUNCIL_ADMIN
  await assertFails(setDoc(doc(sNew, "users", "student-new"), { uid: "student-new", role: "OWNER" }));
  await assertFails(setDoc(doc(sNew, "users", "student-new"), { uid: "student-new", role: "COUNCIL_ADMIN" }));

  // Cannot update existing profile to escalate role or change btId
  await assertFails(updateDoc(doc(s1, "users", "student-1"), { role: "OWNER" }));
  await assertFails(updateDoc(doc(s1, "users", "student-1"), { btId: "BB250020BA" }));

  // Cannot write access_control or admin_audit_logs
  await assertFails(setDoc(doc(s1, "access_control", "student-1"), { active: true, accessLevel: "OWNER" }));
  await assertFails(setDoc(doc(s1, "admin_audit_logs", "log-1"), { action: "FAKE" }));

  // Cannot read legacy site_content/admin_access
  await assertFails(getDoc(doc(s1, "site_content", "admin_access")));

  // Cannot list all registrations; CAN list own registrations
  await assertFails(getDocs(collection(s1, "registrations")));
  await assertSucceeds(getDocs(query(collection(s1, "registrations"), where("email", "==", "student1@jdcoem.ac.in"))));

  // Cannot update another student's registration
  await assertFails(updateDoc(doc(s1, "registrations", "reg-2"), { paymentStatus: "PAID" }));
});

test("Club Owner: strict club isolation on events and certificates, cannot tamper ownership fields", async () => {
  const musicDb = testEnv.authenticatedContext("music-owner-uid", { email: "music@jdcoem.ac.in" }).firestore();

  // Can create/update own club event
  await assertSucceeds(setDoc(doc(musicDb, "events", "evt-music-2"), {
    id: "evt-music-2",
    organizerClubSlug: "music-club",
    name: "Acoustic Night",
  }));
  await assertSucceeds(updateDoc(doc(musicDb, "events", "evt-music"), { name: "Battle of Bands 2026" }));

  // Cannot change organizerClubSlug or eventAccessBtIds
  await assertFails(updateDoc(doc(musicDb, "events", "evt-music"), { organizerClubSlug: "dance-club" }));
  await assertFails(updateDoc(doc(musicDb, "events", "evt-music"), { eventAccessBtIds: ["BT999"] }));

  // Cannot update or delete Dance Club event or certificate
  await assertFails(updateDoc(doc(musicDb, "events", "evt-dance"), { name: "Hacked" }));
  await assertFails(deleteDoc(doc(musicDb, "events", "evt-dance")));
  await assertFails(deleteDoc(doc(musicDb, "certificates", "cert-dance")));
});

test("Position-specific roles: strict capability boundaries", async () => {
  const treasurerDb = testEnv.authenticatedContext("treasurer-uid", { email: "treasurer@jdcoem.ac.in" }).firestore();
  const editorDb = testEnv.authenticatedContext("editor-uid", { email: "editor@jdcoem.ac.in" }).firestore();
  const protocolDb = testEnv.authenticatedContext("protocol-uid", { email: "protocol@jdcoem.ac.in" }).firestore();
  const proDb = testEnv.authenticatedContext("pro-uid", { email: "pro@jdcoem.ac.in" }).firestore();

  await assertSucceeds(setDoc(doc(treasurerDb, "site_content", "payment_config"), { upiId: "src@upi" }));
  await assertFails(setDoc(doc(treasurerDb, "site_content", "gallery_photos"), { payload: [] }));

  await assertSucceeds(setDoc(doc(editorDb, "site_content", "gallery_photos"), { payload: [] }));
  await assertFails(setDoc(doc(editorDb, "site_content", "payment_config"), { upiId: "evil@upi" }));

  await assertSucceeds(setDoc(doc(protocolDb, "site_content", "src_dispatches"), { payload: [] }));
  await assertFails(setDoc(doc(protocolDb, "site_content", "gallery_photos"), { payload: [] }));

  await assertSucceeds(updateDoc(doc(proDb, "contact_submissions", "inq-1"), { status: "resolved" }));
  await assertFails(updateDoc(doc(proDb, "events", "evt-music"), { name: "Hacked" }));
});

test("Revocation & Admin/Owner boundaries: revoked admin loses all access; client cannot write access_control", async () => {
  const revokedDb = testEnv.authenticatedContext("revoked-uid", { email: "revoked@jdcoem.ac.in" }).firestore();
  const ownerDb = testEnv.authenticatedContext("owner-uid", { email: "owner@jdcoem.ac.in" }).firestore();
  const adminDb = testEnv.authenticatedContext("admin-uid", { email: "admin@jdcoem.ac.in" }).firestore();

  // Revoked admin fails on users, events, registrations, certificates
  await assertFails(getDoc(doc(revokedDb, "users", "student-1")));
  await assertFails(updateDoc(doc(revokedDb, "users", "student-1"), { role: "OWNER" }));
  await assertFails(updateDoc(doc(revokedDb, "events", "evt-music"), { name: "Hacked" }));
  await assertFails(deleteDoc(doc(revokedDb, "certificates", "cert-dance")));

  // Even OWNER/ADMIN cannot mutate access_control or admin_audit_logs directly from client
  await assertSucceeds(getDoc(doc(ownerDb, "access_control", "admin-uid")));
  await assertFails(setDoc(doc(ownerDb, "access_control", "student-1"), { active: true }));
  await assertSucceeds(updateDoc(doc(adminDb, "events", "evt-dance"), { name: "Groove Fest 2026" }));
  await assertFails(setDoc(doc(adminDb, "admin_audit_logs", "fake"), { action: "FAKE" }));
});
