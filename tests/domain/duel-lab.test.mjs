import assert from "node:assert/strict";
import test from "node:test";
import { findScoringCells } from "../../app/game/board-rules.ts";
import { operationRandom } from "../../app/game/card-purchase.ts";
import { duel, finishTurn, play } from "../../scripts/duel-lab/battle.ts";
import { decide, seededDecision } from "../../scripts/duel-lab/bot.ts";
import { allowance, CARDS, current, deckList, hand, lockedCard, remaining } from "../../scripts/duel-lab/cards.ts";
import { nextClue, puzzles, replyDemo, solved, startPuzzle } from "../../scripts/duel-lab/puzzles.ts";
import { pairedSeries } from "../../scripts/duel-lab/simulate.mjs";
import { survey } from "../../scripts/duel-lab/survey.mjs";
import { legalMoves } from "../../scripts/duel-lab/targets.ts";
import { requestBotChoice } from "../../scripts/duel-lab/use-round.ts";

function turn(table, card, at, to) {
  const snapshot = structuredClone(table);
  const next = play(table, { card, at, to });
  assert.notEqual(next, table, "Expected playable " + card + " on " + at);
  assert.deepEqual(table, snapshot, "Input mutated by " + card);
  return next;
}

function position(deck, rows) {
  const t = duel({ x: deck, o: "fire", size: rows.length, growth: "fixed", budget: "double", unlock: 1 });
  t.game.board = [...rows.join("")].map((c) => c === "." ? null : c === "X" ? 1 : 2);
  return t;
}
test("the growth lesson and every deck start without a line and solve through legal duel actions", () => {
  assert.deepEqual([...new Set(puzzles.filter((p) => !p.expand).map((p) => p.deck))].sort(), [...deckList].sort());
  assert.equal(puzzles.filter((p) => p.expand).length, 1);
  for (const [i, puzzle] of puzzles.entries()) {
    let t = startPuzzle(i);
    for (const player of [1, 2]) {
      assert.deepEqual(findScoringCells(t.game.board, t.game.size, player, t.game.frozen), []);
    }
    for (const { card, at, to } of puzzle.solution) {
      assert.equal(solved(i, t), false);
      t = turn(t, card, at, to);
    }
    assert.equal(solved(i, t), true, puzzle.title);
    assert.equal(t.game.gameWinner, 1);
    assert.equal(play(t, { card: "place", at: 0 }), t);
    assert.equal(finishTurn(t), t);
  }
});
test("the lesson follows a valid reverse order and never suggests an impossible last move", () => {
  const ice = turn(startPuzzle(2), "place", 2);
  assert.deepEqual(nextClue(2, ice), { card: "thaw", at: 1 });
  assert.equal(nextClue(2, turn(startPuzzle(2), "place", 6)), null);
  const corner = turn(startPuzzle(6), "place", 3);
  assert.deepEqual(nextClue(6, corner), { card: "swap", at: 5, to: 1 });
  const fire = turn(startPuzzle(9), "place", 6);
  assert.deepEqual(nextClue(9, fire), { card: "spark", at: 1, to: 2 });
  const charge = turn(startPuzzle(5), "arc", 3, 1);
  assert.equal(charge.game.board[2], null);
  assert.deepEqual(nextClue(5, charge), { card: "chain", at: 0 });
  const square = turn(startPuzzle(5), "place", 1);
  assert.equal(solved(5, turn(square, "chain", 0)), true);
  const bigger = turn(startPuzzle(0), "place", 8);
  assert.deepEqual(nextClue(0, bigger), { card: "corner", at: 15 });
});
test("a cross counts the centre once and fuse allows a capture without extra damage", () => {
  const ordinary = position("fire", ["OXO", "X.X", ".X."]);
  const cross = turn(ordinary, "place", 4);
  assert.equal(cross.game.lastGain, 7);
  assert.equal(cross.bonusSource, null);
  assert.equal(turn({ ...ordinary, bonus: false }, "place", 4).game.lastGain, 5);
  const empowered = turn(turn(ordinary, "fuse", -1), "place", 4);
  assert.equal(empowered.game.lastGain, 7);
  assert.equal(empowered.bonusSource, null);
  const base = startPuzzle(1);
  assert.equal(play(base, { card: "place", at: 4 }), base);
  const fused = turn(base, "fuse", -1);
  assert.equal(play(fused, { card: "place", at: 1 }), fused);
  assert.equal(play(fused, { card: "place", at: 4, to: 5 }), fused);
  assert.equal(play(fused, { card: "fuse", at: -1 }), fused);
  const hit = turn(fused, "place", 4);
  assert.equal(hit.game.lastGain, 7);
  assert.equal(hit.game.scores[1] - base.game.scores[1], 7);
  assert.equal(hit.bonusSource, null);
  assert.equal(hit.lastCells.length, 5);
  assert.deepEqual(hit.game.board, [2, null, 2, null, null, null, null, null, null]);
  const plain = turn({ ...fused, bonus: false }, "place", 4);
  assert.equal(plain.game.lastGain, 5);
  assert.equal(plain.game.phase, "playing");
});
test("a pair of ordinary clears never earns a big-clear bonus", () => {
  const start = position("basic", ["XX..", "....", "...O", ".XX."]);
  start.kits[1].pile = ["reply", "step", "corner", "swap", "leap"];
  const one = turn(start, "place", 2);
  const two = turn(one, "reply", 15);
  assert.equal(one.game.lastGain, 3);
  assert.equal(two.game.lastGain, 3);
  assert.equal(two.game.scores[1], 6);
});
test("a larger cross still earns only two bonus points and the following card clears the hit", () => {
  const t = position("ice", ["..X..", "..X..", "XX.XX", "..X..", "..X.."]);
  const cross = turn(t, "place", 12);
  assert.equal(cross.lastCells.length, 9);
  assert.equal(cross.game.lastGain, 11);
  const cold = turn(cross, "frost", 0);
  assert.equal(cold.game.scores[1], 11);
  assert.equal(cold.game.lastGain, 0);
  assert.deepEqual(cold.lastCells, []);
});
test("the player cannot make an illegal move, skip to stockpile, or play out of phase", () => {
  const t = duel({ x: "ice", o: "fire" });
  for (const at of [0.5, 9, -1, NaN, "2", undefined]) {
    assert.equal(play(t, { card: "frost", at }), t);
  }
  for (const card of ["fuse", "reply", "thaw", "made-up"]) {
    assert.equal(play(t, { card, at: 1 }), t);
  }
  for (const phase of ["clearing", "thawing", "round-over", "game-over"]) {
    const locked = { ...t, game: { ...t.game, phase }, played: ["place"] };
    assert.deepEqual(legalMoves(locked), []);
    assert.equal(play(locked, { card: "frost", at: 1 }), locked);
    assert.equal(finishTurn(locked), locked);
  }
  assert.equal(finishTurn(t), t);
});
test("ice blocks the reply and completes a line on its owner's next turn or an immediate thaw", () => {
  const t = position("ice", ["XX.X", "....", ".O..", "...."]);
  const cold = turn(t, "frost", 2);
  assert.equal(cold.game.scores[1], 0);
  const early = turn(cold, "thaw", 2);
  assert.equal(early.game.lastGain, 5);
  assert.deepEqual(early.game.frozen, {});
  const frozen = finishTurn(cold);
  assert.equal(play(frozen, { card: "place", at: 2 }), frozen);
  assert.equal(frozen.game.frozen[2].turns, 1);
  assert.equal(frozen.game.scores[1], 0);
  const thaw = finishTurn(turn(frozen, "place", 4));
  assert.equal(thaw.game.turn, 1);
  assert.deepEqual(thaw.game.frozen, {});
  assert.equal(thaw.game.lastGain, 5);
  assert.equal(thaw.game.scores[1], 5);
});
test("temperature delays an enemy line for one turn, then returns the mark to the same player", () => {
  const start = position("ice", ["OO.", ".X.", "..."]);
  const held = turn(start, "thaw", 1);
  assert.equal(held.game.board[1], null);
  assert.deepEqual(held.game.frozen[1], { owner: 2, turns: 2 });
  const enemy = finishTurn(held);
  assert.equal(enemy.game.frozen[1].turns, 1);
  const delayed = turn(enemy, "place", 2);
  assert.equal(delayed.game.scores[2], 0);
  const back = finishTurn(delayed);
  const melted = finishTurn(turn(back, "place", 8));
  assert.equal(melted.game.scores[2], 3);
  assert.deepEqual(melted.lastCells, [0, 1, 2]);
  assert.deepEqual(melted.game.frozen, {});
  const stone = { ...start, kits: { ...start.kits, 2: { ...start.kits[2], anchor: 1 } } };
  assert.equal(play(stone, { card: "thaw", at: 1 }), stone);
  start.game.frozen[5] = { owner: 2, turns: 1 };
  assert.equal(play(start, { card: "thaw", at: 5 }), start);
});
test("a full board extends the current round and leaves the second action available", () => {
  const fixed = position("basic", ["OXO", "XXO", "OO."]);
  fixed.game.scores[1] = 7;
  const closed = turn(fixed, "place", 8);
  assert.equal(closed.game.gameWinner, 1);
  assert.equal(closed.game.completedRounds, 1);
  const grown = turn({ ...fixed, growth: "se" }, "place", 8);
  assert.equal(grown.game.size, 4);
  assert.deepEqual(grown.game.board, [2, 1, 2, null, 1, 1, 2, null, 2, 2, 1, null, null, null, null, null]);
  assert.equal(grown.game.phase, "playing");
  assert.equal(grown.game.completedRounds, 0);
  assert.equal(grown.game.gameWinner, null);
  assert.equal(grown.game.roundWinner, null);
  assert.deepEqual(grown.game.roundWins, { 1: 0, 2: 0 });
  assert.deepEqual(grown.game.scores, { 1: 7, 2: 0 });
  assert.equal(grown.game.scoreToWin, 10);
  assert.equal(grown.game.turn, 1);
  assert.equal(grown.turnNumber, 1);
  assert.deepEqual(grown.played, ["place"]);
  assert.deepEqual([...new Set(legalMoves(grown).map((m) => m.card))], ["corner", "swap"]);
  const win = turn(grown, "corner", 15);
  assert.deepEqual(win.lastCells, [5, 10, 15]);
  assert.equal(win.game.gameWinner, 1);
  assert.equal(win.game.completedRounds, 1);
  assert.deepEqual(win.game.roundWins, { 1: 1, 2: 0 });
});
test("growing on two leading edges remaps ice, fire and supports without triggering or duplicating them", () => {
  const t = position("stone", ["XO.", "XOO", "OX."]);
  t.growth = "nw";
  t.kits[1].anchor = 0;
  t.kits[2].echo = { at: 4, left: 2 };
  t.game.frozen[2] = { owner: 1, turns: 2 };
  t.burning = [7];
  const next = turn(t, "place", 8);
  assert.deepEqual(next.game.board, [null, null, null, null, null, 1, 2, null, null, 1, 2, 2, null, 2, 1, 1]);
  assert.deepEqual(next.game.frozen, { 7: { owner: 1, turns: 2 } });
  assert.deepEqual(next.burning, [14]);
  assert.equal(next.kits[1].anchor, 5);
  assert.deepEqual(next.kits[1].pile, t.kits[1].pile);
  const end = finishTurn(next);
  assert.deepEqual(end.lastCells, [6, 10, 14]);
  assert.equal(end.game.scores[2], 3);
  assert.equal(end.game.board[14], null);
  assert.deepEqual(end.burning, []);
  assert.deepEqual(end.kits[2].echo, { at: 10, left: 2 });
  assert.equal(end.game.frozen[7].turns, 2);
});
test("clearing has priority over growth, but freezing the sole empty cell can open a larger board", () => {
  const ice = position("ice", ["XX.", "OOX", "XOO"]);
  assert.equal(play(ice, { card: "frost", at: 2 }), ice);
  ice.growth = "se";
  const line = turn(ice, "place", 2);
  assert.equal(line.game.size, 3);
  assert.equal(line.game.phase, "playing");
  assert.equal(line.game.scores[1], 3);
  assert.deepEqual(line.lastCells, [0, 1, 2]);
  const frost = turn(ice, "frost", 2);
  assert.equal(frost.game.size, 4);
  assert.deepEqual(frost.game.frozen, { 2: { owner: 1, turns: 1 } });
  ice.game.scores[1] = 7;
  const lethal = turn(ice, "place", 2);
  assert.equal(lethal.game.size, 3);
  assert.equal(lethal.game.gameWinner, 1);
});
test("a filled 4×4 or 5×5 can grow past the starting sizes without changing health or breaking the bot", () => {
  for (const size of [4, 5]) {
    const t = duel({ x: "fire", o: "stone", size, growth: "se" });
    t.game.board = t.game.board.map((_, i) => (i % size + 2 * Math.floor(i / size)) % 4 < 2 ? 1 : 2);
    t.game.board[0] = null;
    const next = turn(t, "place", 0);
    assert.equal(next.game.size, size + 1);
    assert.equal(next.game.board.filter(Boolean).length, size * size);
    assert.equal(next.game.board.filter((c) => c === null).length, 2 * size + 1);
    assert.equal(next.game.scoreToWin, t.game.scoreToWin);
    const after = finishTurn(next);
    const { move } = decide(after, "combo", () => 0);
    assert.ok(move);
    assert.notEqual(play(after, move), after);
  }
});
test("spark places in an adjacent free corner without needing a previous mark", () => {
  const opening = duel({ x: "fire", o: "stone", first: 2 });
  const reply = finishTurn(turn(opening, "place", 1));
  assert.deepEqual(legalMoves(reply, "spark"), [
    { card: "spark", at: 1, to: 0 }, { card: "spark", at: 1, to: 2 },
  ]);
  assert.equal(play(reply, { card: "spark", at: 1 }), reply);
  assert.equal(play(reply, { card: "spark", at: 1, to: 4 }), reply);
  assert.equal(play(reply, { card: "spark", at: 1, to: 6 }), reply);
  const placed = turn(reply, "spark", 1, 0);
  assert.deepEqual(placed.game.board.slice(0, 3), [1, 2, null]);
  assert.deepEqual(placed.burning, [1]);
  assert.deepEqual(legalMoves(placed), []);
  reply.game.frozen[0] = { owner: 2, turns: 1 };
  reply.game.board[2] = 1;
  assert.deepEqual(legalMoves(reply, "spark"), []);
  const wrapped = position("fire", ["...", "O..", "X.X"]);
  assert.equal(play(wrapped, { card: "spark", at: 3, to: 2 }), wrapped);
});

