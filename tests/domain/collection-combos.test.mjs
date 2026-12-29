import assert from "node:assert/strict";
import test from "node:test";
import { findScoringCells } from "../../app/game/board-rules.ts";
import { duel, outcomes, play } from "../../app/game/duel/battle.ts";
import { pool, replaceCard, ROUNDS, SLOTS, validateBuild } from "../../app/game/duel/builds.ts";
import { dealt, deckList } from "../../app/game/duel/cards.ts";
import { battleCollection, battlePresets, cardTier, cardsInCollection, collectionId, validLoadout } from "../../app/game/duel/catalog.ts";
import { comboClue, comboFor, combos, comboSolved, inBuild, rewardCombo, startCombo } from "../../app/game/duel/combos.ts";
import { legalMoves } from "../../app/game/duel/targets.ts";
import { openingOptions, previewSlot } from "../../app/game/duel/opening.ts";
import { featuredCombo, initialIdea, starterIdeas } from "../../app/game/duel/starter-ideas.ts";
import { roundExperience } from "../../app/game/element-progression.ts";

const fresh = battleCollection([]);

test("each build idea is a distinct playable ten with the stated starter access and XP", () => {
  for (const deck of deckList) {
    const examples = starterIdeas(deck);
    assert.equal(examples.length, 2);
    assert.notDeepEqual(examples[0].build.flat().sort(), examples[1].build.flat().sort());
    assert.notEqual(examples[0].combo, examples[1].combo);
    for (const { build, focus, combo } of examples) {
      const base = deck === "basic";
      const owned = base ? [...fresh.owned, focus] : fresh.owned;
      assert.equal(validLoadout({ deck, build }, fresh.owned), !base);
      assert.ok(validLoadout({ deck, build }, owned));
      assert.equal(build[cardTier(focus) - 1].includes(focus), true);
      assert.deepEqual(roundExperience(build.flat(), "win"), base ? { regular: 30 } : { regular: 18, [deck]: 12 });
      assert.deepEqual(roundExperience(build.flat(), "loss"), base ? { regular: 10 } : { regular: 6, [deck]: 4 });
      assert.ok(openingOptions(deck, build, 1).playable >= 9);
      assert.equal(featuredCombo(deck, build.map(row => row.toReversed())), combo);
      assert.equal(examples[initialIdea(deck, build, owned)].combo, combo);
      assert.equal(comboFor(deck, focus, build), combo);
      assert.ok(inBuild(combo, build));
      let table = startCombo(combo, deck, build);
      assert.deepEqual(table.kits[1].pile, build.flat());
      for (const step of combo.solution) table = play(table, step);
      assert.equal(comboSolved(combo, table), true);
    }
  }
});

function setsOf(cards, count) {
  if (!count) return [[]];
  return cards.slice(0, cards.length - count + 1).flatMap((card, i) =>
    setsOf(cards.slice(i + 1), count - 1).map(rest => [card, ...rest]));
}

test("every possible two-tier build has a playable example without borrowing a card", () => {
  let total = 0;
  const missing = [];
  for (const deck of deckList) {
    const first = setsOf(pool(deck, 1), SLOTS);
    const second = setsOf(pool(deck, 2), SLOTS);
    for (const one of first) for (const two of second) {
      const build = [one, two];
      const example = comboFor(deck, undefined, build);
      if (!example || !inBuild(example, build)) missing.push([deck, build]);
      total++;
    }
  }
  assert.equal(total, 381060);
  assert.equal(missing.length, 0, JSON.stringify(missing.slice(0, 2)));
});

test("the four extra sample hands can only be solved with the advertised pair in order", () => {
  for (const pair of ["center/follow", "swap/exchange", "step/exchange", "drift/ram"]) {
    const example = combos.find(c => c.solution.map(m => m.card).join("/") === pair);
    assert.ok(example, pair);
    const wins = new Set();
    for (const first of outcomes(startCombo(example))) {
      assert.equal(first.next.game.phase, "playing", pair);
      for (const second of outcomes(first.next)) {
        if (second.next.game.gameWinner === 1) wins.add(first.move.card + "/" + second.move.card);
      }
    }
    assert.deepEqual([...wins], [pair]);
  }
});

