import assert from "node:assert/strict";
import test from "node:test";
import { DECK_BUILDING_KINDS, STARTER_SELECTED_KINDS } from "../../app/game/cards.ts";
import { COLLECTIONS } from "../../app/game/collections.ts";
import { BATTLE_PACK, battleCollection, battlePresets, cardCollection, cardsInCollection, loadout, storedBattle } from "../../app/game/duel/catalog.ts";
import { validateBuild } from "../../app/game/duel/builds.ts";
import { deckList } from "../../app/game/duel/cards.ts";
import { firstCombo, puzzles } from "../../app/game/duel/puzzles.ts";
import { applyLocalProgressionAction, initialLocalPlayerProgress, purchaseLocalCardPack, readLocalPlayerProgress } from "../../app/game/local-player-progress.ts";
import { LEGACY_QUEUE_KEY, LEGACY_SNAPSHOT_KEY, LOCAL_STATE_KEY } from "../../app/game/local-state.ts";
import { commitLocalProgressOperation } from "../../app/game/local-progress-commit.ts";
import { readProgressOperations } from "../../app/game/progress-operation-queue.ts";
import { flushProgressOperations } from "../../app/game/progress-sync.ts";
import { parseProgressionInput } from "../../app/backend/progression-input.ts";
import { applyProgressionAction } from "../../app/backend/progression-actions.ts";
import { purchaseCollectionPack } from "../../app/backend/collection-store.ts";
import { readElementProgress } from "../../app/backend/element-progress.ts";
import { createTestDb, seedAccount } from "../helpers/sqlite-d1.mjs";
import { memoryStorage } from "../helpers/frontend-runtime.mjs";

const owner = "owner";
const change = (battle, deck, seat = "x") => ({ deck, seat, presets: battlePresets(battle, seat, deck) });
const save = (change) => ({ type: "save-build", battleVersion: 1, progressionVersion: 2, change });
const record = (loadout, mode = "bot", outcome = "win") => ({
  type: "record-round", battleVersion: 1, progressionVersion: 2, loadout, mode, outcome,
});

function fixture(t) {
  const { db, sqlite } = createTestDb();
  t.after(() => sqlite.close());
  seedAccount(sqlite, owner, "BATTLE0101");
  sqlite.prepare("UPDATE wallets SET coins = 2000").run();
  sqlite.prepare("INSERT INTO player_progress VALUES (?, ?, NULL, 1, 1)").run(owner, JSON.stringify(STARTER_SELECTED_KINDS));
  const run = (input, id = crypto.randomUUID()) => applyProgressionAction(db, owner, id, input);
  const items = () => sqlite.prepare("SELECT item_id FROM inventory").all().map(row => row.item_id);
  return { db, sqlite, run, items };
}

test("seven collections cover 60 distinct cards and both starting builds are legal, including every tutorial pair", () => {
  const all = COLLECTIONS.flatMap(({ id }) => cardsInCollection(id));
  assert.equal(COLLECTIONS.length, 7);
  assert.equal(all.length, 60);
  assert.equal(new Set(all).size, 60);
  assert.ok(all.every((kind) => !DECK_BUILDING_KINDS.includes(kind)));
  const battle = battleCollection([]);
  assert.equal(battle.owned.length, 34);
  for (const deck of deckList) {
    const { choices } = battlePresets(battle, "x", deck);
    for (const build of choices) {
      validateBuild(deck, build);
      assert.ok(build.flat().every(kind => battle.owned.includes(kind)));
      if (deck !== "basic") assert.ok(build.every(row => row.some(kind => cardCollection(kind) === deck)), deck);
    }
    const puzzle = puzzles.slice(firstCombo).find(item => item.deck === deck);
    assert.ok(puzzle.solution.every(({ card }) => choices[0].flat().includes(card)), deck);
  }
  assert.throws(() => cardsInCollection("basic"), /unknown-collection/);
});

