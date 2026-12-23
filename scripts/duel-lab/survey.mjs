import { outcomes } from "./battle.ts";
import { allowance, CARDS, current, DECKS, hand, lockedCard, other, turnLimit } from "./cards.ts";
import { legalMoves } from "./targets.ts";

function effect({ game, kits, burning }) {
  const { hot, anchor, echo } = kits[game.turn];
  return JSON.stringify([game.board, game.frozen, game.scores, burning, hot, anchor, echo]);
}

function hasAlternative(table) {
  const options = outcomes(table);
  const ordinary = new Set(options.filter(({ move }) => move.card === "place").map(({ next }) => effect(next)));
  return options.some(({ move, next }) => move.card !== "place" &&
    (move.card === "breeze" || (move.card === "corner" && current(table).find) || !ordinary.has(effect(next))));
}

function logCard(counts, table, move, next) {
  const { card, at } = move;
  const { turn, board, frozen } = table.game;
  const { deck, hot, anchor, loan } = current(table);
  const ownTurn = Math.ceil(table.turnNumber / 2);
  if (DECKS[deck].cards.includes(card)) {
    counts.used = 1;
    if (ownTurn <= 2) counts.byTwo = 1;
    if (ownTurn <= 3) counts.byThree = 1;
  }
  if (CARDS[card].rank === 2) {
    counts.advanced++;
    counts.anyAdvanced = 1;
    if (loan === card) counts.borrowed++;
  }
  if (next.repeated !== null) {
    counts.repeats++;
    if (next.lastCells.includes(next.repeated)) counts.echoHits++;
  }
  if (card === "place" && hot && (board[at] || frozen[at])) counts.captures++;
  if (card === "thaw" && board[at] === other(turn)) counts.delays++;
  if (table.burning.includes(at) && (card === "anchor" || card === "thaw")) counts.extinguished++;
  if (card === "reply" && next.game.lastGain) counts.replyHits++;
  if (anchor !== null && next.lastCells.includes(anchor) && next.game.board[anchor] === turn) counts.kept++;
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
  const sides = [null, counter(), counter()];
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
        if (table.round < unlock && hand(table).some((c) => CARDS[c].rank === 2 && c !== current(table).loan)) {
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
