import assert from "node:assert/strict";
import test from "node:test";
import * as catalog from "../../app/game/duel/catalog.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as battle from "../../app/game/duel/battle.ts";
import * as presets from "../../app/game/duel/presets.ts";
import * as puzzles from "../../app/game/duel/puzzles.ts";
import { element } from "../helpers/elements.mjs";
import * as engine from "../../app/game/engine.ts";
import * as presentation from "../../app/game/game-presentation.ts";
import * as roguelike from "../../app/game/roguelike.ts";
import * as progressPolicy from "../../app/game/roguelite-progress.ts";
import * as progressStorage from "../../app/game/roguelite-storage.ts";
import { createAnimationClock, createHookRuntime, flushMicrotasks, jsxRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";
import { memoryStorage } from "../helpers/frontend-runtime.mjs";

function runtimeFixture() {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const starts = [];
  const results = [];
  const noop = () => undefined;
  const { GameRuntime } = loadFrontendModule("app/components/GameRuntime.tsx", {
    react: hooks.react, "react/jsx-runtime": jsxRuntime,
    "../game/engine": { ...engine, playCard: (game) => ({ ...game, phase: "game-over", roundWinner: 1, gameWinner: 1 }) },
    "../game/game-presentation": presentation,
    "../game/roguelike": roguelike,
    "./game/GameScene": { GameScene: noop },
    "./game/hooks/useDamageSequence": { useDamageSequence: () => ({ flights: [], clearFlights: noop, setCellRef: noop, setHealthRef: noop, previewDamage: {} }) },
    "./game/hooks/useCardDrag": { useCardDrag: (game, _human, _board, _can, play) => ({ clearDrag: noop, begin: () => play(game.hands[1][0].id, 0) }) },
    "./game/hooks/useScenePattern": { useScenePattern: noop },
    "./game/hooks/useGamePhaseEffects": { useGamePhaseEffects: noop },
    "./game/hooks/useOpponentTurns": { useOpponentTurns: noop },
    "./game/hooks/useTurnBanner": { useTurnBanner: () => ({ hide: noop, show: noop, player: null }) },
  }, { ...clock.globals, crypto, document: { body: { dataset: {} } } });
  const props = {
    active: true,
    audio: { playSfx: noop },
    onRogueliteStart: (id) => { starts.push(id); return true; },
    onRogueliteResult: (...args) => { results.push(args); return true; },
    renderExperience: () => null,
    renderNavigation: (v) => v,
  };
  const render = () => { const element = hooks.render(() => GameRuntime(props)); hooks.commit(); return element; };
  return { render, hooks, clock, starts, results, props };
}

test("TTTR ignores Plus launches and submits stage results on continue", async () => {
  const f = runtimeFixture();
  let scene = f.render();
  scene.props.onStart("bot");
  assert.equal(f.render().props.screen, "menu");
  scene.props.onStart("roguelike");
  scene = f.render();
  assert.equal(scene.props.roguelike.status, "playing");
  assert.equal(f.starts.length, 1);
  scene.props.onCardDown();
  scene = f.render();
  assert.equal(scene.props.game.phase, "game-over");
  while (f.clock.timers.size) await f.clock.tickTimer();
  assert.equal(f.results.length, 0);
  scene.props.onContinue();
  scene = f.render();
  assert.equal(f.results.length, 1);
  assert.equal(f.results[0][0], f.starts[0]);
  assert.equal(scene.props.roguelike.victories, 1);
  assert.equal(scene.props.roguelike.status, "reward");
  f.hooks.unmount();
});

for (const mode of ["bot", "local", "online"]) {
  test("Plus menu launches " + mode + " with the saved cards and awards the correct account once", async () => {
    const hooks = createHookRuntime();
    const clock = createAnimationClock();
    const records = [];
    const progression = {
      battle: catalog.battleCollection([]),
      passes: { regular: { xp: 0 } },
      recordRound: async (...args) => { records.push(args); return []; },
    };
    progression.battle.lineup = { x: "air", o: "fire" };
    const collection = { owner: "account", progression };
    const { PlusWorld } = loadFrontendModule("app/components/game/PlusWorld.tsx", {
      react: hooks.react, "react/jsx-runtime": jsxRuntime, "./GameNavigation": { GameNavigation: "nav" },
      "../../game/photon-config": { isPhotonConfigured: () => true, PHOTON_GAME_CONFIG: {} },
      "./GameSessionProvider": { useGameSession: () => ({ active: true, collection, audio: { playSfx() {} } }) },
      "./hooks/useScenePattern": { useScenePattern() {} },
    });
    const main = () => hooks.render(PlusWorld, { worldControls: {} }).props;
    assert.equal(main().screen, "menu");
    main().onStart(mode);
    const launch = main();
    assert.equal(launch.mode, mode);
    assert.equal(launch.screen, "game");

    const scene = createHookRuntime();
    const game = createHookRuntime();
    const { Duel, splitDefaults } = loadFrontendModule("app/components/game/duel/Duel.tsx", {
      react: game.react, "react/jsx-runtime": jsxRuntime, "../../../game/duel/battle": battle,
      "../../../game/duel/presets": presets, "../../../game/duel/puzzles": puzzles,
      "./presentation": { useDuelUI: () => ({ session }) }, "./play": { Play: "play" },
      "./style.css": {}, "./ink.css": {}, "./mobile.css": {}, "./deck-editor.css": {},
    });
    const local = catalog.loadout(progression.battle, "x");
    const opponent = catalog.loadout(progression.battle, "o");
    const link = { match: { x: opponent, o: local, side: 2, id: "shared" } };
    const { PlusScreen } = loadFrontendModule("app/components/game/duel/PlusScreen.tsx", {
      react: scene.react, "react/jsx-runtime": jsxRuntime, "../../../game/localization": { useLocalization: () => ({ language: "ru" }) },
      "../../../game/duel/catalog": catalog, "../MatchmakingScreen": {}, "../RoundExperience": { RoundExperience: "experience" },
      "../hooks/usePhotonGame": { usePhotonGame: () => ({ network: { phase: "ready" }, link }) },
      "./Duel": { Duel, splitDefaults }, "./dialogs": {}, "./Lineup": { Lineup: "lineup" }, "./Guide": {}, "./screen.css": {},
      "./presentation": { DuelPresentation: { Provider: "provider" } },
    });
    let match = scene.render(PlusScreen, { ...launch, entry: launch.screen, progression });
    if (mode === "online") {
      const component = match.props.children;
      match = component.type(component.props);
    }
    const { value: { session }, children } = match.type(match.props).props;
    assert.equal(session.tips?.enabled, mode === "bot" ? true : undefined);
    assert.equal(session.experience({}, false, mode === "online", false).props.lineup, undefined);
    const final = session.experience({}, false, false, true).props;
    if (mode === "online") assert.equal(final.lineup, undefined);
    else {
      const close = () => {};
      const picker = final.lineup(close);
      assert.equal(picker.type, "lineup");
      assert.equal(picker.props.back, close);
      assert.equal(picker.props.progression, progression);
      assert.equal(picker.props.onArchive, undefined);
    }
    const play = element(game.render(children.type, children.props), n => n.type === "play");
    const opening = play.props.start();
    assert.equal(play.props.strategy, "defend");
    play.props.open("pause");
    const pause = () => element(game.render(children.type, children.props), n => n.props.initial === "pause").props;
    const botSetting = pause().training;
    if (mode === "bot") {
      assert.equal(botSetting.enabled, false);
      botSetting.toggle();
      assert.equal(pause().training.enabled, true);
    } else assert.equal(botSetting, undefined);
    pause().close();
    const resumed = element(game.render(children.type, children.props), n => n.type === "play").props;
    assert.equal(resumed.strategy, mode === "bot" ? "direct" : "defend");
    assert.equal(resumed.start(), opening);
    assert.equal(resumed.seed, play.props.seed);
    assert.equal(opening.unlock, "split");
    assert.equal(opening.game.size, 3);
    assert.equal(opening.game.manaByPlayer[1], 0);
    assert.equal(session.viewer, mode === "online" ? 2 : 1);
    assert.deepEqual(opening.kits[session.viewer].pile, local.build[0]);
    assert.deepEqual(opening.kits[cards.other(session.viewer)].pile, opponent.build[0]);
    assert.equal(cards.dealt(opening.kits[session.viewer]).length, 3);

    const result = createHookRuntime();
    const { useRoundProgression } = loadFrontendModule("app/components/game/hooks/useRoundProgression.ts", { react: result.react }, { ...clock.globals, crypto });
    const settle = (round) => {
      const value = result.render(() => useRoundProgression(round, session));
      result.commit();
      return value;
    };
    settle(opening.game);
    assert.equal(records.length, 0);
    const end = { ...opening.game, phase: "round-over", roundWinner: session.viewer };
    settle(end);
    await flushMicrotasks();
    settle(end).retry();
    assert.equal(records.length, 1);
    assert.deepEqual(records[0].slice(1), [local, "win", mode]);
    if (mode === "bot") {
      const currentMatch = () => {
        const view = scene.render(PlusScreen, { ...launch, entry: launch.screen, progression });
        const { value, children } = view.type(view.props).props;
        const board = element(game.render(children.type, children.props), n => n.type === "play");
        return { session: value.session, play: board.props };
      };
      session.tips.toggle();
      assert.equal(currentMatch().session.tips.enabled, false);
      progression.passes.regular.xp = 10;
      const saved = catalog.battlePresets(progression.battle, "x", "air");
      saved.choices[0][0][2] = "cut";
      const updated = catalog.battleCollection(["cut"]);
      updated.lineup = { ...progression.battle.lineup, presets: { x: { air: saved } } };
      progression.battle = updated;
      const live = currentMatch();
      assert.deepEqual(live.session.deck, local);
      assert.deepEqual(live.play.start().kits[1].pile, local.build[0]);
      const next = live.play.prepare({ game: { ...end, completedRounds: 2 } });
      assert.deepEqual(next.kits[1].pile, local.build.flat());
      live.play.rematch();
      const replay = currentMatch();
      assert.equal(replay.play.start().game.turn, 2);
      assert.equal(replay.play.strategy, "direct");
      assert.deepEqual(replay.play.start().kits[1].pile, saved.choices[0][0]);
      assert.deepEqual(replay.session.deck.build, saved.choices[0]);
      assert.deepEqual(replay.session.opponent, opponent);
      assert.notEqual(replay.play.seed, live.play.seed);
      progression.battle = catalog.battleCollection([]);
      currentMatch().play.advance();
      const fresh = currentMatch();
      assert.equal(fresh.play.start().game.turn, 1);
      assert.equal(fresh.play.start().kits[1].deck, "basic");
      assert.equal(fresh.session.deck.deck, "basic");
    }
    launch.onMenu();
    assert.equal(main().screen, "menu");
    for (const owner of [game, scene, result, hooks]) owner.unmount();
  });
}

test("a failed XP submission retries with the same operation and unmount suppresses stale UI writes", async () => {
  const calls = [];
  let resolve;
  const hooks = createHookRuntime();
  const { useRoundProgression } = loadFrontendModule("app/components/game/hooks/useRoundProgression.ts", { react: hooks.react }, { crypto });
  const session = { mode: "local", viewer: 1, deck: catalog.loadout(catalog.battleCollection([]), "x"),
    record: async (id) => {
      calls.push(id);
      if (calls.length === 1) throw Error("offline");
      return new Promise(done => { resolve = done; });
    },
  };
  const render = () => {
    const result = hooks.render(() => useRoundProgression({ phase: "round-over", roundWinner: 2 }, session));
    hooks.commit();
    return result;
  };
  render();
  await flushMicrotasks();
  const failure = render();
  assert.ok(failure.failed);
  failure.retry();
  failure.retry();
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
  hooks.unmount();
  resolve([]);
  await flushMicrotasks();
  assert.equal(hooks.writesAfterUnmount(), 0);
});

test("TTTR cannot expose a started run or advance a result before its save succeeds", () => {
  const f = runtimeFixture();
  f.props.onRogueliteStart = () => false;
  let scene = f.render();
  scene.props.onStart("roguelike");
  assert.equal(f.render().props.screen, "menu");
  f.props.onRogueliteStart = () => true;
  scene = f.render();
  scene.props.onStart("roguelike");
  scene = f.render();
  scene.props.onCardDown();
  f.props.onRogueliteResult = () => false;
  scene = f.render();
  scene.props.onContinue();
  assert.equal(f.render().props.roguelike.status, "playing");
  scene.props.onMenu();
  assert.equal(f.render().props.game.phase, "game-over");
  f.hooks.unmount();
  assert.equal(f.clock.timers.size, 0);
});

test("TTTR storage failure retains the saved statistics and supports the same result retry", async () => {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const storage = memoryStorage();
  clock.globals.window.localStorage = storage;
  const { useRogueliteProgress } = loadFrontendModule("app/components/game/hooks/useRogueliteProgress.ts", {
    react: hooks.react,
    "../../../game/roguelite-progress": progressPolicy,
    "../../../game/roguelite-storage": progressStorage,
  }, clock.globals);
  const render = () => { const p = hooks.render(useRogueliteProgress); hooks.commit(); return p; };
  render();
  await clock.tickTimer();
  let p = render();
  assert.equal(p.start("saved-run"), true);
  const before = roguelike.createRoguelikeRun();
  const after = roguelike.resolveRoguelikeResult(before, 1);
  const saved = storage.getItem("tttr-progress-v1");
  const write = storage.setItem;
  storage.setItem = () => { throw new Error("quota exceeded"); };
  p = render();
  assert.equal(p.resolve("saved-run", before, after), false);
  assert.equal(render().progress.victories, 0);
  assert.equal(storage.getItem("tttr-progress-v1"), saved);
  storage.setItem = write;
  assert.equal(render().resolve("saved-run", before, after), true);
  p = render();
  assert.equal(p.progress.victories, 1);
  assert.equal(p.resolve("saved-run", before, after), true);
  assert.equal(render().progress.victories, 1);
  hooks.unmount();
});

test("a stale XP retry cannot submit a settled result after its local queue entry was acknowledged", async () => {
  let calls = 0;
  const hooks = createHookRuntime();
  const { useRoundProgression } = loadFrontendModule("app/components/game/hooks/useRoundProgression.ts", { react: hooks.react }, { crypto });
  const session = { mode: "bot", viewer: 1, deck: catalog.loadout(catalog.battleCollection([]), "x"),
    record: async () => {
      if (++calls === 1) throw Error("offline");
      return [{ collectionId: "regular", amount: 10 }];
    },
  };
  const render = () => {
    const result = hooks.render(() => useRoundProgression({ phase: "game-over", roundWinner: 2 }, session));
    hooks.commit();
    return result;
  };
  render();
  await flushMicrotasks();
  const failed = render();
  failed.retry();
  await flushMicrotasks();
  assert.equal(render().awards[0].amount, 10);
  failed.retry();
  assert.equal(calls, 2);
  hooks.unmount();
});
