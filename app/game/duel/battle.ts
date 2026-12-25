import { operationRandom } from "../card-purchase.ts";
import {
  createSingleRoundGame, endTurn, ROUND_SCORE_TARGETS, settleClear, settleThaw,
  type GameState, type Player,
} from "../engine.ts";
import {
  current, kit, other, type Budget, type Card, type Deck, type Kit, type Move, type Table, type Unlock, type SecondStart,
} from "./cards.ts";
import { isLegal, legalMoves } from "./targets.ts";
import { changeBoard, withKit } from "./effects.ts";
import { sameBuild, starter, type Build } from "./builds.ts";
import { draw } from "./draw.ts";
import { expandTable, type Growth } from "./expansion.ts";

export type Setup = {
  x: Deck;
  o: Deck;
  buildX?: Build;
  buildO?: Build;
  first?: Player;
  growth?: Growth;
  penalty?: 0 | 1 | 2;
  size?: 3 | 4 | 5;
  budget?: Budget;
  bonus?: boolean;
  offsetX?: number;
  offsetO?: number;
  deal?: { seed: string | number; reverse?: boolean; independent?: boolean };
  unlock?: Unlock;
  secondStart?: SecondStart;
  chill?: Table["chill"];
  find?: boolean;
  match?: boolean;
  order?: "alternate" | "same" | "loser";
};

function mirrored({ x, o, unlock, buildX, buildO }: Setup) {
  if (x !== o) return false;
  if (unlock !== "split" || buildX === buildO) return true;
  return sameBuild(buildX ?? starter(x), buildO ?? starter(o));
}

function offsets(setup: Setup, size: number) {
  if (!setup.deal) return [setup.offsetX, setup.offsetO] as const;
  const { seed, reverse, independent = !mirrored(setup) } = setup.deal;
  const range = setup.unlock === "split" ? 2 ** 32 : 240;
  const offset = (side: Player) => Math.floor(operationRandom([seed, size, side, "deal"].join("/"))() * range);
  const first = offset(1);
  const second = independent ? offset(2) : first;
  return reverse ? [second, first] : [first, second];
}

export function duel(setup: Setup, previous?: GameState): Table {
  const match = setup.match ?? false;
  if (previous && (!match || previous.phase !== "round-over")) throw new Error("Cannot advance this round");
  const completed = previous?.completedRounds ?? 0;
  const size = match ? 3 + completed : setup.size ?? 3;
  const round = size - 2;
  const game = createSingleRoundGame({ size, scoreToWin: ROUND_SCORE_TARGETS[round - 1], maxMana: 0, deck: [] });
  const opening = setup.first ?? 1;
  const order = setup.order ?? "loser";
  const first = order === "loser" && previous?.roundWinner ? other(previous.roundWinner)
    : completed === 1 && order !== "same" ? other(opening) : opening;
  const startingHealth = { 1: game.scoreToWin, 2: game.scoreToWin };
  startingHealth[first] -= setup.penalty ?? 0;
  game.scores[other(first)] = game.scoreToWin - startingHealth[first];
  const unlock = setup.unlock ?? 2;
  const secondStart = unlock === "split" ? setup.secondStart ?? "diagonal" : "empty";
  if (round === 2 && secondStart !== "empty") {
    game.board[5] = first;
    game.board[secondStart === "diagonal" ? 10 : 6] = other(first);
  }
  const [offsetX, offsetO] = offsets(setup, size);
  const kits = {
    1: kit(setup.x, { round, offset: offsetX, unlock, find: setup.find, build: setup.buildX }),
    2: kit(setup.o, { round, offset: offsetO, unlock, find: setup.find, build: setup.buildO }),
  };
  return {
    game: { ...game, turn: first, singleRound: !match, completedRounds: completed, roundWins: previous?.roundWins ?? game.roundWins },
    kits, unlock, secondStart,
    budget: setup.budget ?? "stages",
    round,
    chill: setup.chill ?? "card",
    growth: setup.growth ?? "se",
    startingHealth,
    bonus: setup.bonus ?? true,
    played: [],
    burning: [],
    turnNumber: 1,
    lastScoreTurn: 0,
    lastCells: [],
    repeated: null,
    bonusSource: null,
  };
}