test("new elemental alternatives differ from the first build without replacing saved builds on either seat", () => {
  const fresh = battleCollection([]);
  const firstBuilds = {
    fire: [["spark", "brand", "corner", "step", "flank"], ["ember", "flash", "leap", "follow", "swap"]],
    ice: [["frost", "thaw", "center", "flank", "corner"], ["slide", "fall", "aid", "exchange", "swap"]],
    storm: [["arc", "bolt", "step", "corner", "center"], ["chain", "bridge", "leap", "aid", "follow"]],
    air: [["crossing", "sail", "flank", "rim", "corner"], ["wind", "push", "follow", "leap", "swap"]],
    stone: [["anchor", "wall", "corner", "center", "flank"], ["slab", "block", "leap", "aid", "swap"]],
    echo: [["trace", "ring", "center", "corner", "flank"], ["mirror", "twins", "exchange", "follow", "swap"]],
  };
  const previous = {
    fire: [["brand", "center", "rim", "corner", "flank"], ["ember", "flash", "swap", "exchange", "leap"]],
    ice: [["frost", "corner", "step", "rim", "flank"], ["slide", "fall", "follow", "swap", "leap"]],
    storm: [["bolt", "center", "rim", "corner", "flank"], ["bridge", "exchange", "follow", "swap", "leap"]],
    air: [["sail", "step", "center", "corner", "flank"], ["wind", "swap", "exchange", "leap", "follow"]],
    stone: [["wall", "step", "anchor", "rim", "corner"], ["slab", "swap", "exchange", "leap", "follow"]],
    echo: [["ring", "step", "flank", "rim", "corner"], ["mirror", "swap", "leap", "aid", "follow"]],
  };
  for (const [deck, original] of Object.entries(previous)) for (const seat of ["x", "o"]) {
    const defaults = battlePresets(fresh, seat, deck);
    const [first, second] = defaults.choices;
    assert.equal(defaults.index, 0);
    assert.deepEqual(first, firstBuilds[deck], deck);
    assert.notDeepEqual(second, original, deck);
    assert.ok(second.flat().filter(card => cardCollection(card) === deck).length >= 3, deck);
    assert.ok(second.flat().filter(card => !first.flat().includes(card)).length >= 2, deck);
    const prior = deck === "storm" ? [["arc", "bolt", "step", "corner", "flank"], ["chain", "bridge", "leap", "aid", "swap"]] : first;
    const saved = { index: 1, choices: [prior, original] };
    const lineup = { x: deck, o: deck, presets: { [seat]: { [deck]: saved } } };
    const restored = storedBattle([], { version: 1, lineup });
    assert.deepEqual(battlePresets(restored, seat, deck), saved);
    assert.deepEqual(loadout(restored, seat), { deck, build: original });
    assert.deepEqual(battlePresets(restored, seat === "x" ? "o" : "x", deck), defaults);
  }
  for (const seat of ["x", "o"]) {
    assert.deepEqual(battlePresets(fresh, seat, "stone").choices[1],
      [["wall", "center", "anchor", "rim", "corner"], ["slab", "block", "exchange", "leap", "follow"]]);
    assert.deepEqual(battlePresets(fresh, seat, "basic"), { index: 0, choices: [
      [["corner", "flank", "step", "center", "rim"], ["swap", "leap", "follow", "exchange", "aid"]],
      [["flank", "center", "corner", "step", "rim"], ["swap", "exchange", "leap", "follow", "aid"]],
    ] });
  }
});

test("only legacy IDs and correctly namespaced inventory grant ownership", () => {
  const clean = storedBattle([]);
  assert.deepEqual(storedBattle(["bonfire", BATTLE_PACK + "full-house", BATTLE_PACK + "freeze-cell", "tiers-v2/fuse"]), clean);
  assert.deepEqual(storedBattle(["full-house", BATTLE_PACK + "bonfire"]).owned.slice(-2), ["cut", "bonfire"]);
});

