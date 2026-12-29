import assert from "node:assert/strict";
import test from "node:test";
import { starter } from "../../app/game/duel/builds.ts";
import { seededDecision } from "../../app/game/duel/bot.ts";
import { dealt } from "../../app/game/duel/cards.ts";
import { giveOrder, runClock, startMatch, viewMatch, TURN_MS } from "../../app/game/league/match.ts";
import {
  DAY, INITIAL, SEASON_START, distance, division, resetRating, seasonAt, seasonCoins, updateRating,
} from "../../app/game/league/season.ts";

const id = "bb987889-a913-4490-b488-581511cb8524";
const seat = (deck) => ({ deck, build: starter(deck) });
const initial = () => startMatch(id, { 1: seat("fire"), 2: seat("ice") }, "private randomness", 400);
const order = (step, command) => ({ v: 1, match: id, step, command });
const reserve = order(0, { move: { card: "place", at: -1 } });

test("ranked commands have one owner, one ruleset and a monotonic step including automatic ends", () => {
  const match = initial();
  assert.equal(giveOrder(match, 2, reserve, 408, 11), null);
  for (const invalid of [
    { ...reserve, v: 2 }, { ...reserve, step: 1 }, { ...reserve, match: "a".repeat(36) },
    { ...reserve, side: 1 }, order(0, { end: true }), order(0, { resign: true, end: true }),
    order(0, { move: { card: "place", at: 4 } }), order(0, { move: { card: "frost", at: 4 } }),
    order(0, { move: { card: "place", at: 4, win: true } }), order(0, { win: 1 }),
  ]) assert.equal(giveOrder(match, 1, invalid, 408, 11), null);
  const next = giveOrder(match, 1, reserve, 500, 177);
  assert.deepEqual(match.table.game.board.filter(Boolean), []);
  assert.deepEqual(next.table.game.board.filter(Boolean), [1]);
  assert.deepEqual(giveOrder(match, 1, reserve, 502, 178).table.game.board, next.table.game.board);
  assert.equal(next.table.game.turn, 2);
  assert.equal(next.due, 500 + TURN_MS);
  assert.deepEqual(next.recent.map((f) => f.step), [0, 1, 2]);
  assert.equal(giveOrder(next, 1, reserve, 900, 12), null);
  assert.equal(giveOrder(next, 2, { ...reserve, step: 2 }, 900, 12), null);
  assert.equal(giveOrder(next, 1, order(2, { resign: true }), 900, 12).table.game.gameWinner, 2);
});

test("reconnect returns public events since the cursor without revealing either seed or the other hand", () => {
  const match = giveOrder(initial(), 1, reserve, 500, 177);
  for (const side of [1, 2]) {
    const view = JSON.parse(JSON.stringify(viewMatch(match, side, 0)));
    assert.equal(view.recent.length, 2);
    assert.ok(!("seats" in view));
    for (const { table } of view.recent) {
      assert.deepEqual(dealt(table.kits[3 - side]), []);
      assert.equal(table.kits[side].draw.seed, 0);
      assert.equal(table.kits[side].draw.choice, 0);
      assert.equal(table.kits[side].pile.length, 0);
    }
    assert.deepEqual(dealt(view.recent.at(-1).table.kits[side]), dealt(match.table.kits[side]));
    assert.equal(viewMatch(match, side, match.step).recent.length, 0);
  }
});

test("the server clock resolves a forfeit exactly at expiry and cancels abandoned games without a winner", () => {
  const match = initial();
  assert.equal(runClock(match, match.due - 1, "x"), match);
  assert.equal(giveOrder(match, 1, reserve, match.due, 11), null);
  const timed = runClock(match, match.due, "x");
  assert.equal(timed.finish, "timeout");
  assert.equal(timed.table.game.gameWinner, 2);
  assert.deepEqual(timed.rounds, []);
  assert.equal(runClock(timed, match.due + 200, "x"), timed);
  assert.equal(giveOrder(timed, 2, order(1, { resign: true }), timed.due, 11), null);
  const lost = runClock(match, match.due + 40, "x", true);
  assert.equal(lost.finish, "aborted");
  assert.equal(lost.table.game.gameWinner, null);
});

test("a full match can run without a client or animation clock and replay across serialized restarts", () => {
  let match = initial();
  const log = [];
  let now = 400;
  while (!match.finish && log.length < 500) {
    if (match.table.game.phase === "round-over") {
      now = match.due;
      log.push({ now });
      match = runClock(match, now, "round-" + now);
    } else {
      const side = match.table.game.turn;
      const command = seededDecision(match.table, "direct", log.length, side === 1);
      const action = order(match.step, command);
      now += 100;
      log.push({ now, side, action });
      match = giveOrder(match, side, action, now, now * 503);
      assert.ok(match);
    }
  }
  assert.equal(match.finish, "score");
  assert.equal(match.rounds.length, match.table.game.completedRounds);
  assert.ok(match.rounds.length >= 2 && match.rounds.length <= 3);
  assert.equal(match.table.game.roundWins[match.table.game.gameWinner], 2);
  let replay = initial();
  for (const { side, action, now } of log) {
    replay = JSON.parse(JSON.stringify(replay));
    replay = action ? giveOrder(replay, side, action, now, now * 503) : runClock(replay, now, "round-" + now);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(match)), JSON.parse(JSON.stringify(replay)));
});

test("Glicko-2 agrees with Glickman's published three-game example", () => {
  const opponents = [[1400, 30, 1], [1550, 100, 0], [1700, 300, 0]];
  const r = updateRating({ ...INITIAL, deviation: 200 }, opponents.map(([rating, deviation, score]) =>
    ({ opponent: { ...INITIAL, rating, deviation }, score })));
  assert.ok(Math.abs(r.rating - 1464.06) < 0.01);
  assert.ok(Math.abs(r.deviation - 151.52) < 0.01);
  assert.ok(Math.abs(r.volatility - 0.059996) < 1e-6);
  assert.equal(updateRating(INITIAL, [{ opponent: INITIAL, score: 0.5 }]).rating, 1500);
  assert.ok(updateRating(INITIAL, [{ opponent: INITIAL, score: 1 }]).rating > 1500);
  const reset = resetRating({ ...r, rating: 2150 });
  assert.ok(reset.rating > 1500 && reset.rating < 2150 && reset.deviation > r.deviation);
});

test("season rollover is UTC, matchmaking widens every 10 seconds, recent opponents are a fallback", () => {
  const end = Date.parse("2027-02-19T00:00:00.000Z");
  assert.equal(seasonAt(SEASON_START).id, "ink-1");
  assert.equal(seasonAt(SEASON_START + 7 * DAY).week, 2);
  assert.equal(seasonAt(end - 1).week, 8);
  assert.equal(seasonAt(end).number, 2);
  assert.equal(seasonAt(end).week, 1);
  assert.equal(division(2049).league, "diamond");
  assert.equal(division(2050).league, "master");
  assert.ok(seasonCoins(5, 1) > seasonCoins(5, 10));
  const a = { rating: 1500, joined: 0, region: "eu", ping: 60 };
  const b = { ...a, rating: 1620 };
  assert.equal(distance(a, b, 9999, false), Infinity);
  assert.ok(Number.isFinite(distance(a, b, 10000, false)));
  assert.equal(distance(a, b, 29000, true), Infinity);
  assert.ok(distance(a, b, 30000, true) > distance(a, b, 30000, false));
  assert.ok(distance(a, b, 30000, false) < distance(a, { ...b, region: "us", ping: 400 }, 30000, false));
});
