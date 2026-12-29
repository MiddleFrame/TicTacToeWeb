import assert from "node:assert/strict";
import test from "node:test";
import { duel, finishTurn, outcomes, play, targetDamage, turnAdvice } from "../../app/game/duel/battle.ts";
import { battleCollection, battlePresets } from "../../app/game/duel/catalog.ts";
import { seededDecision } from "../../app/game/duel/bot.ts";
import { groupOf, pool, replaceCard, ROUNDS, starter, validateBuild } from "../../app/game/duel/builds.ts";
import { allowance, CARDS, current, dealt, deckList, hand, lockedCard, remaining } from "../../app/game/duel/cards.ts";
import { matchSetup, presetsFor, withPresets } from "../../app/game/duel/presets.ts";
import { firstCombo, nextClue, puzzles, solved, startPuzzle } from "../../app/game/duel/puzzles.ts";
import { report } from "../../scripts/duel-lab/ratings.mjs";
import { pairedSeries } from "../../scripts/duel-lab/simulate.mjs";
import { compareOpenings, survey } from "../../scripts/duel-lab/survey.mjs";
import { legalMoves } from "../../app/game/duel/targets.ts";

function choices(cards, count = 5) {
  if (!count) return [[]];
  return cards.flatMap((card, i) => choices(cards.slice(i + 1), count - 1).map((rest) => [card, ...rest]));
}

function playCard(table, card, at, to) {
  const snapshot = structuredClone(table);
  const next = play(table, { card, at, to });
  assert.notEqual(next, table, card + " on " + at + " → " + to);
  assert.deepEqual(snapshot, table);
  return next;
}

test("the guide does not ask to block a line that disappears at the start of the opponent's turn", () => {
  const seed = "00000000-0000-4000-8000-000000000033";
  const collection = battleCollection([]);
  const buildX = battlePresets(collection, "x", "basic").choices[0];
  const buildO = replaceCard("ice", battlePresets(collection, "o", "ice").choices[0], 1, "thaw", "sleet");
  let table = duel({ x: "basic", o: "ice", buildX, buildO, unlock: "split", match: true, rules: 1, deal: { seed } });
  for (const move of [{ card: "rim", at: 5 }, { card: "place", at: 1 }, { card: "flank", at: 1, to: 2 }]) {
    const bot = finishTurn(play(table, move));
    table = finishTurn(play(bot, seededDecision(bot, "direct", seed, false).move));
  }
  for (const at of [1, 3]) {
    const reply = finishTurn(playCard(table, "place", at));
    assert.equal(reply.game.lastGain, 3);
    assert.equal(playCard(reply, "place", 4).game.lastGain, 0);
  }
  assert.equal(turnAdvice(table)?.threats, undefined);
  assert.equal(turnAdvice({ ...table, rules: 2 })?.threats, undefined);
});

test("damage labels wait for the destination and resolve both parts of all seven real combos", () => {
  const totals = {};
  for (let index = firstCombo; index < puzzles.length; index++) {
    let table = startPuzzle(index);
    const snapshot = structuredClone(table);
    const damage = [];
    for (const move of puzzles[index].solution) {
      if (move.to !== undefined) assert.equal(targetDamage(table, move.card, null).size, 0);
      const forecast = targetDamage(table, move.card, move.to !== undefined ? move.at : null);
      const amount = forecast.get(move.to ?? move.at) ?? 0;
      if (!damage.length) assert.deepEqual(table, snapshot);
      table = play(table, move);
      assert.equal(table.game.lastGain, amount);
      assert.equal(targetDamage(table, move.card, null).size, 0);
      damage.push(amount);
    }
    totals[puzzles[index].deck] = damage;
  }
  assert.deepEqual(totals, {
    fire: [0, 7], stone: [0, 5], air: [0, 6], ice: [0, 8], storm: [0, 7], basic: [0, 6], echo: [3, 8],
  });
});

function position(deck, first, rows, second, offsetX = 0) {
  const buildX = starter(deck);
  for (const card of [second, first]) {
    if (!card) continue;
    const i = groupOf(deck, card) - 1;
    buildX[i] = [card, ...buildX[i].filter((c) => c !== card)].slice(0, 5);
  }
  const t = duel({ x: deck, o: "basic", unlock: "split", buildX, size: rows.length, offsetX });
  t.game.board = [...rows.join("")].map((s) => s === "X" ? 1 : s === "O" ? 2 : null);
  return t;
}

function firstMove(t) {
  const { card, at, to } = legalMoves(t)[0];
  return playCard(t, card, at, to);
}

test("every turn deals three different selected cards, keeps a legal move and refreshes the hand only between turns", () => {
  for (const size of [3, 4, 5]) {
    const setup = { x: "fire", o: "ice", size, unlock: "split", deal: { seed: "repeat" } };
    let t = duel(setup);
    const previous = {};
    for (let n = 0; n < 8; n++) {
      const side = t.game.turn;
      const cards = hand(t);
      assert.equal(cards.length, 3);
      assert.equal(new Set(cards).size, 3);
      assert.ok(cards.every((card) => card !== "place" && current(t).pile.includes(card)));
      assert.notDeepEqual([...cards].sort(), previous[side]);
      previous[side] = [...cards].sort();
      const mark = legalMoves(t)[0];
      const next = play(t, mark);
      assert.notEqual(next, t);
      assert.deepEqual(hand(next), cards.filter(c => c !== mark.card));
      assert.deepEqual(legalMoves(next, mark.card), []);
      assert.equal(remaining(next), size === 5 ? 1 : 0);
      assert.deepEqual(finishTurn(next), finishTurn(play(t, mark)));
      t = finishTurn(next);
    }
    assert.deepEqual(hand(duel(setup)), hand(duel({ ...setup, deal: { seed: "repeat" } })));
  }
});

