import test from "node:test";
import assert from "node:assert/strict";
import { duel, finishTurn, play, targetDamage } from "../../app/game/duel/battle.ts";
import { current, dealt, remaining } from "../../app/game/duel/cards.ts";
import { legalMoves, isLegal } from "../../app/game/duel/targets.ts";
import { battleCollection, battlePresets } from "../../app/game/duel/catalog.ts";
import { seededDecision } from "../../app/game/duel/bot.ts";

function hand(cards, size = 3, seed = "a") {
  const match = duel({ x: "basic", o: "basic", size, unlock: "split", deal: { seed } });
  current(match).draw.cards = cards;
  return match;
}

test("a dealt mark targets any empty cell, but only interior clears carry its extra point", () => {
  const t = hand(["center", "flank", "step"]);
  assert.deepEqual(legalMoves(t, "place"), []);
  assert.equal(legalMoves(t, "center").length, 9);
  assert.equal(play(t, { card: "place", at: 4 }), t);
  t.game.frozen[7] = { owner: 2, turns: 2 };
  t.game.board[0] = t.game.board[1] = t.game.board[8] = 1;
  assert.equal(isLegal(t, { card: "center", at: 7 }), false);
  assert.deepEqual([...targetDamage(t, "center", null)], [[2, 3], [4, 4]]);
  const next = play(t, { card: "center", at: 4 });
  assert.equal(next.game.lastGain, 4);
  assert.equal(remaining(next), 0);
  assert.deepEqual(legalMoves(next), []);
});

test("corners land together and never overwrite ice or another mark", () => {
  const t = hand(["corner", "flank", "step"]);
  const move = { card: "corner", at: 0 };
  const pair = play(t, move);
  assert.deepEqual(pair.game.board, [1,null,null,null,null,null,null,null,1]);
  assert.equal(t.game.board[0], null);
  t.game.board[4] = 1;
  const clear = play(t, move);
  assert.equal(clear.game.lastGain, 4);
  assert.deepEqual(clear.lastCells.slice().sort(), [0,4,8]);
  t.game.frozen[8] = { owner: 2, turns: 1 };
  assert.equal(play(t, move).game.board[8], null);
  delete t.game.frozen[8];
  t.game.board[8] = 2;
  assert.equal(play(t, move).game.board[8], 2);
});

test("a pincer turns sandwiched enemies, clears the line and removes fire, except on anchored marks", () => {
  const t = hand(["follow", "leap", "aid"], 4);
  t.game.board[0] = 1;
  t.game.board[1] = 2;
  t.burning = [1];
  const move = { card: "follow", at: 2 };
  const after = play(t, move);
  assert.deepEqual(after.lastCells.slice().sort(), [0,1,2]);
  assert.equal(after.burning.length, 0);
  assert.equal(after.game.lastGain, 4);
  t.burning = [];
  t.kits[2].anchor = 1;
  assert.equal(play(t, move).game.board[1], 2);
  assert.equal(play(t, move).game.lastGain, 0);
  t.game.board[1] = t.kits[2].anchor = null;
  t.game.board[3] = 2;
  t.game.board[4] = 1;
  assert.equal(play(t, move).game.board[3], 2);
});

test("the emergency card consumes one action, hides its destination and cannot be steered", () => {
  const used = new Set();
  for (let i = 0; i < 80; i++) {
    const t = hand(["arc", "bolt", "surge"], 3, String(i));
    t.game.frozen[7] = { owner: 2, turns: 2 };
    const rescue = { card: "place", at: -1 };
    assert.deepEqual(legalMoves(t), [rescue]);
    assert.deepEqual(seededDecision(t, "direct", i, true), { move: rescue });
    assert.equal(play(t, { ...rescue, at: 0 }), t);
    assert.equal(play(t, { ...rescue, to: 0 }), t);
    const taken = play(t, rescue);
    assert.deepEqual(play(structuredClone(t), rescue), taken);
    assert.equal(taken.game.board.filter(Boolean).length, 1);
    used.add(taken.game.board.indexOf(1));
    assert.deepEqual(dealt(current(taken)), ["arc", "bolt", "surge"]);
    assert.deepEqual(legalMoves(taken), []);
    assert.equal(finishTurn(taken).game.turn, 2);
  }
  assert.equal(used.size, 8);
  assert.ok(!used.has(7));
});

