import assert from "node:assert/strict";
import test from "node:test";
import { duel, finishTurn, outcomes, play } from "../../scripts/duel-lab/battle.ts";
import { seededDecision } from "../../scripts/duel-lab/bot.ts";
import { groupOf, pool, replaceCard, ROUNDS, starter, validateBuild } from "../../scripts/duel-lab/builds.ts";
import { allowance, CARDS, current, dealt, deckList, hand, remaining } from "../../scripts/duel-lab/cards.ts";
import { matchSetup, presetsFor, withPresets } from "../../scripts/duel-lab/presets.ts";
import { firstCombo, nextClue, puzzles, solved, startPuzzle } from "../../scripts/duel-lab/puzzles.ts";
import { report } from "../../scripts/duel-lab/ratings.mjs";
import { pairedSeries } from "../../scripts/duel-lab/simulate.mjs";
import { compareOpenings, survey } from "../../scripts/duel-lab/survey.mjs";
import { legalMoves } from "../../scripts/duel-lab/targets.ts";

function trios(cards) {
  return cards.flatMap((a, i) => cards.flatMap((b, j) => j > i ? cards.slice(j + 1).map((c) => [a, b, c]) : []));
}

function playCard(table, card, at, to) {
  const snapshot = structuredClone(table);
  const next = play(table, { card, at, to });
  assert.notEqual(next, table, card + " on " + at + " → " + to);
  assert.deepEqual(snapshot, table);
  return next;
}

function position(deck, first, rows, second) {
  const buildX = starter(deck);
  for (const card of [second, first]) {
    if (!card) continue;
    const i = groupOf(deck, card) - 1;
    buildX[i] = [card, ...buildX[i].filter((c) => c !== card)].slice(0, 3);
  }
  const t = duel({ x: deck, o: "basic", unlock: "split", buildX, size: rows.length });
  t.game.board = [...rows.join("")].map((s) => s === "X" ? 1 : s === "O" ? 2 : null);
  return t;
}

test("both tiers require three different cards from the chosen element or the base collection", () => {
  const catalog = new Set();
  for (const x of deckList) {
    for (const tier of [1, 2]) {
      const row = ROUNDS[x][tier - 1].cards;
      assert.ok(row.length > 3);
      for (const card of row) {
        assert.ok(CARDS[card]?.text && !catalog.has(card));
        catalog.add(card);
        assert.equal(groupOf(x, card), tier);
      }
    }
  }
  const [a, b] = starter("fire");
  const invalid = [
    null, [], [a], [a, b, a], [a.slice(1), [...b, "swap"]], [[...a, "step"], b.slice(1)],
    [[a[0], a[0], a[2]], b], [a, [b[0], b[1], b[0]]], [[a[0], a[1], b[0]], b],
    [a, [b[0], "thaw", b[2]]], [a, [b[0], "block", b[2]]], [[a[0], "place", a[2]], b],
    [[a[0], "breeze", a[2]], b], [a, Array(3)],
  ];
  for (const build of invalid) {
    assert.throws(() => validateBuild("fire", build));
    assert.throws(() => duel({ x: "fire", o: "fire", unlock: "split", buildO: build }));
  }
});

test("every possible build supplies only the chosen cards in each round", () => {
  let total = 0;
  for (const x of deckList) {
    const first = trios(pool(x, 1));
    const second = trios(pool(x, 2));
    for (const a of first) for (const b of second) {
      const buildX = [a, b];
      total++;
      for (const size of [3, 4, 5]) {
        const t = duel({ x, o: "ice", size, unlock: "split", offsetX: total % 72, buildX });
        const expected = size === 3 ? a : size === 4 ? b : [...a, ...b];
        const mine = current(t);
        assert.deepEqual([...mine.pile].sort(), [...expected].sort());
        assert.equal(allowance(t), size === 5 ? 2 : 1);
        assert.equal(mine.find, null);
        assert.equal(hand(t).length, 2);
        if (size === 5) assert.equal(hand(t).filter((c) => a.includes(c)).length, 1);
      }
    }
  }
  assert.ok(total > 42000);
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
  assert.deepEqual(setup.buildX, [["wall", "pillar", "corner"], ["slab", "brace", "block"]]);
  assert.deepEqual(setup.buildO, starter("stone"));
  assert.equal(matchSetup({ ...saved, unlock: 2 }).buildX, undefined);
  const t = duel({ ...setup, size: 5 });
  assert.deepEqual(hand(t), ["wall", "slab"]);
  assert.deepEqual(dealt(t.kits[2]), ["anchor", "slab"]);
  assert.equal(play(t, { card: "anchor", at: 0 }), t);
  assert.equal(play(t, { card: "step", at: 0, to: 1 }), t);
});

test("each suggested build offers a playable second-tier opening in most deals without scoring on the first action", () => {
  for (const x of deckList) {
    const { choices } = presetsFor({ x, o: x, unlock: "split", strategy: "defend" }, "x");
    for (const i of [0, 1]) assert.notDeepEqual([...choices[0][i]].sort(), [...choices[1][i]].sort());
    for (const buildX of choices) {
      let ready = 0;
      for (let n = 0; n < 6; n++) {
        const table = duel({ x, o: x, buildX, unlock: "split", size: 4, offsetX: n * 6 });
        const moves = outcomes(table);
        if (moves.some(({ move }) => move.card !== "place")) ready++;
        assert.ok(moves.every(({ next }) => next.game.scores[1] === 0));
      }
      assert.ok(ready > 3, x + " has a special move in " + ready + " out of 6 openings");
    }
  }
});