test("old collections, deck IDs, claims, XP and the pending queue survive migration and a restart", () => {
  const storage = memoryStorage();
  const old = initialLocalPlayerProgress();
  delete old.battle;
  old.unlockedKinds = [...DECK_BUILDING_KINDS];
  old.deckLibrary = { activeId: "saved", decks: [{ id: "saved", name: "Лёд", kinds: old.unlockedKinds }] };
  old.passes = { regular: { version: 2, xp: 823, premium: true, claimed: ["1:free"] }, ice: { version: 2, xp: 987, premium: false, claimed: [] } };
  storage.setItem(LEGACY_SNAPSHOT_KEY, JSON.stringify(old));
  const progress = readLocalPlayerProgress(storage);
  assert.deepEqual(progress.unlockedKinds, old.unlockedKinds);
  assert.deepEqual(progress.deckLibrary, old.deckLibrary);
  assert.deepEqual(progress.passes.regular, old.passes.regular);
  assert.deepEqual(progress.passes.ice, old.passes.ice);
  assert.ok(["cut", "pivot", "sleet", "hail", "ram", "drift"].every(card => progress.battle.owned.includes(card)));
  assert.equal(progress.passes.stone.xp, 0);
  const input = save(change(progress.battle, "stone"));
  const result = applyLocalProgressionAction(progress, input);
  const operation = { id: crypto.randomUUID(), type: "progression", input };
  const broken = { ...storage, setItem() { throw new Error("quota"); } };
  assert.throws(() => commitLocalProgressOperation(broken, operation, result.progress), /quota/);
  assert.equal(storage.getItem(LOCAL_STATE_KEY), null);
  commitLocalProgressOperation(storage, operation, result.progress);
  const restored = readLocalPlayerProgress(storage);
  assert.equal(loadout(restored.battle, "x").deck, "stone");
  assert.deepEqual(restored.deckLibrary, old.deckLibrary);
  assert.deepEqual(readProgressOperations(storage), [operation]);
  const raw = JSON.parse(storage.getItem(LOCAL_STATE_KEY));
  raw.snapshot.battle.version = 99;
  storage.setItem(LOCAL_STATE_KEY, JSON.stringify(raw));
  assert.throws(() => readLocalPlayerProgress(storage), /unsupported-battle-version/);
});

test("every new loadout awards only its own ten slots on both paths and each operation is idempotent", async (t) => {
  const { run, db } = fixture(t);
  let progress = initialLocalPlayerProgress();
  for (const deck of deckList) {
    const edit = change(progress.battle, deck);
    const input = save(edit);
    await run(input);
    progress = applyLocalProgressionAction(progress, input).progress;
    const current = loadout(progress.battle, "x");
    for (const [mode, outcome, xp] of [["bot", "win", 3], ["online", "loss", 1], ["local", "draw", 0]]) {
      const match = record(current, mode, outcome);
      const local = applyLocalProgressionAction(progress, match);
      progress = local.progress;
      const id = crypto.randomUUID();
      const [a, b] = await Promise.all([run(match, id), run(match, id)]);
      assert.deepEqual(a, b);
      assert.deepEqual(a.awards, local.awards);
      const totals = Object.fromEntries(a.awards.map(award => [award.collectionId, award.amount]));
      assert.deepEqual(totals, !xp ? {} : deck === "basic" ? { regular: 10 * xp } : { regular: 6 * xp, [deck]: 4 * xp });
    }
  }
  const { state } = await readElementProgress(db, owner);
  assert.deepEqual(state.battle.lineup, progress.battle.lineup);
  assert.deepEqual(state.passes, progress.passes);
});

test("neither seat can save or claim XP with a locked, mixed, duplicate, swapped-tier or malformed card", async (t) => {
  const { run, sqlite } = fixture(t);
  const p = initialLocalPlayerProgress();
  for (const card of ["wisp", "anchor", "brand", "flash", "__proto__", null]) {
    const edit = change(p.battle, "fire", "o");
    edit.presets.choices[1][0][0] = card;
    edit.presets.choices[1][0][1] = "brand";
    const bad = { deck: "fire", build: edit.presets.choices[1] };
    for (const input of [save(edit), record(bad)]) {
      assert.throws(() => applyLocalProgressionAction(p, input), /invalid/);
      await assert.rejects(run(input), /invalid/);
    }
  }
  const ok = record(loadout(p.battle, "x"));
  for (const extra of [{ mode: "roguelike" }, { progressionVersion: 1 }, { battleVersion: 2 }, { kinds: STARTER_SELECTED_KINDS }, { outcome: ["win"] }]) {
    await assert.rejects(run({ ...ok, ...extra }), /invalid/);
  }
  assert.equal(sqlite.prepare("SELECT count(*) n FROM progression_operations").get().n, 0);
});

