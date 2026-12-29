import { operationRandom } from "../card-purchase.ts";
import {
  createSingleRoundGame, endTurn, findScoringCells, ROUND_SCORE_TARGETS, settleClear, settleThaw,
  type GameState, type Player,
} from "../engine.ts";
import {
  current, kit, other, type Budget, type Card, type Deck, type Kit, type Move, type Table, type Unlock, type SecondStart,
} from "./cards.ts";
import { isLegal, legalMoves } from "./targets.ts";
import { edgeCount, vacant } from "./patterns.ts";
import { changeBoard, withKit } from "./effects.ts";
import { sameBuild, starter, type Build } from "./builds.ts";
import { draw } from "./draw.ts";
import { expandTable, type Growth } from "./expansion.ts";

export type Setup = {
  rules?: 1 | 2;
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
    kits, unlock, secondStart, rules: unlock === "split" ? setup.rules ?? 2 : 1,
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

export function hasScoreBonus(card: Card) {
  return [
    "wind", "chain", "arc", "corner", "swap", "fall", "flank", "axis", "cut", "exchange", "center", "follow", "skip", "rim", "aid",
  ].includes(card);
}

function resolve(before: GameState, table: Table, card?: Card): Table {
  let game = settleThaw(table.game);
  const cells = game.clearingCells;
  if (game.phase !== "clearing") {
    return expandTable(before, { ...table, game: { ...game, lastGain: 0 }, lastCells: [], bonusSource: null });
  }

  const actor = game.turn;
  const anchor = current(table).anchor;
  const bonusSource = card && hasScoreBonus(card) ? card : null;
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

function reserveCell(table: Table) {
  const { board } = table.game;
  const cells = board.flatMap((_, i) => vacant(table.game, i) ? [i] : []);
  const seed = current(table).draw!.seed;
  const roll = operationRandom([seed, table.round, table.turnNumber, table.played.length, "reserve"].join("/"));
  return cells[Math.floor(roll() * cells.length)];
}

function playLegal(table: Table, move: Move): Table {
  const reserve = move.card === "place" && move.at === -1;
  const played: Table["played"] = [...table.played, reserve ? "reserve" : move.card];
  const next = withKit({ ...table, played, repeated: null }, {
    hot: move.card === "fuse" || move.card === "ember",
    anchor: move.card === "wall" || move.card === "truss" ? move.at
      : move.card === "pillar" ? move.to : current(table).anchor,
  });
  const placed = reserve ? { ...move, at: reserveCell(table) } : move;
  const outside = move.card === "center" && table.rules === 2 && edgeCount(move.at, table.game.size) > 0;
  return resolve(table.game, changeBoard(next, placed), outside ? undefined : move.card);
}

export function play(table: Table, move: Move): Table {
  return isLegal(table, move) ? playLegal(table, move) : table;
}

export function outcomes(table: Table) {
  return legalMoves(table).map((move) => ({ move, next: playLegal(table, move) }));
}

export function targetDamage(table: Table, card: Card, source: number | null) {
  const gains = new Map<number, number>();
  for (const move of legalMoves(table, card)) {
    if (move.at < 0) continue;
    if (source === null ? move.to !== undefined : move.at !== source || move.to === undefined) continue;
    const gain = playLegal(table, move).game.lastGain;
    if (gain > 0) gains.set(move.to ?? move.at, gain);
  }
  return gains;
}

type TurnAdvice = {
  bonus?: Card;
  decisive?: true;
  threats?: number[];
  finish?: Map<number, number>;
  follow?: { card: Card; gain: number };
};

export function turnAdvice(table: Table): TurnAdvice | undefined {
  const modern = table.rules === 2;
  if (table.played.length || modern) {
    if (table.played.length && table.round !== 3) return;
    let follow: TurnAdvice["follow"];
    const choices = outcomes(table);
    for (const { move, next } of choices) {
      if (move.at < 0) continue;
      const gain = next.game.lastGain;
      if (gain && (!follow || gain > follow.gain || (gain === follow.gain && follow.card === "place"))) {
        follow = { card: move.card, gain };
      }
    }
    if (follow) return { follow };
    if (modern && !table.played.length) {
      const blocks = choices.flatMap(({ move, next }) => {
        if (move.at < 0 || next.game.size !== table.game.size) return [];
        const at = move.to ?? move.at;
        return next.game.board[at] === table.game.turn ? [at] : [];
      });
      return threatAdvice(table, new Set(blocks));
    }
    return;
  }
  const plain = targetDamage(table, "place", null);
  if (!plain.size) {
    if (outcomes(table).some(({ next }) => next.game.lastGain)) return;
    return threatAdvice(table, legalMoves(table, "place").map(({ at }) => at));
  }
  const { turn, scores, scoreToWin } = table.game;
  const needed = scoreToWin - scores[turn];
  const finish = new Map([...plain].filter(([, damage]) => damage >= needed));
  if (finish.size) return { finish };
  let bonus: Card | undefined;
  for (const move of legalMoves(table)) {
    if (move.to !== undefined || !hasScoreBonus(move.card)) continue;
    const base = plain.get(move.at);
    if (!base || playLegal(table, move).game.lastGain !== base + 1) continue;
    if (base + 1 === needed) return { bonus: move.card, decisive: true };
    bonus ??= move.card;
  }
  if (bonus) return { bonus };
}

function threatAdvice(table: Table, cells: Iterable<number>): TurnAdvice | undefined {
  const { board, size, frozen, turn } = table.game;
  if (size !== 3 || table.burning.length) return;
  const enemy = other(turn);
  if (Object.values(frozen).some(ice => ice.owner === enemy && ice.turns === 1)) return;
  const threats = [...cells].filter(at => {
    if (board[at] || frozen[at]) return false;
    const next = board.slice();
    next[at] = enemy;
    return findScoringCells(next, size, enemy, frozen).includes(at);
  });
  return threats.length ? { threats } : undefined;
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
    if (card !== "place" && card !== "reserve" && card !== active.loan) pile.push(card);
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
