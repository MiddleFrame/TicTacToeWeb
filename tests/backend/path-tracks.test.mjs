import assert from "node:assert/strict";
import test from "node:test";
import { initialLocalPlayerProgress, applyLocalProgressionAction, readLocalPlayerProgress, cacheLocalPlayerProgress } from "../../app/game/local-player-progress.ts";
import { LOCAL_STATE_KEY } from "../../app/game/local-state.ts";
import { enqueueProgressOperation, readProgressOperations } from "../../app/game/progress-operation-queue.ts";
import { flushProgressOperations } from "../../app/game/progress-sync.ts";
import { applyProgressionAction } from "../../app/backend/progression-actions.ts";
import { readElementProgress } from "../../app/backend/element-progress.ts";
import { complete } from "../helpers/played-round.mjs";
import { loadout, battleCollection, cardsInCollection, BATTLE_PACK } from "../../app/game/duel/catalog.ts";
import { replayRound } from "../../app/game/duel/record.ts";
import { roundId } from "../../app/game/round-progression.ts";
import { hasRewards, pathXp, normalizePass, levelThreshold, normalizePasses, equipped } from "../../app/game/element-progression.ts";
import { pathCommand, readyRewards, studyCommand, freeTrack, styleCommand } from "../../app/game/path-rewards.ts";
import { COLLECTIONS } from "../../app/game/collections.ts";
import { extendSchema, sqliteBinding, transaction } from "../../vps/sqlite.mjs";
import { writeProgress } from "../../vps/player.mjs";
import { gameStore, addPlayer } from "../helpers/season-store.mjs";

const collection = battleCollection([]);
const x = loadout(collection, "x");

test("an offline 54 queue is isolated before the first choice and converges after an interrupted receipt", async t => {
  const { send, read, id } = fixture(t);
  const old = { ...initialLocalPlayerProgress(), accountId: "local" };
  old.passes.regular.xp = 30;
  const input = { type: "record-round", mode: "bot", outcome: "win", loadout: x, battleVersion: 1, progressionVersion: 2 };
  const pending = { id: crypto.randomUUID(), type: "progression", input };
  const storage = new Map([[LOCAL_STATE_KEY, JSON.stringify({ version: 3, snapshot: old, operations: [pending] })]]);
  storage.getItem = key => storage.get(key) ?? null;
  storage.setItem = (key, value) => storage.set(key, value);
  const before = { ...readLocalPlayerProgress(storage), accountId: id };
  assert.equal(before.passes.regular.xp, 30);
  assert.equal(pathXp(before.passes.regular), 0);
  assert.throws(() => applyLocalProgressionAction(before, pathCommand("regular", [0], "cut")), /reward-unavailable/);
  const fresh = complete(1);
  const next = applyLocalProgressionAction(before, fresh).progress;
  enqueueProgressOperation(storage, { id: roundId(fresh.proof), type: "progression", input: fresh }, next);
  assert.equal(pathXp(readLocalPlayerProgress(storage).passes.regular), pathXp(next.passes.regular));
  const choice = pathCommand("regular", [0], "cut");
  const chosen = applyLocalProgressionAction(next, choice).progress;
  enqueueProgressOperation(storage, { id: crypto.randomUUID(), type: "progression", input: choice }, chosen);
  await send(pending.input, pending.id);
  assert.equal(readProgressOperations(storage)[0].id, pending.id);
  const final = await flushProgressOperations(storage, chosen, async op => {
    await send(op.input, op.id);
    return { progress: { ...chosen, passes: await read() } };
  });
  cacheLocalPlayerProgress(storage, final);
  assert.equal(readProgressOperations(storage).length, 0);
  assert.deepEqual(readLocalPlayerProgress(storage).passes, chosen.passes);
  assert.equal(final.passes.regular.practiceXp, 30);
});

