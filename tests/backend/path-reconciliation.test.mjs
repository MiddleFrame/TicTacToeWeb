import assert from "node:assert/strict";
import test from "node:test";
import { applyProgressionAction } from "../../app/backend/progression-actions.ts";
import { purchaseCollectionPack } from "../../app/backend/collection-store.ts";
import { readElementProgress } from "../../app/backend/element-progress.ts";
import { applyLocalProgressionAction, initialLocalPlayerProgress, purchaseLocalCardPack, readLocalPlayerProgress } from "../../app/game/local-player-progress.ts";
import { ProgressRequestError } from "../../app/game/progress-request-error.ts";
import { flushProgressOperations } from "../../app/game/progress-sync.ts";
import { enqueueProgressOperation, readProgressOperations } from "../../app/game/progress-operation-queue.ts";
import { pathCommand, studyCommand, freeTrack } from "../../app/game/path-rewards.ts";
import { levelThreshold, pathXp } from "../../app/game/element-progression.ts";
import { battlePresets, cardsInCollection, storedBattle, BATTLE_PACK, loadout } from "../../app/game/duel/catalog.ts";
import { roundId } from "../../app/game/round-progression.ts";
import { sqliteBinding, transaction } from "../../vps/sqlite.mjs";
import { writeProgress } from "../../vps/player.mjs";
import { gameStore, addPlayer } from "../helpers/season-store.mjs";
import { complete } from "../helpers/played-round.mjs";

const cap = levelThreshold("regular", 100);
const choice = pathCommand("regular", [0], "cut");
const select = { type: "save-build", battleVersion: 1, change: { seat: "x", deck: "ice" } };

async function fixture(t, xp = 30, full = false) {
  const store = gameStore(t);
  const { id } = addPlayer(store);
  const db = sqliteBinding(store);
  const data = new Map([["tttp-cloud-account", id]]);
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  const setXp = amount => transaction(store, () => writeProgress(store, id, "server/test/" + amount, Date.now(), state => {
    state.passes.regular.xp = amount;
    return {};
  }));
  const items = () => store.prepare("SELECT item_id FROM inventory").all().map(row => row.item_id);
  const balance = () => store.prepare("SELECT coins FROM wallets").get().coins;
  const snapshot = async () => {
    const { state } = await readElementProgress(db, id);
    return { ...initialLocalPlayerProgress(), ...state, battle: storedBattle(items(), state.battle), accountId: id, coins: balance() };
  };
  if (full) for (const card of cardsInCollection("regular")) {
    store.prepare("INSERT INTO inventory VALUES (?,?,1,0)").run(id, BATTLE_PACK + card);
  }
  setXp(xp);
  let progress = await snapshot();
  const apply = input => {
    const next = { ...input, progressionVersion: 2 };
    const operation = { id: input.proof ? roundId(input.proof) : crypto.randomUUID(), type: "progression", input: next };
    progress = applyLocalProgressionAction(progress, next).progress;
    enqueueProgressOperation(storage, operation, progress);
    return operation;
  };
  const compete = (input, key = crypto.randomUUID(), reconcile) =>
    applyProgressionAction(db, id, key, { ...input, progressionVersion: 2, reconcile });
  const requests = [];
  const send = async (operation, reconcile) => {
    requests.push({ operation, reconcile });
    try {
      const result = operation.type === "purchase"
        ? await purchaseCollectionPack(db, id, operation.id, operation.count, operation.collectionId, 2, reconcile)
        : await compete(operation.input, operation.id, reconcile);
      return { ...result, operationId: operation.id, progress: await snapshot() };
    } catch (error) {
      throw new ProgressRequestError(error.message, operation.type === "purchase" ? 409 : 400);
    }
  };
  const receipt = operation => JSON.parse(store.prepare("SELECT result FROM progression_operations WHERE operation_id=?").get(operation.id)?.result ?? "null");
  const pending = () => readProgressOperations(storage);
  const flush = async (keep, post = send, current) => flushProgressOperations(storage, await snapshot(), post, current, keep);
  return { store, storage, id, snapshot, apply, compete, pending, send, flush, setXp, receipt, requests, local: () => progress };
}