test("a suggested replacement retains a card opener whenever another slot could do so, for both tiers and all decks", () => {
  const stock = { air: [9, 9], basic: [10, 10], echo: [10, 9], fire: [6, 9], ice: [10, 10], stone: [10, 10], storm: [9, 9] };
  for (const deck of deckList) {
    for (const [i, build] of battlePresets(fresh, "x", deck).choices.entries()) {
      assert.equal(openingOptions(deck, build, 1).playable, stock[deck][i]);
      for (const tier of [1, 2]) {
        const row = build[tier - 1];
        const options = openingOptions(deck, build, tier);
        const real = new Set();
        const playable = new Set();
        for (let offsetX = 0; offsetX < 10; offsetX++) {
          const table = duel({ x: deck, buildX: build, o: "echo", size: tier + 2, unlock: "split", offsetX });
          real.add(dealt(table.kits[1]).sort().join("/"));
          if (legalMoves(table).some(move => move.card !== "place")) playable.add(offsetX);
        }
        assert.equal(real.size, options.total);
        assert.equal(options.playable, playable.size);
        for (const item of pool(deck, tier)) {
          const slot = previewSlot(deck, build, tier, item);
          if (row.includes(item)) {
            assert.equal(row[slot], item);
            continue;
          }
          const possible = row.map(old => openingOptions(deck, replaceCard(deck, build, tier, old, item), tier).playable);
          assert.equal(possible[slot], Math.max(...possible), deck + " " + item);
        }
      }
    }
  }
});

test("the replacement preserves Stone's square when a plain move can make room without losing any opening", () => {
  const build = battlePresets(fresh, "x", "stone").choices[1];
  for (const add of ["brace", "lintel"]) {
    const old = build[1][previewSlot("stone", build, 2, add)];
    const draft = replaceCard("stone", build, 2, old, add);
    assert.equal(openingOptions("stone", draft, 2).playable, 10);
    assert.equal(old, "leap");
    const square = comboFor("stone", "block", draft);
    assert.ok(inBuild(square, draft));
    const table = startCombo(square, "stone", draft);
    assert.ok(comboSolved(square, square.solution.reduce(play, table)));
  }
});

test("all collection cards can be tried before owning them, with no change to the deck and no second unlock", () => {
  const snapshot = structuredClone(fresh);
  const covered = new Set();
  for (const deck of deckList) {
    for (const card of cardsInCollection(collectionId(deck))) {
      covered.add(card);
      const example = comboFor(deck, card);
      assert.ok(example.solution.some(move => move.card === card));
      const trial = startCombo(example, deck);
      const pile = trial.kits[1].pile;
      assert.deepEqual(pile.filter(c => !fresh.owned.includes(c)), fresh.owned.includes(card) ? [] : [card]);
      assert.ok(dealt(trial.kits[1]).includes(card));
    }
    for (const build of battlePresets(fresh, "x", deck).choices) {
      const current = structuredClone(build);
      const example = comboFor(deck, undefined, build);
      assert.equal(inBuild(example, build), true);
      assert.deepEqual(startCombo(example, deck, build).kits[1].pile, build.flat());
      for (const card of ROUNDS.basic.flatMap(row => row.cards)) {
        const shared = comboFor(deck, card, build);
        assert.ok(shared.solution.some(m => m.card === card));
        const game = startCombo(shared, deck, build);
        assert.ok(comboSolved(shared, shared.solution.reduce(play, game)));
      }
      assert.deepEqual(build, current);
    }
  }
  assert.equal(covered.size, 60);
  assert.deepEqual(fresh, snapshot);
});

