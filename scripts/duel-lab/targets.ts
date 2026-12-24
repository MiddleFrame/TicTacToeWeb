import { orthogonalNeighbours } from "../../app/game/board-rules.ts";
import { availableCards, current, other, type Card, type Move, type Table } from "./cards.ts";
import {
  across, anchored, besideAlly, besideEnemies, edgeCount, group, jumps, landing, lane, neighbours, rays, squares, vacant,
} from "./patterns.ts";

function touchesPair(game: Table["game"], at: number) {
  return orthogonalNeighbours(at, game.size).filter((i) => game.board[i] === game.turn).length >= 2;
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
    case "bonfire": return empty && besideEnemies(table, at).length >= 2;
    case "socket": return empty && touchesPair(table.game, at);
    case "center": return empty && edgeCount(at, size) === 0;
    case "rim": return empty && edgeCount(at, size) === 1;
    case "aid": return empty && besideAlly(table.game, at);
    case "brand": return enemy && !table.burning.includes(at);
    case "flash": return enemy && (table.burning.includes(at) || touchesPair(table.game, at));
    case "fall": return empty && landing(table.game, at);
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
    case "wall": {
      const pin = current(table).anchor;
      return empty && (pin === null && table.unlock === "split" ? besideAlly(table.game, at) : orthogonalNeighbours(at, size).some((i) => pin === i));
    }
    case "note":
    case "follow":
    case "ember":
    case "reply": return empty && orthogonalNeighbours(at, size).some((i) => board[i] === other(turn));
    default: return false;
  }
}

function edgeIce(table: Table, at: number) {
  const { size, board } = table.game;
  if (!vacant(table.game, at) || !edgeCount(at, size)) return [];
  if (table.growth === "fixed" && board.filter((_, i) => vacant(table.game, i)).length <= 2) return [];
  return orthogonalNeighbours(at, size).filter((to) => vacant(table.game, to) && edgeCount(to, size));
}

function near(table: Table, card: Card, at: number) {
  const { board, size, turn, frozen } = table.game;
  const adjacent = orthogonalNeighbours(at, size);
  if (card === "push") {
    return adjacent.filter((i) => board[i] === turn)
      .map((i) => adjacent.includes(2 * at - i) ? 2 * at - i : at - (at - i) * (size - 1))
      .filter((to) => vacant(table.game, to));
  }
  return adjacent.filter((to) => {
    if (card === "short") return board[to] === turn;
    if (card === "swap" || card === "burnout") return board[to] === other(turn) && !anchored(table, to);
    if (card === "wind" || card === "gale") {
      const row = lane(size, at, to);
      return row.every((cell) => !frozen[cell] && !anchored(table, cell)) && row.some((i) => board[i] !== board[at]);
    }
    if (!vacant(table.game, to)) return false;
    if (card === "spark") return edgeCount(to, size) === 2 && !table.burning.includes(at);
    if (card === "hail") return edgeCount(at, size) === 2;
    if (card === "pull") {
      const behind = 2 * to - at;
      return orthogonalNeighbours(to, size).includes(behind) && board[behind] === turn;
    }
    if (card === "wisp") return besideEnemies(table, to).length > 0;
    return true;
  });
}

function reflection(table: Table, card: Card, at: number) {
  const { board, size, turn, frozen } = table.game;
  const horizontal = at - 2 * (at % size) + size - 1;
  const targets = card === "mirror" ? [horizontal, board.length - 1 - horizontal] : [board.length - 1 - at];
  return targets.filter((i) => i !== at && !frozen[i] && !anchored(table, i) &&
    (card === "axis" ? !board[i] : board[i] !== turn));
}

function directions(table: Table, card: Card, at: number) {
  const { board, size, turn, frozen } = table.game;
  if (card === "bridge" || card === "twins") {
    if (board[at] !== other(turn)) return [];
    if (card === "bridge") return besideAlly(table.game, at) ? near(table, card, at) : [];
    const free = neighbours(table, at, card);
    return free.filter((to) => free.includes(2 * at - to));
  }
  if (["slab", "block", "lintel", "brace"].includes(card)) return squares(table.game, at, card);
  if (card === "sleet") return edgeIce(table, at);
  if (card === "span") return vacant(table.game, at) ? across(table, at, card) : [];
  if (card === "slide" && frozen[at]?.owner === turn) return rays(table, at, card);
  const hostile = ["push", "pull", "spark", "sail", "draft", "hail", "drift", "copy", "gale"].includes(card);
  if (board[at] !== (hostile ? other(turn) : turn)) return [];
  if (anchored(table, at) && card !== "truss" && card !== "copy") return [];
  if (["arc", "bolt", "surge", "skip"].includes(card)) return jumps(table, at, card);
  if (["slide", "drift", "ram", "pivot"].includes(card)) return rays(table, at, card);
  if (["crossing", "sail", "draft"].includes(card)) return across(table, at, card);
  if (["mirror", "axis", "copy"].includes(card)) return reflection(table, card, at);
  if (["chord", "breeze", "cut", "pillar", "exchange"].includes(card)) return neighbours(table, at, card);
  if (card === "leap" || card === "flank") {
    return board.flatMap((cell, i) => cell === null && !frozen[i] && (card === "leap" || edgeCount(i, size) === 2) ? [i] : []);
  }
  return near(table, card, at);
}

function cardMoves(table: Table, card: Card): Move[] {
  if (card === "fuse") return current(table).hot || !table.game.board.includes(table.game.turn) ? [] : [{ card, at: -1 }];
  const directed = [
    "step", "ring", "chord", "breeze", "leap", "push", "swap", "wind", "spark", "arc",
    "wisp", "burnout", "sleet", "hail", "drift", "ram", "surge", "skip", "short", "span", "draft", "pull", "gale",
    "truss", "pillar", "lintel", "brace", "copy", "axis", "cut", "exchange", "pivot",
    "slide", "bolt", "crossing", "sail", "slab", "block", "flank", "mirror", "twins", "bridge",
  ].includes(card);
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