function withRound(f) {
  const chosen = f.apply(choice);
  const presets = battlePresets(f.local().battle, "x", "basic");
  presets.choices[0][0][0] = "cut";
  const saved = f.apply({ ...select, change: { seat: "x", deck: "basic", presets } });
  const played = f.apply(complete(1, 1, 1, loadout(f.local().battle, "x")));
  return [chosen, saved, played];
}

async function conflict(pending, head, reason) {
  let decision;
  await assert.rejects(pending, error => {
    assert.equal(error.message, reason);
    assert.equal(error.conflict?.id, head.id);
    decision = error.conflict;
    return true;
  });
  return decision;
}

test("a lost league response caps XP before study, so the queue reconciles without a debit or a stuck build", async t => {
  const f = await fixture(t, cap - 5, true);
  const study = f.apply(studyCommand("regular", 1));
  f.apply(select);
  assert.equal(f.local().coins, 50);
  f.setXp(cap);
  const final = await f.flush();
  assert.equal(final.coins, 100);
  assert.equal(final.battle.lineup.x, "ice");
  assert.equal(f.receipt(study).coins, 0);
  assert.deepEqual(f.receipt(study).awards, []);
  assert.equal(f.store.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 0);
  assert.deepEqual(f.pending(), []);
});

test("overlapping coin claims and a partially useful study charge exactly the remaining units across a lost ACK", async t => {
  const f = await fixture(t, cap - 155, true);
  const claim = f.apply(pathCommand("regular", [0, 1, 2, 3, 4, 5]));
  const study = f.apply(studyCommand("regular", 5));
  f.apply(select);
  await f.compete(pathCommand("regular", [0]));
  f.setXp(cap - 31);
  await assert.rejects(f.flush(undefined, async (op, reconcile) => {
    const reply = await f.send(op, reconcile);
    if (op.id === study.id) throw new Error("lost-ack");
    return reply;
  }), /lost-ack/);
  assert.equal(f.pending()[0].id, study.id);
  const final = await f.flush();
  assert.equal(final.coins, 155);
  assert.equal(final.battle.lineup.x, "ice");
  assert.equal(pathXp(final.passes.regular), cap);
  assert.equal(f.receipt(claim).coins, 105);
  assert.equal(f.receipt(study).coins, -100);
  assert.equal(f.receipt(study).awards[0].amount, 31);
  assert.deepEqual(f.store.prepare("SELECT amount FROM reward_ledger ORDER BY rowid").all().map(row => row.amount), [50, 105, -100]);
});

test("two devices selecting the same card retain the preset and the entire replay, without compensation", async t => {
  const f = await fixture(t);
  const [chosen] = withRound(f);
  await f.compete(choice);
  const final = await f.flush();
  assert.deepEqual(final.battle, f.local().battle);
  assert.deepEqual(final.passes, f.local().passes);
  assert.equal(final.coins, 100);
  assert.equal(f.receipt(chosen).earned.length, 0);
  assert.equal(f.store.prepare("SELECT COUNT(*) AS n FROM inventory WHERE item_id=?").get(BATTLE_PACK + "cut").n, 1);
  assert.ok(pathXp(final.passes.regular) > 30);
});

