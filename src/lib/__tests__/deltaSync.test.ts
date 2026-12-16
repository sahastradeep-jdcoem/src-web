import assert from "node:assert/strict";
import {
  clearDeltaBucket,
  getDeltaBucket,
  mergeDeltaDocs,
  reconcileFullSeedBucket,
  upsertDocInDeltaBucket,
} from "../deltaCache";

async function runTests() {
  const bucket = "test:delta_sync_suite";
  const base = Date.now() - 60_000;

  // 1. Empty bucket never anchors lastSyncedMillis
  await clearDeltaBucket(bucket);
  const emptySeed = await mergeDeltaDocs(bucket, [], {
    isConfirmedServer: true,
    isFullSeed: true,
    keysHash: "k1",
  });
  assert.equal(emptySeed.docs.length, 0, "Empty seed should return 0 docs");
  assert.equal(emptySeed.lastSyncedMillis, null, "Empty bucket must keep cursor null");

  // 2. Initial full seed + cursor anchoring
  const seed = await mergeDeltaDocs(
    bucket,
    [
      { id: "d1", name: "Alice", deltaServerAt: base + 1000 },
      { id: "d2", name: "Bob", deltaServerAt: base + 2000 },
    ],
    { isConfirmedServer: true, isFullSeed: true, keysHash: "k1" }
  );
  assert.equal(seed.docs.length, 2);
  assert.equal(seed.lastSyncedMillis, base + 2000);

  // 3. Incremental delta merge (update + insert + rapid updates)
  const delta1 = await mergeDeltaDocs(
    bucket,
    [
      { id: "d2", name: "Bob Updated", deltaServerAt: base + 3000 },
      { id: "d3", name: "Charlie", deltaServerAt: base + 4000 },
    ],
    { isConfirmedServer: true, isFullSeed: false, keysHash: "k1" }
  );
  assert.equal(delta1.docs.length, 3);
  assert.equal(delta1.docsMap["d2"].name, "Bob Updated");
  assert.equal(delta1.lastSyncedMillis, base + 4000);

  // 4. Duplicate event idempotency (same doc within overlap window)
  const dup = await mergeDeltaDocs(
    bucket,
    [{ id: "d2", name: "Bob Updated", deltaServerAt: base + 3000 }],
    { isConfirmedServer: true, isFullSeed: false, keysHash: "k1" }
  );
  assert.equal(dup.docs.length, 3, "Duplicate emission must not create duplicate docs");
  assert.equal(dup.lastSyncedMillis, base + 4000, "Older duplicate must not regress cursor");

  // 5. Deletion propagation via isDeleted: true
  const del = await mergeDeltaDocs(
    bucket,
    [{ id: "d1", isDeleted: true, deltaServerAt: base + 5000 }],
    { isConfirmedServer: true, isFullSeed: false, keysHash: "k1" }
  );
  assert.equal(del.docs.length, 2);
  assert.equal(del.docsMap["d1"], undefined, "Soft-deleted doc must be removed from docsMap");
  assert.equal(del.lastSyncedMillis, base + 5000, "Deletion must advance cursor");

  // 6. Unconfirmed / fromCache empty snapshot must NOT wipe seeded bucket or advance cursor
  const unconfirmedEmpty = await mergeDeltaDocs(bucket, [], {
    isConfirmedServer: false,
    isFullSeed: true,
    keysHash: "k1",
  });
  assert.equal(unconfirmedEmpty.docs.length, 2, "Unconfirmed empty snapshot must not wipe cache");
  assert.equal(unconfirmedEmpty.lastSyncedMillis, base + 5000);

  // 7. Concurrent mergeDeltaDocs serialization (byId + bySlug parallel calls)
  await clearDeltaBucket(bucket);
  await Promise.all([
    mergeDeltaDocs(
      bucket,
      [{ id: "c1", name: "ById", deltaServerAt: base + 6000 }],
      { isConfirmedServer: true, isFullSeed: false, keysHash: "k2" }
    ),
    mergeDeltaDocs(
      bucket,
      [{ id: "c2", name: "BySlug", deltaServerAt: base + 7000 }],
      { isConfirmedServer: true, isFullSeed: false, keysHash: "k2" }
    ),
  ]);
  const afterConcurrent = await getDeltaBucket(bucket, "k2");
  assert.equal(Object.keys(afterConcurrent.docsMap).length, 2, "Concurrent merges must preserve both docs");
  assert.equal(afterConcurrent.lastSyncedMillis, base + 7000, "Concurrent merges must keep max cursor");

  // 8. Multi-query full-seed reconciliation prunes hard-deleted docs
  const reconciled = await reconcileFullSeedBucket(bucket, new Set(["c2"]), "k2");
  assert.equal(reconciled.docs.length, 1);
  assert.equal(reconciled.docs[0].id, "c2");

  // 9. Direct upsertDocInDeltaBucket
  await upsertDocInDeltaBucket(bucket, { id: "c3", name: "Direct", deltaServerAt: base + 7500 });
  const afterUpsert = await getDeltaBucket(bucket, "k2");
  assert.equal(Object.keys(afterUpsert.docsMap).length, 2);

  await clearDeltaBucket(bucket);
  console.log("ALL 9 DELTA SYNC TESTS PASSED");
}

runTests().catch((err) => {
  console.error("DELTA SYNC TEST FAILED:", err);
  process.exit(1);
});