test("no emergency if any other card works, including a charged capture, and none after the last action", () => {
  const t = hand(["center", "flank", "step"]);
  const spare = { card: "place", at: -1 };
  assert.equal(play(t, spare), t);
  current(t).chilled = true;
  assert.equal(isLegal(t, spare), true);
  t.game.board[0] = 1;
  t.game.board[1] = 2;
  current(t).hot = true;
  assert.deepEqual(legalMoves(t, "place"), [{ card: "place", at: 1 }]);
  assert.equal(play(t, spare), t);
  assert.equal(play(t, { card: "place", at: 3 }), t);
  const two = hand(["center", "ring", "flash"], 5);
  const once = play(two, { card: "center", at: 6 });
  current(once).draw.cards = ["center", "spark", "flash"];
  assert.equal(remaining(once), 1);
  assert.equal(isLegal(once, spare), true);
  assert.equal(remaining(play(once, spare)), 0);
  assert.deepEqual(legalMoves(play(once, spare)), []);
});

test("legacy play still resolves free placement and the old single-corner and center rules", () => {
  const t = duel({ x: "basic", o: "basic", unlock: "split", rules: 1 });
  current(t).draw.cards = ["center", "flank", "corner"];
  assert.equal(legalMoves(t, "place").length, 9);
  assert.equal(legalMoves(t, "center").length, 1);
  assert.equal(play(t, { card: "corner", at: 0 }).game.board[8], null);
  assert.equal(play(t, { card: "place", at: -1 }), t);
});

test("Step and Leap leave a fresh copy only on a move to a corner", () => {
  for (const [card, at] of [["step", 1], ["leap", 7]]) {
    const table = hand([card, "cut", "aid"]);
    table.game.board[at] = 1;
    table.burning = [at];
    const moved = play(table, { card, at, to: 0 });
    assert.equal(moved.game.board[at], 1);
    assert.equal(moved.game.board[0], 1);
    assert.deepEqual(moved.burning, []);
    assert.equal(play(table, { card, at, to: 4 }).game.board[at], null);
    assert.equal(play({ ...table, rules: 1 }, { card, at, to: 0 }).game.board[at], null);
    assert.deepEqual(table.burning, [at]);
  }
});

test("swapping in a clear direction extends the line by one mark, respecting ice, edges and other pieces", () => {
  for (const [card, at, to, beyond] of [["swap", 0, 1, 2], ["exchange", 10, 5, 0], ["pivot", 12, 4, 0], ["pivot", 4, 6, 7]]) {
    const table = hand([card, "aid", "cut"], 4);
    table.game.board.fill(null);
    table.game.board[at] = 1;
    table.game.board[to] = 2;
    const move = { card, at, to };
    const next = play(table, move);
    assert.deepEqual([at, to, beyond].map(i => next.game.board[i]), [2, 1, 1]);
    assert.equal(play({ ...table, rules: 1 }, move).game.board[beyond], null);
    table.game.frozen[beyond] = { owner: 2, turns: 2 };
    assert.equal(play(table, move).game.board[beyond], null);
    delete table.game.frozen[beyond];
    table.game.board[beyond] = 2;
    assert.equal(play(table, move).game.board[beyond], 2);
  }
  for (const [card, at, to] of [["swap", 2, 3], ["exchange", 6, 11], ["pivot", 3, 0]]) {
    const t = hand([card, "aid", "cut"], 4);
    t.game.board.fill(null);
    t.game.board[at] = 1;
    t.game.board[to] = 2;
    const board = play(t, { card, at, to }).game.board;
    assert.equal(board[to], 1);
    assert.equal(board.length, 16);
    assert.deepEqual(board.filter(Boolean).sort(), [1, 2]);
  }
});

