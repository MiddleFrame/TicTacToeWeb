import assert from "node:assert/strict";
import test from "node:test";
import { element } from "../helpers/elements.mjs";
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
  const { Finish, RoundMark, damageText } = loadFrontendModule("app/components/game/duel/dialogs.tsx", {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../Primitives": {}, "../GameOverlays": { ResultAnimation: "match-art" },
    "../window-motion": {}, "../../../game/round-transition": transition, "../../../game/duel/presets": {},
    "../../../game/duel/battle": battle,
    "../../../game/duel/cards": {}, "./presentation": { useDuelUI: () => ({ en: false, onMenu() {}, session: { mode, viewer, peer, experience: () => null } }) },
    "./text": { duelText: () => ({ name: () => "Центр" }) }, "./ink": {}, "../../../game/duel/puzzles": {},
  }, clock.globals);
  const rounds = [];
  function render(closed, progress) {
    if (peer) peer.closed = closed;
    const sheet = hooks.render(() => Finish({ table, next, progress, advance: () => rounds.push(next) }));
    hooks.commit();
    return sheet;
  }
  return { clock, hooks, render, rounds, table, RoundMark, damageText };
}

test("a round stamps its winner and only a finished match plays the full duel", () => {
  const f = result("bot");
  const round = f.render().props.intro;
  assert.equal(round.type, f.RoundMark);
  assert.equal(round.props.winner, 1);
  Object.assign(f.table.game, { phase: "game-over", gameWinner: 1 });
  const final = f.render().props.intro;
  assert.equal(final.type, "match-art");
  assert.equal(final.props.tone, "victory");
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
    f.render();
    assert.equal(f.clock.timers.size, 1);
    assert.equal([...f.clock.timers.values()][0].duration, transition.ONLINE_ROUND_ADVANCE_MS);
    await f.clock.tickTimer();
    assert.equal(f.rounds.length, 1);
    assert.equal(f.rounds[0].game.scoreToWin, 15);
    assert.equal(f.rounds[0].game.turn, 2);
    f.hooks.unmount();
  }
  assert.deepEqual(clients[0].rounds, clients[1].rounds);
  for (const mode of ["local", "bot"]) {
    const f = result(mode);
    f.render();
    assert.equal(f.clock.timers.size, 0);
    f.hooks.unmount();
  }
});

test("a completed round stays visible on disconnect without starting an abandoned next round", () => {
  for (const reason of ["opponent-left", "error", "unmount"]) {
    const f = result("online");
    const sheet = f.render();
    const [timer] = f.clock.timers.values();
    if (reason === "unmount") f.hooks.unmount();
    else assert.equal(f.render(reason).props.title, sheet.props.title);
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
  f.render(undefined, { pending: false, failed: false });
  assert.equal(f.clock.timers.size, 1);
  const [timer] = f.clock.timers.values();
  assert.equal(timer.duration, transition.ONLINE_ROUND_ADVANCE_MS);
  await f.clock.tickTimer();
  assert.equal(f.rounds.length, 1);
  f.hooks.unmount();

  const skipped = result("online");
  const sheet = skipped.render(undefined, { failed: true });
  const button = element(sheet, n => n.type === "button" && n.props.children === "Продолжить без опыта");
  button.props.onClick();
  assert.equal(skipped.rounds.length, 1);
  assert.equal(skipped.clock.timers.size, 0);
  skipped.hooks.unmount();
});