test("54 may have erased server practice XP even without a queued round, so wait for an authoritative snapshot", async t => {
  const { send, read, id } = fixture(t);
  const input = { type: "record-round", mode: "bot", outcome: "win", loadout: x, battleVersion: 1, progressionVersion: 2 };
  await send(input);
  const old = { ...initialLocalPlayerProgress(), accountId: id, passes: await read() };
  assert.equal(old.passes.regular.practiceXp, 30);
  delete old.passes.regular.practiceXp;
  const storage = new Map();
  storage.getItem = key => storage.get(key) ?? null;
  storage.setItem = (key, value) => storage.set(key, value);
  const claim = pathCommand("regular", [0], "cut");
  const pending = { id: crypto.randomUUID(), type: "progression", input };
  for (const operations of [[], [pending]]) {
    old.passes.regular.xp = operations.length ? 60 : 30;
    storage.set(LOCAL_STATE_KEY, JSON.stringify({ version: 3, snapshot: old, operations }));
    const saved = readLocalPlayerProgress(storage);
    assert.throws(() => applyLocalProgressionAction(saved, claim), /reward-unavailable/);
    assert.equal(saved.passes.regular.xp, old.passes.regular.xp);
  }
  const fresh = complete(1);
  const next = applyLocalProgressionAction(readLocalPlayerProgress(storage), fresh).progress;
  enqueueProgressOperation(storage, { id: roundId(fresh.proof), type: "progression", input: fresh }, next);
  assert.throws(() => applyLocalProgressionAction(readLocalPlayerProgress(storage), claim), /reward-unavailable/);
  const server = await flushProgressOperations(storage, next, async op => {
    await send(op.input, op.id);
    return { progress: { ...old, passes: await read() } };
  });
  cacheLocalPlayerProgress(storage, server);
  const restored = readLocalPlayerProgress(storage);
  assert.equal(restored.passes.regular.practiceXp, 60);
  const taken = applyLocalProgressionAction(restored, claim).progress;
  await send(claim);
  assert.deepEqual(taken.passes, await read());
});

function fixture(t) {
  const store = gameStore(t);
  const { id } = addPlayer(store);
  const db = sqliteBinding(store);
  const send = (input, key = crypto.randomUUID()) =>
    applyProgressionAction(db, id, key, { ...input, progressionVersion: 2 });
  const read = async () => (await readElementProgress(db, id)).state.passes;
  return { store, send, read, id };
}

test("preferences follow the account, refund and level checks always win over an offline selection", async t => {
  const { store, send, read, id } = fixture(t);
  const change = (key, active, level) => transaction(store, () =>
    writeProgress(store, id, "server/test/" + key, Date.now(), state => {
      state.passes.ice.premium = active;
      state.passes.ice.xp = levelThreshold("ice", level);
      return { changed: true };
    }));
  change("first", true, 80);
  let local = { ...initialLocalPlayerProgress(), passes: await read() };
  for (const step of [5, 40, 60, 80, 20, 40]) {
    const command = styleCommand("ice", local.passes.ice, step);
    const operationId = crypto.randomUUID();
    local = applyLocalProgressionAction(local, command).progress;
    await send(command, operationId);
    await send(command, operationId);
    assert.deepEqual((await read()).ice, local.passes.ice);
  }
  assert.deepEqual(equipped(local.passes.ice, "ice"), [60, 80, 20]);
  change("refund", false, 80);
  const operation = styleCommand("ice", local.passes.ice, 100);
  await send(operation);
  assert.deepEqual(equipped((await read()).ice, "ice"), []);
  change("restore", true, 80);
  assert.deepEqual(equipped((await read()).ice, "ice"), [60, 80, 20]);
  for (const steps of [[0, 5], [80, 80], [101], [10, "40"]]) {
    await assert.rejects(send({ ...operation, style: { v: 1, steps } }), /invalid-path/);
  }
  assert.equal(store.prepare("SELECT COUNT(*) n FROM reward_ledger").get().n, 0);
});

test("round records replay both seats, each tier and both starters; altered results and incomplete games fail", async t => {
  for (const version of [1, 2]) for (const round of [1, 2, 3]) for (const first of [1, 2]) for (const viewer of [1, 2]) {
    const { proof, loadout, outcome } = complete(round, first, viewer, undefined, version);
    const replay = value => replayRound(value, loadout, viewer === 2, roundId(proof));
    assert.equal(replay(proof), outcome);
    assert.throws(() => replay({ ...proof, commands: proof.commands.slice(0, -1) }), /invalid-round-record/);
    assert.throws(() => replay({ ...proof, commands: [...proof.commands, { end: true }] }), /invalid-round-record/);
    assert.throws(() => replay({ ...proof, commands: [{ move: { card: "place", at: -100 } }] }), /invalid-round-record/);
  }
  const { send, read } = fixture(t);
  const real = complete(1, 1, 1, undefined, 2);
  const key = roundId(real.proof);
  await assert.rejects(send(real), /invalid-round-record/);
  await assert.rejects(send({ ...real, outcome: "draw" }, key), /invalid-round-record/);
  assert.equal((await read()).regular.xp, 0);
  await send(real, key);
  const xp = (await read()).regular.xp;
  assert.ok(xp > 0);
  await send(real, key);
  assert.equal((await read()).regular.xp, xp);
});