test("a burning figure can escape, join a line or receive help from stone or ice", () => {
  const start = position("fire", [".O.", "XO.", "..."]);
  assert.equal(play(start, { card: "spark", at: 0 }), start);
  const burned = finishTurn(turn(start, "spark", 1, 0));
  const escaped = structuredClone(burned);
  escaped.kits[2].pile = ["step", "reply", "fuse", "spark"];
  const moved = finishTurn(turn(escaped, "step", 1, 2));
  assert.deepEqual(moved.burning, []);
  assert.equal(moved.game.board[2], 2);
  assert.equal(moved.game.board[1], null);
  const collected = finishTurn(turn(burned, "place", 7));
  assert.equal(collected.game.board[1], null);
  assert.equal(collected.game.scores[2], 3);
  const ignored = finishTurn(turn(burned, "place", 5));
  assert.equal(ignored.game.board[1], 1);
  assert.deepEqual(ignored.burning, []);
  const stone = duel({ x: "fire", o: "stone", unlock: 1 });
  stone.game.board = [...start.game.board];
  const late = finishTurn(turn(stone, "spark", 1, 0));
  const protectedStone = finishTurn(turn(late, "anchor", 1));
  assert.equal(protectedStone.game.board[1], 2);
  assert.equal(protectedStone.kits[2].anchor, 1);
  assert.deepEqual(protectedStone.burning, []);
  stone.kits[2].anchor = 1;
  assert.equal(play(stone, { card: "spark", at: 1, to: 0 }), stone);
  const ice = duel({ x: "fire", o: "ice", unlock: 1 });
  ice.game.board = [...start.game.board];
  const rescue = turn(finishTurn(turn(ice, "spark", 1, 0)), "thaw", 1);
  assert.deepEqual(rescue.game.frozen[1], { owner: 2, turns: 1 });
  assert.deepEqual(rescue.burning, []);
  assert.equal(finishTurn(turn(finishTurn(rescue), "place", 8)).game.board[1], 2);
});

