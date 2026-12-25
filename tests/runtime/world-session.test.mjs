import * as savedDecks from "../../app/game/saved-decks.ts";
import * as catalog from "../../app/game/duel/catalog.ts";
import * as records from "../../app/game/round-progression.ts";
import * as proofs from "../../app/game/duel/record.ts";
import * as paths from "../../app/game/path-rewards.ts";
import assert from "node:assert/strict";
import test from "node:test";
import * as collections from "../../app/game/collections.ts";
import * as cards from "../../app/game/cards.ts";
import * as localProgress from "../../app/game/local-player-progress.ts";
import * as queue from "../../app/game/progress-operation-queue.ts";
import * as operationGate from "../../app/game/account-operation-gate.ts";
import * as cardPurchase from "../../app/game/card-purchase.ts";
import * as elementProgress from "../../app/game/element-progression.ts";
import * as localCommit from "../../app/game/local-progress-commit.ts";
import { createAnimationClock, createHookRuntime, flushMicrotasks, jsxRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";
import { LOCAL_STATE_KEY } from "../../app/game/local-state.ts";
import { memoryStorage, deferred } from "../helpers/frontend-runtime.mjs";
import * as sync from "../../app/game/progress-sync.ts";
import * as errors from "../../app/game/progress-request-error.ts";

function sessionFixture(client, storage = memoryStorage()) {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  clock.globals.window.localStorage = storage;
  const noop = () => undefined;
  const gates = [];
  let restoreCloud;
  const react = { ...hooks.react, createContext: () => ({ Provider: "session-provider" }) };
  const progression = loadFrontendModule("app/components/game/hooks/useElementProgression.ts", {
    "../../../game/round-progression": records,
    "../../../game/duel/record": proofs,
    "../../../game/path-rewards": paths,
    react, "../../../game/element-progression": elementProgress, "../../../game/saved-decks": savedDecks,
    "../../../game/duel/catalog": catalog, "../../../game/local-player-progress": localProgress,
  }, { crypto });
  const events = { addEventListener: noop, removeEventListener: noop };
  const cloud = client && loadFrontendModule("app/components/game/hooks/useCloudAccount.ts", {
    react, "../../../game/player-progress-client": client, "../../../game/progress-operation-queue": queue,
    "../../../game/progress-sync": sync, "../../../game/progress-request-error": errors,
  }, { window: { ...clock.globals.window, ...events }, document: events });
  const { usePlayerCollection } = loadFrontendModule("app/components/game/hooks/usePlayerCollection.ts", {
    react,
    "../../../game/collections": collections, "../../../game/duel/catalog": catalog,
    "../../../game/cards": cards,
    "../../../game/local-player-progress": localProgress,
    "../../../game/progress-operation-queue": queue,
    "../../../game/account-operation-gate": { createAccountOperationGate: () => {
      const gate = operationGate.createAccountOperationGate(); gates.push(gate); return gate;
    } },
    "./useCloudAccount": cloud ?? { useCloudAccount: (apply, gate) => {
      restoreCloud = apply;
      return { assertMutable: () => gate.assertMutable(), requestSync: noop, mutationsBlocked: false };
    } },
    "../../../game/card-purchase": cardPurchase,
    "../../../game/element-progression": elementProgress,
    "../../../game/local-progress-commit": localCommit,
    "./useElementProgression": progression,
    "./usePlayBilling": { usePlayBilling: () => ({ android: false }) },
  }, { ...clock.globals, crypto });
  const { GameSessionProvider } = loadFrontendModule("app/components/game/GameSessionProvider.tsx", {
    react, "react/jsx-runtime": jsxRuntime,
    "./hooks/useAppActivity": { useAppActivity: () => true },
    "./hooks/useGameAudio": { useGameAudio: () => ({ playSfx: noop }) },
    "./hooks/usePlayerCollection": { usePlayerCollection },
  });
  const render = (world) => {
    const element = hooks.render(() => GameSessionProvider({ children: { world } }));
    hooks.commit();
    return element.props.value;
  };
  return { hooks, clock, storage, gates, render, GameSessionProvider, restore: (progress) => restoreCloud(progress) };
}

test("a pending Plus reward keeps its owner across TTTR and return, preserving newer profile state", async () => {
  const f = sessionFixture();
  f.render("tttp");
  await f.clock.tickTimer();
  const initial = f.render("tttp");
  const attempt = initial.collection.beginRewardAd();
  assert.ok(attempt);
  f.render("tttr");
  const returned = f.render("tttp");
  assert.equal(f.gates.length, 1);
  assert.throws(() => f.gates[0].beginTransition(), /account-operation-pending/);
  returned.collection.changeName("NEW PROFILE");
  attempt.complete(true);
  attempt.complete(true);
  const saved = localProgress.readLocalPlayerProgress(f.storage);
  assert.equal(saved.nickname, "NEW PROFILE");
  assert.equal(saved.coins, localProgress.initialLocalPlayerProgress().coins + cardPurchase.CARD_PRICE);
  assert.equal(queue.readProgressOperations(f.storage).filter((entry) => entry.type === "reward-ad").length, 1);
  const release = f.gates[0].beginTransition();
  release();
  f.hooks.unmount();
});

test("the application session wraps the dynamic world selection instead of mounting in a scene", () => {
  const f = sessionFixture();
  const access = () => null;
  const { GameClient } = loadFrontendModule("app/components/GameClient.tsx", {
    "react/jsx-runtime": jsxRuntime,
    "./ProgressAccess": { ProgressAccess: access },
    "./game/hooks/useGameWorld": { useGameWorld: () => { throw new Error("world selector is inside the provider"); } },
    "./game/WorldLoading": { WorldLoading: () => null },
    "./game/DeferredScreen": { DeferredScreen: () => null },
    "./game/GameSessionProvider": { GameSessionProvider: f.GameSessionProvider },
    "../game/localization": { useLocalization: () => ({ language: "ru" }) },
  });
  const root = GameClient();
  assert.equal(root.type, access);
  assert.equal(root.props.children.type, f.GameSessionProvider);
  assert.equal(typeof root.props.children.props.children.props.children.type, "function");
});

test("initial guest sync keeps the active match, while switching real profiles invalidates it", async () => {
  const f = sessionFixture();
  f.render("tttp");
  await f.clock.tickTimer();
  const scene = () => f.render("tttp").collection.owner;
  const before = scene();
  const guest = { ...localProgress.initialLocalPlayerProgress(), accountId: "guest" };
  f.restore(guest);
  assert.equal(scene(), before);
  f.restore({ ...guest, coins: 170 });
  assert.equal(scene(), before);
  f.restore({ ...guest, accountId: "second" });
  assert.notEqual(scene(), before);
  f.hooks.unmount();
});

test("incompatible cloud builds do not replace the usable local collection", async () => {
  const f = sessionFixture();
  f.render("tttp");
  await f.clock.tickTimer();
  const valid = localProgress.readLocalPlayerProgress(f.storage);
  const unsupported = { ...valid, battle: { ...valid.battle, version: 99 } };
  assert.throws(() => f.restore(unsupported), /unsupported-battle-version/);
  assert.deepEqual(localProgress.readLocalPlayerProgress(f.storage), valid);
  f.hooks.unmount();
});

test("an unreadable newer save is preserved before starting a local session or a cloud sync", async () => {
  const localStorage = memoryStorage();
  const snapshot = localProgress.initialLocalPlayerProgress();
  snapshot.battle.version = 99;
  const raw = JSON.stringify({ version: 3, snapshot, operations: [] });
  localStorage.setItem(LOCAL_STATE_KEY, raw);
  const hooks = createHookRuntime(), clock = createAnimationClock();
  const { ProgressAccess } = loadFrontendModule("app/components/ProgressAccess.tsx", {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../game/local-player-progress": localProgress,
  }, { window: { ...clock.globals.window, localStorage }, navigator: { locks: { request: (_name, hold) => hold() } } });
  function render() {
    const view = hooks.render(() => ProgressAccess({ children: "session" }));
    hooks.commit();
    return view;
  }
  render();
  await flushMicrotasks();
  const view = render();
  assert.equal(view.props?.role, "alert");
  assert.match(view.props.children, /сохранение/);
  assert.equal(localStorage.getItem(LOCAL_STATE_KEY), raw);
  hooks.unmount();
  assert.equal(clock.timers.size, 0);
});

test("an unrecordable round cannot credit XP or trap later operations in FIFO", async () => {
  const f = sessionFixture();
  f.render("tttp");
  await f.clock.tickTimer();
  const { progression } = f.render("tttp").collection;
  const deck = catalog.loadout(progression.battle, "x");
  const proof = { v: 1, seed: crypto.randomUUID(), first: 1, round: 1, viewer: 1,
    opponent: catalog.loadout(progression.battle, "o"), commands: Array.from({ length: 2050 }, () => ({ end: true })) };
  await assert.rejects(progression.recordRound(crypto.randomUUID(), deck, "win", "bot", proof), /invalid-round-record/);
  assert.equal(localProgress.readLocalPlayerProgress(f.storage).passes.regular.xp, 0);
  assert.ok(progression.saveBuild({ seat: "x", deck: "fire" }));
  assert.deepEqual(queue.readProgressOperations(f.storage).map(op => op.input.type), ["save-build"]);
  f.hooks.unmount();
});

test("a saved build and both results use one profile, the played cards and the original operation order", async () => {
  const f = sessionFixture();
  f.render("tttp");
  await f.clock.tickTimer();
  const read = () => f.render("tttp").collection.progression;
  const initial = { ...localProgress.initialLocalPlayerProgress(), accountId: "guest" };
  f.restore(initial);
  const x = { seat: "x", deck: "storm", presets: catalog.battlePresets(read().battle, "x", "storm") };
  assert.ok(read().saveBuild(x));
  const deck = catalog.loadout(read().battle, "x");
  assert.equal(deck.deck, "storm");
  const pending = read().recordRound(crypto.randomUUID(), deck, "win", "bot");
  assert.ok(read().saveBuild({ seat: "x", deck: "fire", presets: catalog.battlePresets(read().battle, "x", "fire") }));
  const loss = read().recordRound(crypto.randomUUID(), deck, "loss", "bot");
  await Promise.all([pending, loss]);
  const { battle, passes } = localProgress.readLocalPlayerProgress(f.storage);
  assert.equal(battle.lineup.x, "fire");
  assert.equal(passes.storm.xp, 16);
  assert.equal(passes.regular.xp, 24);
  assert.equal(passes.fire.xp, 0);
  assert.deepEqual(read().passes, passes);
  const operations = queue.readProgressOperations(f.storage);
  assert.deepEqual(operations.map((op) => op.input.type), ["save-build", "save-build", "record-round", "record-round"]);
  for (const { input } of operations.slice(-2)) {
    assert.equal(input.accountId, "guest");
    assert.equal(input.battleVersion, 1);
    assert.deepEqual(input.loadout, deck);
  }
  f.hooks.unmount();
});

test("a profile switch before the round queue runs cannot write rewards to the next owner", async () => {
  const f = sessionFixture();
  f.render("tttp");
  await f.clock.tickTimer();
  const before = { ...localProgress.initialLocalPlayerProgress(), accountId: "old" };
  f.restore(before);
  const { progression } = f.render("tttp").collection;
  const pending = progression.recordRound(crypto.randomUUID(), catalog.loadout(progression.battle, "x"), "win", "bot");
  f.restore({ ...before, accountId: "new" });
  await assert.rejects(pending, /round-account-changed/);
  const restored = localProgress.readLocalPlayerProgress(f.storage);
  assert.equal(restored.accountId, "new");
  assert.equal(restored.passes.regular.xp, 0);
  assert.deepEqual(queue.readProgressOperations(f.storage), []);
  f.hooks.unmount();
});

test("a failed local write in an online round keeps the same id through retry and grants XP only once", async () => {
  const f = sessionFixture();
  f.render("tttp");
  await f.clock.tickTimer();
  f.restore({ ...localProgress.initialLocalPlayerProgress(), accountId: "player" });
  const { progression } = f.render("tttp").collection;
  const hooks = createHookRuntime();
  const { useRoundProgression } = loadFrontendModule("app/components/game/hooks/useRoundProgression.ts", { react: hooks.react });
  const account = { viewer: 2, mode: "online", deck: catalog.loadout(progression.battle, "o"), record: progression.recordRound };
  const game = { phase: "round-over", roundWinner: 2 };
  const render = () => {
    const value = hooks.render(() => useRoundProgression(game, account));
    hooks.commit();
    return value;
  };
  const write = f.storage.setItem;
  let attempt;
  f.storage.setItem = (key, value) => {
    if (key === LOCAL_STATE_KEY) attempt = JSON.parse(value).operations[0];
    throw new Error("quota");
  };
  assert.ok(render().pending);
  await flushMicrotasks();
  const failed = render();
  assert.ok(failed.failed);
  assert.equal(queue.readProgressOperations(f.storage).length, 0);
  assert.equal(localProgress.readLocalPlayerProgress(f.storage).passes.echo.xp, 0);
  f.storage.setItem = write;
  failed.retry();
  failed.retry();
  await flushMicrotasks();
  const done = render();
  assert.equal(done.pending || done.failed, false);
  assert.deepEqual(queue.readProgressOperations(f.storage), [attempt]);
  assert.equal(attempt.input.accountId, "player");
  const { passes } = localProgress.readLocalPlayerProgress(f.storage);
  assert.equal(passes.echo.xp, 12);
  assert.equal(passes.regular.xp, 18);
  hooks.unmount();
  f.hooks.unmount();
});

test("the first frame uses the saved balance and build before any network call, even on a stalled or offline restart", async () => {
  const storage = memoryStorage();
  const saved = { ...localProgress.initialLocalPlayerProgress(), nickname: "Local", coins: 395, accountId: crypto.randomUUID() };
  saved.battle.lineup.x = "fire";
  localProgress.cacheLocalPlayerProgress(storage, saved);
  const network = deferred();
  let requests = 0;
  let prompts = 0;
  const client = {
    initializePlayerProgress() { requests++; return network.promise; },
    getGoogleAccountState: async () => null,
    connectGoogleAccount: () => { prompts++; },
    sendCloudProgressOperation: () => assert.fail("send while offline"),
  };
  const f = sessionFixture(client, storage);
  const current = () => f.render("tttp").collection;
  assert.equal(current().coins, 395);
  assert.equal(current().profileName, "Local");
  assert.equal(current().progression.battle.lineup.x, "fire");
  assert.equal(requests, 0);
  await f.clock.tickTimer();
  assert.equal(requests, 1);
  assert.equal(current().mutationsBlocked, false);
  const cards = catalog.loadout(current().progression.battle, "x");
  await current().progression.recordRound(crypto.randomUUID(), cards, "win", "bot");
  await current().buyCards(1, "fire");
  assert.equal(current().coins, 345);
  assert.equal(current().progression.passes.regular.xp, 18);
  assert.ok(current().progression.passes.fire.xp >= 12);
  const pending = queue.readProgressOperations(storage);
  assert.deepEqual(pending.map(op => op.type), ["progression", "purchase"]);
  f.hooks.unmount();
  network.resolve(saved);
  await flushMicrotasks();
  assert.equal(f.hooks.writesAfterUnmount(), 0);
  const again = sessionFixture({ ...client, initializePlayerProgress: async () => { throw new Error("offline"); } }, storage);
  const restarted = () => again.render("tttp").collection;
  assert.equal(restarted().coins, 345);
  await again.clock.tickTimer();
  assert.equal(restarted().syncState, "offline");
  assert.equal(restarted().mutationsBlocked, false);
  assert.equal(restarted().progression.passes.regular.xp, 18);
  assert.deepEqual(queue.readProgressOperations(storage), pending);
  assert.equal(prompts, 0);
  again.hooks.unmount();
  assert.equal(again.clock.timers.size, 0);
});

test("leaving settings unchanged does not enqueue a name for a former guest, actual edits persist once", async () => {
  const f = sessionFixture();
  const current = () => f.render("tttp").collection;
  current();
  await f.clock.tickTimer();
  current().saveProfile();
  current().changeName(current().profileName);
  current().saveProfile();
  assert.deepEqual(queue.readProgressOperations(f.storage), []);
  current().changeName("Edited");
  current().changeName("Edited name");
  current().saveProfile();
  current().saveProfile();
  const pending = queue.readProgressOperations(f.storage);
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0].input, { nickname: "Edited name" });
  assert.equal(localProgress.readLocalPlayerProgress(f.storage).nickname, "Edited name");
  f.hooks.unmount();
});

