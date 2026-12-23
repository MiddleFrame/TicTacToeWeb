import assert from "node:assert/strict";
import test from "node:test";
import { report, winRate } from "../../scripts/duel-lab/ratings.mjs";

function run(path) {
  const winner = path.at(-1);
  return {
    wins: Number(winner === "A"), losses: Number(winner === "B"), draws: 0, timeouts: 0,
    outcomes: winner, paths: { [path]: 1 },
    rounds: [...path].map((outcomes) => ({ count: 1, outcomes, turns: 10 })),
  };
}

function pair(a, b, first, reverse) {
  return {
    a, b, match: true, strategy: "defend", against: "defend", independent: a !== b,
    count: 1, startSeed: 0, seats: [run(first), run(reverse)],
  };
}

const decks = ["fire", "ice", "air", "basic"];

function cycle() {
  return [
    ...decks.map((deck) => pair(deck, deck, "ABA", "BB")),
    pair("fire", "ice", "AA", "BAA"),
    pair("ice", "air", "ABA", "AA"),
    pair("air", "fire", "AA", "AA"),
    ...decks.slice(0, 3).map((deck) => pair(deck, "basic", "BB", "BB")),
  ];
}

test("complete dominance in cyclic matchups gives every element a 50 percent field win rate", () => {
  const rows = cycle();
  const stats = report(rows, decks);
  assert.equal(stats.field.n, 12);
  for (const deck of decks.slice(0, 3)) {
    assert.equal(stats.strength[deck].elements, 0.5);
    assert.equal(stats.strength[deck].withBasic, 1 / 3);
    assert.equal(stats.strength[deck].n, 4);
  }
  assert.equal(stats.strength.basic.elements, 1);
  assert.equal(stats.matrix.fire.ice.wins, 2);
  assert.equal(stats.matrix.fire.ice.sweeps, 1);
  assert.equal(stats.matrix.fire.ice.comebacks, 1);
  assert.equal(stats.matrix.fire.air.wins, 0);
  assert.equal(stats.matrix.fire.fire, undefined);
  assert.equal(winRate(stats.matrix.fire, { ice: 3, air: 1 }), 0.75);
  assert.equal(winRate(stats.matrix.fire, { fire: 1 }), null);
  assert.throws(() => winRate(stats.matrix.fire, { air: NaN }), /weights/);
  assert.equal(stats.strength.fire.standardError, null);
  assert.equal(stats.initiative.n, 8);
  assert.equal(stats.initiative.started, 8);
  assert.equal(stats.initiative.bothFirst, 4);
  assert.equal(stats.initiative.bothSecond, 0);
  const reversed = rows.map((row) => row.a === row.b ? pair(row.a, row.a, "BB", "AA") : row);
  const again = report(reversed, decks);
  assert.deepEqual(again.strength, stats.strength);
  assert.equal(again.initiative.started, 0);
  assert.equal(again.initiative.bothSecond, 4);
});

test("one favourable opponent can offset several smaller deficits at equal encounter frequencies", () => {
  const field = ["fire", "ice", "storm", "air", "stone", "echo", "basic"];
  const fireWins = { ice: 13, storm: 10, air: 10, stone: 9, echo: 8, basic: 12 };
  const rows = field.flatMap((a, i) => field.slice(i).map((b) => {
    const wins = a === "fire" ? fireWins[b] ?? 10 : 10;
    const seats = [Math.floor(wins / 2), Math.ceil(wins / 2)].map((n) => {
      const outcomes = "A".repeat(n) + "B".repeat(10 - n);
      return {
        wins: n, losses: 10 - n, draws: 0, timeouts: 0, outcomes, paths: { AA: n, BB: 10 - n },
        rounds: [1, 2].map(() => ({ count: 10, turns: 100, outcomes })),
      };
    });
    return { ...pair(a, b, "AA", "BB"), count: 10, seats };
  }));
  const { matrix, strength } = report(rows, field);
  assert.equal(strength.fire.wins, 50);
  assert.equal(strength.fire.n, 100);
  assert.equal(strength.fire.elements, 0.5);
  assert.equal(strength.fire.withBasic, 62 / 120);
  const weighted = winRate(matrix.fire, { ice: 2, storm: 1, air: 1, stone: 1, echo: 1 });
  assert.ok(Math.abs(weighted - 63 / 120) < 1e-12);
});

test("the uncertainty keeps both seats and all opponents with the same seed together", () => {
  const combo = cycle().map((row) => {
    const seats = row.seats.map((_, i) => {
      const outcomes = row.a === row.b && i === 1 ? "BA" : "AB";
      return {
        wins: 1, losses: 1, draws: 0, timeouts: 0, outcomes, paths: { AA: 1, BB: 1 },
        rounds: [1, 2].map(() => ({ count: 2, turns: 30, outcomes })),
      };
    });
    return { ...row, count: 2, seats };
  });
  const stats = report(combo, decks);
  assert.equal(stats.initiative.standardError, 0.5);
  assert.equal(stats.strength.basic.standardError, 0.5);
  assert.equal(stats.strength.ice.standardError, 0);
});

test("non-mirrors cannot affect first-move results even when the starter wins every cross-deck match", () => {
  const rows = cycle().map((row) => row.a !== row.b ? pair(row.a, row.b, "AA", "BB") : pair(row.a, row.a, "AA", "AA"));
  const { initiative } = report(rows, decks);
  assert.equal(initiative.started, 4);
  assert.equal(initiative.answered, 4);
  assert.equal(initiative.bothFirst, 0);
  assert.equal(initiative.bothSecond, 0);
});

test("a timed out match cannot dilute a deck's win rate or the first move estimate", () => {
  for (const mirror of [false, true]) {
    const rows = cycle();
    const row = rows.find((r) => (r.a === r.b) === mirror);
    row.seats[1] = { ...run("?"), timeouts: 1 };
    assert.throws(() => report(rows, decks), /Unfinished match/);
  }
});

test("incomplete fields, mixed match rules, different hand orders in mirrors and impossible match paths fail visibly", () => {
  const rows = cycle();
  assert.throws(() => report(rows.slice(1), decks), /Incomplete field/);
  assert.throws(() => report([...rows, rows[1]], decks), /Duplicate/);
  assert.throws(() => report([{ ...rows[0], startSeed: 1 }, ...rows.slice(1)], decks), /one set/);
  assert.throws(() => report([{ ...rows[0], independent: true }, ...rows.slice(1)], decks), /identical deals/);
  assert.throws(() => report([{ ...rows[0], against: "direct" }, ...rows.slice(1)], decks), /equal strategies/);
  assert.throws(() => report([{ ...rows[0], match: false }, ...rows.slice(1)], decks), /complete matches/);
  const invalid = cycle();
  invalid[0].seats[0] = run("AAA");
  assert.throws(() => report(invalid, decks), /Unexpected rounds/);
  const disputed = cycle();
  disputed[0].seats[1].rounds[0].outcomes = "A";
  assert.throws(() => report(disputed, decks), /Missing round|Unexpected rounds/);
});