test("current and legacy packs stay distinct across replay, failed writes and inventory-backed deck edits", async (t) => {
  const { db, sqlite, run, items } = fixture(t);
  const progress = { ...initialLocalPlayerProgress(), coins: 2000 };
  const banner = BATTLE_PACK + "fire";
  const id = "01700000-0000-4000-8000-000000000033";
  const local = purchaseLocalCardPack(progress, id, 5, banner);
  const fresh = local.drops.find(drop => !drop.duplicate);
  assert.ok(fresh);
  const buy = () => purchaseCollectionPack(db, owner, id, 5, banner);
  sqlite.exec("CREATE TRIGGER stop_purchase BEFORE INSERT ON store_purchases BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
  await assert.rejects(buy(), /interrupted/);
  assert.deepEqual(items(), []);
  assert.equal(sqlite.prepare("SELECT coins FROM wallets").get().coins, 2000);
  assert.equal((await readElementProgress(db, owner)).state.passes.fire.xp, 0);
  sqlite.exec("DROP TRIGGER stop_purchase");
  assert.deepEqual((await buy()).drops, local.drops);
  assert.deepEqual((await buy()).drops, local.drops);
  assert.equal(sqlite.prepare("SELECT coins FROM wallets").get().coins, 1750);
  assert.ok(items().includes(BATTLE_PACK + fresh.kind));
  const battle = storedBattle(items());
  const edit = change(battle, "fire");
  const row = cardsInCollection("fire").indexOf(fresh.kind) < 4 ? 0 : 1;
  edit.presets.choices[0][row][4] = fresh.kind;
  await run(save(edit));
  const cached = purchaseLocalCardPack(local.progress, crypto.randomUUID(), 1, "ice");
  assert.ok(DECK_BUILDING_KINDS.includes(cached.drops[0].kind));
  await run({ type: "save-decks", library: cached.progress.deckLibrary, progressionVersion: 2 });
  const { state } = await readElementProgress(db, owner);
  assert.equal(loadout(storedBattle(items(), state.battle), "x").build[row][4], fresh.kind);
  assert.deepEqual(state.passes.fire, local.progress.passes.fire);
});

test("a previous offline purchase survives the update, lost acknowledgements and a dependent build on both seats", async (t) => {
  const { db, sqlite, run, items } = fixture(t);
  const old = initialLocalPlayerProgress();
  delete old.battle;
  old.accountId = owner;
  old.deckLibrary = { activeId: "kept", decks: [{ id: "kept", name: "Старая", kinds: old.selectedKinds }] };
  old.passes = {
    regular: { version: 2, xp: 800, premium: true, claimed: ["1:free"] },
    ice: { version: 2, xp: 1220, premium: false, claimed: [] },
  };
  sqlite.prepare("INSERT INTO element_progress VALUES (?, ?, 0)").run(owner, JSON.stringify({ deckLibrary: old.deckLibrary, passes: old.passes }));
  const storage = memoryStorage();
  const purchase = { type: "purchase", id: "01700000-0000-4000-8000-000000000033", count: 1, collectionId: "ice", progressionVersion: 2 };
  old.unlockedKinds.push("place-around-freeze");
  old.coins = 1950;
  storage.setItem(LEGACY_SNAPSHOT_KEY, JSON.stringify(old));
  storage.setItem(LEGACY_QUEUE_KEY, JSON.stringify([purchase]));
  let local = readLocalPlayerProgress(storage);
  assert.ok(local.battle.owned.includes("sleet"));
  const queue = (input) => {
    local = applyLocalProgressionAction(local, input).progress;
    commitLocalProgressOperation(storage, { type: "progression", id: crypto.randomUUID(), input }, local);
  };
  queue({ type: "record-round", kinds: old.selectedKinds, mode: "bot", outcome: "loss", progressionVersion: 2 });
  const pack = { ...purchase, id: "01700000-0000-4000-8000-000000000034", collectionId: BATTLE_PACK + "fire", count: 5 };
  local = purchaseLocalCardPack(local, pack.id, pack.count, pack.collectionId).progress;
  commitLocalProgressOperation(storage, pack, local);
  const x = change(local.battle, "fire");
  const o = change(local.battle, "ice", "o");
  x.presets.choices[0][1][4] = "fuse";
  o.presets.choices[0][0][4] = "sleet";
  queue(save([x, o]));
  queue(record(loadout(local.battle, "x")));
  const pending = readProgressOperations(storage);
  assert.equal(pending.length, 5);
  const interrupted = new Set([purchase.id, pack.id, pending[4].id]);
  const sync = () => flushProgressOperations(storage, readLocalPlayerProgress(storage), async (op) => {
    if (op.type === "purchase") await purchaseCollectionPack(db, owner, op.id, op.count, op.collectionId, op.progressionVersion);
    else await run(op.input, op.id);
    if (interrupted.delete(op.id)) throw new Error("lost-response");
    const { state } = await readElementProgress(db, owner);
    const coins = sqlite.prepare("SELECT coins FROM wallets").get().coins;
    return { progress: { accountId: owner, ...state, coins, battle: storedBattle(items(), state.battle) } };
  });
  for (const index of [0, 2, 4]) {
    await assert.rejects(sync(), /lost-response/);
    assert.deepEqual(readProgressOperations(storage), pending.slice(index));
    assert.deepEqual(readLocalPlayerProgress(storage).battle, local.battle);
  }
  const done = await sync();
  assert.deepEqual(readProgressOperations(storage), []);
  assert.deepEqual(done.deckLibrary, old.deckLibrary);
  assert.equal(done.coins, 1700);
  assert.equal(done.coins, local.coins);
  const confirmed = structuredClone(local.passes);
  for (const id of ["regular", "ice"]) {
    assert.equal(confirmed[id].pendingPath, true);
    delete confirmed[id].pendingPath;
  }
  assert.deepEqual(done.passes, confirmed);
  assert.equal(done.passes.fire.xp, 135);
  assert.deepEqual(done.battle, local.battle);
  assert.deepEqual(items().sort(), ["place-around-freeze", BATTLE_PACK + "fuse"]);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM reward_ledger").get().n, 2);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM progression_operations").get().n, 5);
});