test("the first elemental choice takes 30 verified XP even on rotation, with no paid advantage", () => {
  for (const { id } of COLLECTIONS.filter(c => c.id !== "regular")) {
    const local = initialLocalPlayerProgress();
    const card = cardsInCollection(id).find(c => !local.battle.owned.includes(c));
    const select = pathCommand(id, [0], card);
    for (const premium of [true, false]) {
      const pass = normalizePass({ version: 2, premium, xp: 79, practiceXp: 50 }, id);
      local.passes[id] = pass;
      assert.equal(hasRewards(pass, id), false);
      assert.throws(() => applyLocalProgressionAction(local, select), /reward-unavailable/);
      pass.xp++;
      assert.equal(hasRewards(pass, id), true);
      assert.deepEqual(readyRewards(pass, id, local.battle.owned).map(r => [r.level, r.choice]), [[0, true]]);
      const after = applyLocalProgressionAction(local, select).progress;
      assert.equal(pathXp(after.passes[id]), 30);
      assert.equal(after.coins, local.coins);
      assert.equal(hasRewards(after.passes[id], id), false);
      assert.equal(after.battle.owned.length, local.battle.owned.length + 1);
      assert.ok(after.battle.owned.includes(card));
      assert.throws(() => applyLocalProgressionAction(after, select), /reward-unavailable/);
      pass.pendingPath = true;
      assert.equal(hasRewards(pass, id), false);
      assert.throws(() => applyLocalProgressionAction(local, select), /reward-unavailable/);
    }
    const complete = normalizePass({ xp: levelThreshold(id, 100), version: 2 }, id);
    const track = freeTrack(complete, id, local.battle.owned);
    assert.deepEqual(track.filter(r => r.choice).map(r => r.level), [0, 1, 3, 6]);
    assert.equal(track.find(r => r.level === 9).coins, 10);
  }
});

test("a restored elemental starter receipt cannot grant another card or compensation", async t => {
  const { send, read, store, id } = fixture(t);
  const grant = xp => transaction(store, () => writeProgress(store, id, "server/test/" + xp, 12000 + xp, state => {
    state.passes.ice.xp = xp;
    return {};
  }));
  const choice = pathCommand("ice", [0], "hail");
  grant(29);
  await assert.rejects(send(choice), /reward-unavailable/);
  grant(30);
  const operation = crypto.randomUUID();
  await send(choice, operation);
  await send(choice, operation);
  await assert.rejects(send(pathCommand("ice", [0], "sleet")), /reward-unavailable/);
  assert.deepEqual((await read()).ice.path.earned, [{ level: 0, card: "hail", coins: 0 }]);
  assert.deepEqual(store.prepare("SELECT item_id FROM inventory WHERE user_id=?").all(id).map(row => row.item_id), [BATTLE_PACK + "hail"]);
  assert.equal(store.prepare("SELECT coins FROM wallets").get().coins, 100);
});