test("both tiers require five different cards from the chosen element or the base collection", () => {
  const catalog = new Set();
  for (const x of deckList) {
    for (const tier of [1, 2]) {
      const row = ROUNDS[x][tier - 1].cards;
      assert.ok(pool(x, tier).length > 5);
      for (const card of row) {
        assert.ok(CARDS[card]?.text && !catalog.has(card));
        catalog.add(card);
        assert.equal(groupOf(x, card), tier);
      }
    }
  }
  const [a, b] = starter("fire");
  const invalid = [
    null, [], [a], [a, b, a], [a.slice(1), [...b, "swap"]], [[...a, "rim"], b.slice(1)],
    [[a[1], ...a.slice(1)], b], [a, [b[1], ...b.slice(1)]], [[b[0], ...a.slice(1)], b],
    [a, ["thaw", ...b.slice(1)]], [a, ["block", ...b.slice(1)]], [["place", ...a.slice(1)], b],
    [["breeze", ...a.slice(1)], b], [a, Array(5)], [a.slice(0, 3), b.slice(0, 3)],
  ];
  for (const build of invalid) {
    assert.throws(() => validateBuild("fire", build));
    assert.throws(() => duel({ x: "fire", o: "fire", unlock: "split", buildO: build }));
  }
});

test("every five-card selection in either tier can be played with only its chosen cards", () => {
  let total = 0;
  for (const x of deckList) {
    const first = choices(pool(x, 1));
    const second = choices(pool(x, 2)).reverse();
    assert.equal(first.length, second.length);
    for (const [i, a] of first.entries()) {
      const b = second[i];
      const buildX = [a, b];
      total += 2;
      for (const size of [3, 4, 5]) {
        const t = duel({ x, o: "ice", size, unlock: "split", offsetX: i, buildX });
        const expected = size === 3 ? a : size === 4 ? b : [...a, ...b];
        const mine = current(t);
        assert.deepEqual([...mine.pile].sort(), [...expected].sort());
        assert.equal(allowance(t), size === 5 ? 2 : 1);
        assert.equal(mine.find, null);
        assert.equal(hand(t).length, 3);
        assert.ok(hand(t).every((c) => expected.includes(c)));
        if (size === 5) assert.ok(buildX.every((row) => hand(t).some((c) => row.includes(c))));
      }
    }
  }
  assert.equal(total, 3036);
});

test("the player and bot can keep separate variants of the same element across tier and deck changes", () => {
  const original = { x: "stone", o: "stone", strategy: "combo", unlock: "split" };
  const draft = presetsFor(original, "x");
  const before = structuredClone(draft.choices);
  const first = replaceCard("stone", draft.choices[1], 1, "step", "corner");
  const second = replaceCard("stone", first, 2, "swap", "block");
  const saved = withPresets(original, "x", { index: 1, choices: [draft.choices[0], second] });
  assert.deepEqual(draft.choices, before);
  assert.throws(() => replaceCard("stone", first, 2, "swap", "step"));
  assert.throws(() => replaceCard("stone", first, 1, "corner", "spark"));
  assert.throws(() => replaceCard("stone", first, 2, "swap", "slab"));
  assert.deepEqual(presetsFor({ ...saved, x: "air" }, "x").choices[0], starter("air"));
  assert.deepEqual(presetsFor(saved, "o").choices, before);
  assert.deepEqual(presetsFor(saved, "x").choices[0], before[0]);
  const setup = matchSetup(saved);
  assert.deepEqual(setup.buildX, [["wall", "pillar", "corner", "anchor", "rim"], ["slab", "brace", "block", "pivot", "exchange"]]);
  assert.deepEqual(setup.buildO, starter("stone"));
  assert.equal(matchSetup({ ...saved, unlock: 2 }).buildX, undefined);
  const t = duel({ ...setup, size: 5 });
  assert.deepEqual(hand(t), ["wall", "pillar", "slab"]);
  assert.deepEqual(dealt(t.kits[2]), ["anchor", "wall", "slab"]);
  assert.equal(play(t, { card: "anchor", at: 0 }), t);
  assert.equal(play(t, { card: "step", at: 0, to: 1 }), t);
});

test("each suggested build offers a playable second-tier opening in most deals without scoring on the first action", () => {
  for (const x of deckList) {
    const { choices } = presetsFor({ x, o: x, unlock: "split", strategy: "defend" }, "x");
    for (const i of [0, 1]) assert.notDeepEqual([...choices[0][i]].sort(), [...choices[1][i]].sort());
    for (const buildX of choices) {
      let ready = 0;
      for (let n = 0; n < 10; n++) {
        const table = duel({ x, o: x, buildX, unlock: "split", size: 4, offsetX: n });
        const moves = outcomes(table);
        if (moves.some(({ move }) => move.card !== "place")) ready++;
        assert.ok(moves.every(({ next }) => next.game.scores[1] === 0));
      }
      assert.ok(ready > 5, x + " has a special move in " + ready + " out of 10 openings");
    }
  }
});

test("in a saved split-1 game, one second-tier swap changes how stone answers an intercepted square in the same round", () => {
  function intercepted(buildX) {
    const start = duel({ x: "stone", o: "echo", size: 4, unlock: "split", rules: 1, offsetX: 10, buildX });
    const anchored = finishTurn(playCard(start, "slab", 12));
    const before = finishTurn(playCard(anchored, "place", 15));
    assert.equal(before.kits[1].anchor, 12);
    const answer = finishTurn(playCard(before, "slab", 2, 7));
    assert.equal(answer.kits[1].anchor, null);
    assert.equal(answer.game.board[12], null);
    return finishTurn(playCard(answer, "place", 6));
  }
  const stone = starter("stone");
  const withArch = intercepted(stone);
  const withSwap = intercepted(replaceCard("stone", stone, 2, "lintel", "swap"));
  assert.deepEqual(withArch.game, withSwap.game);
  for (const t of [withArch, withSwap]) {
    assert.ok(hand(t).includes("block"));
    assert.equal(legalMoves(t, "block").length, 0);
  }
  assert.equal(legalMoves(withSwap, "lintel").length, 0);
  assert.equal(legalMoves(withArch, "swap").length, 0);
  const arch = playCard(withArch, "lintel", 6, 3);
  assert.equal(arch.game.scores[1], 3);
  assert.equal(arch.game.board[5], 1);
  assert.equal(arch.game.board[6], 2);
  const swap = playCard(withSwap, "swap", 2, 6);
  assert.equal(swap.game.scores[1], 4);
  assert.equal(swap.game.board[5], null);
  assert.equal(swap.game.board[2], 2);
});

