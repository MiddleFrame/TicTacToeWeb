import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { sqliteBinding, migrate } from "../../vps/sqlite.mjs";
import { consumeRateLimit } from "../../app/backend/rate-limit.ts";
import { grantRewardedAd } from "../../app/backend/rewarded-rewards.ts";
import { seedAccount } from "../helpers/sqlite-d1.mjs";

import { importProfile, needsGoogleProof, TransferConflict } from "../../vps/import-profile.mjs";
import { initialLocalPlayerProgress } from "../../app/game/local-player-progress.ts";
import { applyProgressionAction } from "../../app/backend/progression-actions.ts";
import { readElementProgress } from "../../app/backend/element-progress.ts";

function scripts(name) {
  const directory = new URL("../../" + name + "/", import.meta.url);
  return readdirSync(directory).filter(name => name.endsWith(".sql")).sort()
    .map(name => readFileSync(new URL(name, directory), "utf8"));
}

const schema = [...scripts("drizzle"), ...scripts("vps/migrations")];

test("VPS preserves accounts across a failed and repeated migration, a restart and an older binary", t => {
  const dir = mkdtempSync(join(tmpdir(), "tttp-migrate-"));
  const file = join(dir, "progress.db");
  let store = new DatabaseSync(file);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const old = scripts("drizzle");
  migrate(store, old);
  seedAccount(store, "fixture", "ABCDEFGH23");
  assert.throws(() => migrate(store, [...schema, "INSERT INTO missing VALUES (1)"]));
  assert.equal(store.prepare("PRAGMA user_version").get().user_version, old.length);
  assert.equal(store.prepare("SELECT count(*) n FROM sqlite_master WHERE name='profile_transfers'").get().n, 0);
  store.close();
  store = new DatabaseSync(file);
  migrate(store, schema);
  migrate(store, schema);
  assert.equal(store.prepare("SELECT coins FROM wallets").get().coins, 100);
  assert.equal(store.prepare("PRAGMA user_version").get().user_version, schema.length);
  assert.ok(schema.length > old.length);
  assert.throws(() => migrate(store, old), /unsupported-schema/);
});

test("VPS batches roll back ledger and state together; raw queries retain duplicate column names", async t => {
  const store = new DatabaseSync(":memory:");
  t.after(() => store.close());
  migrate(store, schema);
  seedAccount(store, "owner", "ABCDEFGH23");
  const db = sqliteBinding(store);
  const statement = db.prepare("SELECT ?1 AS n, ?2 AS n, ?1 AS v");
  const a = statement.bind(1, 2);
  const b = statement.bind(3, 4);
  assert.deepEqual(await a.raw(), [[1, 2, 1]]);
  assert.deepEqual(await b.raw(), [[3, 4, 3]]);
  await assert.rejects(db.batch([
    db.prepare("UPDATE wallets SET coins=112"),
    db.prepare("INSERT INTO wallets (user_id,coins,updated_at) VALUES ('missing',1,1)"),
  ]), /FOREIGN KEY/);
  assert.equal((await db.prepare("SELECT coins FROM wallets").first()).coins, 100);
  const policy = { limit: 1, windowMs: 1000 };
  assert.equal((await consumeRateLimit(db, "k", policy, 1)).allowed, true);
  assert.equal((await consumeRateLimit(db, "k", policy, 1)).allowed, false);
  const ids = Array.from({ length: 22 }, () => crypto.randomUUID());
  const attempts = await Promise.allSettled(ids.map(id => grantRewardedAd(db, "owner", id, 1000)));
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 20);
  await grantRewardedAd(db, "owner", ids[0], 1000);
  assert.equal(store.prepare("SELECT COUNT(*) n FROM reward_ledger").get().n, 20);
  assert.equal(store.prepare("SELECT coins FROM wallets").get().coins, 1100);
  assert.equal(store.prepare("SELECT max(balance_after) n FROM reward_ledger").get().n, 1100);
});

function upgrade(t) {
  const store = new DatabaseSync(":memory:");
  t.after(() => store.close());
  migrate(store, schema);
  const db = sqliteBinding(store);
  const owner = crypto.randomUUID();
  const snapshot = { ...initialLocalPlayerProgress(), accountId: owner, coins: 907, publicCode: "ABCDEF2356", nickname: "Ольга" };
  delete snapshot.battle;
  snapshot.unlockedKinds.push("freeze-effect");
  snapshot.passes = {
    regular: { version: 2, xp: 823, premium: true, claimed: ["1:free"] },
    ice: { version: 2, xp: 512, premium: false, claimed: [] },
  };
  return { db, store, owner, snapshot };
}