test("fuse boosts only the next card, even across a turn, and can melt adjacent ice", () => {
  const t = position("fire", ["X..", ".O.", "..."]);
  t.game.frozen[1] = { owner: 2, turns: 2 };
  const hot = finishTurn(turn(t, "fuse", -1));
  const back = finishTurn(turn(hot, "place", 8));
  assert.equal(play(back, { card: "place", at: 4 }), back);
  const melted = turn(back, "place", 1);
  assert.equal(melted.game.board[1], 1);
  assert.deepEqual(melted.game.frozen, {});
  assert.equal(current(melted).hot, false);
  const moved = turn(back, "step", 0, 3);
  assert.equal(current(moved).hot, false);
});
test("a new corner support needs space, existing figures can be reinforced next to each other", () => {
  const stone = position("stone", [".X.", ".X.", "..."]);
  assert.equal(play(stone, { card: "anchor", at: 0 }), stone);
  assert.equal(play(stone, { card: "anchor", at: 2 }), stone);
  assert.equal(current(turn(stone, "anchor", 4)).anchor, 4);
  const corner = turn(stone, "anchor", 8);
  assert.equal(current(corner).anchor, 8);
  assert.equal(corner.game.board[8], 1);
});

test("wall transfers the support to the newly built figure and consumes it on a clear", () => {
  const stone = position("stone", ["XX.", ".O.", ".O."]);
  assert.deepEqual(legalMoves(stone, "wall"), []);
  const secured = turn(stone, "anchor", 1);
  assert.equal(play(secured, { card: "step", at: 1, to: 2 }), secured);
  const built = turn(secured, "wall", 2);
  assert.equal(built.game.lastGain, 3);
  assert.deepEqual(built.game.board.slice(0, 3), [null, null, 1]);
  assert.equal(current(built).anchor, null);
  const pair = position("stone", ["X..", ".O.", "..."]);
  const extended = turn(turn(pair, "anchor", 0), "wall", 1);
  assert.deepEqual(extended.game.board.slice(0, 3), [1, 1, null]);
  assert.equal(extended.game.lastGain, 0);
  assert.equal(current(extended).anchor, 1);
});
test("wind wraps enemy figures and respects frozen lanes and supports; a push follows its source", () => {
  const t = position("air", ["XO.", ".XO", "O.."]);
  t.kits[1].pile = ["wind", "push", "breeze", "step", "reply"];
  const next = turn(t, "wind", 0, 1);
  assert.deepEqual(next.game.board.slice(0, 3), [null, 1, 2]);
  const back = turn(t, "wind", 0, 3);
  assert.deepEqual([0, 3, 6].map((at) => back.game.board[at]), [2, 1, null]);
  assert.equal(play(t, { card: "push", at: 1, to: 4 }), t);
  const pushed = turn(t, "push", 1, 2);
  assert.deepEqual(pushed.game.board.slice(0, 3), [1, 1, 2]);
  t.game.frozen[2] = { owner: 1, turns: 1 };
  assert.equal(play(t, { card: "wind", at: 0, to: 1 }), t);
  t.kits[2].anchor = 6;
  assert.equal(play(t, { card: "wind", at: 0, to: 3 }), t);
  assert.equal(play(t, { card: "wind", at: 0, to: 8 }), t);
});
test("wind rewards only its own clear and keeps the ordinary placement unchanged", () => {
  const t = position("air", [".X.", ".X.", "X.."]);
  const hit = turn(t, "wind", 6, 7);
  assert.deepEqual(hit.lastCells, [1, 4, 7]);
  assert.equal(hit.game.lastGain, 4);
  assert.equal(hit.bonusSource, "wind");
  assert.equal(turn(t, "place", 7).game.lastGain, 3);
  assert.equal(turn(hit, "place", 7).bonusSource, null);
  const later = turn(startPuzzle(3), "wind", 8, 7);
  assert.equal(later.bonusSource, null);
  assert.equal(turn(later, "place", 4).game.lastGain, 7);
});

