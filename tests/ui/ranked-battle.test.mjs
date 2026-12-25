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
const begin = () => match.startMatch(id, { 1: seat("air"), 2: seat("stone") }, "local", 100);
const move = (state, at) => match.giveOrder(state, 1, {
  v: 1, match: id, step: state.step, command: { move: { card: "place", at } },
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
    "../damage-flight.ts": damage, "../../../game/duel/battle.ts": battle, "../../../game/duel/cards.ts": cards,
    "../../../game/duel/targets.ts": targets, "../../../game/duel/bot.ts": {},
    "../../../game/game-presentation.ts": {}, "../../../game/network-message.ts": {},
  });
  const sequence = load("league/use-league-round.ts", { "../duel/use-round": api });
  const medal = load("league/medal.tsx");
  const { LeagueBattle } = load("league/LeagueBattle.tsx", {
    "../../../game/league/match": match, "./medal": medal, "./use-time": { useTime: offset => offset },
    "./use-league-round": sequence, "../duel/play": { PlaySurface: "surface" },
    "../duel/dialogs": { Sheet: "popup", RoundMark: "round" }, "../GameOverlays": { ResultAnimation: "end", RoundProgress: "score" },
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
  return { hooks, clock, sent, sounds, show, Ladder };
}

test("the server minute is capped on a slow client and the automatic pass plays before input is enabled", async () => {
  const f = fixture();
  const first = begin();
  assert.equal(f.show(first, -390).time, "1:00");
  const next = move(first, 4);
  const before = f.show(next);
  assert.equal(before.blocked, true);
  assert.equal(before.port.table.game.board[4], null);
  before.port.send({ move: { card: "place", at: 1 } });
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
  const command = { move: { card: "place", at: 2 } };
  after.port.send(command);
  assert.deepEqual(f.sent, [[id, 2, command]]);
  f.hooks.unmount();
  assert.equal(f.clock.timers.size, 0);
});

test("authoritative round results wait for hits even after a refresh, then show the short round stamp", async () => {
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
    await f.clock.tickTimer();
  }
  const done = f.show(next, -200);
  assert.equal(done.time, "0:05");
  const popup = element(done.screen, e => e.type === "popup");
  assert.equal(popup.props.intro.type, "round");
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