test("all possible ordered hands can open for either side, with both tiers represented in the decider", () => {
  const [a, b] = starter("ice");
  for (const size of [3, 4, 5]) for (const first of [1, 2]) {
    const patterns = size === 5 ? 100 : 10;
    const seen = new Set();
    const ordered = new Set();
    for (let offset = 0; offset < patterns * 6; offset++) {
      const t = duel({ x: "ice", o: "ice", size, first, unlock: "split", offsetX: offset, offsetO: offset });
      const cards = hand(t);
      assert.equal(t.game.turn, first);
      assert.deepEqual(cards, dealt(t.kits[3 - first]));
      assert.equal(new Set(cards).size, 3);
      if (size !== 4) assert.ok(cards.some((c) => a.includes(c)));
      if (size !== 3) assert.ok(cards.some((c) => b.includes(c)));
      ordered.add(cards.join("/"));
      seen.add(cards.sort().join("/"));
    }
    assert.equal(ordered.size, patterns * 6);
    assert.equal(seen.size, patterns);
  }
});

test("matching hands can diverge next turn, while a seeded mirror follows identical personal turns", () => {
  const byFirstHand = new Map();
  for (let seed = 0; seed < 180; seed++) {
    const setup = { x: "basic", o: "basic", unlock: "split", deal: { seed } };
    let t = duel(setup);
    const start = hand(t).join("/");
    const first = firstMove(t);
    t = finishTurn(first);
    assert.deepEqual(hand(t), hand(duel(setup)));
    const second = finishTurn(firstMove(t));
    const next = hand(second);
    assert.deepEqual(next, dealt(second.kits[2]));
    assert.deepEqual(dealt(finishTurn(first).kits[1]), next);
    if (!byFirstHand.has(start)) byFirstHand.set(start, new Set());
    byFirstHand.get(start).add(next.sort().join("/"));
  }
  assert.ok(byFirstHand.size > 40);
  assert.ok([...byFirstHand.values()].some((sets) => sets.size >= 3));
});

test("only identical builds share their default deals, including implicit and explicit starters", () => {
  const options = { x: "stone", o: "stone", strategy: "defend", unlock: "split" };
  const presets = presetsFor(options, "o");
  const distinct = matchSetup(withPresets(options, "o", { ...presets, index: 1 }));
  const slots = (t, side) => dealt(t.kits[side]).map((card) => t.kits[side].pile.indexOf(card));
  for (const size of [3, 4, 5]) {
    let different = 0;
    for (let seed = 0; seed < 24; seed++) {
      const both = duel({ ...options, size, buildO: starter("stone"), deal: { seed } });
      assert.deepEqual(dealt(both.kits[1]), dealt(both.kits[2]));
      const custom = duel({ ...distinct, size, deal: { seed } });
      const separate = duel({ ...distinct, size, deal: { seed, independent: true } });
      assert.deepEqual(dealt(custom.kits[1]), dealt(separate.kits[1]));
      assert.deepEqual(dealt(custom.kits[2]), dealt(separate.kits[2]));
      if (slots(custom, 1).join() !== slots(custom, 2).join()) different++;
      const linked = duel({ ...distinct, size, deal: { seed, independent: false } });
      assert.deepEqual(slots(linked, 1), slots(linked, 2));
    }
    assert.ok(different > 18);
  }
});

test("independent deal streams follow their builds when the seats switch", () => {
  const x = "fire";
  const o = "stone";
  const samples = new Set();
  for (let seed = 0; seed < 1000; seed++) {
    const t = duel({ x, o, size: 5, unlock: "split", deal: { seed } });
    samples.add(hand(t).sort().join("/"));
    if (seed >= 8) continue;
    const swapped = duel({ x: o, o: x, size: 5, first: 2, unlock: "split", deal: { seed, reverse: true } });
    let original = t;
    let reversed = swapped;
    for (let at = 0; at < 8; at++) {
      assert.deepEqual(hand(original), hand(reversed));
      assert.equal(current(original).deck, current(reversed).deck);
      assert.notEqual(current(original).draw.seed, original.kits[3 - original.game.turn].draw.seed);
      original = finishTurn(firstMove(original));
      reversed = finishTurn(firstMove(reversed));
    }
  }
  assert.equal(samples.size, 100);
});

test("playing two cards of one level consumes both actions without refilling or allowing a third", () => {
  const t = duel({ x: "stone", o: "ice", size: 5, unlock: "split" });
  assert.deepEqual(hand(t), ["anchor", "wall", "slab"]);
  const first = playCard(t, "anchor", 0);
  assert.deepEqual(hand(first), ["wall", "slab"]);
  assert.equal(play(first, { card: "anchor", at: 4 }), first);
  const next = playCard(first, "wall", 1);
  assert.deepEqual(hand(next), ["slab"]);
  assert.equal(remaining(next), 0);
  assert.deepEqual(legalMoves(next), []);
  const waiting = finishTurn(first);
  assert.equal(waiting.game.turn, 2);
  assert.deepEqual(hand(waiting), dealt(t.kits[2]));
  assert.deepEqual(waiting.kits[1].draw, finishTurn(next).kits[1].draw);
});

test("only random placement remains possible with three unusable or chilled cards", () => {
  const t = duel({ x: "ice", o: "stone", unlock: "split" });
  const reply = finishTurn(playCard(t, "frost", 0));
  const blocked = hand(reply)[0];
  assert.equal(lockedCard(reply, 2), blocked);
  assert.deepEqual(legalMoves(reply, blocked), []);
  const warm = { ...reply, chill: "off" };
  assert.ok(legalMoves(warm, blocked).length > 0);
  assert.deepEqual(legalMoves(reply), [{ card: "place", at: -1 }]);
  const next = finishTurn(playCard(reply, "place", -1));
  assert.equal(lockedCard(next, 2), null);
  assert.equal(dealt(next.kits[2]).length, 3);
});