test("arc jumps one rival or ice, clears fire and respects occupied landings, edges and anchors", () => {
  const t = position("storm", ["XO.", "...", "..."]);
  t.burning = [0, 1];
  assert.deepEqual(legalMoves(t, "arc"), [{ card: "arc", at: 0, to: 2 }]);
  assert.equal(play(t, { card: "arc", at: 2 }), t);
  const arc = turn(t, "arc", 0, 2);
  assert.deepEqual(arc.game.board, [null, null, 1, null, null, null, null, null, null]);
  assert.deepEqual(arc.burning, []);
  assert.equal(arc.game.lastGain, 0);
  const diagonal = position("storm", ["X..", ".O.", "..."]);
  assert.deepEqual(legalMoves(diagonal, "arc"), []);
  const wrapped = position("storm", ["..X", "O..", "..."]);
  assert.equal(play(wrapped, { card: "arc", at: 2, to: 4 }), wrapped);
  const inside = position("storm", ["....", ".XX.", "....", "...."]);
  assert.equal(play(inside, { card: "arc", at: 5, to: 7 }), inside);
  inside.game.board[6] = null;
  assert.equal(play(inside, { card: "arc", at: 5, to: 7 }), inside);
  inside.game.frozen[6] = { owner: 1, turns: 1 };
  const conducted = turn(inside, "arc", 5, 7);
  assert.equal(conducted.game.board[7], 1);
  assert.equal(conducted.game.board[5], null);
  assert.deepEqual(conducted.game.frozen, {});
  t.game.frozen[2] = { owner: 2, turns: 1 };
  assert.deepEqual(legalMoves(t, "arc"), []);
  t.game.frozen = {};
  t.game.board[2] = 2;
  assert.deepEqual(legalMoves(t, "arc"), []);
  t.game.board[2] = null;
  t.burning = [];
  t.kits[2].anchor = 1;
  assert.deepEqual(legalMoves(t, "arc"), []);
  t.kits[2].anchor = null;
  t.kits[1].anchor = 0;
  assert.deepEqual(legalMoves(t, "arc"), []);
});
test("chain connects real marks through ice but the ice gives no damage itself", () => {
  const broken = position("storm", ["X..", ".XX", "..."]);
  assert.equal(play(broken, { card: "chain", at: 0 }), broken);
  const link = position("storm", ["X..", "...", ".X."]);
  link.game.frozen = { 1: { owner: 2, turns: 1 }, 4: { owner: 2, turns: 2 } };
  const discharge = turn(link, "chain", 0);
  assert.equal(discharge.game.lastGain, 3);
  assert.equal(discharge.bonusSource, "chain");
  assert.deepEqual(discharge.game.frozen, {});
  assert.ok(discharge.game.board.every((cell) => cell === null));
  link.game.board[7] = null;
  assert.equal(play(link, { card: "chain", at: 0 }), link);
});
test("the combo bot finds the two-card win using only its own hand and the visible board", () => {
  for (const i of [0, 1, 3, 6]) {
    let t = startPuzzle(i);
    for (let action = 0; action < 2; action++) {
      const { move } = decide(t, "combo", () => 0);
      assert.ok(move);
      const hidden = structuredClone(t);
      hidden.kits[2].pile.reverse();
      assert.deepEqual(decide(hidden, "combo", () => 0), { move });
      t = play(t, move);
    }
    assert.ok(solved(i, t), puzzles[i].title);
  }
});

test("the three stages deal only unlocked cards, with a different limit in the deciding round", () => {
  for (const [size, budget] of [[3, 1], [4, 1], [5, 2]]) {
    for (const x of deckList) {
      for (let offsetX = 0; offsetX < 240; offsetX++) {
        const t = duel({ x, o: "ice", size, offsetX });
        assert.equal(allowance(t), budget);
        assert.equal(remaining(t), budget);
        const pile = current(t).pile;
        assert.equal(pile.length, new Set(pile).size);
        assert.equal(hand(t).length, 2);
        assert.equal(pile.some((card) => CARDS[card].rank === 2), size > 3);
        assert.ok(legalMoves(t, "place").length);
        assert.equal(t.game.maxMana, 0);
      }
    }
  }
});

