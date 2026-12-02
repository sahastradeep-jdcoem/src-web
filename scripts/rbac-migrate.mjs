#!/usr/bin/env node
/**
 * Staged RBAC Migration Utility (/admins + /admin_access -> /access_control/{uid})
 *
 * Usage:
 *   node scripts/rbac-migrate.mjs --stage=inventory
 *   node scripts/rbac-migrate.mjs --stage=backup
 *   node scripts/rbac-migrate.mjs --stage=migrate --dry-run
 *   node scripts/rbac-migrate.mjs --stage=migrate --apply
 *   node scripts/rbac-migrate.mjs --stage=validate
 *
 * Requires FIREBASE_SERVICE_ACCOUNT_KEY or GOOGLE_APPLICATION_CREDENTIALS in env.
 * NEVER deletes legacy collections (/admins, /admin_access, /site_content/admin_access).
 */

import fs from "node:fs";
import path from "node:path";
import { initializeApp, cert, applicationDefault, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

const args = new Set(process.argv.slice(2));
const stageArg = [...args].find((a) => a.startsWith("--stage="))?.split("=")[1] || "inventory";
const isApply = args.has("--apply");
const isDryRun = !isApply;

const ROLE_CAPS = {
  OWNER: ["all"],
  ADMIN: [
    "payments",
    "src_operations",
    "gallery_manage",
    "users_manage",
    "club_manage",
    "events_manage",
    "engagement_manage",
    "club_registrations",
    "certificates_manage",
    "inquiries_manage",
  ],
  TREASURER: ["payments"],
  PROTOCOL_OFFICER: ["src_operations"],
  CHIEF_EDITOR: ["gallery_manage"],
  PUBLIC_RELATIONS_OFFICER: ["users_manage", "inquiries_manage"],
  CLUB_OWNER: [
    "club_manage",
    "events_manage",
    "engagement_manage",
    "club_registrations",
    "certificates_manage",
    "payments",
  ],
  EVENT_COORDINATOR: ["events_manage", "club_registrations", "payments"],
};

function initAdmin() {
  if (getApps().length > 0) return getApps()[0];
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "src-jdcoem";
  const rawKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (rawKey) {
    const parsed = rawKey.trim().startsWith("{")
      ? JSON.parse(rawKey)
      : JSON.parse(Buffer.from(rawKey, "base64").toString("utf8"));
    return initializeApp({ credential: cert(parsed), projectId: parsed.project_id || projectId });
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return initializeApp({ credential: applicationDefault(), projectId });
  }
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    return initializeApp({ projectId });
  }
  throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_KEY, GOOGLE_APPLICATION_CREDENTIALS, or FIRESTORE_EMULATOR_HOST");
}

function mapLegacyRole(role) {
  if (!role) return "ADMIN";
  const upper = String(role).trim().toUpperCase();
  if (upper === "COUNCIL_ADMIN" || upper === "SUPER_ADMIN") return "ADMIN";
  if (upper in ROLE_CAPS) return upper;
  return "ADMIN";
}

function deriveAccessLevel(assignments) {
  const active = assignments.filter((a) => a.active);
  if (active.some((a) => a.role === "OWNER")) return "OWNER";
  if (active.some((a) => a.role === "ADMIN")) return "ADMIN";
  if (active.some((a) => a.role === "CLUB_OWNER")) return "CLUB_OWNER";
  return "POSITION_SPECIFIC";
}

