import assert from "node:assert/strict";
import test from "node:test";
import { starter } from "../../app/game/duel/builds.ts";
import * as battle from "../../app/game/duel/battle.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as targets from "../../app/game/duel/targets.ts";
import { puzzles, startPuzzle } from "../../app/game/duel/puzzles.ts";
import * as match from "../../app/game/league/match.ts";
import * as season from "../../app/game/league/season.ts";
import * as damage from "../../app/components/game/damage-flight.ts";
import { element, elements } from "../helpers/elements.mjs";
import { createAnimationClock, createHookRuntime, jsxRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

const id = "32f4498d-4845-4bab-9ff6-4ac98878c5ac";
const seat = deck => ({ deck, build: starter(deck) });
const begin = () => match.startMatch(id, { 1: seat("basic"), 2: seat("stone") }, "open", 100);
const move = (state, at) => match.giveOrder(state, 1, {
  v: 1, match: id, step: state.step, command: { move: { card: "center", at } },
}, 200, 39);

function fixture() {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const sounds = [], sent = [];
  let active = true;
  const presentation = { useDuelUI: () => ({ en: false, active, playSfx: sound }) };
  const common = { react: hooks.react, "react/jsx-runtime": jsxRuntime,
    "../../../game/league/season": season, "../duel/presentation": presentation };
  const load = (file, deps = {}) => loadFrontendModule("app/components/game/" + file, { ...common, ...deps }, clock.globals);
  const api = load("duel/use-round.ts", {
    "./show-time.ts": load("duel/show-time.ts"),
    "../damage-flight.ts": damage, "../../../game/duel/battle.ts": battle, "../../../game/duel/cards.ts": cards,
    "../../../game/duel/targets.ts": targets, "../../../game/duel/bot.ts": {},
    "../../../game/game-presentation.ts": {}, "../../../game/network-message.ts": {},
  });
  const sequence = load("league/use-league-round.ts", { "../duel/use-round": api });
  const medal = load("league/medal.tsx");
  const { LeagueBattle } = load("league/LeagueBattle.tsx", {
    "../../../game/league/match": match, "./medal": medal, "./use-time": { useTime: offset => offset },
    "./use-league-round": sequence, "../duel/play": { PlaySurface: "surface" },
    "../duel/dialogs": { Sheet: "menu", Outcome: "popup" }, "../GameOverlays": { ResultAnimation: "end", RoundProgress: "score" },
    "../RoundExperience": { RoundExperience: "experience" },
  });
  const { Ladder } = load("league/Season.tsx", { "./medal": medal });
  const client = { play: (...args) => sent.push(args) };
  function sound(id) { sounds.push(id); }
  function show(game, ms = 100, isActive = true, overrides = {}) {
    active = isActive;
    const value = { ...match.viewMatch(game, 2), online: true, awards: [], ...overrides };
    const screen = hooks.render(LeagueBattle, { state: { offset: ms }, match: value, client });
    hooks.commit();
    const surface = element(screen, e => e.type === "surface").props;
    const time = surface.clock.type(surface.clock.props).props.children.at(-1);
    return { screen, time, port: surface.round, blocked: surface.blocked };
  }
  async function impact(state) {
    const before = show(state).port;
    for (let i = 0; i < 100; i++) {
      await clock.tickFrame(32);
      const current = show(state);
      if (current.port.hits !== before.hits || !current.port.collecting) return current;
    }
    throw new Error("Missing impact");
  }
  return { hooks, clock, sent, sounds, show, Ladder, impact };
}

test("the server minute is capped on a slow client and the automatic pass plays before input is enabled", async () => {
  const f = fixture();
  const first = begin();
  assert.equal(f.show(first, -390).time, "1:00");
  const next = move(first, 4);
  const before = f.show(next);
  assert.equal(before.blocked, true);
  assert.equal(before.port.table.game.board[4], null);
  before.port.send({ move: { card: "center", at: 1 } });
  assert.equal(f.sent.length, 0);
  await f.clock.tickTimer();
  const played = f.show(next);
  assert.equal(played.port.table.game.board[4], 1);
  assert.equal(played.port.passing, true);
  assert.equal(played.blocked, true);
  f.show(next, 800, false);
  assert.equal(f.clock.timers.size, 0);
  f.show(next, 1500);
  await f.clock.tickTimer();
  const after = f.show(next, 1800);
  assert.equal(after.time, "0:59");
  assert.equal(after.blocked, false);
  assert.equal(after.port.waiting, false);
  const command = { move: { card: "center", at: 2 } };
  after.port.send(command);
  assert.deepEqual(f.sent, [[id, 2, command]]);
  f.hooks.unmount();
  assert.equal(f.clock.timers.size, 0);
});

test("authoritative round results wait for hits even after a refresh, then show the collision from the viewer’s perspective", async () => {
  const f = fixture();
  const game = begin();
  game.table.game.board[0] = game.table.game.board[1] = 1;
  game.table.game.scores[1] = game.table.game.scoreToWin - 3;
  f.show(game);
  const next = move(game, 2);
  assert.equal(next.table.game.phase, "round-over");
  f.show(next);
  await f.clock.tickTimer();
  for (let i = 0; i <= 3; i++) {
    const current = f.show(next);
    assert.equal(current.port.hits, i);
    assert.equal(current.port.collecting, true);
    assert.equal(elements(current.screen, e => e.type === "popup").length, 0);
    await f.impact(next);
  }
  const done = f.show(next, -200);
  assert.equal(done.time, "0:05");
  const popup = element(done.screen, e => e.type === "popup");
  assert.equal(popup.props.intro.type, "end");
  assert.equal(popup.props.intro.props.tone, "defeat");
  assert.equal(popup.props.intro.props.winner, 1);
  assert.equal(f.sounds.filter(sound => sound === "impact").length, 3);
  assert.equal(f.clock.timers.size, 0);
  f.hooks.unmount();
});

test("the ladder keeps the season medal and lobby available while the list loads without inventing a place", () => {
  const f = fixture();
  const profile = { code: "X", rank: { rating: 1732, games: 12, complete: 11 }, season: { number: 2, week: 3 }, linked: true };
  const view = ladder => f.Ladder({ lobby: () => undefined, state: { busy: !ladder, profile, ladder } });
  const loading = view();
  const loaded = view({ place: 4, places: [{ place: 4, rating: 1732, code: "X" }] });
  for (const screen of [loading, loaded]) {
    const medal = element(screen, e => e.props["data-motion-anchor"] === "rank-medal");
    assert.equal(medal.props.children.props.tier, season.division(profile.rank.rating).tier);
    assert.equal(element(screen, e => e.type === "button").props.children, "Выбрать колоду и режим");
  }
  assert.equal(elements(loading, e => e.props.className === "rank-empty").length, 0);
  assert.doesNotMatch(JSON.stringify(loading), /вне таблицы|Ваше место/);
  assert.match(JSON.stringify(loaded), /Ваше место/);
  const pending = f.Ladder({ state: { busy: true }, lobby: () => undefined });
  const neutral = element(pending, e => e.props["data-motion-anchor"] === "rank-medal");
  assert.equal(neutral.props.children.props.games, 0);
  assert.doesNotMatch(JSON.stringify(pending), /вне таблицы|Ваше место|Калибровка|Топ-100/);
  const preview = f.Ladder({ state: { busy: true }, preview: { rating: 1732, games: 12 }, lobby: () => undefined });
  const icon = element(preview, e => e.props["data-motion-anchor"] === "rank-medal").props.children;
  assert.equal(icon.props.tier, season.division(1732).tier);
  assert.equal(icon.props.games, 12);
  assert.doesNotMatch(JSON.stringify(preview), /вне таблицы|Ваше место|Калибровка|Топ-100/);
});

test("the empty ladder explains placement and lets an unplaced player reach the match lobby", () => {
  const f = fixture();
  let joined = false;
  const screen = f.Ladder({
    lobby: () => { joined = true; },
    state: { ladder: { place: null, places: [] }, profile: {
      code: "X", rank: { rating: 1500, games: 4, complete: 3 }, season: { number: 2, week: 3 }, linked: true,
    } },
  });
  assert.equal(element(screen, e => e.type === "strong").props.children, "Калибровка 4 / 10");
  const go = element(screen, e => e.type === "button");
  assert.equal(joined, false);
  go.props.onClick();
  assert.equal(joined, true);
});

test("a single poll preserves both moves of a wind combo across clock refresh, pausing and teardown", async () => {
  const index = puzzles.findIndex(p => p.solution[0].card === "sail");
  const table = startPuzzle(index);
  const from = { ...begin(), table, rounds: [1, 2], recent: [{ step: 0, table }] };
  const last = puzzles[index].solution.reduce((s, move) => match.giveOrder(s, 1, {
    v: 1, match: id, step: s.step, command: { move },
  }, 200, 39), from);
  assert.equal(last.finish, "score");
  for (const reduced of [true, false]) {
    const f = fixture();
    f.clock.globals.window.matchMedia = () => ({ matches: reduced });
    f.show(from);
    f.show(last);
    await f.clock.tickTimer();
    assert.equal(f.show(last).port.move.card, "sail");
    const duration = () => [...f.clock.timers.values()][0].duration;
    const interval = duration();
    assert.ok(reduced ? interval > 0 && interval < 100 : interval >= 235 && interval <= 300);
    await f.clock.tickFrame(15);
    assert.equal(f.show(last, 500).port.move.card, "sail");
    assert.equal(duration(), interval - 15);
    f.show(last, 500, false);
    await f.clock.tickFrame(1600);
    assert.equal(f.clock.timers.size, 0);
    f.show(last, 2100);
    assert.equal(duration(), interval - 15);
    await f.clock.tickTimer();
    const wind = f.show(last, 2350);
    assert.equal(wind.port.move.card, "wind");
    assert.equal(wind.port.collecting, true);
    assert.equal(wind.blocked, true);
    f.hooks.unmount();
    assert.equal(f.clock.timers.size, 0);
  }
});

test("opening a ranked result from the server plays its last hit before the outcome, even across a missed poll", async () => {
  const opening = begin();
  opening.table.game.board[0] = opening.table.game.board[1] = 1;
  opening.table.game.scores[1] = opening.table.game.scoreToWin - 3;
  const last = move(opening, 2);
  for (const missed of [false, true]) {
    const f = fixture();
    if (missed) f.show(opening);
    const step = missed ? 9 : last.step;
    const received = { ...last, step, recent: [{ ...last.recent.at(-1), step }] };
    let view = f.show(received);
    if (missed) {
      await f.clock.tickTimer();
      view = f.show(received);
    }
    assert.equal(view.port.collecting, true);
    assert.equal(view.blocked, true);
    assert.equal(elements(view.screen, item => item.type === "popup").length, 0);
    for (let i = 0; i < 4; i++) {
      view = await f.impact(received);
    }
    assert.equal(view.port.collecting, false);
    assert.equal(f.clock.frames.size, 0);
    assert.equal(f.sounds.filter(sound => sound === "impact").length, 3);
    assert.equal(f.clock.timers.size, 0);
    f.hooks.unmount();
  }
});

test("a server advance during the final hits waits for the receipt without changing the new round clock", async () => {
  const f = fixture();
  const opening = begin();
  opening.table.game.board[0] = opening.table.game.board[1] = 1;
  opening.table.game.scores[1] = opening.table.game.scoreToWin - 3;
  const last = move(opening, 2);
  const next = match.runClock(last, last.due, "next round");
  assert.equal(next.table.round, 2);
  assert.equal(f.show(last).port.collecting, true);
  let frame;
  for (let i = 0; i < 4; i++) frame = await f.impact(next);
  assert.equal(frame.port.collecting, false);
  assert.equal(frame.port.table.round, 1);
  assert.equal(frame.blocked, true);
  const result = element(frame.screen, el => el.type === "popup");
  assert.equal(result.props.title, "Раунд за соперником");
  assert.equal(f.clock.timers.size, 0);
  assert.equal(f.sounds.filter(sound => sound === "impact").length, 3);
  assert.equal(f.sent.length, 0);
  result.props.onPresented();
  f.show(next);
  await f.clock.tickTimer();
  const changed = f.show(next, next.opened + 10_000);
  assert.equal(changed.port.table.round, 2);
  assert.equal(elements(changed.screen, el => el.type === "popup").length, 0);
  assert.equal(next.due, last.due + match.TURN_MS);
  assert.equal(f.sent.length, 0);
  f.hooks.unmount();
});

test("opening the surrender sheet pauses the current collection, never the server, and resumes on return", async () => {
  const f = fixture();
  const opening = begin();
  opening.table.game.board[0] = opening.table.game.board[1] = 1;
  const played = move(opening, 2);
  assert.equal(f.show(played).port.collecting, true);
  const panel = element(f.show(played).screen, el => el.type === "surface");
  panel.props.open();
  const paused = f.show(played);
  const dialog = element(paused.screen, el => el.type === "menu");
  assert.equal(f.clock.frames.size, 0);
  await f.clock.tickFrame(5000);
  dialog.props.back();
  assert.equal(f.show(played).port.hits, 0);
  assert.equal(f.clock.frames.size, 1);
  for (let i = 0; i < 4; i++) await f.impact(played);
  assert.equal(f.sounds.filter(sound => sound === "impact").length, 3);
  assert.equal(played.due, 200 + match.TURN_MS);
  f.hooks.unmount();
});

test("a delayed batch or a fresh join preserves the unseen previous round, then catches up exactly once", async () => {
  const opening = begin();
  opening.table.game.board[0] = opening.table.game.board[1] = 1;
  opening.table.game.scores[1] = opening.table.game.scoreToWin - 3;
  const last = move(opening, 2);
  const next = match.runClock(last, last.due, "next round");
  let batch = next;
  for (let turn = 0; turn < 2; turn++) {
    const order = { v: 1, match: id, step: batch.step, command: { move: targets.legalMoves(batch.table)[0] } };
    batch = match.giveOrder(batch, batch.table.game.turn, order, last.due + 10 + turn, 42);
  }
  assert.ok(batch.step - last.step > 4);
  for (const cold of [false, true]) {
    const f = fixture();
    const update = cold ? { ...next, recent: next.recent.slice(-2) } : batch;
    if (!cold) {
      f.show(opening);
      f.show(update);
      await f.clock.tickTimer();
    }
    let view = f.show(update);
    assert.equal(view.port.table.round, 1);
    assert.equal(view.port.collecting, true);
    for (let i = 0; i < 4; i++) view = await f.impact(batch);
    assert.equal(view.blocked, true);
    const popup = element(view.screen, item => item.type === "popup");
    assert.equal(popup.props.title, "Раунд за соперником");
    popup.props.onPresented();
    f.show(batch);
    await f.clock.tickTimer();
    view = f.show(batch);
    assert.equal(view.port.table.round, 2);
    assert.equal(elements(view.screen, item => item.type === "popup").length, 0);
    assert.equal(f.sounds.filter(sound => sound === "impact").length, 3);
    assert.deepEqual(f.sent, []);
    f.hooks.unmount();
  }
});