test("two incompatible choices preserve FIFO and require fresh consent for each rejected dependent write", async t => {
  const f = await fixture(t);
  const [chosen, saved, played] = withRound(f);
  const valid = f.apply(select);
  await f.compete(pathCommand("regular", [0], "pivot"));
  const first = await conflict(f.flush(), chosen, "reward-unavailable");
  assert.deepEqual(f.pending(), [chosen, saved, played, valid]);
  assert.equal(f.receipt(chosen), null);
  const second = await conflict(f.flush(first), saved, "invalid-build");
  assert.equal(f.receipt(chosen).resolution?.v, 1);
  assert.deepEqual(f.pending(), [saved, played, valid]);
  await assert.rejects(f.flush(first), /account-progress-conflict/);
  assert.equal(f.receipt(saved), null);
  const third = await conflict(f.flush(second), played, "invalid-round-deck");
  assert.deepEqual(f.pending(), [played, valid]);
  const final = await f.flush(third);
  assert.deepEqual(f.pending(), []);
  assert.equal(final.battle.lineup.x, "ice");
  assert.ok(final.battle.owned.includes("pivot"));
  assert.ok(!final.battle.owned.includes("cut"));
  assert.equal(pathXp(final.passes.regular), 30);
  assert.equal(final.coins, 100);
  assert.equal(f.store.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 0);
});

test("a card obtained independently leaves an open choice untouched, foreign cards and unreached levels still fail", async t => {
  const f = await fixture(t);
  withRound(f);
  f.store.prepare("INSERT INTO inventory VALUES (?,?,1,0)").run(f.id, BATTLE_PACK + "cut");
  const final = await f.flush();
  assert.equal(freeTrack(final.passes.regular, "regular", final.battle.owned)[0].choice, true);
  assert.equal(final.coins, 100);
  for (const bad of [pathCommand("regular", [0], "corner"), pathCommand("regular", [0], "hail"),
    pathCommand("regular", [100]), studyCommand("regular", 2)]) {
    const key = crypto.randomUUID();
    await assert.rejects(f.compete(bad, key, { v: 1, owner: f.id, id: key }), /unavailable/);
  }
});

test("consenting to skip never leaks partial XP or ledger writes, even with no money and a lost receipt", async t => {
  const f = await fixture(t, cap - 30, true);
  const study = f.apply(studyCommand("regular", 1));
  f.apply(select);
  f.store.prepare("UPDATE wallets SET coins=0").run();
  const decision = await conflict(f.flush(), study, "insufficient-coins");
  await assert.rejects(f.flush(decision, async (op, reconcile) => {
    await f.send(op, reconcile);
    throw new Error("gone");
  }), /gone/);
  assert.equal(f.pending()[0].id, study.id);
  assert.equal(f.receipt(study).resolution.action, "study");
  f.store.prepare("UPDATE wallets SET coins=100").run();
  const after = await f.flush();
  assert.equal(after.battle.lineup.x, "ice");
  assert.equal(after.coins, 100);
  assert.equal(pathXp(after.passes.regular), cap - 30);
  assert.equal(f.store.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 0);
});

test("re-checking a now affordable study honors the original order once and replays its old-format receipt", async t => {
  const f = await fixture(t, cap - 25, true);
  const study = f.apply(studyCommand("regular", 1));
  f.store.prepare("UPDATE wallets SET coins=0").run();
  const decision = await conflict(f.flush(), study, "insufficient-coins");
  f.store.prepare("UPDATE wallets SET coins=50").run();
  const result = await f.flush(decision);
  assert.equal(result.coins, 0);
  assert.equal(pathXp(result.passes.regular), cap);
  assert.equal(f.receipt(study).resolution, undefined);
  const old = await f.compete(study.input, study.id);
  assert.deepEqual(old, f.receipt(study));
  assert.equal(old.coins, -50);
  assert.equal(f.store.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 1);
});