test("a growing board never changes tiers or grants an early card, and only the decider allows two", () => {
  const t = position("basic", "corner", ["OXO", "XXO", "OO."]);
  const grown = playCard(t, "corner", 8);
  assert.equal(grown.game.size, 4);
  assert.equal(grown.round, 1);
  assert.equal(remaining(grown), 0);
  assert.deepEqual(legalMoves(grown), []);
  const basic = duel({ x: "basic", o: "basic", unlock: "split", find: true });
  const next = finishTurn(playCard(basic, "corner", 0));
  assert.equal(next.kits[1].loan, null);
  assert.equal(remaining(next), 1);
  for (const size of [3, 4, 5]) {
    let table = duel({ x: "air", o: "air", size, unlock: "split" });
    for (let i = 0; i < 6; i++) {
      table = firstMove(table);
      assert.equal(remaining(table), size === 5 ? 1 : 0);
      if (size !== 5) assert.deepEqual(legalMoves(table), []);
      table = finishTurn(table);
    }
  }
});

test("seven decider lessons work with real builds and reward the order of the two actions", () => {
  const decks = new Set();
  for (let i = firstCombo; i < puzzles.length; i++) {
    const table = startPuzzle(i);
    const { deck, solution, health } = puzzles[i];
    decks.add(deck);
    assert.deepEqual(current(table).pile.slice().sort(), starter(deck).flat().sort());
    assert.equal(hand(table).length, 3);
    assert.ok(solution.every((m) => hand(table).includes(m.card)));
    assert.equal(table.round, 3);
    const before = play(table, nextClue(i, table));
    const after = play(before, nextClue(i, before));
    assert.equal(before.game.lastGain + after.game.lastGain, health);
    assert.ok(solved(i, after));
    assert.deepEqual(legalMoves(after), []);
    for (const { next } of outcomes(table)) {
      if (next.played[0] !== solution[0].card) assert.equal(nextClue(i, next), null, deck);
    }
  }
  assert.deepEqual([...decks].sort(), [...deckList].sort());
});

test("fire can start a delayed takeover, capture immediately or set up an enhanced placement", () => {
  const camp = position("fire", "bonfire", [".O.", "O..", "X.O"]);
  camp.kits[2].anchor = 1;
  assert.equal(play(camp, { card: "bonfire", at: 4 }), camp);
  camp.kits[2].anchor = null;
  const lit = playCard(camp, "bonfire", 4);
  assert.deepEqual(lit.burning.sort(), [1, 3]);
  const reply = playCard(finishTurn(lit), "corner", 2);
  const turned = finishTurn(reply);
  assert.equal(turned.game.board[1], 1);
  assert.equal(turned.game.board[3], 1);
  assert.deepEqual(turned.burning, []);
  const wisp = position("fire", "wisp", [".O.", "X..", "O.."]);
  wisp.burning = [3];
  assert.deepEqual(playCard(wisp, "wisp", 3, 4).burning, [1]);
  const burn = position("fire", "burnout", ["....", "XO..", "....", "...."]);
  assert.deepEqual(playCard(burn, "burnout", 4, 5).game.board.slice(4, 6), [null, 1]);
  const spark = position("fire", "ember", ["....", "....", "..O.", "...."]);
  const hot = playCard(spark, "ember", 9);
  const again = finishTurn(playCard(finishTurn(hot), "follow", 5));
  assert.equal(playCard(again, "place", 10).game.board[10], 1);
  assert.equal(play(again, { card: "place", at: 1 }), again);
});

test("ice delays both edge signs, follows the occupied column, stops at obstructions and leaves a new ice tile", () => {
  const open = position("ice", "sleet", ["...", "...", "..."]);
  assert.equal(play(open, { card: "sleet", at: 1, to: 4 }), open);
  const ice = playCard(open, "sleet", 0, 1);
  const later = finishTurn(playCard(finishTurn(ice), "corner", 6));
  assert.deepEqual(later.game.frozen[1], { owner: 1, turns: 1 });
  const result = finishTurn(firstMove(finishTurn(firstMove(later))));
  assert.deepEqual(result.game.board.slice(0, 2), [1, 1]);
  const hail = position("ice", "hail", ["O..", "...", "..."]);
  hail.burning = [0];
  const saved = playCard(hail, "hail", 0, 1);
  assert.equal(saved.game.board[1], 1);
  assert.deepEqual(saved.game.frozen[0], { owner: 2, turns: 2 });
  assert.deepEqual(saved.burning, []);
  const stop = position("ice", "slide", [".O..", "....", "X..O", "...."]);
  assert.equal(play(stop, { card: "slide", at: 8, to: 9 }), stop);
  const moved = playCard(stop, "slide", 8, 10);
  assert.deepEqual(moved.game.frozen[8], { owner: 1, turns: 1 });
  assert.equal(moved.game.board[10], 1);
  const glide = position("ice", "frost", [".....", ".....", "....O", ".....", "....."], "slide");
  const frozen = playCard(glide, "frost", 10);
  assert.equal(playCard(frozen, "slide", 10, 13).game.board[13], 1);
  const snow = position("ice", "fall", ["O...", "....", "..O.", "...."]);
  assert.deepEqual(legalMoves(snow, "fall").map((m) => m.at), [6, 13, 15]);
  const last = position("ice", "sleet", ["..O", "XOX", "OXO"]);
  last.growth = "fixed";
  assert.deepEqual(legalMoves(last, "sleet"), []);
});