async function resolveUid(db, auth, usersDocs, candidate) {
  const { uid, email, btId } = candidate;
  const cleanEmail = (email || "").toLowerCase().trim();
  const cleanBt = (btId || "").toUpperCase().trim();

  const activeUsers = usersDocs.filter((d) => {
    const u = d.data() || {};
    return !u.isDeleted && u.status !== "deleted";
  });

  if (uid && !uid.includes("@") && uid.length >= 20) {
    try {
      const u = await auth.getUser(uid);
      return { uid: u.uid, email: (u.email || cleanEmail).toLowerCase(), via: "auth-uid" };
    } catch {}
    const userDoc = usersDocs.find((d) => d.id === uid);
    if (userDoc) {
      const u = userDoc.data() || {};
      return { uid: userDoc.id, email: (u.email || cleanEmail).toLowerCase(), via: "users-uid" };
    }
  }
  if (cleanEmail) {
    try {
      const u = await auth.getUserByEmail(cleanEmail);
      return { uid: u.uid, email: (u.email || cleanEmail).toLowerCase(), via: "auth-email" };
    } catch {}
    const emailMatches = activeUsers.filter((d) => (d.data()?.email || "").toLowerCase().trim() === cleanEmail);
    if (emailMatches.length === 1) {
      const d = emailMatches[0];
      return { uid: d.id, email: cleanEmail, via: "users-email" };
    }
    if (emailMatches.length > 1) {
      return { error: `Duplicate active users share email ${cleanEmail}` };
    }
  }
  if (cleanBt) {
    const btMatches = activeUsers.filter((d) => (d.data()?.btId || "").toUpperCase().trim() === cleanBt);
    if (btMatches.length === 1) {
      const d = btMatches[0];
      return { uid: d.id, email: (d.data()?.email || cleanEmail).toLowerCase(), via: "users-btId" };
    }
    if (btMatches.length > 1) {
      return { error: `Duplicate active users share btId ${cleanBt}` };
    }
  }
  return { error: `Unresolved identity (uid=${uid || ""}, email=${cleanEmail}, btId=${cleanBt})` };
}