test("expansion never deals advanced cards or upgrades the round limit", () => {
  const t = duel({ x: "basic", o: "ice", growth: "se" });
  t.game.board = [...startPuzzle(0).game.board];
  const grown = turn(t, "place", 8);
  assert.equal(grown.game.size, 4);
  assert.equal(grown.round, 1);
  assert.equal(remaining(grown), 0);
  assert.deepEqual(legalMoves(grown), []);
  const next = finishTurn(grown);
  assert.equal(next.game.turn, 2);
  assert.equal(next.round, 1);
  assert.ok(!next.kits[2].pile.includes("thaw"));
  assert.equal(next.game.scoreToWin, 10);
  assert.equal(allowance(next), 1);
});

test("a full match alternates starters and stops on a second win, even after growth", () => {
  for (const first of [1, 2]) {
    const setup = { x: "fire", o: "ice", first, match: true, order: "alternate" };
    const t = duel(setup);
    t.game.board = [...startPuzzle(0).game.board].map((cell) => cell === null || first === 1 ? cell : 3 - cell);
    const bigger = turn(t, "place", 8);
    assert.equal(bigger.game.phase, "playing");
    assert.equal(bigger.game.completedRounds, 0);
    assert.equal(bigger.game.roundWinner, null);
    const reply = finishTurn(bigger);
    const back = finishTurn(turn(reply, "place", 3));
    back.game.scores[first] = 7;
    const one = turn(back, "place", 15);
    assert.equal(one.game.phase, "round-over");
    assert.equal(one.game.roundWins[first], 1);
    const two = duel(setup, one.game);
    assert.equal(two.game.size, 4);
    assert.equal(two.game.turn, 3 - first);
    assert.equal(two.game.scoreToWin, 15);
    assert.deepEqual(two.game.scores, { 1: 0, 2: 0 });
    assert.ok(two.game.board.every((cell) => cell === null));
    assert.equal(two.kits[1].hot, false);
    assert.equal(two.kits[2].chilled, false);
    assert.deepEqual(two.game.frozen, {});
    assert.equal(allowance(two), 1);
    two.game.board[0] = two.game.board[1] = 3 - first;
    two.game.scores[3 - first] = 12;
    const tied = turn(two, "place", 2);
    assert.equal(tied.game.phase, "round-over");
    const final = duel(setup, tied.game);
    assert.equal(final.game.size, 5);
    assert.equal(final.game.scoreToWin, 20);
    assert.equal(final.game.turn, first);
    assert.equal(allowance(final), 2);
    assert.deepEqual(final.game.roundWins, { 1: 1, 2: 1 });
    final.game.board[0] = final.game.board[1] = first;
    final.game.scores[first] = 17;
    const win = turn(final, "place", 2);
    assert.equal(win.game.phase, "game-over");
    assert.equal(win.game.gameWinner, first);
    assert.equal(win.game.completedRounds, 3);
    assert.throws(() => duel(setup, win.game), /Cannot advance/);
    assert.throws(() => duel(setup, bigger.game), /Cannot advance/);
    assert.throws(() => duel({ ...setup, match: false }, one.game), /Cannot advance/);
    const sweep = finishTurn(turn(duel(setup, one.game), "place", 5));
    sweep.game.board[0] = sweep.game.board[1] = first;
    sweep.game.scores[first] = 12;
    const end = turn(sweep, "place", 2);
    assert.equal(end.game.phase, "game-over");
    assert.equal(end.game.gameWinner, first);
    assert.equal(end.game.completedRounds, 2);
  }
});

test("a second action on the first reply belongs only to that turn, regardless of symbol", () => {
  for (const first of [1, 2]) {
    const start = duel({ x: "basic", o: "basic", first, budget: "answer", penalty: 1 });
    assert.equal(start.startingHealth[first], 9);
    assert.equal(start.startingHealth[3 - first], 10);
    assert.equal(start.game.scores[3 - first], 1);
    const moved = turn(start, "place", 4);
    assert.deepEqual(legalMoves(moved), []);
    const reply = finishTurn(moved);
    assert.equal(allowance(reply), 2);
    const firstCard = turn(reply, "place", 1);
    assert.equal(play(firstCard, { card: "place", at: 2 }), firstCard);
    const both = turn(firstCard, "corner", 0);
    assert.deepEqual(legalMoves(both), []);
    const back = finishTurn(both);
    assert.equal(allowance(back), 1);
    assert.equal(allowance(finishTurn(turn(back, "place", 3))), 1);
  }
});

test("the first match reply allows two cards once and preserves both plays in round three", () => {
  for (const first of [1, 2]) {
    const start = (size) => duel({ x: "basic", o: "basic", first, budget: "first-reply", size });
    const opener = turn(start(3), "place", 4);
    assert.deepEqual(legalMoves(opener), []);
    const reply = finishTurn(opener);
    const both = turn(turn(reply, "place", 1), "corner", 0);
    assert.deepEqual(legalMoves(both), []);
    const again = finishTurn(turn(finishTurn(both), "place", 3));
    assert.deepEqual(legalMoves(turn(again, "place", 5)), []);

    const middle = turn(start(4), "place", 5);
    assert.deepEqual(legalMoves(middle), []);
    assert.deepEqual(legalMoves(turn(finishTurn(middle), "place", 6)), []);
    const last = turn(turn(start(5), "place", 12), "corner", 0);
    const lastAnswer = turn(turn(finishTurn(last), "place", 13), "corner", 4);
    assert.deepEqual(legalMoves(lastAnswer), []);
  }
});

test("the reply example lets a player jump the opening O and later rescue the burning X in a normal match", () => {
  const { options, seed } = replyDemo;
  function bot(table) {
    assert.equal(table.game.turn, 2);
    const { move } = seededDecision(table, options.strategy, seed, false);
    const next = turn(table, move.card, move.at, move.to);
    assert.deepEqual(legalMoves(next), []);
    return finishTurn(next);
  }
  const start = bot(duel({ ...options, deal: { seed } }));
  assert.equal(start.game.singleRound, false);
  assert.equal(start.game.board[4], 2);
  assert.equal(allowance(start), 2);
  const jump = turn(turn(start, "place", 3), "arc", 3, 5);
  assert.deepEqual(jump.game.board.slice(3, 6), [null, null, 1]);
  const again = bot(finishTurn(jump));
  assert.equal(allowance(again), 1);
  const fire = bot(finishTurn(turn(again, "place", 0)));
  assert.deepEqual(fire.burning, [5]);
  const saved = turn(fire, "arc", 5, 3);
  assert.deepEqual(saved.game.board.slice(3, 6), [1, null, null]);
  assert.deepEqual(saved.burning, []);
});