test("shattering, sliding and straight swaps cannot cross a row boundary or a protected sign", () => {
  const drift = position("ice", "drift", ["....", ".O..", "....", "...."]);
  assert.equal(play(drift, { card: "drift", at: 5, to: 8 }), drift);
  assert.deepEqual(playCard(drift, "drift", 5, 7).game.frozen[7], { owner: 2, turns: 2 });
  for (const [deck, card] of [["ice", "ram"], ["basic", "pivot"]]) {
    const t = position(deck, card, ["...X", "O..O", "....", "...."]);
    t.kits[2].anchor = 7;
    assert.deepEqual(legalMoves(t, card), []);
    t.kits[2].anchor = null;
    const next = playCard(t, card, 3, 7);
    assert.deepEqual([next.game.board[3], next.game.board[7]], [card === "ram" ? null : 2, 1]);
    t.game.frozen[7] = { owner: 2, turns: 1 };
    t.game.board[7] = null;
    if (card === "ram") assert.deepEqual(playCard(t, card, 3, 7).game.frozen, {});
    else assert.deepEqual(legalMoves(t, card), []);
  }
});

test("storm jumps have distinct costs, direct collection can use ice or stop after two signs", () => {
  const surge = position("storm", "surge", ["XXO", "...", "..."]);
  assert.deepEqual(playCard(surge, "surge", 0, 2).game.board.slice(0, 3), [null, 1, 1]);
  const skip = position("storm", "skip", ["X..", ".O.", "..."]);
  const jumped = playCard(skip, "skip", 0, 8);
  assert.equal(jumped.game.board[4], 2);
  const bolt = position("storm", "bolt", ["X..", ".O.", "..."]);
  const pierced = playCard(bolt, "bolt", 0, 8);
  assert.deepEqual([0, 4, 8].map((i) => pierced.game.board[i]), [1, null, 1]);
  const chain = position("storm", "socket", ["X...", ".X..", "....", "...."]);
  chain.game.frozen[2] = { owner: 2, turns: 1 };
  const joined = playCard(chain, "socket", 1);
  assert.deepEqual(joined.game.frozen, {});
  assert.equal(joined.game.lastGain, 3);
  const pair = position("storm", "short", ["X...", "XX..", "....", "...."]);
  const apart = playCard(pair, "short", 0, 4);
  assert.equal(apart.game.board[5], 1);
  assert.equal(apart.game.lastGain, 2);
});

test("air takes an edge, draws in a sign and rotates a line without changing the owner of the source", () => {
  const edges = position("air", "span", ["...", ".X.", "..."]);
  assert.equal(play(edges, { card: "span", at: 3, to: 5 }), edges);
  assert.deepEqual(playCard(edges, "span", 2, 0).game.board.slice(0, 3), [1, null, 1]);
  const flight = position("air", "crossing", ["X..", "...", ".O."]);
  const swapped = playCard(flight, "crossing", 0, 7);
  assert.deepEqual([swapped.game.board[0], swapped.game.board[7]], [2, 1]);
  const lift = position("air", "draft", ["...", ".O.", "..."]);
  assert.deepEqual(playCard(lift, "draft", 4, 3).game.board.slice(3, 6), [2, 1, null]);
  const pull = position("air", "pull", ["X.O.", "....", "....", "...."]);
  assert.deepEqual(playCard(pull, "pull", 2, 1).game.board.slice(0, 4), [1, 2, 1, null]);
  const gale = position("air", "gale", ["XO.X", "....", "....", "...."]);
  assert.deepEqual(playCard(gale, "gale", 1, 2).game.board.slice(0, 4), [1, 1, 2, null]);
});

test("each stone build can arm its own anchor and a square can score intersecting lines just once", () => {
  const support = position("stone", "wall", ["X..", "...", "..."]);
  assert.equal(current(playCard(support, "wall", 1)).anchor, 1);
  const beam = position("stone", "truss", ["XX.", ".O.", "..."]);
  beam.burning = [1];
  const saved = playCard(beam, "truss", 1, 2);
  assert.deepEqual([...saved.lastCells].sort(), [0, 1, 2]);
  assert.equal(saved.game.lastGain, 2);
  assert.equal(saved.game.board[1], 1);
  assert.equal(current(saved).anchor, null);
  assert.deepEqual(saved.burning, []);
  const pillar = position("stone", "pillar", ["X..", "...", "..."]);
  assert.equal(current(playCard(pillar, "pillar", 0, 4)).anchor, 4);
  const slab = position("stone", "slab", ["...O", "....", "....", "...."]);
  const initial = playCard(slab, "slab", 0);
  assert.equal(current(initial).anchor, 0);
  assert.equal(initial.game.board[0], 1);
  assert.equal(initial.game.board[5], null);
  assert.equal(play(slab, { card: "slab", at: 0, to: 5 }), slab);
  slab.game.board[15] = 1;
  slab.kits[1].anchor = 15;
  assert.equal(play(slab, { card: "slab", at: 0 }), slab);
  const moved = playCard(slab, "slab", 0, 5);
  assert.deepEqual(moved.game.board.slice(0, 6), [1, null, null, 2, null, 1]);
  assert.equal(moved.game.board[15], null);
  assert.equal(current(moved).anchor, null);
  assert.equal(play(slab, { card: "slab", at: 2, to: 7 }), slab);
  const corner = position("stone", "brace", ["X...", "....", "....", "...."]);
  corner.burning = [0];
  const lifted = playCard(corner, "brace", 0, 5);
  assert.deepEqual(lifted.game.board.slice(0, 6), [null, 1, null, null, 1, null]);
  assert.deepEqual(lifted.burning, []);
  corner.burning = [];
  corner.kits[1].anchor = 0;
  assert.equal(play(corner, { card: "brace", at: 0, to: 5 }), corner);
  const block = position("stone", "block", ["X.X.", ".X..", "....", "...."]);
  const square = playCard(block, "block", 0, 5);
  assert.deepEqual(square.lastCells.sort(), [0, 1, 2, 4, 5]);
  assert.equal(square.game.lastGain, 7);
  block.game.board[4] = 2;
  const action = { card: "block", at: 0, to: 5 };
  assert.equal(play(block, action), block);
  block.kits[1].anchor = 0;
  const partial = playCard(block, "block", 0, 5);
  assert.equal(partial.game.lastGain, 2);
  assert.equal(current(partial).anchor, null);
  assert.deepEqual(partial.game.board.slice(0, 6), [null, null, 1, null, 2, null]);
  assert.deepEqual(playCard(block, "block", 5, 0).game.board, partial.game.board);
  block.game.frozen[1] = { owner: 2, turns: 2 };
  assert.equal(play(block, action), block);
  block.game.frozen = {};
  block.game.board[1] = 2;
  assert.equal(play(block, action), block);
  const arch = position("stone", "lintel", ["OX..", "X...", "....", "...."]);
  const collected = playCard(arch, "lintel", 0, 5);
  assert.equal(collected.game.board[0], 2);
  assert.equal(collected.game.lastGain, 3);
});

