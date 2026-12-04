#!/usr/bin/env node
import admin from "firebase-admin";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const apply = process.argv.includes("--apply");
const cleanupRegs = process.argv.includes("--cleanup-registrations");

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  try {
    const envRaw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
    const m = envRaw.match(/^GOOGLE_APPLICATION_CREDENTIALS=(.+)$/m);
    if (m) process.env.GOOGLE_APPLICATION_CREDENTIALS = m[1].trim().replace(/^["']|["']$/g, "");
  } catch {
    // ignore
  }
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
  });
}

const db = admin.firestore();

function cleanUndefined(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function parseRegToHubRecord(docId, data) {
  if (!data) return null;

  if (docId.startsWith("hub_poll_") || data.customAnswers?.isHubBallot) {
    const ca = data.customAnswers || {};
    const optId = ca.optionId;
    const rawEmail = ca.voterEmail || data.email || undefined;
    return cleanUndefined({
      id: docId,
      listingId: ca.listingId || data.eventId || "",
      listingSlug: ca.listingSlug || "",
      listingType: "poll",
      listingTitle: ca.listingTitle || (data.eventTitle || "").replace(/^\[POLL BALLOT\]\s*/, "") || "",
      userId: ca.voterId || undefined,
      userName: ca.voterName || data.leaderName || "Campus Student",
      userEmail: rawEmail ? String(rawEmail).trim().toLowerCase() : undefined,
      userDepartment: ca.voterDepartment || data.department || undefined,
      userYear: ca.voterYear || data.year || undefined,
      btId: ca.voterBtId || data.btId || undefined,
      isAnonymous: Boolean(ca.isAnonymous),
      selectedOptionIds: optId ? [optId] : [],
      answers: optId ? { [optId]: ca.optionText || optId } : {},
      createdAt:
        data.registeredAt ||
        (typeof data.createdAt?.toDate === "function" ? data.createdAt.toDate().toISOString() : new Date().toISOString()),
      status: "approved",
    });
  }

  if (docId.startsWith("hub_sub_") || data.customAnswers?.isHubSubmission || data.paymentId === "FREE_HUB_SUBMISSION") {
    const ca = data.customAnswers || {};
    const subId = ca.responseId || docId;
    let normStatus = "pending";
    const rawStatus = String(ca.status || data.status || "").toLowerCase();
    if (rawStatus === "confirmed" || rawStatus === "approved") normStatus = "approved";
    else if (rawStatus === "rejected" || rawStatus === "declined") normStatus = "rejected";
    else if (rawStatus === "resolved") normStatus = "resolved";
    else if (rawStatus === "reviewed") normStatus = "reviewed";

    const rawEmail = ca.userEmail || data.email || undefined;
    return cleanUndefined({
      id: subId,
      listingId: ca.listingId || data.eventId || "",
      listingSlug: ca.listingSlug || "",
      listingType: ca.listingType || "application",
      listingTitle: ca.listingTitle || (data.eventTitle || "").replace(/^\[HUB\]\s*/, "") || "",
      userId: ca.userId || undefined,
      userName: ca.userName || data.leaderName || "Applicant",
      userEmail: rawEmail ? String(rawEmail).trim().toLowerCase() : undefined,
      userDepartment: ca.userDepartment || data.department || undefined,
      userYear: ca.userYear || data.year || undefined,
      btId: ca.btId || data.btId || undefined,
      isAnonymous: Boolean(ca.isAnonymous),
      answers: ca.answers || {},
      selectedOptionIds: ca.selectedOptionIds || [],
      fileUrl: ca.fileUrl || undefined,
      submissionLink: ca.submissionLink || undefined,
      ticketCode: ca.ticketCode || data.ticketCode || undefined,
      status: normStatus,
      adminFeedback: ca.reviewNotes || ca.adminFeedback || undefined,
      createdAt:
        ca.createdAt ||
        data.registeredAt ||
        (typeof data.createdAt?.toDate === "function" ? data.createdAt.toDate().toISOString() : new Date().toISOString()),
      updatedAt: ca.updatedAt || undefined,
    });
  }

  return null;
}

async function main() {
  console.log(`Running hub_responses migration (${apply ? "APPLY" : "DRY-RUN"}${cleanupRegs ? " + CLEANUP" : ""})...`);

  const [regsSnap, siteContentSnap] = await Promise.all([
    db.collection("registrations").get(),
    db.collection("site_content").doc("listing_responses").get(),
  ]);

  const hubMap = new Map();
  const regIdsToDelete = [];

  for (const d of regsSnap.docs) {
    const data = d.data();
    const parsed = parseRegToHubRecord(d.id, data);
    if (parsed) {
      hubMap.set(parsed.id, parsed);
      regIdsToDelete.push(d.id);
    }
  }

  let siteContentCount = 0;
  if (siteContentSnap.exists) {
    const scData = siteContentSnap.data();
    const arr = Array.isArray(scData?.data) ? scData.data : Array.isArray(scData?.value) ? scData.value : [];
    for (const item of arr) {
      if (item?.id) {
        siteContentCount++;
        if (!hubMap.has(item.id)) {
          const normalized = cleanUndefined({
            ...item,
            userEmail: item.userEmail ? String(item.userEmail).trim().toLowerCase() : undefined,
          });
          hubMap.set(item.id, normalized);
        }
      }
    }
  }

  console.log({
    registrationsScanned: regsSnap.size,
    hubDocsFoundInRegistrations: regIdsToDelete.length,
    siteContentArrayEntries: siteContentCount,
    uniqueHubResponsesToMigrate: hubMap.size,
  });

  if (apply) {
    let batch = db.batch();
    let count = 0;
    for (const [id, rec] of hubMap.entries()) {
      batch.set(db.collection("hub_responses").doc(id), rec, { merge: true });
      count++;
      if (count >= 400) {
        await batch.commit();
        batch = db.batch();
        count = 0;
      }
    }
    if (count > 0) await batch.commit();
    console.log(`Migrated ${hubMap.size} documents into /hub_responses.`);
  }

  if (apply && cleanupRegs && regIdsToDelete.length > 0) {
    let batch = db.batch();
    let count = 0;
    for (const regId of regIdsToDelete) {
      batch.delete(db.collection("registrations").doc(regId));
      count++;
      if (count >= 400) {
        await batch.commit();
        batch = db.batch();
        count = 0;
      }
    }
    if (count > 0) await batch.commit();
    console.log(`Cleaned up ${regIdsToDelete.length} hub_* documents from /registrations.`);
  }
}

main().catch((err) => {
  console.error("Migration error:", err);
  process.exit(1);
});
