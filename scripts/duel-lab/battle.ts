import { operationRandom } from "../../app/game/card-purchase.ts";
import {
  createSingleRoundGame, endTurn, placeFigure, ROUND_SCORE_TARGETS, settleClear, settleThaw,
  type GameState, type Player,
} from "../../app/game/engine.ts";
import {
  current, kit, other, type Budget, type Card, type Deck, type Kit, type Move, type Table,
} from "./cards.ts";
import { group, isLegal, lane, legalMoves } from "./targets.ts";
import { expandTable, type Growth } from "./expansion.ts";

export type Setup = {
  x: Deck;
  o: Deck;
  first?: Player;
  growth?: Growth;
  penalty?: 0 | 1 | 2;
  size?: 3 | 4 | 5;
  budget?: Budget;
  bonus?: boolean;
  offsetX?: number;
  offsetO?: number;
  deal?: { seed: string | number; reverse?: boolean; independent?: boolean };
  unlock?: 1 | 2 | 3;
  chill?: Table["chill"];
  find?: boolean;
  match?: boolean;
  order?: "alternate" | "same" | "loser";
};

function offsets(setup: Setup, size: number) {
  if (!setup.deal) return [setup.offsetX, setup.offsetO] as const;
  const { seed, reverse, independent = setup.x !== setup.o } = setup.deal;
  const draw = (side: Player) => Math.floor(operationRandom([seed, size, side, "deal"].join("/"))() * 240);
  const first = draw(1);
  const second = independent ? draw(2) : first;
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
  const rank = round >= (setup.unlock ?? 2) ? 2 : 1;
  const find = round === 1 && rank === 1 && setup.find !== false;
  const [offsetX, offsetO] = offsets(setup, size);
  const kits = { 1: kit(setup.x, rank, offsetX, find), 2: kit(setup.o, rank, offsetO, find) };
  return {
    game: { ...game, turn: first, singleRound: !match, completedRounds: completed, roundWins: previous?.roundWins ?? game.roundWins },
    kits,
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

function withKit(table: Table, changes: Partial<Kit>): Table {
  return { ...table, kits: { ...table.kits, [table.game.turn]: { ...current(table), ...changes } } };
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
  const bonusSource = card === "wind" || card === "chain" || card === "arc" || card === "corner" || card === "swap" ? card : null;
  const bonus = Number(bonusSource !== null) + (table.bonus ? extraDamage(cells.length) : 0);
  const scores = { ...game.scores, [actor]: game.scores[actor] + bonus };
  game = settleClear({ ...game, scores });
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

function movePiece(game: GameState, move: Move, to: number) {
  const { card, at } = move;
  const board = [...game.board];
  if (card === "push") {
    board[to] = board[at];
    board[at] = null;
    return placeFigure({ ...game, board }, at);
  }
  if (card === "wind") {
    const row = lane(game.size, at, to);
    row.forEach((cell, i) => { board[row[(i + 1) % row.length]] = game.board[cell]; });
  } else {
    board[at] = card === "swap" ? board[to] : null;
  }
  board[to] = null;
  return placeFigure({ ...game, board }, to);
}

function echo(table: Table, move: Move): Table {
  const { board, frozen, turn } = table.game;
  const target = move.to ?? move.at;
  const trail = current(table).echo;
  const next = [...board];
  const burning = table.burning.filter((i) => i !== move.at);
  if (move.to !== undefined) next[move.at] = null;
  const repeat = trail && trail.at !== target && !next[trail.at] && !frozen[trail.at] ? trail.at : null;
  const left = (trail?.left ?? 0) - Number(repeat !== null);
  const uses = move.card === "trace" ? 1 : move.card === "ring" ? 2 : 3;
  const marker = !trail ? { at: target, left: uses } : left > 0 ? { ...trail, left } : null;
  if (repeat !== null) next[repeat] = turn;
  const game = placeFigure({ ...table.game, board: next }, target);
  return withKit({ ...table, game, burning, repeated: repeat }, { echo: marker });
}

function changeBoard(table: Table, move: Move): Table {
  const { card, at, to } = move;
  const { game } = table;
  if (card === "trace" || card === "ring" || card === "chord") return echo(table, move);
  if (to !== undefined) {
    if (card === "spark") return { ...table, game: placeFigure(game, to), burning: [...table.burning, at] };
    if (card === "arc") {
      const middle = (at + to) / 2;
      const board = [...game.board];
      board[at] = null;
      board[middle] = null;
      const frozen = { ...game.frozen };
      delete frozen[middle];
      const burning = table.burning.filter((i) => i !== at && i !== middle);
      return { ...table, game: placeFigure({ ...game, board, frozen }, to), burning };
    }
    const moved = card === "wind" ? lane(game.size, at, to) : [at, to];
    const burning = table.burning.filter((i) => !moved.includes(i));
    return { ...table, burning, game: movePiece(game, move, to) };
  }
  if (card === "fuse") return table;
  if (card === "anchor") {
    const placed = game.board[at] ? game : placeFigure(game, at);
    return withKit({ ...table, game: placed, burning: table.burning.filter((i) => i !== at) }, { anchor: at });
  }
  const owner = game.board[at];
  if (card === "thaw" && owner) {
    const board = [...game.board];
    board[at] = null;
    const frozen = { ...game.frozen, [at]: { owner, turns: owner === game.turn ? 1 : 2 } };
    return { ...table, burning: table.burning.filter((i) => i !== at), game: { ...game, board, frozen } };
  }
  if (card === "frost") {
    const frozen = { ...game.frozen, [at]: { owner: game.turn, turns: 1 } };
    const rival = other(game.turn);
    const kits = { ...table.kits, [rival]: { ...table.kits[rival], chilled: table.chill !== "off" } };
    return { ...table, kits, game: { ...game, frozen } };
  }
  if (card === "chain") {
    const cells = group(table, at);
    const frozen = { ...game.frozen };
    for (const cell of cells) delete frozen[cell];
    const clearingCells = cells.filter((cell) => game.board[cell] === game.turn);
    return { ...table, game: { ...game, phase: "clearing", clearingCells, frozen } };
  }
  const board = [...game.board];
  board[at] = null;
  const frozen = { ...game.frozen };
  delete frozen[at];
  const burning = table.burning.filter((i) => i !== at);
  return { ...table, burning, game: placeFigure({ ...game, board, frozen }, at) };
}

function playLegal(table: Table, move: Move): Table {
  const played = [...table.played, move.card];
  const next = withKit({ ...table, played, repeated: null }, {
    hot: move.card === "fuse",
    anchor: move.card === "wall" ? move.at : current(table).anchor,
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
