import assert from "node:assert/strict";
import test from "node:test";
import { element, elements } from "../helpers/elements.mjs";
import * as battle from "../../app/game/duel/battle.ts";
import * as transition from "../../app/game/round-transition.ts";
import { createAnimationClock, createHookRuntime, jsxRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

function result(mode, viewer = 1) {
  const clock = createAnimationClock(), hooks = createHookRuntime();
  const options = { x: "fire", o: "stone", match: true, unlock: "split", deal: { seed: "progress" } };
  const table = battle.duel(options);
  table.game = { ...table.game, phase: "round-over", roundWinner: 1, completedRounds: 1, roundWins: { 1: 1, 2: 0 } };
  const next = battle.duel(options, table.game);
  const peer = mode === "online" ? {} : undefined;
  let active = true;
  const { Finish, damageText } = loadFrontendModule("app/components/game/duel/dialogs.tsx", {
    "./show-time": loadFrontendModule("app/components/game/duel/show-time.ts", {}, clock.globals),
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../Primitives": {}, "../GameOverlays": { ResultAnimation: "match-art" },
    "../window-motion": {}, "../../../game/round-transition": transition, "../../../game/duel/presets": {},
    "../../../game/duel/battle": battle,
    "../../../game/duel/cards": {}, "./presentation": { useDuelUI: () => ({ active, en: false, onMenu() {}, session: { mode, viewer, peer, experience: (progress, draw, auto, final, stage) => jsxRuntime.jsx("rewards", { stage, progress }) } }) },
    "./text": { duelText: () => ({ name: () => "Центр" }) }, "./ink": {}, "../../../game/duel/puzzles": {},
  }, clock.globals);
  const rounds = [];
  function render(closed, progress, visible = true) {
    active = visible;
    if (peer) peer.closed = closed;
    const outcome = Finish({ table, next, progress, advance: () => rounds.push(next) });
    const panel = hooks.render(outcome.type, outcome.props);
    hooks.commit();
    return panel;
  }
  async function actions(progress) {
    let sheet = render(undefined, progress);
    for (let i = 0; sheet.props.stage !== "actions" && i < 95; i++) {
      await clock.tickFrame(50);
      sheet = render(undefined, progress);
    }
    assert.equal(sheet.props.stage, "actions");
    return sheet;
  }
  return { clock, hooks, render, rounds, table, damageText, actions };
}

test("all three outcomes play the collision before gains, then replace it with actions", async () => {
  for (const final of [true, false]) for (const winner of [null, 1, 2]) {
    const f = result("bot");
    Object.assign(f.table.game, { phase: final ? "game-over" : "round-over", roundWinner: winner, gameWinner: final ? winner : null });
    const progress = { awards: [] };
    const first = f.render(undefined, progress);
    assert.equal(first.props.intro.type, "match-art");
    assert.equal(first.props.intro.props.tone, !winner ? "draw" : winner === 1 ? "victory" : "defeat");
    assert.equal(first.props.brief, !final);
    const stages = new Set();
    let sheet = first;
    for (let frame = 0; frame < 100 && sheet.props.stage !== "actions"; frame++) {
      stages.add(element(sheet, n => n.type === "rewards").props.stage);
      assert.equal(elements(sheet, n => n.type === "button").length, 0);
      await f.clock.tickFrame(50);
      sheet = f.render(undefined, progress);
    }
    assert.deepEqual([...stages], ["show", "fly", "land"]);
    assert.equal(sheet.props.stage, "actions");
    assert.equal(sheet.props.intro, undefined);
    assert.equal(element(sheet, n => n.props.className === "primary-button").props.children, final ? "Реванш" : "Начать раунд");
    assert.equal(f.clock.frames.size, 0);
    f.hooks.unmount();
  }
});

test("late frames, background time and stale callbacks cannot swallow the collision or repeat the transfer", async () => {
  const f = result("bot");
  f.render();
  for (let i = 0; i < 8; i++) await f.clock.tickFrame(1200);
  assert.equal(f.render().props.stage, "show");
  const [stale] = f.clock.frames.values();
  f.render(undefined, undefined, false);
  assert.equal(f.clock.frames.size, 0);
  stale(1_000_000);
  await f.clock.tickFrame(1_000_000);
  assert.equal(f.render().props.stage, "show");
  for (let i = 0; i < 18; i++) await f.clock.tickFrame(50);
  assert.equal(f.render().props.stage, "fly");
  f.hooks.unmount();
  assert.equal(f.clock.frames.size, 0);
  assert.equal(f.hooks.writesAfterUnmount(), 0);
});

test("reduced motion presents the gains without a flight and still separates the two panels", async () => {
  const f = result("bot");
  f.clock.globals.window.matchMedia = () => ({ matches: true });
  assert.equal(f.render().props.stage, "show");
  await f.clock.tickFrame();
  assert.equal(f.render().props.stage, "land");
  assert.ok((await f.actions()).props.children);
  f.hooks.unmount();
});

test("a surviving anchor reduces base damage but preserves the large group bonus", () => {
  const f = result("bot");
  const table = { ...f.table, bonus: true, bonusSource: null, lastCells: [0,1,2], game: { lastGain: 2 } };
  assert.equal(f.damageText(table, false), "2 урона · Опора уцелела");
  assert.equal(f.damageText(table, true, true), "2 damage · Anchor held");
  table.lastCells.push(3);
  table.game.lastGain = 5;
  table.bonusSource = "center";
  assert.equal(f.damageText(table, false, true), "5 урона (3 + 1 + 1) · Опора уцелела");
  f.hooks.unmount();
});

test("both online players advance once to the same round after the result, offline players choose when to continue", async () => {
  const clients = [result("online", 1), result("online", 2)];
  for (const f of clients) {
    f.render();
    assert.equal(f.clock.timers.size, 0);
    await f.actions();
    f.render();
    assert.equal(f.clock.timers.size, 1);
    assert.equal([...f.clock.timers.values()][0].duration, transition.ONLINE_ROUND_PAUSE_MS);
    await f.clock.tickTimer();
    assert.equal(f.rounds.length, 1);
    assert.equal(f.rounds[0].game.scoreToWin, 15);
    assert.equal(f.rounds[0].game.turn, 2);
    f.hooks.unmount();
  }
  assert.deepEqual(clients[0].rounds, clients[1].rounds);
  for (const mode of ["local", "bot"]) {
    const f = result(mode);
    await f.actions();
    assert.equal(f.clock.timers.size, 0);
    f.hooks.unmount();
  }
});

test("a completed round stays visible on disconnect without starting an abandoned next round", async () => {
  for (const reason of ["opponent-left", "error", "unmount"]) {
    const f = result("online");
    await f.actions();
    const [timer] = f.clock.timers.values();
    if (reason === "unmount") f.hooks.unmount();
    else assert.equal(f.render(reason).props.title, reason === "error" ? "Связь прервалась" : "Соперник вышел");
    assert.equal(f.clock.timers.size, 0);
    timer.callback();
    assert.equal(f.rounds.length, 0);
    f.hooks.unmount();
  }
});

test("online auto-advance preserves the retry until the result is committed or explicitly skipped", async () => {
  const f = result("online");
  f.render(undefined, { pending: true });
  assert.equal(f.clock.timers.size, 0);
  f.render(undefined, { failed: true });
  assert.equal(f.clock.timers.size, 0);
  f.render(undefined, { pending: true });
  assert.equal(f.clock.timers.size, 0);
  await f.actions({ pending: false, failed: false });
  assert.equal(f.clock.timers.size, 1);
  const [timer] = f.clock.timers.values();
  assert.equal(timer.duration, transition.ONLINE_ROUND_PAUSE_MS);
  await f.clock.tickTimer();
  assert.equal(f.rounds.length, 1);
  f.hooks.unmount();

  const skipped = result("online");
  const sheet = await skipped.actions({ failed: true });
  const button = element(sheet, n => n.type === "button" && n.props.children === "Продолжить без опыта");
  button.props.onClick();
  assert.equal(skipped.rounds.length, 1);
  assert.equal(skipped.clock.timers.size, 0);
  skipped.hooks.unmount();
});

test("late awards get time to enter and fly even after the whole collision elapsed", async () => {
  const f = result("bot");
  const pending = { pending: true, awards: [] };
  const earned = { pending: false, awards: [{ collectionId: "regular", before: 12, after: 15, amount: 3 }] };
  f.render(undefined, pending);
  for (let i = 0; i < 51; i++) await f.clock.tickFrame(50);
  assert.equal(f.render(undefined, earned).props.stage, "show");
  await f.clock.tickFrame(50);
  assert.equal(f.render(undefined, earned).props.stage, "fly");
  for (let i = 0; i < 18; i++) await f.clock.tickFrame(50);
  assert.equal(f.render(undefined, earned).props.stage, "fly");
  for (let i = 0; i < 7; i++) await f.clock.tickFrame(50);
  assert.equal(f.render(undefined, earned).props.stage, "land");
  const sheet = await f.actions(earned);
  assert.equal(sheet.props.stage, "actions");
  f.hooks.unmount();
});

test("the result clock owns its CSS effects across stalls, cancellation and resumption", async () => {
  const clock = createAnimationClock();
  class CSSAnimation {
    constructor(name) {
      this.animationName = name;
      this.currentTime = 5000;
      this.paused = false;
    }
    pause() { this.paused = true; }
  }
  const cue = new CSSAnimation("result-impact-burst");
  const other = new CSSAnimation("pass-shine");
  const panel = {
    getAnimations(options) {
      assert.equal(options.subtree, true);
      return [cue, other, { animationName: cue.animationName }];
    },
  };
  const { showTime } = loadFrontendModule("app/components/game/duel/show-time.ts", {}, { ...clock.globals, CSSAnimation });
  const timeline = { elapsed: 0 };
  const order = [];
  const start = () => showTime(panel, timeline, 125, /^result-/, () => order.push("end"), ms => order.push(ms));
  const stop = start();
  assert.ok(cue.paused);
  assert.equal(cue.currentTime, 0);
  assert.equal(other.paused, false);
  await clock.tickFrame(5000);
  assert.equal(cue.currentTime, 50);
  const stale = [...clock.frames.values()][0];
  stop();
  await clock.tickFrame(5000);
  cue.currentTime = 400;
  const cancel = start();
  assert.equal(cue.currentTime, 50);
  stale(30000);
  assert.equal(cue.currentTime, 50);
  await clock.tickFrame(25);
  await clock.tickFrame(50);
  assert.deepEqual(order, [50, 75, 125, "end"]);
  assert.equal(cue.currentTime, 125);
  assert.equal(other.currentTime, 5000);
  cancel();
  assert.equal(clock.frames.size, 0);
});