test("reflections work on their own, respect protection and can consume a newly vacated trail", () => {
  const mirror = position("echo", "mirror", ["X..O", "....", "....", "...."]);
  const swapped = playCard(mirror, "mirror", 0, 3);
  assert.deepEqual(swapped.game.board.slice(0, 4), [2, null, null, 1]);
  assert.equal(current(swapped).echo, null);
  const copy = position("echo", "copy", ["O...", "....", "....", "...O"]);
  copy.kits[2].anchor = 15;
  assert.equal(play(copy, { card: "copy", at: 0, to: 15 }), copy);
  copy.kits[2].anchor = null;
  assert.equal(playCard(copy, "copy", 0, 15).game.board[15], 1);
  const axis = position("echo", "axis", ["X...", "....", "....", "...."]);
  const pair = playCard(axis, "axis", 0, 15);
  assert.deepEqual([pair.game.board[0], pair.game.board[15]], [1, 1]);
  const start = position("echo", "note", [".O...", ".....", ".....", ".....", "....."], "mirror");
  const mark = playCard(start, "note", 0);
  const reflected = playCard(mark, "mirror", 0, 4);
  assert.deepEqual(reflected.game.board.slice(0, 5), [1, 2, null, null, 1]);
  assert.equal(reflected.repeated, 0);
  assert.equal(current(reflected).echo, null);
});

test("base cards in an elemental build grant the same damage and never acquire elemental effects", () => {
  for (const [card, rows, at, to] of [
    ["flank", [".XX", "X..", "..."], 3, 0],
    ["cut", [".XX", ".X.", "..."], 4, 0],
    ["center", [".X.", "...", ".X."], 4],
    ["rim", ["X.X", "...", "..."], 1],
    ["aid", [".XX.", "....", "....", "...."], 0],
    ["follow", [".XX.", "O...", "....", "...."], 0],
    ["exchange", ["OXX.", ".X..", "....", "...."], 5, 0],
  ]) {
    const next = playCard(position("ice", card, rows), card, at, to);
    assert.equal(next.game.lastGain, 4, card);
    assert.equal(next.bonusSource, card);
    assert.deepEqual(next.game.frozen, {});
    assert.equal(next.kits[2].chilled, false);
  }
});

test("edge placement excludes corners and support requires a friendly neighbour by a side", () => {
  const edge = position("basic", "rim", ["...", "...", "..."]);
  assert.deepEqual(legalMoves(edge, "rim").map((m) => m.at), [1, 3, 5, 7]);
  const aid = position("basic", "aid", ["X...", ".O..", "....", "...."]);
  assert.deepEqual(legalMoves(aid, "aid").map((m) => m.at), [1, 4]);
});

test("the defensive bot finishes a closed opening instead of jumping forever in a tied position", () => {
  for (const [seed, growth] of [[9, "fixed"], [9, "se"]]) {
    const setup = { x: "storm", o: "ice", first: 2, unlock: "split", match: true, growth,
      buildO: [["thaw", "hail", "step", "frost", "corner"], ["slide", "ram", "swap", "fall", "leap"]], deal: { seed } };
    let t = duel(setup);
    while (t.game.phase === "playing" && t.turnNumber <= 160) {
      const choice = seededDecision(t, "defend", seed, t.game.turn === 1);
      t = choice.move ? play(t, choice.move) : finishTurn(t);
    }
    assert.equal(t.game.phase, "round-over", growth);
    if (growth === "se") assert.ok(t.game.roundWinner);
  }
});

test("round II alone can begin with one sign each, on mirrored seats or an empty field", () => {
  for (const first of [1, 2]) {
    const plain = { x: "fire", o: "ice", size: 4, first };
    const split = { ...plain, unlock: "split" };
    for (const setup of [plain, { ...split, size: 3 }, { ...split, size: 5 }, { ...split, secondStart: "empty" }]) {
      assert.ok(duel(setup).game.board.every((sign) => sign === null));
    }
    for (const [secondStart, opposite] of [[undefined, 10], ["adjacent", 6]]) {
      const t = duel({ ...split, secondStart });
      assert.equal(t.game.board[5], first);
      assert.equal(t.game.board[opposite], 3 - first);
      assert.equal(t.game.board.filter(Boolean).length, 2);
      assert.deepEqual(t.game.scores, { 1: 0, 2: 0 });
      assert.deepEqual(t.played, []);
      assert.equal(remaining(t), 1);
    }
  }
  const openings = compareOpenings();
  const by = (name) => openings.find((r) => r.secondStart === name);
  assert.ok(by("diagonal").different > by("empty").different);
  assert.equal(by("diagonal").damage, 0);
  assert.ok(by("adjacent").damage > 0);
});