test("both builds for both players in all seven collections round-trip through real request and database formats", async (t) => {
  const { db, run } = fixture(t);
  let progress = initialLocalPlayerProgress();
  for (const deck of deckList) {
    const second = change(progress.battle, deck, "o");
    second.presets.index = 1;
    second.presets.choices[1][1].reverse();
    const operationId = crypto.randomUUID();
    const body = JSON.stringify({ operationId, ...save([change(progress.battle, deck), second]) });
    const parsed = parseProgressionInput(body);
    await run(parsed, parsed.operationId);
    progress = applyLocalProgressionAction(progress, parsed).progress;
  }
  const { state } = await readElementProgress(db, owner);
  const battle = storedBattle([], state.battle);
  assert.deepEqual(battle, progress.battle);
  for (const seat of ["x", "o"]) {
    assert.equal(Object.keys(battle.lineup.presets[seat]).length, 7);
    for (const deck of deckList) {
      const pair = battle.lineup.presets[seat][deck];
      assert.equal(pair.choices.length, 2);
      assert.equal(pair.index, Number(seat === "o"));
      for (const build of pair.choices) validateBuild(deck, build);
    }
  }
});

test("switching decks from an older client snapshot preserves the newer presets already in the database", async (t) => {
  const { db, run } = fixture(t);
  const local = initialLocalPlayerProgress();
  const select = save({ seat: "x", deck: "fire" });
  const remote = change(local.battle, "fire");
  remote.presets.choices[1][0].reverse();
  remote.presets.index = 1;
  await run(save(remote));
  await run(save({ seat: "x", deck: "stone" }));
  await run(select);
  const { state } = await readElementProgress(db, owner);
  assert.equal(state.battle.lineup.x, "fire");
  assert.deepEqual(state.battle.lineup.presets.x.fire, remote.presets);
  for (const bad of [{ seat: "y", deck: "fire" }, { seat: "o", deck: "bad" }, { seat: "x", deck: "ice", presets: null },
    { seat: "x", deck: "fire", cards: [] }, [{ seat: "o", deck: "fire" }, { seat: "o", deck: "ice" }]]) {
    assert.throws(() => applyLocalProgressionAction(local, save(bad)), /invalid-build/);
    await assert.rejects(run(save(bad)), /invalid-build/);
  }
  assert.deepEqual((await readElementProgress(db, owner)).state, state);
});