test("stale approvals, incorrect account echoes, invalid versions and transient failures never release the head", async t => {
  const f = await fixture(t);
  const head = f.apply(choice);
  await f.compete(pathCommand("regular", [0], "pivot"));
  const decision = await conflict(f.flush(), head, "reward-unavailable");
  assert.deepEqual([decision.card, decision.cloudCard], ["cut", "pivot"]);
  const noSend = () => assert.fail("stale request reached transport");
  for (const patch of [{ owner: "two" }, { id: crypto.randomUUID() }, { action: "study" }, { reason: "progress-busy" }]) {
    await assert.rejects(f.flush({ ...decision, ...patch }, noSend), /account-progress-conflict/);
  }
  const server = await f.snapshot();
  for (const reply of [{}, { operationId: "other" }, { operationId: head.id, progress: { ...server, accountId: "two" } },
    { operationId: head.id, resolution: { v: 2 } }]) {
    await assert.rejects(f.flush(decision, async () => ({ progress: server, ...reply })), /account-progress-conflict/);
  }
  for (const status of [401, 403, 408, 429, 500, 503]) {
    const failure = new ProgressRequestError("reward-unavailable", status, 1234);
    await assert.rejects(f.flush(undefined, async () => { throw failure; }), e => e === failure && !e.conflict);
  }
  let live = true;
  await assert.rejects(f.flush(decision, async () => {
    live = false;
    return { operationId: head.id, progress: server };
  }, () => live), /session-changed/);
  await assert.rejects(f.flush(decision, async () => {
    f.storage.setItem("tttp-cloud-account", "wrong");
    return { operationId: head.id, progress: server };
  }), /account-progress-conflict/);
  assert.deepEqual(f.pending(), [head]);
  assert.equal(f.receipt(head), null);
  const reconcile = { v: 1, owner: f.id, id: head.id, keep: decision.reason };
  for (const patch of [{ v: 2 }, { owner: "two" }, { id: crypto.randomUUID() }, { keep: "progress-busy" }]) {
    await assert.rejects(f.compete(choice, head.id, { ...reconcile, ...patch }), /account-changed|invalid-operation/);
  }
  assert.equal(f.receipt(head), null);
});

test("a conflicting pack has its own explicit receipt and cannot receive free cards or write store history", async t => {
  const f = await fixture(t);
  const pack = { id: crypto.randomUUID(), type: "purchase", collectionId: BATTLE_PACK + "regular", count: 5, progressionVersion: 2 };
  enqueueProgressOperation(f.storage, pack);
  f.apply(select);
  const decision = await conflict(f.flush(), pack, "insufficient-coins");
  const final = await f.flush(decision);
  assert.equal(final.coins, 100);
  assert.equal(final.battle.lineup.x, "ice");
  assert.deepEqual(f.receipt(pack).drops, []);
  assert.equal(f.receipt(pack).resolution.reason, "insufficient-coins");
  assert.equal(f.store.prepare("SELECT COUNT(*) AS n FROM store_purchases").get().n, 0);
  assert.deepEqual(final.battle.owned, initialLocalPlayerProgress().battle.owned);
});

test("concurrent overlapping rewards and replayed old receipts resolve to a single ledger entry per new subset", async t => {
  const f = await fixture(t, cap, true);
  const commands = [[0, 1], [1, 2], [0, 1, 2]].map(levels => {
    const id = crypto.randomUUID();
    const input = pathCommand("regular", levels);
    return () => f.compete(input, id, { v: 1, owner: f.id, id });
  });
  const result = await Promise.all(commands.map(send => send()));
  assert.deepEqual(await Promise.all(commands.map(send => send())), result);
  const final = await f.snapshot();
  assert.equal(final.coins, 210);
  assert.equal(final.passes.regular.path.earned.length, 3);
  assert.equal(result.reduce((sum, item) => sum + item.coins, 0), 110);
  assert.equal(f.store.prepare("SELECT SUM(amount) AS n FROM reward_ledger").get().n, 110);
  assert.equal(f.store.prepare("SELECT MAX(balance_after) AS n FROM reward_ledger").get().n, 210);
});