test("a real 1–1 match advances the customized roster, clears effects and gives the loser the opening move", () => {
  const buildX = [["pillar", "truss", "corner", "cut", "flank"], ["swap", "block", "brace", "follow", "pivot"]];
  const buildO = [["step", "brand", "spark", "center", "wisp"], ["ember", "leap", "flash", "swap", "exchange"]];
  const setup = { x: "stone", o: "fire", buildX, buildO, unlock: "split", match: true, deal: { seed: "progress" } };
  let t = duel(setup);
  for (const [round, first] of [[1, 1], [2, 2], [3, 1]]) {
    assert.equal(t.round, round);
    assert.equal(t.game.turn, first);
    assert.equal(t.game.maxMana, 0);
    assert.equal(t.turnNumber, 1);
    assert.deepEqual(t.burning, []);
    assert.deepEqual(t.game.frozen, {});
    assert.equal(t.game.board.filter(Boolean).length, round === 2 ? 2 : 0);
    assert.equal(remaining(t), round === 3 ? 2 : 1);
    for (const [side, build] of [[1, buildX], [2, buildO]]) {
      const expected = round === 3 ? build.flat() : build[round - 1];
      assert.deepEqual([...t.kits[side].pile].sort(), [...expected].sort());
      assert.equal(t.kits[side].hot, false);
      assert.equal(t.kits[side].anchor, null);
    }
    t.game.scores[first] = t.game.scoreToWin - 1;
    t.game.frozen[t.game.board.length - 1] = { owner: first, turns: 2 };
    const winning = round === 2 ? "ember" : "corner";
    const cell = round === 2 ? 2 : t.game.size - 1;
    t.game.board[cell - 2] = t.game.board[cell - 1] = first;
    if (round === 2) t.game.board[3] = 1;
    const draw = current(t).draw;
    if (!draw.cards.includes(winning)) draw.cards[0] = winning;
    const won = playCard(t, winning, cell);
    if (round === 3) {
      assert.equal(won.game.phase, "game-over");
      assert.deepEqual(won.game.roundWins, { 1: 2, 2: 1 });
    } else {
      assert.equal(won.game.phase, "round-over");
      t = duel(setup, won.game);
    }
  }
});

test("paired simulations keep each build when switching seats and never count distinct builds as a mirror", () => {
  const options = { x: "fire", o: "stone", unlock: "split", strategy: "combo" };
  const buildX = presetsFor(options, "x").choices[1];
  const buildO = presetsFor(options, "o").choices[1];
  const config = { a: options.x, b: options.o, buildX, buildO, unlock: "split", match: true,
    independent: true, strategy: "combo", against: "combo" };
  const results = pairedSeries(config, 24, 1, true);
  for (const seat of results.seats) {
    for (const [i, round] of seat.rounds.entries()) {
      const expected = new Set(["place", ...[buildX, buildO].flatMap((deck) => i === 2 ? deck.flat() : deck[i])]);
      assert.ok(Object.keys(round.cards).every((card) => expected.has(card)));
    }
  }
  const different = pairedSeries({ ...config, b: "fire", buildO: starter("fire"), independent: false }, 24, 1);
  assert.throws(() => report([different], ["fire"]), /identical builds/);
});

test("mirror statistics follow the opening player and reject unequal fixed hands", () => {
  const options = { a: "air", b: "air", match: true, unlock: "split", independent: false,
    strategy: "direct", against: "direct" };
  const reverse = pairedSeries({ ...options, first: 2 }, 0, 3);
  assert.deepEqual(reverse.buildX, starter("air"));
  assert.deepEqual(reverse.buildO, starter("air"));
  assert.throws(() => report([{ ...reverse, buildX: undefined, buildO: undefined }], ["air"]), /two card groups/);
  const [aAsX, aAsO] = reverse.seats;
  const { initiative } = report([reverse], ["air"]);
  assert.notEqual(aAsX.wins, aAsO.wins);
  assert.equal(initiative.started, aAsX.losses + aAsO.wins);
  assert.equal(initiative.answered, aAsX.wins + aAsO.losses);
  assert.deepEqual(initiative, report([pairedSeries(options, 0, 3)], ["air"]).initiative);

  const fixed = { ...options, fixed: true, offsetX: 0, offsetO: 2 };
  const t = duel({ ...fixed, x: "air", o: "air" });
  assert.notDeepEqual(dealt(t.kits[1]), dealt(t.kits[2]));
  const mismatched = pairedSeries(fixed, 0, 1);
  assert.throws(() => report([mismatched], ["air"]), /identical deals/);
  const samePlayers = pairedSeries({ ...fixed, first: 2 }, 0, 1);
  assert.deepEqual(mismatched.seats[1], samePlayers.seats[0]);
  const same = pairedSeries({ ...fixed, offsetX: 2 }, 0, 1);
  assert.equal(report([same], ["air"]).initiative.n, 2);
});

test("a beam can put out fire and retain its new support in the very same collection", () => {
  const opening = duel({ x: "stone", o: "fire", first: 2, unlock: "split", offsetX: 2, offsetO: 2 });
  opening.game.board[0] = opening.game.board[1] = 1;
  opening.game.board[4] = 2;
  opening.kits[2].draw.cards = ["brand","spark","corner"];
  opening.kits[1].draw.cards = ["truss","wall","anchor"];
  const t = finishTurn(playCard(opening, "brand", 1));
  assert.deepEqual(t.burning, [1]);
  const next = playCard(t, "truss", 1, 2);
  assert.deepEqual(next.burning, []);
  assert.equal(next.game.board[1], 1);
  assert.deepEqual([...next.lastCells].sort(), [0, 1, 2]);
  assert.equal(next.game.lastGain, 2);
  const log = survey("split");
  log.log(t, { move: { card: "truss", at: 1, to: 2 } }, next);
  const totals = {};
  log.finish(1, totals);
  assert.equal(totals[1].kept, 1);
  assert.equal(totals[1].extinguished, 1);
});

test("an anchor survives a normal collection at the price of its own damage, even on a finisher", () => {
  const opening = position("stone", "aid", ["XX..", "....", "....", "...X"]);
  opening.kits[1].anchor = 0;
  opening.game.scores[1] = opening.game.scoreToWin - 3;
  const hit = playCard({ ...opening, rules: 1 }, "place", 2);
  assert.equal(hit.game.lastGain, 2);
  assert.equal(hit.game.board[0], 1);
  assert.equal(current(hit).anchor, null);
  assert.notEqual(hit.game.gameWinner, 1);
  const win = playCard(opening, "aid", 2);
  assert.equal(win.game.lastGain, 3);
  assert.equal(win.bonusSource, "aid");
  assert.equal(win.game.gameWinner, 1);
  opening.kits[1].anchor = 15;
  const other = playCard({ ...opening, rules: 1 }, "place", 2);
  assert.equal(other.game.lastGain, 3);
  assert.equal(current(other).anchor, 15);
  assert.equal(other.game.gameWinner, 1);
  const wall = position("stone", "wall", ["XX.", "...", "..."]);
  assert.equal(play(wall, { card: "wall", at: 2 }), wall);
  wall.kits[1].anchor = 1;
  assert.equal(playCard(wall, "wall", 2).game.lastGain, 2);
});