test("the 1 / 2 / 3 control follows the round number and respects a reduced limit", () => {
  for (const size of [3, 4, 5]) {
    const t = duel({ x: "ice", o: "ice", budget: "rising", size, chill: "limit" });
    assert.equal(allowance(t), size - 2);
    const reply = finishTurn(turn(t, "frost", 0));
    assert.equal(allowance(reply), size === 5 ? 2 : 1);
  }
});

test("a triple action control really allows three different cards and no fourth play", () => {
  const t = duel({ x: "basic", o: "fire", budget: "triple", size: 5 });
  t.kits[1].pile = ["swap", "reply", "leap", "corner", "step"];
  t.game.board[1] = 2;
  const swapped = turn(turn(t, "place", 0), "swap", 0, 1);
  assert.equal(remaining(swapped), 1);
  const third = turn(swapped, "reply", 5);
  assert.deepEqual(third.played, ["place", "swap", "reply"]);
  assert.deepEqual(legalMoves(third), []);
});

test("a free breeze works before or after a normal action and cannot fund another breeze", () => {
  const t = duel({ x: "air", o: "ice" });
  t.game.board[0] = 1;
  const placed = turn(t, "place", 8);
  assert.equal(remaining(placed), 0);
  assert.deepEqual([...new Set(legalMoves(placed).map((move) => move.card))], ["breeze"]);
  const moved = turn(t, "breeze", 0, 1);
  assert.equal(play(t, { card: "step", at: 0, to: 4 }), t);
  assert.equal(play(t, { card: "breeze", at: 0, to: 8 }), t);
  const diagonal = turn(t, "breeze", 0, 4);
  assert.equal(diagonal.game.board[4], 1);
  assert.equal(remaining(diagonal), 1);
  assert.equal(remaining(moved), 1);
  assert.deepEqual(legalMoves(moved, "breeze"), []);
  const both = turn(moved, "place", 8);
  assert.deepEqual(legalMoves(both), []);
  assert.deepEqual(turn(placed, "breeze", 0, 1).game.board, both.game.board);
  assert.equal(allowance(finishTurn(both)), 1);
});

test("chilling a hand keeps the basic figure, freezes one real card and expires on the next hand", () => {
  const t = duel({ x: "ice", o: "basic", chill: "card" });
  const held = finishTurn(turn(t, "frost", 0));
  assert.equal(lockedCard(held, 2), "corner");
  assert.ok(hand(held).includes("corner"));
  assert.equal(play(held, { card: "corner", at: 2 }), held);
  const old = turn({ ...held, chill: "off" }, "corner", 2);
  assert.equal(old.game.board[2], 2);
  const after = finishTurn(turn(held, "place", 2));
  assert.equal(lockedCard(after, 2), null);
  assert.ok(after.kits[2].pile.includes("corner"));
  const back = finishTurn(turn(after, "place", 4));
  assert.equal(back.kits[2].chilled, false);
  assert.equal(allowance(back), 1);
});

test("a limit reduction cannot cause a missed turn, stack twice or survive the next turn", () => {
  for (const size of [3, 4, 5]) {
    const t = duel({ x: "ice", o: "fire", size, chill: "limit" });
    const slow = finishTurn(turn(t, "frost", 0));
    assert.equal(allowance(slow), 1);
    assert.equal(lockedCard(slow, 2), null);
    const placed = turn(slow, "place", 1);
    assert.deepEqual(legalMoves(placed), []);
    const normal = finishTurn(turn(finishTurn(placed), "place", 3));
    assert.equal(allowance(normal), size === 5 ? 2 : 1);
  }
});

test("a bot cannot choose from hidden opposing cards and one-card rounds do not skip a player", () => {
  for (const [i, x] of deckList.entries()) {
    const o = deckList[(i + 1) % deckList.length];
    const t = duel({ x, o, offsetX: i, offsetO: i * 7 });
    const random = operationRandom("round-" + i);
    const first = decide(t, "defend", random);
    assert.ok(first.move);
    const changed = structuredClone(t);
    changed.kits[2].pile.reverse();
    assert.deepEqual(decide(changed, "defend", operationRandom("round-" + i)), first);
    const totals = {};
    const stats = survey();
    const result = play(t, first.move);
    stats.log(t, first, result);
    stats.finish(null, totals);
    assert.equal(totals[1].advanced, 0);
    assert.equal(finishTurn(result).game.turn, 2);
  }
});

test("damage depends on which card completes a line", () => {
  const corner = position("basic", ["XX.", ".O.", "..."]);
  const hit = turn(corner, "corner", 2);
  assert.equal(hit.game.lastGain, 4);
  assert.equal(hit.bonusSource, "corner");
  const rest = turn(hit, "place", 2);
  assert.equal(rest.bonusSource, null);
  assert.equal(rest.game.lastGain, 0);
  const arc = position("storm", ["..X", "..O", "XX."]);
  const bolt = turn(arc, "arc", 2, 8);
  assert.equal(bolt.game.lastGain, 4);
  assert.equal(bolt.bonusSource, "arc");
  assert.deepEqual(bolt.lastCells, [6, 7, 8]);
  assert.equal(turn(arc, "place", 8).game.lastGain, 3);
  const leap = position("basic", ["XX.", ".O.", "..."]);
  leap.kits[1].pile = ["leap", "corner", "swap", "step", "reply"];
  const moved = turn(leap, "place", 8);
  const jumped = turn(moved, "leap", 8, 2);
  assert.equal(jumped.game.lastGain, 3);
  assert.equal(jumped.bonusSource, null);
  assert.equal(jumped.game.board[8], null);
});
test("swap earns one point only if it completes the line, even with no extra damage for size", () => {
  const corner = turn(startPuzzle(6), "corner", 3);
  const completed = turn(corner, "swap", 5, 1);
  assert.equal(completed.game.lastGain, 6);
  assert.equal(completed.bonusSource, "swap");
  assert.equal(completed.game.board[5], 2);
  assert.equal(turn({ ...corner, bonus: false }, "swap", 5, 1).game.lastGain, 5);
  const setup = position("basic", ["XO.", ".X.", "..."]);
  const swapped = turn(setup, "swap", 4, 1);
  assert.equal(swapped.bonusSource, null);
  assert.equal(turn(swapped, "place", 2).game.lastGain, 3);
});

