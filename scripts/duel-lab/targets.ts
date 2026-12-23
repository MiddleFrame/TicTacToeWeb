import { orthogonalNeighbours } from "../../app/game/board-rules.ts";
import { availableCards, current, other, type Card, type Move, type Table } from "./cards.ts";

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

function edgeCount(at: number, size: number) {
  const edgeX = at % size === 0 || at % size === size - 1;
  const edgeY = at < size || at >= size * (size - 1);
  return Number(edgeX) + Number(edgeY);
}

function singleTarget(table: Table, card: Card, at: number): boolean {
  const { board, size, frozen, turn } = table.game;
  if (frozen[at]) {
    if (card === "thaw") return frozen[at].owner === turn;
    return card === "place" && current(table).hot && besideAlly(table.game, at);
  }
  const ally = board[at] === turn;
  const enemy = board[at] === other(turn) && !anchored(table, at);
  const empty = board[at] === null;
  switch (card) {
    case "place": return empty || (current(table).hot && enemy && besideAlly(table.game, at));
    case "thaw": return table.burning.includes(at) ? ally : enemy && besideAlly(table.game, at);
    case "frost": return empty && (table.growth !== "fixed" || board.some((cell, i) => i !== at && cell === null && !frozen[i]));
    case "anchor": return (ally && !anchored(table, at)) || (empty && edgeCount(at, size) === 2 && !besideAlly(table.game, at));
    case "chain": {
      if (!ally) return false;
      const cells = group(table, at);
      return cells.length >= 3 && cells.some((i) => i !== at && board[i] === turn);
    }
    case "trace": return empty && edgeCount(at, size) > 0;
    case "corner": return empty && edgeCount(at, size) === 2;
    case "wall": return empty && orthogonalNeighbours(at, size).some((i) => current(table).anchor === i);
    case "reply": return empty && orthogonalNeighbours(at, size).some((i) => board[i] === other(turn));
    default: return false;
  }
}

function directions(table: Table, card: Card, at: number) {
  const { board, size, turn, frozen } = table.game;
  const target = card === "push" || card === "spark" ? other(turn) : turn;
  if (board[at] !== target || anchored(table, at)) return [];
  if (card === "spark") {
    if (table.burning.includes(at)) return [];
    return orthogonalNeighbours(at, size).filter((to) => edgeCount(to, size) === 2 && !board[to] && !frozen[to]);
  }
  if (card === "arc") {
    return board.flatMap((cell, to) => {
      if (cell || frozen[to]) return [];
      const dx = Math.abs(at % size - to % size);
      const dy = Math.abs(Math.floor(at / size) - Math.floor(to / size));
      if (!((dx === 0 && dy === 2) || (dy === 0 && dx === 2))) return [];
      const middle = (at + to) / 2;
      return !anchored(table, middle) && (board[middle] === other(turn) || frozen[middle]) ? [to] : [];
    });
  }
  if (card === "chord" || card === "breeze") {
    return board.flatMap((cell, i) => {
      const row = Math.abs(Math.floor(i / size) - Math.floor(at / size));
      const column = Math.abs(i % size - at % size);
      const step = card === "chord" ? row === 1 && column === 1 : Math.max(row, column) === 1;
      return step && !cell && !frozen[i] ? [i] : [];
    });
  }
  if (card === "leap") return board.flatMap((cell, i) => cell === null && !frozen[i] ? [i] : []);
  const adjacent = orthogonalNeighbours(at, size);
  if (card === "push") {
    return adjacent.filter((i) => board[i] === turn)
      .map((i) => adjacent.includes(2 * at - i) ? 2 * at - i : at - (at - i) * (size - 1))
      .filter((to) => board[to] === null && !frozen[to]);
  }
  return adjacent.filter((to) => {
    if (card === "swap") return board[to] === other(turn) && !anchored(table, to);
    if (card !== "wind") return board[to] === null && !frozen[to];
    const row = lane(size, at, to);
    return row.every((cell) => !frozen[cell] && !anchored(table, cell)) && row.some((i) => board[i] !== turn);
  });
}

function cardMoves(table: Table, card: Card): Move[] {
  if (card === "fuse") return current(table).hot || !table.game.board.includes(table.game.turn) ? [] : [{ card, at: -1 }];
  const directed = ["step", "ring", "chord", "breeze", "leap", "push", "swap", "wind", "spark", "arc"].includes(card);
  const moves: Move[] = [];
  for (let at = 0; at < table.game.board.length; at++) {
    if (directed) {
      for (const to of directions(table, card, at)) moves.push({ card, at, to });
    } else if (singleTarget(table, card, at)) {
      moves.push({ card, at });
    }
  }
  return moves;
}

export function legalMoves(table: Table, card?: Card): Move[] {
  const cards = availableCards(table);
  if (card) return cards.includes(card) ? cardMoves(table, card) : [];
  return cards.flatMap((kind) => cardMoves(table, kind));
}

export function isLegal(table: Table, move: Move): boolean {
  return legalMoves(table, move.card).some((legal) =>
    legal.card === move.card && legal.at === move.at && legal.to === move.to);
}
