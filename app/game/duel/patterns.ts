import { orthogonalNeighbours } from "../board-rules.ts";
import { other, type Card, type Table } from "./cards.ts";

export function anchored(table: Table, at: number) {
  return table.kits[1].anchor === at || table.kits[2].anchor === at;
}

export function group(table: Table, start: number) {
  const { board, size, turn, frozen } = table.game;
  const cells = new Set([start]);
  for (const cell of cells) {
    for (const next of orthogonalNeighbours(cell, size)) {
      if (board[next] === turn || frozen[next]) cells.add(next);
    }
  }
  return [...cells];
}

export function lane(size: number, at: number, to: number) {
  const horizontal = Math.abs(to - at) === 1;
  const first = horizontal ? at - at % size : at % size;
  const row = Array.from({ length: size }, (_, i) => first + (horizontal ? i : i * size));
  return to > at ? row : row.reverse();
}

export function besideAlly(game: Table["game"], at: number) {
  return orthogonalNeighbours(at, game.size).some((i) => game.board[i] === game.turn);
}

export function edgeCount(at: number, size: number) {
  const edgeX = at % size === 0 || at % size === size - 1;
  const edgeY = at < size || at >= size * (size - 1);
  return Number(edgeX) + Number(edgeY);
}

export function square(size: number, at: number, to: number) {
  return [at, at - at % size + to % size, to - to % size + at % size, to];
}

export function vacant(game: Table["game"], at: number) {
  return game.board[at] === null && !game.frozen[at];
}

export function besideEnemies(table: Table, at: number) {
  const { size, board, turn } = table.game;
  return orthogonalNeighbours(at, size).filter((i) => board[i] === other(turn) && !anchored(table, i));
}

export function landing(game: Table["game"], at: number) {
  const { size } = game;
  for (let i = at - size; i >= 0; i -= size) {
    if (!vacant(game, i)) return false;
  }
  return !vacant(game, at + size);
}

export function rays(table: Table, at: number, card: Card) {
  const { size, board, frozen, turn } = table.game;
  const ends = [];
  for (const neighbour of orthogonalNeighbours(at, size)) {
    const step = neighbour - at;
    let end = at;
    let next = neighbour;
    while (vacant(table.game, next) && (Math.abs(step) === size || Math.floor(next / size) === Math.floor(at / size))) {
      end = next;
      next += step;
    }
    if (card === "ram" || card === "pivot") {
      if (Math.abs(step) !== size && Math.floor(next / size) !== Math.floor(at / size)) continue;
      if (!anchored(table, next) && (board[next] === other(turn) || (card === "ram" && frozen[next]))) ends.push(next);
    } else if (end !== at) ends.push(end);
  }
  return ends;
}

export function squares(game: Table["game"], at: number, card: Card, pin: number | null = null) {
  const { size, board, turn } = game;
  const origin = card === "lintel" ? other(turn) : turn;
  if (card === "slab" ? !vacant(game, at) : board[at] !== origin) return [];
  return board.flatMap((cell, to) => {
    if (Math.abs(at % size - to % size) !== 1 || Math.abs(Math.floor(at / size) - Math.floor(to / size)) !== 1) return [];
    if (card === "block" ? cell !== turn : !vacant(game, to)) return [];
    const others = square(size, at, to).slice(1, 3);
    const open = others.every((i) => card === "lintel" ? board[i] === turn
      : vacant(game, i) || (card === "block" && board[i] === turn));
    if (open) return [to];
    if (card !== "block" || (pin !== at && pin !== to)) return [];
    return others.some((i) => board[i] === other(turn)) && others.some((i) => vacant(game, i)) ? [to] : [];
  });
}

export function jumps(table: Table, at: number, card: Card) {
  const { board, size, frozen, turn } = table.game;
  return board.flatMap((cell, to) => {
    if (frozen[to] || anchored(table, to) || (card === "surge" ? cell === turn : cell)) return [];
    const dx = Math.abs(at % size - to % size);
    const dy = Math.abs(Math.floor(at / size) - Math.floor(to / size));
    if (Math.max(dx, dy) !== 2 || Math.min(dx, dy) === 1) return [];
    const middle = (at + to) / 2;
    if (card === "surge") return board[middle] === turn ? [to] : [];
    if (card === "skip") return board[middle] || frozen[middle] ? [to] : [];
    if ((dx === dy) !== (card === "bolt")) return [];
    return !anchored(table, middle) && (board[middle] === other(turn) || frozen[middle]) ? [to] : [];
  });
}

export function across(table: Table, at: number, card: Card) {
  const { board, size, frozen, turn } = table.game;
  if (card === "draft" && edgeCount(at, size)) return [];
  return board.flatMap((cell, to) => {
    if (frozen[to] || anchored(table, to) || (card === "crossing" ? cell === turn : cell)) return [];
    const dx = Math.abs(at % size - to % size);
    const dy = Math.abs(Math.floor(at / size) - Math.floor(to / size));
    if (card === "draft") return edgeCount(to, size) && (!dx || !dy) ? [to] : [];
    if (dx !== size - 1 && dy !== size - 1) return [];
    if (card === "crossing") return [to];
    if (dx && dy) return [];
    if (card === "span") {
      const row = lane(size, at, at + (dx ? 1 : size));
      if (!row.every((i) => vacant(table.game, i))) return [];
    }
    return [to];
  });
}

export function neighbours(table: Table, at: number, card: Card) {
  const { board, size, turn } = table.game;
  return board.flatMap((cell, i) => {
    const row = Math.abs(Math.floor(i / size) - Math.floor(at / size));
    const column = Math.abs(i % size - at % size);
    const around = card === "breeze" || card === "twins";
    const step = around ? Math.max(row, column) === 1 : row === 1 && column === 1;
    const valid = card === "exchange" ? cell === other(turn) && !anchored(table, i) : vacant(table.game, i);
    return step && valid ? [i] : [];
  });
}