test("one early gift is a real choice, persists until used and never pollutes the deck", () => {
  for (const [offsetX, gift, to] of [[0, "swap", 1], [1, "leap", 3]]) {
    const t = duel({ x: "basic", o: "fire", offsetX });
    assert.ok(!hand(t).includes(gift));
    const corner = turn(t, "corner", 0);
    assert.deepEqual(legalMoves(corner), []);
    const gifted = finishTurn(turn(finishTurn(corner), "place", 1));
    assert.deepEqual(hand(gifted), [gift, "reply"]);
    assert.ok(!current(gifted).pile.includes(gift));
    const held = finishTurn(turn(finishTurn(turn(gifted, "place", 8)), "place", 5));
    assert.equal(hand(held)[0], gift);
    const spent = finishTurn(turn(held, gift, 0, to));
    assert.equal(spent.kits[1].loan, null);
    assert.equal(spent.kits[1].find, null);
    assert.deepEqual([...spent.kits[1].pile].sort(), ["corner", "reply", "step"]);
  }
  assert.equal(duel({ x: "basic", o: "fire", find: false }).kits[1].find, null);
  assert.equal(duel({ x: "basic", o: "fire", size: 4 }).kits[1].find, null);
});

function observe(t, ...moves) {
  const log = survey();
  const totals = {};
  for (const move of moves) {
    const next = move ? play(t, move) : finishTurn(t);
    assert.notEqual(next, t);
    log.log(t, move ? { move } : { end: true }, next);
    t = next;
  }
  log.finish(t.game.roundWinner, totals);
  return { table: t, totals };
}

test("growth preserves a burning mark without recording a rescue before conversion", () => {
  for (const [last, at] of [[1, 12], [null, 8]]) {
    const t = duel({ x: "basic", o: "fire", first: 2 });
    t.game.board = [2, 1, 2, 1, 1, 2, null, 2, last];
    const { table, totals } = observe(t, { card: "spark", at: 3, to: 6 }, null, { card: "place", at }, null);
    assert.equal(table.game.size, 4);
    assert.deepEqual(table.lastCells, [0, 4, 8]);
    assert.equal(totals[1].rescued, 0);
    assert.equal(totals[2].conversions, 1);
  }
});

test("a burning mark collected when ice thaws is rescued before its owner's first play", () => {
  const t = duel({ x: "ice", o: "fire", first: 2 });
  t.game.board = [null, 1, null, 2, 1, null, null, null, null];
  t.game.frozen[7] = { owner: 1, turns: 1 };
  const { table, totals } = observe(t, { card: "spark", at: 1, to: 0 }, null);
  assert.deepEqual(table.lastCells, [1, 4, 7]);
  assert.equal(totals[1].rescued, 1);
  assert.equal(totals[2].conversions, 0);
});

test("a borrowed card is counted once even when held for another turn", () => {
  const { totals } = observe(duel({ x: "basic", o: "fire" }),
    { card: "corner", at: 0 }, null, { card: "place", at: 1 }, null,
    { card: "place", at: 8 }, null, { card: "place", at: 5 }, null, { card: "swap", at: 0, to: 1 });
  assert.equal(totals[1].loans, 1);
  assert.equal(totals[1].borrowed, 1);
});

test("echo plays one stored effect after another echo, with one, two or three charges", () => {
  const t = position("echo", ["...", ".X.", "..."]);
  const one = turn(t, "trace", 1);
  assert.deepEqual(current(one).echo, { at: 1, left: 1 });
  assert.equal(turn(one, "place", 0).repeated, null);
  const pair = turn(one, "ring", 1, 0);
  assert.deepEqual(pair.game.board.slice(0, 3), [1, 1, null]);
  assert.equal(pair.repeated, 1);
  assert.equal(current(pair).echo, null);
  const two = turn(t, "ring", 4, 3);
  assert.deepEqual(current(two).echo, { at: 3, left: 2 });
  const third = position("echo", ["...", ".X.", "..."]);
  current(third).pile = ["chord", "trace", "ring", "step", "reply"];
  assert.equal(play(third, { card: "chord", at: 4, to: 5 }), third);
  const three = turn(third, "chord", 4, 8);
  assert.deepEqual(current(three).echo, { at: 8, left: 3 });
  const early = turn(three, "trace", 0);
  assert.equal(early.repeated, null);
  assert.equal(current(early).echo.left, 3);
  const next = finishTurn(turn(finishTurn(early), "place", 1));
  assert.equal(next.game.turn, 1);
  const repeated = turn(next, "ring", 8, 7);
  assert.equal(repeated.repeated, 8);
  assert.equal(current(repeated).echo.left, 2);
  assert.equal(repeated.game.board[8], 1);
  assert.equal(repeated.game.board[7], 1);
  assert.deepEqual(repeated.played, ["ring"]);
});

test("occupied or frozen traces are never overwritten, a repeated placement scores just once", () => {
  const index = puzzles.findIndex((p) => p.trick === "trace");
  const t = startPuzzle(index);
  const collected = turn(t, "trace", 2);
  assert.equal(collected.game.lastGain, 5);
  assert.equal(collected.repeated, 1);
  assert.equal(collected.lastCells.length, 4);
  assert.equal(collected.game.roundWins[1], 1);
  t.game.board[1] = 2;
  const blocked = turn(t, "trace", 2);
  assert.equal(blocked.game.board[1], 2);
  assert.equal(blocked.repeated, null);
  assert.equal(current(blocked).echo.left, 1);
  t.game.board[1] = null;
  t.game.frozen[1] = { owner: 2, turns: 2 };
  const frozen = turn(t, "trace", 2);
  assert.equal(frozen.game.board[1], null);
  assert.equal(frozen.game.frozen[1].owner, 2);
  assert.equal(current(frozen).echo.left, 1);
});