test("every starter card and every one-card edit can be rehearsed with the resulting build", () => {
  const missing = [];
  const unlocked = new Set(cardsInCollection("regular").filter(card => !fresh.owned.includes(card)));
  for (const deck of deckList) {
    function check(build, card, change) {
      const combo = comboFor(deck, card, build);
      assert.ok(combo?.solution.some(move => move.card === card));
      const line = [deck, card, change].join("/");
      if (!inBuild(combo, build)) missing.push(line);
      if (deck !== "basic" && unlocked.has(card)) {
        const element = cardsInCollection(deck);
        if (!combo.solution.some(move => element.includes(move.card))) missing.push(line + "/no-element");
      }
    }
    for (const build of battlePresets(fresh, "x", deck).choices) {
      for (const tier of [1, 2]) {
        const row = build[tier - 1];
        for (const old of row) {
          check(build, old, "starter");
          for (const card of pool(deck, tier)) {
            if (!row.includes(card)) check(replaceCard(deck, build, tier, old, card), card, old);
          }
        }
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("the next reward can be rehearsed after saving the suggested slot for an earlier change", () => {
  const missing = [];
  for (const deck of deckList) {
    const ids = [...new Set(["regular", collectionId(deck)])];
    for (const [index, build] of battlePresets(fresh, "x", deck).choices.entries()) {
      for (const tier of [1, 2]) {
        for (const first of pool(deck, tier)) {
          if (build[tier - 1].includes(first)) continue;
          const battle = battleCollection([first]);
          const presets = { ...battlePresets(battle, "x", deck), index };
          const old = build[tier - 1][previewSlot(deck, build, tier, first)];
          presets.choices[index] = replaceCard(deck, build, tier, old, first);
          battle.lineup = { x: deck, o: "basic", presets: { x: { [deck]: presets } } };
          for (const id of ids) {
            for (const next of cardsInCollection(id).filter(card => !battle.owned.includes(card))) {
              const trial = rewardCombo(battle, id, next);
              const pile = startCombo(trial.combo, deck, trial.build).kits[1].pile;
              if (!inBuild(trial.combo, trial.build) || !pile.every(card => trial.build.flat().includes(card))) {
                missing.push([deck, index, first, next, old]);
              }
            }
          }
        }
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("each practice position uses a real mixed hand, needs both actions and rewards their order", () => {
  for (const example of combos) {
    const table = startCombo(example);
    const line = example.solution.map(move => move.card).join(" + ");
    const { game, kits } = table;
    assert.equal(game.board.length, 25);
    for (const side of [1, 2]) assert.deepEqual(findScoringCells(game.board, 5, side, game.frozen), [], line);
    const pile = kits[1].pile;
    validateBuild(example.deck, [pile.slice(0, 5), pile.slice(5)]);
    const hand = dealt(kits[1]);
    assert.equal(new Set(hand).size, 3);
    assert.deepEqual(new Set(hand.map(cardTier)), new Set([1, 2]));
    const opening = structuredClone(table);
    const reverse = example.solution[1].card;
    for (const { next: first, move } of outcomes(table)) {
      assert.equal(first.game.phase, "playing", line + " beaten in one move by " + move.card);
      if (move.card === reverse) {
        assert.ok(!legalMoves(first, example.solution[0].card).some(second => play(first, second).game.gameWinner === 1), line);
      }
    }
    let next = table;
    for (const expected of example.solution) {
      assert.equal(next.game.phase, "playing", line);
      const move = comboClue(example, next);
      assert.deepEqual(move, expected, line);
      assert.ok(legalMoves(next).some(m => m.card === move.card && m.at === move.at && m.to === move.to), line);
      next = play(next, move);
    }
    assert.equal(comboSolved(example, next), true, line);
    assert.equal(next.game.scores[1] - game.scores[1], example.health, line);
    assert.equal(comboClue(example, next), null);
    const backwards = [...example.solution].reverse().reduce(play, table);
    assert.notEqual(backwards.game.gameWinner, 1, line);
    assert.deepEqual(table, opening);
  }
});

test("custom build order cannot put a one-move shortcut into a two-action practice hand", () => {
  for (const deck of deckList) {
    for (const example of combos.filter(c => c.deck === deck || c.deck === "basic")) {
      const required = example.solution.map(move => move.card).filter(card => card !== "place");
      for (const tier of [1, 2]) {
        for (const first of pool(deck, tier)) {
          if (required.includes(first)) continue;
          function row(t) {
            const order = [first, ...required, ...pool(deck, t)];
            return [...new Set(order)].filter(card => cardTier(card) === t).slice(0, 5);
          }
          const build = [row(1), row(2)];
          const table = startCombo(example, deck, build);
          assert.deepEqual(table.kits[1].pile, build.flat());
          assert.ok(!outcomes(table).some(({ next }) => next.game.gameWinner === 1), [deck, ...required, first].join("/"));
          assert.ok(comboSolved(example, example.solution.reduce(play, table)));
        }
      }
    }
  }
});