test("one second-tier swap changes how stone answers an intercepted square in the same round", () => {
  function intercepted(buildX) {
    const start = duel({ x: "stone", o: "echo", size: 4, unlock: "split", buildX });
    const answer = finishTurn(playCard(start, "slab", 2, 7));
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

test("the decider deals all nine pairs without replacement, on either seat, even when skipping the second action", () => {
  for (const first of [1, 2]) for (let offsetX = 0; offsetX < 72; offsetX++) {
    let t = duel({ x: "ice", o: "ice", size: 5, first, unlock: "split", offsetX, offsetO: offsetX });
    const [a, b] = starter("ice");
    const seen = new Set();
    for (let pair = 0; pair < 9; pair++) {
      const draw = hand(t);
      assert.equal(t.game.turn, first);
      assert.equal(draw.filter((c) => a.includes(c)).length, 1);
      assert.equal(draw.filter((c) => b.includes(c)).length, 1);
      seen.add(draw.sort().join("/"));
      for (let i = 0; i < 2; i++) {
        assert.deepEqual(hand(t).sort(), draw);
        const mark = legalMoves(t, "place")[0];
        t = finishTurn(play(t, mark));
      }
    }
    assert.equal(seen.size, 9);
  }
});

test("a growing board never changes tiers or grants an early card, and only the decider allows two", () => {
  const t = position("basic", "corner", ["OXO", "XXO", "OO."]);
  const grown = playCard(t, "place", 8);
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
      table = play(table, legalMoves(table, "place")[0]);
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
    assert.deepEqual(hand(table).sort(), solution.map((m) => m.card).sort());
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
  const reply = playCard(finishTurn(lit), "place", 2);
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
  const again = finishTurn(playCard(finishTurn(hot), "place", 1));
  assert.equal(playCard(again, "place", 10).game.board[10], 1);
  assert.equal(play(again, { card: "place", at: 1 }), again);
});

test("ice delays both edge signs, follows the occupied column, stops at obstructions and leaves a new ice tile", () => {
  const open = position("ice", "sleet", ["...", "...", "..."]);
  assert.equal(play(open, { card: "sleet", at: 1, to: 4 }), open);
  const ice = playCard(open, "sleet", 0, 1);
  const later = finishTurn(playCard(finishTurn(ice), "place", 6));
  assert.deepEqual(later.game.frozen[1], { owner: 1, turns: 1 });
  const result = finishTurn(playCard(finishTurn(playCard(later, "place", 5)), "place", 3));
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
  assert.equal(saved.game.lastGain, 3);
  assert.equal(saved.game.board[1], 1);
  assert.equal(current(saved).anchor, null);
  assert.deepEqual(saved.burning, []);
  const pillar = position("stone", "pillar", ["X..", "...", "..."]);
  assert.equal(current(playCard(pillar, "pillar", 0, 4)).anchor, 4);
  const slab = position("stone", "slab", ["...O", "....", "....", "...."]);
  assert.deepEqual(playCard(slab, "slab", 0, 5).game.board.slice(0, 6), [1, null, null, 2, null, 1]);
  assert.equal(play(slab, { card: "slab", at: 2, to: 7 }), slab);
  const corner = position("stone", "brace", ["X...", "....", "....", "...."]);
  assert.deepEqual(playCard(corner, "brace", 0, 5).game.board.slice(0, 6), [1, 1, null, null, 1, null]);
  const block = position("stone", "block", ["X.X.", ".X..", "....", "...."]);
  const square = playCard(block, "block", 0, 5);
  assert.deepEqual(square.lastCells.sort(), [0, 1, 2, 4, 5]);
  assert.equal(square.game.lastGain, 7);
  block.game.board[4] = 2;
  assert.equal(play(block, { card: "block", at: 0, to: 5 }), block);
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

test("the defensive bot finishes a closed opening instead of jumping forever in a tied position", () => {
  for (const [seed, growth] of [[9, "fixed"], [9, "se"]]) {
    const setup = { x: "storm", o: "ice", first: 2, unlock: "split", match: true, growth,
      buildO: [["thaw", "hail", "step"], ["slide", "ram", "swap"]], deal: { seed } };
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
  const buildX = [["pillar", "truss", "corner"], ["swap", "block", "brace"]];
  const buildO = [["step", "brand", "spark"], ["ember", "leap", "flash"]];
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
    t.game.board[0] = t.game.board[1] = first;
    t.game.frozen[t.game.board.length - 1] = { owner: first, turns: 2 };
    const won = playCard(t, "place", 2);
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
  let t = duel({ x: "stone", o: "fire", unlock: "split", offsetO: 1 });
  for (const [card, at] of [["place", 0], ["place", 4], ["place", 1], ["brand", 1]]) {
    t = finishTurn(playCard(t, card, at));
  }
  assert.deepEqual(t.burning, [1]);
  const next = playCard(t, "truss", 1, 2);
  assert.deepEqual(next.burning, []);
  assert.equal(next.game.board[1], 1);
  assert.equal(next.game.lastGain, 3);
  const log = survey("split");
  log.log(t, { move: { card: "truss", at: 1, to: 2 } }, next);
  const totals = {};
  log.finish(1, totals);
  assert.equal(totals[1].kept, 1);
  assert.equal(totals[1].extinguished, 1);
});
