import { duel, outcomes } from "../../app/game/duel/battle.ts";
import { allowance, CARDS, current, DECKS, deckList, hand, lockedCard, other, secondStarts, turnLimit } from "../../app/game/duel/cards.ts";
import { groupOf, pool, ROUNDS, SLOTS, starter } from "../../app/game/duel/builds.ts";
import { legalMoves } from "../../app/game/duel/targets.ts";

function effect({ game, kits, burning }) {
  const { hot, anchor, echo } = kits[game.turn];
  return JSON.stringify([game.board, game.frozen, game.scores, burning, hot, anchor, echo]);
}

function hasAlternative(table, options = outcomes(table)) {
  const ordinary = new Set(options.filter(({ move }) => move.card === "place").map(({ next }) => effect(next)));
  return options.some(({ move, next }) => move.card !== "place" &&
    (move.card === "breeze" || (move.card === "corner" && current(table).find) || !ordinary.has(effect(next))));
}

export function compareOpenings() {
  return secondStarts.map((secondStart) => {
    const counts = { secondStart, hands: 0, noTarget: 0, different: 0, damage: 0 };
    for (const x of deckList) {
      const row = pool(x, 2);
      for (const a of row) for (const b of row) for (const c of row) {
        if (a === b || a === c || b === c) continue;
        const cards = [a, b, c];
        const reserve = row.filter((card) => !cards.includes(card)).slice(0, SLOTS - cards.length);
        const buildX = [starter(x)[0], [...cards, ...reserve]];
        const table = duel({ x, o: x, buildX, size: 4, unlock: "split", secondStart });
        const options = outcomes(table);
        counts.hands++;
        if (options.every(({ move }) => move.card === "place")) counts.noTarget++;
        if (hasAlternative(table, options)) counts.different++;
        if (options.some(({ next }) => next.game.lastGain)) counts.damage++;
      }
    }
    return counts;
  });
}

function logCard(counts, table, move, next) {
  const { card, at } = move;
  const { turn, board, frozen } = table.game;
  const { deck, hot, anchor, loan } = current(table);
  const ownTurn = Math.ceil(table.turnNumber / 2);
  const split = table.unlock === "split";
  const group = split ? groupOf(deck, card) : null;
  if (split ? group && ROUNDS[deck][group - 1].cards.includes(card) : DECKS[deck].cards.includes(card)) {
    counts.used = 1;
    if (ownTurn <= 2) counts.byTwo = 1;
    if (ownTurn <= 3) counts.byThree = 1;
  }
  if (group && table.played.some((played) => groupOf(deck, played) === 3 - group)) {
    counts.mixed++;
    if (next.game.lastGain) counts.mixedHits++;
  }
  if (split ? group === 2 : CARDS[card].rank === 2) {
    counts.advanced++;
    counts.anyAdvanced = 1;
    if (loan === card) counts.borrowed++;
  }
  if (next.repeated !== null) {
    counts.repeats++;
    if (next.lastCells.includes(next.repeated)) counts.echoHits++;
  }
  if (card === "place" && hot && (board[at] || frozen[at])) counts.captures++;
  if (["thaw", "hail", "drift"].includes(card) && board[at] === other(turn)) counts.delays++;
  if (table.burning.includes(at) && ["anchor", "thaw", "truss", "pillar"].includes(card)) counts.extinguished++;
  if (card === "reply" && next.game.lastGain) counts.replyHits++;
  const kept = next.lastCells.some((cell) => next.game.board[cell] === turn && (split || cell === anchor));
  if (kept) counts.kept++;
}

function burningMarks(table, side) {
  return table.burning.filter((i) => table.game.board[i] === side).length;
}

function counter() {
  return {
    alternativeOne: 0, alternativeTwo: 0, byTwo: 0, byThree: 0, used: 0,
    advanced: 0, anyAdvanced: 0, loans: 0, borrowed: 0, blocked: 0, legalBlocked: 0, limited: 0,
    repeats: 0, echoHits: 0, captures: 0, delays: 0, extinguished: 0, kept: 0, rescued: 0,
    conversions: 0, replyHits: 0, firstStrike: 0, strikeWins: 0, firstPly: 0,
  };
}

export function survey(unlock = 2) {
  const side = () => unlock === "split" ? { ...counter(), mixed: 0, mixedHits: 0 } : counter();
  const sides = [null, side(), side()];
  let striker;
  function log(table, choice, next) {
    const { turn } = table.game;
    const counts = sides[turn];
    if (choice.move) {
      if (!table.played.length) {
        if (table.turnNumber <= 4 && hasAlternative(table)) {
          counts[table.turnNumber <= 2 ? "alternativeOne" : "alternativeTwo"] = 1;
        }
        const blocked = lockedCard(table, turn);
        if (blocked) {
          counts.blocked++;
          if (legalMoves({ ...table, chill: "off" }, blocked).length) counts.legalBlocked++;
        }
        if (allowance(table) < turnLimit(table)) counts.limited++;
        if (unlock !== "split" && table.round < unlock && hand(table).some((c) => CARDS[c].rank === 2 && c !== current(table).loan)) {
          throw new Error("Early high-rank card");
        }
      }
      logCard(counts, table, choice.move, next);
    } else {
      if (!current(table).loan && next.kits[turn].loan) counts.loans++;
      sides[other(turn)].conversions += burningMarks(table, turn);
    }
    if (table.burning.length) {
      const owner = next.game.turn;
      sides[owner].rescued += burningMarks(table, owner) - burningMarks(next, owner);
    }
    if (!striker && next.game.lastGain) {
      striker = next.game.turn;
      sides[striker].firstStrike = 1;
      sides[striker].firstPly = Number(next.turnNumber === 1);
    }
  }
  function finish(winner, totals) {
    if (striker && striker === winner) sides[striker].strikeWins = 1;
    for (const side of [1, 2]) {
      const row = totals[side] ??= {};
      for (const [k, n] of Object.entries(sides[side])) row[k] = (row[k] ?? 0) + n;
    }
  }
  return { log, finish };
}
