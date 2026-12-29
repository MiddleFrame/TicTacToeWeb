import { findScoringCells, placeFigure, type GameState } from "../engine.ts";
import { current, other, type Kit, type Move, type Table } from "./cards.ts";
import { besideEnemies, edgeCount, group, lane, square, vacant } from "./patterns.ts";

export function withKit(table: Table, changes: Partial<Kit>): Table {
  return { ...table, kits: { ...table.kits, [table.game.turn]: { ...current(table), ...changes } } };
}

function clearLines(game: GameState, extra: number[] = []): GameState {
  const lines = findScoringCells(game.board, game.size, game.turn, game.frozen);
  const clearingCells = [...new Set([...extra, ...lines])];
  return clearingCells.length ? { ...game, clearingCells, phase: "clearing" } : game;
}

function beyond(size: number, at: number, to: number) {
  const dx = Math.sign(to % size - at % size);
  const dy = Math.sign(Math.floor(to / size) - Math.floor(at / size));
  const x = to % size + dx;
  return x < 0 || x >= size ? -1 : to + dy * size + dx;
}

function movePiece(table: Table, move: Move, to: number) {
  const { game } = table;
  const { card, at } = move;
  const board = [...game.board];
  if (card === "slide") {
    const frozen = { ...game.frozen, [at]: { owner: game.turn, turns: 1 } };
    board[at] = null;
    return placeFigure({ ...game, board, frozen }, to);
  }
  if (["push", "sail", "draft", "pull"].includes(card)) {
    board[to] = board[at];
    board[at] = null;
    return placeFigure({ ...game, board }, at);
  }
  if (card === "wind" || card === "gale") {
    const row = lane(game.size, at, to);
    row.forEach((cell, i) => { board[row[(i + 1) % row.length]] = game.board[cell]; });
    if (card === "wind" && board[at] === null && row.some((i) => game.board[i] === other(game.turn))) board[at] = game.turn;
    return clearLines({ ...game, board });
  }
  const swap = card === "swap" || card === "pivot" || card === "exchange";
  board[at] = swap || card === "crossing" ? board[to] : null;
  if (table.rules === 2) {
    if ((card === "step" || card === "leap") && edgeCount(to, game.size) === 2) board[at] = game.turn;
    if (swap) {
      const extra = beyond(game.size, at, to);
      if (vacant(game, extra)) board[extra] = game.turn;
    }
  }
  board[to] = null;
  if (card !== "ram") return placeFigure({ ...game, board }, to);
  const frozen = { ...game.frozen };
  delete frozen[to];
  return placeFigure({ ...game, board, frozen }, to);
}

function echo(table: Table, move: Move): Table {
  const { board, frozen, turn } = table.game;
  const { card, at, to } = move;
  const target = to ?? at;
  const trail = current(table).echo;
  const next = [...board];
  const moves = card === "ring" || card === "chord" || card === "mirror";
  const burning = table.burning.filter((i) => !(moves && i === at) && i !== target);
  if (card === "twins") next[2 * at - target] = turn;
  if (moves) next[at] = card === "mirror" ? board[target] : null;
  next[target] = null;
  const repeat = trail && trail.at !== target && !next[trail.at] && !frozen[trail.at] ? trail.at : null;
  const left = (trail?.left ?? 0) - Number(repeat !== null);
  const uses = card === "trace" || card === "note" ? 1 : card === "ring" ? 2 : card === "chord" ? 3 : 0;
  const marker = trail ? left > 0 ? { ...trail, left } : null : uses ? { at: target, left: uses } : null;
  if (repeat !== null) next[repeat] = turn;
  const game = placeFigure({ ...table.game, board: next }, target);
  return withKit({ ...table, game, burning, repeated: repeat }, { echo: marker });
}

function conduct(table: Table, at: number, to?: number): Table {
  const { game } = table;
  const board = [...game.board];
  if (to !== undefined) board[to] = game.turn;
  const cells = group({ ...table, game: { ...game, board } }, at);
  const frozen = { ...game.frozen };
  for (const cell of cells) delete frozen[cell];
  const own = cells.filter((cell) => board[cell] === game.turn);
  return { ...table, game: clearLines({ ...game, board, frozen }, own) };
}

export function buildSquare(table: Table, card: "block" | "brace" | "lintel", at: number, to: number): Table {
  const { game } = table;
  const cells = square(game.size, at, to);
  if (card === "block" && cells.some(i => game.board[i] === other(game.turn))) {
    return withKit({ ...table, game: clearLines(game, [at, to]) }, { anchor: null });
  }
  const board = [...game.board];
  if (card === "brace") {
    board[at] = null;
    board[cells[1]] = game.turn;
    const burning = table.burning.filter((i) => i !== at);
    return { ...table, game: placeFigure({ ...game, board }, cells[2]), burning };
  }
  const own = card === "lintel" ? cells.slice(1) : cells;
  for (const cell of own) board[cell] = game.turn;
  return { ...table, game: clearLines({ ...game, board }, own) };
}