function switchingFixture() {
  const storage = memoryStorage();
  const a = { ...localProgress.initialLocalPlayerProgress(), nickname: "Guest", accountId: "guest-a" };
  const b = { ...a, accountId: "player-b", nickname: "Owner", coins: 840 };
  storage.setItem("tttp-cloud-account", a.accountId);
  localProgress.cacheLocalPlayerProgress(storage, a);
  let scenario = "lost";
  const client = {
    async initializePlayerProgress() {
      if (scenario === "expired") throw new errors.ProgressRequestError("account-session-expired", 401);
      if (scenario === "offline") throw new errors.ProgressRequestError("unavailable", 503, 60_000);
      return scenario === "recovered" ? b : a;
    },
    async getGoogleAccountState() { return { available: true, linked: false, email: null }; },
    async connectGoogleAccount() {
      const state = JSON.parse(storage.getItem(LOCAL_STATE_KEY));
      storage.setItem(LOCAL_STATE_KEY, JSON.stringify({ ...state, cloud: { version: 1, selecting: true } }));
      if (scenario === "lost") {
        scenario = "expired";
        throw new Error("lost reply after rotation");
      }
      scenario = "offline";
      storage.setItem("tttp-cloud-account", b.accountId);
      return { progress: b, email: null, linked: true, switched: true };
    },
    async sendCloudProgressOperation() { assert.fail("stale operation"); },
  };
  const f = sessionFixture(client, storage);
  return { ...f, client, current: () => f.render("tttp").collection, set: value => { scenario = value; } };
}