test("lines from the extra mark score once and count in a guided preview", () => {
  const t = hand(["swap", "aid", "cut"], 4);
  t.game.board.fill(null);
  t.game.board[0] = t.game.board[6] = t.game.board[10] = 1;
  t.game.board[1] = 2;
  assert.equal(targetDamage(t, "swap", 0).get(1), 4);
  const next = play(t, { card: "swap", at: 0, to: 1 });
  assert.equal(next.game.lastGain, 4);
  assert.deepEqual([...next.lastCells].sort((a,b) => a-b), [2,6,10]);
  assert.equal(next.game.board[1], 1);
});

test("the unsaved Current starter offers a basic opening and keeps personalized presets intact", () => {
  const fresh = battleCollection([]);
  const preset = battlePresets(fresh, "x", "storm");
  const [first, second] = preset.choices[0];
  assert.ok(first.includes("center") && first.includes("corner"));
  assert.ok(second.includes("follow") && second.includes("aid"));
  const edited = structuredClone(preset);
  edited.choices[0][0][first.indexOf("center")] = "flank";
  edited.choices[0][1][second.indexOf("follow")] = "swap";
  const loaded = battleCollection([], { version: fresh.version, lineup: { ...fresh.lineup, presets: { x: { storm: edited } } } });
  assert.deepEqual(battlePresets(loaded, "x", "storm"), edited);
});

test("mirrors built around motion and swaps can finish full matches without free placements", () => {
  const cases = [
    ["fire", "sim134", [["brand","center","flank","wisp","cut"], ["exchange","pivot","swap","flash","fuse"]]],
    ["storm", "sim24", [["step","cut","flank","bolt","surge"], ["exchange","aid","socket","swap","follow"]]],
  ];
  for (const [deck, seed, build] of cases) {
    const setup = { x: deck, o: deck, buildX: build, buildO: build, first: 1, match: true, unlock: "split", deal: { seed } };
    let t = duel(setup);
    for (let i = 0; i < 480 && !t.game.gameWinner; i++) {
      if (t.game.phase === "round-over") t = duel(setup, t.game);
      const command = seededDecision(t, "direct", seed, t.game.turn === 1);
      const next = command.move ? play(t, command.move) : finishTurn(t);
      assert.notEqual(next, t);
      t = next;
    }
    assert.ok(t.game.gameWinner, deck);
  }
});

test("a charged capture can leave a fresh reserve for the last action of a fire turn", () => {
  const opening = duel({
    x: "fire", o: "basic", unlock: "split", size: 5, deal: { seed: "12345678-9abc-4def-b012-000000000004" },
    buildX: [["spark", "brand", "corner", "flank", "center"], ["ember", "flash", "follow", "fuse", "swap"]],
  });
  const hot = finishTurn(play(play(opening, { card: "center", at: 12 }), { card: "fuse", at: -1 }));
  const arm = finishTurn(play(hot, { card: "center", at: 13 }));
  const reserve = { card: "place", at: -1 };
  assert.deepEqual(dealt(current(arm)), ["brand", "flash", "follow"]);
  assert.ok(!isLegal(arm, reserve));
  const take = play(arm, { card: "place", at: 13 });
  assert.equal(remaining(take), 1);
  assert.equal(take.game.board[13], 1);
  assert.deepEqual(legalMoves(take), [reserve]);
  assert.equal(play(take, { card: "place", at: 1 }), take);
  const rescue = play(take, reserve);
  assert.equal(remaining(rescue), 0);
  assert.equal(legalMoves(rescue).length, 0);
  assert.equal(finishTurn(rescue).game.turn, 2);
  const withoutTarget = hand(["brand", "flash", "follow"], 5);
  const used = play(withoutTarget, reserve);
  assert.equal(remaining(used), 1);
  assert.equal(play(used, reserve), used);
});