test("the losing player can start the next round even if they started the previous one", () => {
  const setup = { x: "basic", o: "ice", match: true, first: 2, order: "loser" };
  const t = finishTurn(turn(duel(setup), "place", 4));
  t.game.board[0] = t.game.board[1] = 1;
  t.game.scores[1] = 7;
  const win = turn(t, "place", 2);
  assert.equal(win.game.roundWinner, 1);
  assert.equal(duel(setup, win.game).game.turn, 2);
  assert.equal(duel({ ...setup, order: undefined }, win.game).game.turn, 2);
  assert.equal(duel({ ...setup, order: "alternate" }, win.game).game.turn, 1);
  assert.equal(duel({ ...setup, order: "same" }, win.game).game.turn, 2);
});

test("mirrors deal the same pile and gift to both sides, paired matches keep each deck's shuffle when seats change", () => {
  const seen = new Set();
  for (const size of [3, 4, 5]) {
    for (const x of deckList) {
      for (let seed = 0; seed < 15; seed++) {
        const mirror = duel({ x, o: x, size, deal: { seed } });
        const reverse = duel({ x, o: x, size, deal: { seed, reverse: true } });
        assert.deepEqual(mirror.kits[1], mirror.kits[2]);
        assert.deepEqual(mirror.kits, reverse.kits);
        const o = x === "fire" ? "ice" : "fire";
        const one = duel({ x, o, size, deal: { seed } });
        const two = duel({ x: o, o: x, size, deal: { seed, reverse: true } });
        assert.deepEqual(one.kits[1], two.kits[2]);
        assert.deepEqual(one.kits[2], two.kits[1]);
        if (x === "basic" && size === 3) seen.add(mirror.kits[1].find);
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["leap", "swap"]);
});

test("swapping the starter with fixed seats plays the same matches as the paired tournament", () => {
  for (const [a, b] of [["basic", "air"], ["echo", "echo"], ["fire", "fire"]]) {
    const config = {
      a, b, strategy: "direct", against: "direct", match: true, order: "loser",
      independent: a !== b, unlock: 2, growth: "se",
    };
    const { seats } = pairedSeries(config, 28, 4, false);
    for (const first of [1, 2]) {
      let winners = "";
      for (let seed = 28; seed < 32; seed++) {
        let previous;
        do {
          let t = duel({ x: a, o: b, match: true, first, deal: { seed } }, previous);
          while (t.game.phase === "playing") {
            assert.ok(t.turnNumber <= 160);
            const choice = seededDecision(t, "direct", seed, t.game.turn === 1);
            const next = choice.move ? play(t, choice.move) : finishTurn(t);
            assert.notEqual(next, t);
            t = next;
          }
          previous = t.game;
        } while (previous.phase === "round-over");
        winners += previous.gameWinner === 1 ? "A" : "B";
      }
      assert.equal(seats[first - 1].outcomes, winners);
    }
  }
});

test("the interactive bot can pause while thinking or before showing its move, then reproduce the tournament move", (t) => {
  const table = duel({ x: "fire", o: "echo", first: 2, size: 4, deal: { seed: "27" } });
  const expected = seededDecision(table, "defend", "27", false);
  const queued = new Map();
  const played = [];
  let time = 0;
  t.mock.method(performance, "now", () => time += 10);
  t.mock.method(globalThis, "setTimeout", (run, delay) => {
    queued.set(run, delay);
    return run;
  });
  t.mock.method(globalThis, "clearTimeout", (id) => queued.delete(id));
  function runNext() {
    assert.equal(queued.size, 1);
    const [[run, delay]] = queued;
    queued.delete(run);
    time += delay;
    run();
  }
  const start = () => requestBotChoice(table, "defend", "27", (choice) => played.push(choice));
  const pause = start();
  runNext();
  assert.deepEqual([...queued.values()], [0]);
  pause();
  assert.equal(queued.size, 0);
  const undo = start();
  while (queued.size && [...queued.values()][0] === 0) runNext();
  assert.equal(queued.size, 1);
  undo();
  assert.equal(queued.size, 0);
  assert.deepEqual(played, []);
  const before = time;
  start();
  while (queued.size) runNext();
  assert.ok(time - before >= 740);
  assert.deepEqual(played, [expected]);
});

test("the defensive bot makes progress out of the repeating fire board and crowded fields", () => {
  for (const [a, b, seed] of [["fire", "fire", 30060], ["fire", "ice", 30037], ["fire", "stone", 30074]]) {
    const config = {
      a, b, match: true, strategy: "defend", against: "defend", order: "loser",
      independent: a !== b, unlock: 2, growth: "se",
    };
    const { seats } = pairedSeries(config, seed, 1, false);
    for (const seat of seats) {
      assert.equal(seat.timeouts, 0, "No result at seed " + seed);
      assert.match(seat.outcomes, /^[AB]$/);
      assert.ok(seat.rounds.every((round) => round.lethal === 1));
    }
  }
});

test("paired simulations count actual best-of-three outcomes once and never play a dead third round", () => {
  const setup = {
    a: "basic", b: "stone", strategy: "direct", against: "direct", match: true,
    independent: true, order: "loser", unlock: 2, growth: "se",
  };
  const { seats } = pairedSeries(setup, 10, 4, true);
  assert.equal(seats.length, 2);
  for (const seat of seats) {
    assert.equal(seat.outcomes.length, 4);
    assert.equal(seat.wins + seat.losses, 4);
    const [opening, middle, decider] = seat.rounds;
    assert.equal(opening.count, 4);
    assert.equal(middle.count, 4);
    const paths = {};
    let finals = 0;
    for (let i = 0; i < 4; i++) {
      let path = opening.outcomes[i] + middle.outcomes[i];
      if (path[0] !== path[1]) path += decider.outcomes[finals++];
      assert.match(path, /^(AA|BB|AB[AB]|BA[AB])$/);
      assert.equal(seat.outcomes[i], path.at(-1));
      paths[path] = (paths[path] ?? 0) + 1;
    }
    assert.equal(decider?.count ?? 0, finals);
    assert.deepEqual(seat.paths, paths);
  }
  assert.deepEqual(pairedSeries(setup, 10, 4, true).seats, seats);
});