function icePair(table: Table, move: Move, to: number): Table {
  const { game } = table;
  const { card, at } = move;
  const board = [...game.board];
  const frozen = { ...game.frozen };
  if (card === "sleet") {
    for (const i of [at, to]) frozen[i] = { owner: game.turn, turns: 2 };
  } else {
    board[at] = null;
    frozen[card === "hail" ? at : to] = { owner: other(game.turn), turns: 2 };
  }
  const changed = { ...game, board, frozen };
  const burning = table.burning.filter((i) => i !== at);
  return { ...table, burning, game: card === "hail" ? placeFigure(changed, to) : changed };
}

function discharge(table: Table, move: Move, to: number): Table {
  const { game } = table;
  const middle = (move.at + to) / 2;
  const board = [...game.board];
  if (move.card === "arc") board[move.at] = null;
  board[middle] = null;
  const frozen = { ...game.frozen };
  delete frozen[middle];
  const burning = table.burning.filter((i) => (move.card !== "arc" || i !== move.at) && i !== middle);
  return { ...table, game: placeFigure({ ...game, board, frozen }, to), burning };
}

function ignite(table: Table, added: number[]) {
  return [...new Set([...table.burning, ...added])];
}

function directedMove(table: Table, move: Move, to: number): Table {
  const { card, at } = move;
  const { game } = table;
  switch (card) {
    case "spark": return { ...table, game: placeFigure(game, to), burning: ignite(table, [at]) };
    case "truss": return { ...table, game: placeFigure(game, to), burning: table.burning.filter((i) => i !== at) };
    case "short": return { ...table, game: { ...game, phase: "clearing", clearingCells: [at, to] } };
    case "lintel":
    case "brace":
    case "block": return buildSquare(table, card, at, to);
    case "sleet":
    case "hail":
    case "drift": return icePair(table, move, to);
    case "arc":
    case "bolt": return discharge(table, move, to);
    case "span":
    case "slab": {
      const board = [...game.board];
      board[at] = game.turn;
      return { ...table, game: placeFigure({ ...game, board }, to) };
    }
  }
  const moved = card === "wind" || card === "gale" ? lane(game.size, at, to) : [at, to];
  const burning = table.burning.filter((i) => !moved.includes(i));
  const next = { ...table, burning, game: movePiece(table, move, to) };
  return card === "wisp" ? { ...next, burning: ignite(next, besideEnemies(next, to)) } : next;
}

function reinforce(table: Table, card: "corner" | "follow", at: number): Table {
  const { game } = table;
  const { board, turn, size } = game;
  const opposite = board.length - 1 - at;
  const extra = card === "corner" ? vacant(game, opposite) ? [opposite] : []
    : besideEnemies(table, at).filter(i => board[beyond(size, at, i)] === turn);
  const next = [...board];
  for (const cell of extra) next[cell] = turn;
  return { ...table, burning: table.burning.filter(i => !extra.includes(i)), game: placeFigure({ ...game, board: next }, at) };
}

export function changeBoard(table: Table, move: Move): Table {
  const { card, at, to } = move;
  const { game } = table;
  if (table.rules === 2 && (card === "corner" || card === "follow")) return reinforce(table, card, at);
  if (["trace", "ring", "chord", "note", "mirror", "twins", "copy", "axis"].includes(card)) return echo(table, move);
  if (card === "socket") return conduct(table, at, at);
  if (card === "chain" || card === "bridge") return conduct(table, at, to);
  if (card === "slab") {
    if (to === undefined) return withKit({ ...table, game: placeFigure(game, at) }, { anchor: at });
    const pin = current(table).anchor;
    if (pin === null) return table;
    const board = [...game.board];
    board[pin] = null;
    const lifted = { ...table, game: { ...game, board }, burning: table.burning.filter((at) => at !== pin) };
    return withKit(directedMove(lifted, move, to), { anchor: null });
  }
  if (to !== undefined) return directedMove(table, move, to);
  if (card === "bonfire") return { ...table, game: placeFigure(game, at), burning: ignite(table, besideEnemies(table, at)) };
  if (card === "brand") return { ...table, burning: [...table.burning, at] };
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
  const board = [...game.board];
  board[at] = null;
  const frozen = { ...game.frozen };
  delete frozen[at];
  const burning = table.burning.filter((i) => i !== at);
  return { ...table, burning, game: placeFigure({ ...game, board, frozen }, at) };
}