export function extraDamage(count: number) {
  return Math.min(2, Math.max(0, count - 3));
}

function resolve(before: GameState, table: Table, card?: Card): Table {
  let game = settleThaw(table.game);
  const cells = game.clearingCells;
  if (game.phase !== "clearing") {
    return expandTable(before, { ...table, game: { ...game, lastGain: 0 }, lastCells: [], bonusSource: null });
  }

  const actor = game.turn;
  const anchor = current(table).anchor;
  const bonusSource = card && [
    "wind", "chain", "arc", "corner", "swap", "fall", "flank", "axis", "cut", "exchange", "center", "follow", "skip", "rim", "aid",
  ].includes(card) ? card : null;
  const bonus = Number(bonusSource !== null) + (table.bonus ? extraDamage(cells.length) : 0);
  const scores = { ...game.scores, [actor]: game.scores[actor] + bonus };
  const clearingCells = card === "block" || anchor === null ? cells : cells.filter((at) => at !== anchor);
  game = settleClear({ ...game, scores, clearingCells });
  if (bonus) {
    const lastGain = game.scores[actor] - table.game.scores[actor];
    game = { ...game, lastGain, lastAction: "Сбор +" + lastGain };
  }
  const burning = table.burning.filter((cell) => !cells.includes(cell));
  const next = { ...table, game, burning, bonusSource, lastCells: cells, lastScoreTurn: table.turnNumber };
  if (anchor === null || !cells.includes(anchor)) return next;
  const board = [...game.board];
  board[anchor] = actor;
  return withKit({ ...next, game: { ...game, board } }, { anchor: null });
}

function playLegal(table: Table, move: Move): Table {
  const played = [...table.played, move.card];
  const next = withKit({ ...table, played, repeated: null }, {
    hot: move.card === "fuse" || move.card === "ember",
    anchor: move.card === "wall" || move.card === "truss" ? move.at
      : move.card === "pillar" ? move.to : current(table).anchor,
  });
  return resolve(table.game, changeBoard(next, move), move.card);
}

export function play(table: Table, move: Move): Table {
  return isLegal(table, move) ? playLegal(table, move) : table;
}

export function outcomes(table: Table) {
  return legalMoves(table).map((move) => ({ move, next: playLegal(table, move) }));
}

function rotate(table: Table): Kit {
  const active = current(table);
  if (active.draw) {
    const { seed, choice } = active.draw;
    const turn = Math.ceil(table.turnNumber / 2);
    return { ...active, draw: draw(active.pile, seed, turn, choice), chilled: false };
  }
  const drawn = active.loan ? 1 : 2;
  const pile = active.pile.slice(drawn);
  const inHand = active.pile.slice(0, drawn);
  pile.push(...inHand.filter((card) => !table.played.includes(card)));
  for (const card of table.played) {
    if (card !== "place" && card !== active.loan) pile.push(card);
  }
  const held = active.loan && !table.played.includes(active.loan) ? active.loan : null;
  const loan = table.played.includes("corner") && active.find ? active.find : held;
  return { ...active, pile, chilled: false, loan, find: loan ? null : active.find };
}

function expireFire(table: Table): Table {
  const board = [...table.game.board];
  const burning = table.burning.filter((cell) => {
    if (board[cell] !== table.game.turn) return true;
    board[cell] = other(table.game.turn);
    return false;
  });
  return { ...table, burning, game: { ...table.game, board } };
}

export function finishTurn(table: Table): Table {
  if (table.game.phase !== "playing" || !table.played.length) return table;
  const next = withKit(expireFire(table), rotate(table));
  return resolve(table.game, {
    ...next, game: endTurn(next.game), played: [], repeated: null, turnNumber: table.turnNumber + 1,
  });
}
