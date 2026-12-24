import { STARTER_SELECTED_KINDS, createConfiguredDeck, createExactDeck } from "../../app/game/cards.ts";
import { chooseBotCard, chooseBotCardTarget, chooseBotTarget } from "../../app/game/bot-player.ts";
import { operationRandom } from "../../app/game/card-purchase.ts";
import {
  createSingleRoundGame, endTurn, playCard, ROUND_SCORE_TARGETS, settleClear, settleThaw,
} from "../../app/game/engine.ts";
import { enlarge, layouts } from "../../app/game/duel/expansion.ts";

const starter = createConfiguredDeck(1, STARTER_SELECTED_KINDS).map((card) => card.kind);
if (starter.some((card) => !["place", "place-draw", "random-effect", "freeze-3", "place-5"].includes(card))) {
  throw new Error("Review the starter effects before removing their mana costs");
}

function ordered(mode, seed) {
  const kinds = [...starter];
  if (mode === "mixed") {
    const random = operationRandom("starter/" + seed);
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [kinds[j], kinds[i]] = [kinds[i], kinds[j]];
    }
  }
  if (mode === "draw") kinds.splice(1, 0, ...kinds.splice(kinds.indexOf("place-draw"), 1));
  return kinds;
}

function bot(game) {
  if (game.turn === 2) return game;
  return {
    ...game,
    board: game.board.map((cell) => cell === null ? null : 3 - cell),
    hands: { ...game.hands, 2: game.hands[1] },
  };
}

function playRound(size, deck, free, cap) {
  let game = createSingleRoundGame({ size, maxMana: size, scoreToWin: ROUND_SCORE_TARGETS[size - 3], deck });
  game.scores[2] = penalty;
  game.decks[2] = createExactDeck(2, deck);
  let turn = 1;
  let max = 0;
  let first = 0;
  let hit = 0;
  let multi = 0;
  let special = 0;
  let plays = 0;
  let spent = 0;
  let answered = 0;
  let thirdHits = 0;
  let bursts = 0;
  let damage = 0;
  const maxTurns = growth === "fixed" ? size * size * 4 : 100;
  while (game.phase === "playing" && turn <= maxTurns) {
    const side = game.turn;
    const before = game.cardsPlayedThisTurn;
    const state = free ? { ...game, mana: 100 } : game;
    const view = bot(state);
    const target = chooseBotTarget(view);
    const limit = cap === "answer" ? turn === 2 ? 2 : 1 : cap;
    const card = before >= limit ? null : chooseBotCard(view, target);
    let next;
    if (card) {
      next = playCard(state, card.id, chooseBotCardTarget(view, card, target));
      if (state === next) throw new Error("Invalid move");
      plays++;
      if (card.kind !== "place" && !special) special = turn;
      if (before === 2) multi++;
      if (turn === 2 && before === 1) answered++;
      max = Math.max(max, before + 1);
      if (turn === 1) {
        first++;
        spent += state.mana - next.mana;
      }
    } else {
      next = endTurn(state);
      turn++;
    }
    next = settleClear(settleThaw(next));
    next = enlarge(game, next, growth)?.game ?? next;
    const gain = next.scores[next.turn] - game.scores[next.turn];
    if (card && before === 2 && gain > 0) thirdHits++;
    if (!card) damage = 0;
    if (damage < 6 && damage + gain >= 6) bursts++;
    damage += gain;
    if (!hit && (next.scores[side] > game.scores[side] || next.scores[next.turn] > game.scores[next.turn])) hit = turn;
    game = next;
  }
  const done = game.phase === "game-over";
  return {
    winner: game.gameWinner, done, turns: done ? turn : turn - 1, hit, special, first, spent, max, multi, plays,
    expanded: Number(game.size > size), expansions: game.size - size, answered, thirdHits, bursts,
  };
}

const count = Number(process.argv[2] ?? 250);
const growth = process.argv[3] ?? "fixed";
const compare = process.argv[4] === "limits";
const penalty = Number(process.argv[5] ?? 0);
if (![0, 1, 2].includes(penalty) || (process.argv[4] && !compare)) throw new Error("Expected limits and 0, 1 or 2 starting damage");
if (!layouts.includes(growth)) throw new Error("Unknown growth rule");
if (!Number.isSafeInteger(count) || count <= 0) throw new Error("Expected positive sample count");
const original = Math.random;
try {
  for (const size of compare ? [3, 4, 5] : [3, 4]) {
    for (const mode of compare ? ["fixed", "mixed"] : ["fixed", "mixed", "draw"]) {
      for (const cap of compare ? [1, "answer", 2, 3] : [2, Infinity]) {
        for (const free of [false, true]) {
          const totals = {
            size, count, growth, expanded: 0, expansions: 0,
            penalty, mode, cap: cap === Infinity ? "hand" : cap, free, firstWins: 0, secondWins: 0, draws: 0, timeouts: 0,
            answered: 0, thirdHits: 0, bursts: 0,
            specialByTwo: 0, hitByOne: 0, hits: 0, hitTurn: 0, max: 0, first: 0, spent: 0, multi: 0, turns: 0, plays: 0,
          };
          for (let seed = 0; seed < count; seed++) {
            Math.random = operationRandom("starter/effects/" + seed);
            const r = playRound(size, ordered(mode, seed), free, cap);
            totals[!r.done ? "timeouts" : !r.winner ? "draws" : r.winner === 1 ? "firstWins" : "secondWins"]++;
            if (r.special && r.special <= 4) totals.specialByTwo++;
            if (r.hit === 1) totals.hitByOne++;
            if (r.hit) totals.hits++;
            totals.hitTurn += r.hit;
            totals.max = Math.max(totals.max, r.max);
            for (const key of ["first", "spent", "multi", "turns", "plays", "expanded", "expansions", "answered", "thirdHits", "bursts"]) {
              totals[key] += r[key];
            }
          }
          console.log(JSON.stringify(totals));
        }
      }
    }
  }
} finally {
  Math.random = original;
}