test("VPS verifies the source owner and transfers one balance even with simultaneous login, failed import and a stale retry", async t => {
  const { db, store, owner, snapshot } = upgrade(t);
  const transfer = () => importProfile(db, owner, snapshot, true);
  await assert.rejects(importProfile(db, crypto.randomUUID(), snapshot, false), TransferConflict);
  for (const invalid of [{ coins: -12 }, { publicCode: "x" }, { battle: {} }, { unlockedKinds: ["not-a-card"] }]) {
    await assert.rejects(importProfile(db, owner, { ...snapshot, ...invalid }, false), TransferConflict);
  }
  store.exec("CREATE TRIGGER stop_transfer BEFORE INSERT ON element_progress BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
  await assert.rejects(transfer(), /interrupted/);
  for (const table of ["users", "wallets", "inventory", "reward_ledger", "profile_transfers"]) {
    assert.equal(store.prepare("SELECT count(*) n FROM " + table).get().n, 0);
  }
  store.exec("DROP TRIGGER stop_transfer");
  await Promise.all([transfer(), transfer()]);
  assert.equal(await needsGoogleProof(db, owner), true);
  assert.equal(store.prepare("SELECT coins FROM wallets").get().coins, 907);
  assert.equal(store.prepare("SELECT count(*) n FROM reward_ledger").get().n, 1);
  assert.equal(store.prepare("SELECT count(*) n FROM inventory WHERE item_id='freeze-effect'").get().n, 1);
  const { state } = await readElementProgress(db, owner);
  assert.deepEqual(state.passes.regular, snapshot.passes.regular);
  assert.deepEqual(state.passes.ice, snapshot.passes.ice);
  assert.deepEqual(state.deckLibrary, snapshot.deckLibrary);
  await applyProgressionAction(db, owner, crypto.randomUUID(), {
    type: "save-build", battleVersion: 1, progressionVersion: 2, change: { seat: "x", deck: "stone" },
  });
  await grantRewardedAd(db, owner, crypto.randomUUID(), Date.now() + 3600000);
  await transfer();
  assert.equal((await readElementProgress(db, owner)).state.battle.lineup.x, "stone");
  assert.equal(store.prepare("SELECT coins FROM wallets").get().coins, 957);
  const identity = { subject: "google-one", email: "shared@example.invalid" };
  await importProfile(db, owner, snapshot, true, identity);
  assert.equal(await needsGoogleProof(db, owner), false);
  await assert.rejects(importProfile(db, owner, snapshot, true, { ...identity, subject: "google-two" }), TransferConflict);
  const other = crypto.randomUUID();
  await assert.rejects(importProfile(db, other, { ...snapshot, accountId: other, publicCode: "ABCDEF2358" }, true, identity), TransferConflict);
  assert.equal(store.prepare("SELECT count(*) n FROM identities WHERE provider='google'").get().n, 1);
  store.exec("DELETE FROM users");
  await assert.rejects(transfer(), TransferConflict);
  assert.equal(store.prepare("SELECT count(*) n FROM users").get().n, 0);
  assert.equal(store.prepare("SELECT user_id FROM profile_transfers").get().user_id, null);
});

test("a second device cannot acknowledge another phone's legacy batch or restore a deleted import", async t => {
  const { db, store, owner, snapshot } = upgrade(t);
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const transfer = id => importProfile(db, owner, snapshot, false, null, id);
  const outcomes = await Promise.allSettled([transfer(a), transfer(b)]);
  assert.equal(outcomes.filter(item => item.status === "fulfilled").length, 1);
  assert.ok(outcomes.find(item => item.status === "rejected").reason instanceof TransferConflict);
  const accepted = store.prepare("SELECT batch_id FROM profile_transfers").get().batch_id;
  assert.ok([a, b].includes(accepted));
  await transfer(accepted);
  await transfer(undefined);
  assert.equal(store.prepare("SELECT count(*) n FROM reward_ledger").get().n, 1);
  store.exec("DELETE FROM users");
  assert.equal(store.prepare("SELECT batch_id FROM profile_transfers").get().batch_id, null);
  await assert.rejects(transfer(accepted), TransferConflict);
});

test("transferring a zero balance does not reset a possibly full reward hour or extend it on retries", async t => {
  const { db, store, owner, snapshot } = upgrade(t);
  const copy = () => importProfile(db, owner, { ...snapshot, coins: 0 }, false);
  await copy();
  const start = store.prepare("SELECT legacy_imported_at FROM player_progress").get().legacy_imported_at;
  const operation = crypto.randomUUID();
  await assert.rejects(grantRewardedAd(db, owner, operation, start), error =>
    error.message === "transfer-reward-delay" && error.retryAfter === 3600);
  await copy();
  await assert.rejects(grantRewardedAd(db, owner, operation, start + 3599999), error =>
    error.message === "transfer-reward-delay" && error.retryAfter === 1);
  assert.equal(store.prepare("SELECT count(*) n FROM reward_ledger").get().n, 0);
  const ids = [operation, operation, ...Array.from({ length: 20 }, () => crypto.randomUUID())];
  const grants = await Promise.allSettled(ids.map(id => grantRewardedAd(db, owner, id, start + 3600000)));
  assert.equal(grants.filter(grant => grant.status === "fulfilled").length, 21);
  assert.equal(grants.find(grant => grant.status === "rejected").reason.message, "reward-rate-limited");
  assert.equal(store.prepare("SELECT coins FROM wallets").get().coins, 1000);
});