async function main() {
  initAdmin();
  const db = getFirestore();
  const auth = getAuth();

  const [adminsSnap, accessSnap, usersSnap, siteBackupSnap] = await Promise.all([
    db.collection("admins").get(),
    db.collection("admin_access").get(),
    db.collection("users").get(),
    db.collection("site_content").doc("admin_access").get(),
  ]);

  const reportDir = path.join(process.cwd(), "backups", "rbac-migration");
  fs.mkdirSync(reportDir, { recursive: true });

  if (stageArg === "backup") {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = {
      exportedAt: new Date().toISOString(),
      admins: adminsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      admin_access: accessSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      site_content_admin_access: siteBackupSnap.exists ? siteBackupSnap.data() : null,
      privileged_users: usersSnap.docs
        .filter((d) => ["OWNER", "COUNCIL_ADMIN", "ADMIN"].includes(d.data()?.role))
        .map((d) => ({ id: d.id, ...d.data() })),
    };
    const outPath = path.join(reportDir, `backup-${stamp}.json`);
    fs.writeFileSync(outPath, JSON.stringify(backup, null, 2));
    console.log(`Backup written to ${outPath}`);
    return;
  }

  const consolidated = new Map();
  const exceptions = [];

  const mergeEntry = (resolvedUid, entry) => {
    const current = consolidated.get(resolvedUid) || {
      uid: resolvedUid,
      email: entry.email || "",
      name: entry.name || "",
      btId: entry.btId || "",
      assignments: [],
      sources: [],
    };
    current.email = current.email || entry.email || "";
    current.name = current.name || entry.name || "";
    current.btId = current.btId || entry.btId || "";
    current.sources.push(entry.source);

    const mappedRole = mapLegacyRole(entry.role);
    const existingIdx = current.assignments.findIndex((a) => a.role === mappedRole);
    const isActive = entry.active !== false;
    const nextAssignment = {
      role: mappedRole,
      active: isActive,
      permissions: ROLE_CAPS[mappedRole] || [],
      ...(entry.clubs?.length ? { clubs: entry.clubs } : {}),
      ...(entry.clubIds?.length ? { clubIds: entry.clubIds } : {}),
      ...(entry.clubSlugs?.length ? { clubSlugs: entry.clubSlugs } : {}),
      ...(entry.clubNames?.length ? { clubNames: entry.clubNames } : {}),
      grantedBy: entry.grantedBy || "migration",
      grantedAt: entry.grantedAt || new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      // Preserve active=true if either source is active; merge clubs
      const prev = current.assignments[existingIdx];
      current.assignments[existingIdx] = {
        ...prev,
        ...nextAssignment,
        active: prev.active || nextAssignment.active,
      };
    } else {
      current.assignments.push(nextAssignment);
    }
    consolidated.set(resolvedUid, current);
  };

  for (const d of accessSnap.docs) {
    const data = d.data();
    const res = await resolveUid(db, auth, usersSnap.docs, { uid: data.uid || d.id, email: data.email, btId: data.btId });
    if (res.error) {
      exceptions.push({ collection: "admin_access", docId: d.id, reason: res.error, data });
      continue;
    }
    mergeEntry(res.uid, { ...data, email: res.email || data.email, source: `admin_access/${d.id}` });
  }

  for (const d of adminsSnap.docs) {
    const data = d.data();
    const res = await resolveUid(db, auth, usersSnap.docs, { uid: data.uid, email: data.email || d.id });
    if (res.error) {
      exceptions.push({ collection: "admins", docId: d.id, reason: res.error, data });
      continue;
    }
    mergeEntry(res.uid, { ...data, email: res.email || d.id, source: `admins/${d.id}` });
  }

  if (stageArg === "inventory") {
    const report = {
      generatedAt: new Date().toISOString(),
      counts: {
        admins: adminsSnap.size,
        admin_access: accessSnap.size,
        resolvedUsers: consolidated.size,
        exceptions: exceptions.length,
      },
      resolvedUsers: Array.from(consolidated.values()),
      exceptions,
    };
    const outPath = path.join(reportDir, "inventory-report.json");
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(`Inventory report written to ${outPath} (resolved=${consolidated.size}, exceptions=${exceptions.length})`);
    return;
  }

  if (stageArg === "migrate") {
    const now = new Date().toISOString();
    let written = 0;
    for (const [uid, entry] of consolidated.entries()) {
      const anyActive = entry.assignments.some((a) => a.active === true);
      const accessLevel = deriveAccessLevel(entry.assignments);
      const perms = new Set();
      const clubIds = new Set();
      const clubSlugs = new Set();
      const clubNames = new Set();
      for (const a of entry.assignments) {
        if (!a.active) continue;
        a.permissions.forEach((p) => perms.add(p));
        a.clubIds?.forEach((i) => clubIds.add(i));
        a.clubSlugs?.forEach((s) => clubSlugs.add(s));
        a.clubNames?.forEach((n) => clubNames.add(n));
      }
      const docPayload = {
        uid,
        active: anyActive,
        accessLevel,
        assignments: entry.assignments,
        permissions: Array.from(perms),
        clubIds: Array.from(clubIds),
        clubSlugs: Array.from(clubSlugs),
        clubNames: Array.from(clubNames),
        email: entry.email,
        name: entry.name,
        btId: entry.btId,
        createdAt: now,
        updatedAt: now,
        updatedBy: "migration-script",
        schemaVersion: 2,
      };
      if (!isDryRun) {
        await db.collection("access_control").doc(uid).set(docPayload, { merge: true });
      }
      written++;
    }
    console.log(`${isDryRun ? "[DRY-RUN]" : "[APPLIED]"} Processed ${written} access_control docs. Exceptions: ${exceptions.length}`);
    return;
  }

  if (stageArg === "validate") {
    const newSnap = await db.collection("access_control").get();
    const newUids = new Set(newSnap.docs.map((d) => d.id));
    const missing = [...consolidated.keys()].filter((uid) => !newUids.has(uid));
    console.log(JSON.stringify({
      legacyResolvedCount: consolidated.size,
      accessControlCount: newSnap.size,
      missingUids: missing,
      unresolvedExceptions: exceptions.length,
    }, null, 2));
  }
}

main().catch((err) => {
  console.error("Migration error:", err);
  process.exit(1);
});