test("one offline opening, one restored receipt and one free choice agree with a live SQLite account", async t => {
  const { send, read, store } = fixture(t);
  const input = complete(1);
  const id = roundId(input.proof);
  const local = applyLocalProgressionAction(initialLocalPlayerProgress(), input).progress;
  await send(input, id);
  await send(input, id);
  assert.deepEqual(await read(), local.passes);
  const unlocked = readyRewards(local.passes.regular, "regular", local.battle.owned);
  assert.deepEqual(unlocked.map(r => [r.level, r.choice]), [[0, true]]);
  const choose = pathCommand("regular", [0], "cut");
  const after = applyLocalProgressionAction(local, choose).progress;
  assert.ok(after.battle.owned.includes("cut"));
  assert.ok(!local.battle.owned.includes("cut"));
  await assert.rejects(send({ ...choose, table: 2 }), /invalid-path/);
  await assert.rejects(send({ ...choose, card: "hail" }), /reward-unavailable/);
  await assert.rejects(send({ ...choose, levels: [0, 0] }), /invalid-path/);
  await assert.rejects(send({ ...choose, levels: [1] }), /reward-unavailable/);
  await assert.rejects(send({ ...choose, card: "corner" }), /reward-unavailable/);
  const key = crypto.randomUUID();
  const results = await Promise.all([send(choose, key), send(choose, key)]);
  assert.deepEqual(results[0], results[1]);
  await assert.rejects(send(pathCommand("regular", [0], "pivot")), /reward-unavailable/);
  assert.equal(store.prepare("SELECT count(*) AS n FROM inventory WHERE item_id=?").get(BATTLE_PACK + "cut").n, 1);
  assert.deepEqual(await read(), after.passes);
  assert.deepEqual(normalizePasses(JSON.parse(JSON.stringify(after.passes))), after.passes);
  assert.throws(() => normalizePass({ ...after.passes.regular, path: { v: 2 } }, "regular"), /invalid-path/);
});

test("client assertions from older builds cannot unlock new rewards or extend the paid path", async t => {
  const { send, read } = fixture(t);
  const fake = { ...complete(1), outcome: "win" };
  delete fake.proof;
  for (let i = 0; i < 20; i++) await send(fake);
  const { regular } = await read();
  assert.equal(regular.xp, 600);
  assert.equal(pathXp(regular), 0);
  assert.equal(readyRewards(regular, "regular", collection.owned).length, 0);
  await assert.rejects(send(pathCommand("regular", [0], "cut")), /reward-unavailable/);
  const upgraded = normalizePass({ xp: 600, version: 2, premium: true }, "regular");
  assert.equal(pathXp(upgraded), 600);
  assert.equal(readyRewards(upgraded, "regular", collection.owned).length, 2);
});

test("all seven tables have 100 levels, card choices become 50 coins and a capped study never charges for nothing", async t => {
  const { send, read, store, id } = fixture(t);
  for (const { id } of COLLECTIONS) {
    const max = normalizePass({ xp: levelThreshold(id, 100), version: 2 }, id);
    const rows = freeTrack(max, id, collection.owned);
    assert.equal(rows.filter(row => row.level > 0 && row.reached).length, 100);
    assert.equal(rows.filter(row => row.choice).length, id === "regular" ? 2 : 4);
  }
  await assert.rejects(send(studyCommand("regular", 1)), /study-unavailable/);
  transaction(store, () => writeProgress(store, id, "server/test", 12000, state => {
    state.passes.regular.xp = levelThreshold("regular", 100) - 5;
    for (const card of cardsInCollection("regular")) {
      store.prepare("INSERT INTO inventory VALUES (?,?,1,0)").run(id, BATTLE_PACK + card);
    }
    return {};
  }));
  const two = pathCommand("regular", [0, 1]);
  const tasks = await Promise.allSettled([send(two), send(two)]);
  assert.equal(tasks.filter(t => t.status === "fulfilled").length, 1);
  const balance = () => store.prepare("SELECT coins FROM wallets").get().coins;
  assert.equal(balance(), 200);
  assert.equal(store.prepare("SELECT count(*) n FROM reward_ledger").get().n, 1);
  await assert.rejects(send(studyCommand("regular", 5)), /study-unavailable/);
  const receipt = await send(studyCommand("regular", 1));
  assert.equal(receipt.awards[0].amount, 5);
  assert.equal(pathXp((await read()).regular), levelThreshold("regular", 100));
  await assert.rejects(send(studyCommand("regular", 1)), /study-unavailable/);
  assert.equal(balance(), 150);
});

test("additive extensions roll back interrupted schema creation and never downgrade unknown versions", t => {
  const { store } = fixture(t);
  const sample = "CREATE TABLE only_here (id INTEGER PRIMARY KEY)";
  assert.throws(() => extendSchema(store, "fixture", [sample, "INSERT INTO missing VALUES (1)"]));
  assert.equal(store.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='only_here'").get().n, 0);
  extendSchema(store, "fixture", [sample]);
  extendSchema(store, "fixture", [sample]);
  assert.throws(() => extendSchema(store, "fixture", []), /unsupported-extension/);
  assert.equal(store.prepare("PRAGMA user_version").get().user_version, 7);
});