test("interrupted resolution rolls back all effects, legacy receipts replay exactly and later formats fail closed", async t => {
  const f = await fixture(t);
  const old = f.apply(select);
  const wire = JSON.stringify({ saved: true, progressionVersion: 2 });
  const revision = f.store.prepare("SELECT revision FROM element_progress WHERE user_id=?").get(f.id).revision;
  f.store.prepare("INSERT INTO progression_operations VALUES (?,?,?,?,1)").run(f.id, old.id, revision + 1, wire);
  f.store.prepare("UPDATE element_progress SET revision=revision+1 WHERE user_id=?").run(f.id);
  await f.flush();
  assert.equal(JSON.stringify(f.receipt(old)), wire);
  const rejected = f.apply(choice);
  await f.compete(pathCommand("regular", [0], "pivot"));
  const approval = await conflict(f.flush(), rejected, "reward-unavailable");
  f.store.exec("CREATE TRIGGER stop_resolution BEFORE UPDATE ON element_progress BEGIN SELECT RAISE(ABORT, 'storage-failure'); END");
  await assert.rejects(f.flush(approval), /storage-failure/);
  assert.equal(f.receipt(rejected), null);
  assert.deepEqual(f.pending(), [rejected]);
  f.store.exec("DROP TRIGGER stop_resolution");
  const reply = await f.flush(approval);
  assert.equal(reply.coins, 100);
  const future = f.apply(select);
  const version = JSON.stringify({ progressionVersion: 2, resolution: { v: 2, action: "save-build", reason: "invalid-build" } });
  f.store.prepare("INSERT INTO progression_operations VALUES (?,?,?,?,1)").run(f.id, future.id, revision + 4, version);
  await assert.rejects(f.flush(), /unsupported-progression-version/);
  assert.equal(JSON.stringify(f.receipt(future)), version);
  assert.deepEqual(f.pending(), [future]);
});

test("after an explicit skip, a 503 and offline restart retain pending deck changes and the actual spendable balance", async t => {
  const f = await fixture(t);
  const chosen = f.apply(choice);
  const saved = f.apply(select);
  const pack = { id: "01245aba-e624-4f66-a2b9-3a368db00526", type: "purchase", collectionId: BATTLE_PACK + "fire", count: 1, progressionVersion: 2 };
  const purchase = purchaseLocalCardPack(f.local(), pack.id, pack.count, pack.collectionId);
  enqueueProgressOperation(f.storage, pack, purchase.progress);
  await f.compete(pathCommand("regular", [0], "pivot"));
  const approval = await conflict(f.flush(), chosen, "reward-unavailable");
  await assert.rejects(f.flush(approval, (operation, policy) => {
    if (operation.id === saved.id) throw new ProgressRequestError("offline", 503, 60_000);
    return f.send(operation, policy);
  }), /offline/);
  assert.deepEqual(f.pending(), [saved, pack]);
  const restarted = readLocalPlayerProgress(f.storage);
  assert.equal(restarted.battle.lineup.x, "ice");
  assert.equal(restarted.coins, 50);
  assert.ok(restarted.battle.owned.includes("pivot"));
  assert.ok(!restarted.battle.owned.includes("cut"));
  assert.throws(() => purchaseLocalCardPack(restarted, crypto.randomUUID(), 5, pack.collectionId), /insufficient-coins/);
  const extra = { ...pack, id: "1749e5e6-4402-4954-a888-6381a494e04b" };
  const spent = purchaseLocalCardPack(restarted, extra.id, extra.count, extra.collectionId).progress;
  assert.equal(spent.coins, 0);
  assert.throws(() => purchaseLocalCardPack(spent, crypto.randomUUID(), 1, pack.collectionId), /insufficient-coins/);
  enqueueProgressOperation(f.storage, extra, spent);
  const final = await f.flush();
  assert.deepEqual(final.battle.lineup, spent.battle.lineup);
  assert.deepEqual([...final.battle.owned].sort(), [...spent.battle.owned].sort());
  assert.deepEqual(final.passes, spent.passes);
  assert.equal(final.coins, 0);
  assert.deepEqual(f.pending(), []);
});