test("a slab prepares a full block from one friendly corner, an unanchored placement cannot", () => {
  const start = position("stone", "slab", [".....", ".X...", ".....", ".....", "....."], "block", 20);
  assert.ok(hand(start).includes("slab") && hand(start).includes("block"));
  start.kits[1].draw.cards = ["slab", "block", "center"];
  const placed = playCard(start, "center", 2);
  assert.equal(play(placed, { card: "block", at: 2, to: 6 }), placed);
  const prepared = playCard(start, "slab", 2);
  assert.equal(current(prepared).anchor, 2);
  const square = playCard(prepared, "block", 2, 6);
  assert.equal(square.game.lastGain, 5);
  assert.equal(square.game.board[2], 1);
  assert.equal(current(square).anchor, null);
  const blank = structuredClone(start);
  blank.game.board[6] = null;
  assert.deepEqual(legalMoves(playCard(blank, "slab", 2), "block"), []);
});

test("a diagonal push respects anchors and ice, wraps at the corner and never jumps across a row", () => {
  const open = position("air", "push", ["....", ".X..", "..O.", "...."]);
  const moved = playCard(open, "push", 10, 15);
  assert.deepEqual([5, 10, 15].map((i) => moved.game.board[i]), [1, 1, 2]);
  assert.equal(moved.game.lastGain, 0);
  const action = { card: "push", at: 10, to: 15 };
  open.kits[2].anchor = 10;
  assert.equal(play(open, action), open);
  open.kits[2].anchor = null;
  open.game.frozen[15] = { owner: 2, turns: 2 };
  assert.equal(play(open, action), open);
  const wrapped = position("air", "push", ["O...", ".X..", "....", "...."]);
  assert.equal(playCard(wrapped, "push", 0, 15).game.board[15], 2);
  const separated = position("air", "push", ["...X", "O...", "....", "...."]);
  assert.deepEqual(legalMoves(separated, "push"), []);
});

test("wind leaves a mark after moving a rival only if the vacated square stays empty", () => {
  const slide = (row) => playCard(position("air", "wind", ["....", row, "....", "...."]), "wind", 5, 6)
    .game.board.slice(4, 8);
  assert.deepEqual(slide(".XO."), [null, 1, 1, 2]);
  assert.deepEqual(slide("OX.."), [null, 2, 1, null]);
  assert.deepEqual(slide(".X.."), [null, null, 1, null]);
});

test("a diagonal push before wind scores six while the reverse order only scores five", () => {
  const start = position("air", "push", [".X...", "XO...", ".O...", ".X...", ".O..."], "wind", 20);
  const setup = playCard(start, "push", 11, 17);
  assert.equal(setup.game.lastGain, 0);
  const finish = playCard(setup, "wind", 5, 6);
  assert.deepEqual(finish.lastCells, [1, 6, 11, 16]);
  assert.equal(finish.game.board[5], 1);
  assert.equal(finish.game.lastGain, 6);
  assert.equal(finish.bonusSource, "wind");
  const reverse = playCard(playCard(start, "wind", 5, 6), "push", 11, 17);
  assert.equal(reverse.game.scores[1], 5);
  let ordinaryBest = 0;
  for (const first of outcomes({ ...start, rules: 1 })) {
    ordinaryBest = Math.max(ordinaryBest, first.next.game.scores[1]);
    for (const second of outcomes(first.next)) {
      if (first.move.card === "place" || second.move.card === "place") {
        ordinaryBest = Math.max(ordinaryBest, second.next.game.scores[1]);
      }
    }
  }
  assert.equal(ordinaryBest, 4);
});

function stoneThreat(rows, needed, pin = null) {
  const fresh = battleCollection([]);
  const table = duel({ x: "stone", o: "basic", first: 2, offsetX: 0, offsetO: 0, unlock: "split", size: 4,
    buildX: battlePresets(fresh, "x", "stone").choices[0], buildO: battlePresets(fresh, "o", "basic").choices[0] });
  table.game.board = [...rows.join("")].map(c => c === "X" ? 1 : c === "O" ? 2 : null);
  table.kits[1].anchor = pin;
  table.game.scores[1] = table.game.scoreToWin - needed;
  const wins = move => Array.from(outcomes(finishTurn(playCard(table, move.card, move.at, move.to))))
    .filter(x => x.next.game.roundWinner === 1).map(x => x.move);
  return { table, wins };
}

test("defend covers a lethal anchored diagonal even when the visible square is already contested", () => {
  const { table, wins } = stoneThreat(["XO..", ".X..", "..O.", "OO.."], 2, 0);
  assert.deepEqual(wins({ card: "follow", at: 6 }), [{ card: "block", at: 0, to: 5 }, { card: "block", at: 5, to: 0 }]);
  assert.deepEqual(wins({ card: "follow", at: 4 }), []);
  const answer = seededDecision(table, "defend", "5", false);
  assert.ok(answer.move);
  assert.deepEqual(wins(answer.move), []);
  const hidden = structuredClone(table);
  hidden.kits[1].pile.reverse();
  assert.deepEqual(seededDecision(hidden, "defend", "5", false), answer);
});

test("defend counts a line crossing the block just once and prevents the combined seven-point finish", () => {
  const { table, wins } = stoneThreat(["X.XO", ".XO.", "..OO", "O..."], 7);
  const greedy = finishTurn(play(table, { card: "follow", at: 9 }));
  const block = playCard(greedy, "block", 0, 5);
  assert.equal(block.game.lastGain, 7);
  assert.equal(block.game.roundWinner, 1);
  assert.deepEqual(wins({ card: "follow", at: 4 }), []);
  const answer = seededDecision(table, "defend", "5", false);
  assert.deepEqual(wins(answer.move), []);
});