test("a lost switch response rechecks the old session and a verified switch immediately publishes the new balance", async () => {
  const f = switchingFixture();
  f.current();
  await f.clock.tickTimer();
  assert.equal(f.current().coins, 220);
  await f.current().connectGoogle();
  await flushMicrotasks();
  f.current().saveProfile();
  assert.deepEqual(queue.readProgressOperations(f.storage), []);
  assert.equal(f.current().mutationsBlocked, true);
  assert.equal(f.current().syncState, "auth-required");
  await f.current().connectGoogle();
  assert.equal(f.current().profileName, "Owner");
  assert.equal(f.current().coins, 840);
  assert.equal(f.current().mutationsBlocked, false);
  assert.equal(localProgress.readLocalPlayerProgress(f.storage).accountId, "player-b");
  assert.equal(JSON.parse(f.storage.getItem(LOCAL_STATE_KEY)).cloud.selecting, undefined);
  f.hooks.unmount();
});

test("a failed new snapshot write keeps the previous account read-only through restart until its owner is known", async () => {
  const f = switchingFixture();
  f.current();
  await f.clock.tickTimer();
  f.set("expired");
  await f.current().synchronize();
  const write = f.storage.setItem;
  f.storage.setItem = (key, value) => {
    if (key === LOCAL_STATE_KEY && JSON.parse(value).snapshot?.accountId === "player-b") throw new Error("out of space");
    write(key, value);
  };
  await f.current().connectGoogle();
  await flushMicrotasks();
  assert.equal(f.current().mutationsBlocked, true);
  await f.current().buyCards(1, "fire");
  assert.equal(f.current().beginRewardAd(), null);
  assert.deepEqual(queue.readProgressOperations(f.storage), []);
  f.hooks.unmount();
  f.storage.setItem = write;
  f.set("recovered");
  const restart = sessionFixture(f.client, f.storage);
  const local = () => restart.render("tttp").collection;
  assert.equal(local().mutationsBlocked, true);
  await restart.clock.tickTimer();
  assert.equal(local().mutationsBlocked, false);
  assert.equal(local().coins, 840);
  assert.equal(localProgress.readLocalPlayerProgress(f.storage).accountId, "player-b");
  restart.hooks.unmount();
});

test("renaming while offline does not replace a queued selection from the previous profile editor", async () => {
  const f = sessionFixture();
  const current = () => f.render("tttp").collection;
  current();
  await f.clock.tickTimer();
  const saved = { id: crypto.randomUUID(), type: "profile", input: { selectedKinds: [...cards.STARTER_SELECTED_KINDS] } };
  queue.enqueueProgressOperation(f.storage, saved);
  current().changeName("New name");
  current().saveProfile();
  const operations = queue.readProgressOperations(f.storage);
  assert.deepEqual(operations[0], saved);
  assert.equal(operations[1].input.nickname, "New name");
  f.hooks.unmount();
});
