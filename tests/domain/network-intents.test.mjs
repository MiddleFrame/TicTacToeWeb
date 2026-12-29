import assert from "node:assert/strict";
import test from "node:test";
import { accepts, actionFor, pair, PROTOCOL } from "../../app/game/network-message.ts";
import { duel, play, finishTurn } from "../../app/game/duel/battle.ts";
import { battleCollection, loadout } from "../../app/game/duel/catalog.ts";
import { legalMoves } from "../../app/game/duel/targets.ts";
import { seededDecision } from "../../app/game/duel/bot.ts";
import { deckList } from "../../app/game/duel/cards.ts";
import { ONLINE_ROUND_PAUSE_MS } from "../../app/game/round-transition.ts";

function peers(x, o) {
  const local = battleCollection([]);
  local.lineup = { x, o };
  const hello = (side) => ({ v: PROTOCOL, room: "pair", type: "hello", side,
    nonce: "00000000-0000-4000-8000-00000000000" + side, loadout: loadout(local, side === 1 ? "x" : "o") });
  return [pair(hello(1), hello(2)), pair(hello(2), hello(1))];
}
function deal({ x, o, id }, previous) {
  return duel({ x: x.deck, o: o.deck, buildX: x.build, buildO: o.build, deal: { seed: id }, unlock: "split", match: true }, previous);
}

test("online rounds allow two seconds after their result animation", () => {
  assert.equal(ONLINE_ROUND_PAUSE_MS, 2000);
});

test("a legal turn is bound to the exact sender, room, match, step, board and hand", () => {
  const [x, o] = peers("basic", "echo");
  const table = deal(x);
  const event = actionFor(x, table, { move: { card: "corner", at: 2 } });
  assert.equal(accepts(o, table, event, 1), true);
  assert.equal(accepts(o, table, event, 2), false);
  for (const patch of [{ side: 2 }, { turn: 2 }, { step: 1 }, { round: 2 }, { room: "another" },
    { match: event.match.split("/").reverse().join("/") }, { command: { end: true } },
    { v: 3 }, { command: { move: { card: "place", at: 2 } } }, { command: { move: { card: "place", at: -1 } } }, { command: { move: { card: "trace", at: 1 } } }]) {
    assert.equal(accepts(o, table, { ...event, ...patch }, 1), false);
  }
  const played = play(table, event.command.move);
  assert.equal(accepts(o, played, event, 1), false);
  const later = finishTurn(played);
  assert.equal(accepts(o, later, event, 1), false);
  assert.equal(accepts(o, later, actionFor(o, later, event.command), 2), false);
  assert.equal(accepts(o, { ...table, game: { ...table.game, phase: "round-over" } }, event, 1), false);
});

for (const [i, deck] of deckList.entries()) {
  test("peers replay a full " + deck + " match using only loadouts and ordered legal actions", () => {
    const matches = peers(deck, deckList[(i + 1) % deckList.length]);
    let tables = matches.map(match => deal(match));
    for (let count = 0; count < 450; count++) {
      const [table, peer] = tables;
      assert.deepEqual(peer, table);
      if (table.game.phase === "game-over") {
        assert.ok(table.game.completedRounds >= 2);
        return;
      }
      if (table.game.phase === "round-over") {
        tables = tables.map((current, index) => deal(matches[index], current.game));
        continue;
      }
      if (table.played.length && !legalMoves(table).length) {
        tables = tables.map(finishTurn);
        continue;
      }
      const side = table.game.turn;
      const choice = seededDecision(table, "direct", count, side === 1);
      const event = JSON.parse(JSON.stringify(actionFor(matches[side - 1], table, choice)));
      tables = tables.map((current, index) => {
        assert.ok(accepts(matches[index], current, event, side));
        const next = event.command.end ? finishTurn(current) : play(current, event.command.move);
        assert.notEqual(next, current);
        assert.equal(accepts(matches[index], next, event, side), false);
        return next;
      });
    }
    assert.fail("match did not end");
  });
}
