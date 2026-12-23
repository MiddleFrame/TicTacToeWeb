import type { GameState } from "../../app/game/engine.ts";
import type { Kit, Table } from "./cards.ts";

export const layouts = ["fixed", "se", "nw", "ne", "sw", "alternate"] as const;
export type Growth = typeof layouts[number];

export function offset(size: number, growth: Growth) {
  const corner = growth === "alternate" ? size % 2 === 1 ? "se" : "nw" : growth;
  return { top: Number(corner.startsWith("n")), left: Number(corner.endsWith("w")) };
}

export function enlarge(before: GameState, game: GameState, growth: Growth) {
  if (growth === "fixed" || game.phase === "clearing" || game.phase === "thawing") return null;
  if (game.scores[1] >= game.scoreToWin || game.scores[2] >= game.scoreToWin) return null;
  if (game.board.some((cell, i) => cell === null && !game.frozen[i])) return null;

  const size = game.size + 1;
  const { top, left } = offset(game.size, growth);
  const index = (i: number) => (Math.floor(i / game.size) + top) * size + i % game.size + left;
  const board: GameState["board"] = Array(size * size).fill(null);
  const frozen: GameState["frozen"] = {};
  game.board.forEach((cell, i) => {
    board[index(i)] = cell;
    if (game.frozen[i]) frozen[index(i)] = game.frozen[i];
  });
  const next: GameState = {
    ...game, board, size, frozen, phase: "playing", completedRounds: before.completedRounds,
    roundWins: before.roundWins, roundWinner: before.roundWinner, gameWinner: before.gameWinner,
    lastAction: "Поле выросло до " + size + " × " + size,
  };
  return { game: next, index };
}

export function expandTable(before: GameState, table: Table): Table {
  const result = enlarge(before, table.game, table.growth);
  if (!result) return table;
  const { game, index } = result;
  const shift = (kit: Kit) => ({
    ...kit,
    anchor: kit.anchor === null ? null : index(kit.anchor),
    echo: kit.echo && { ...kit.echo, at: index(kit.echo.at) },
  });
  const kits = { 1: shift(table.kits[1]), 2: shift(table.kits[2]) };
  return { ...table, game, kits, burning: table.burning.map(index),
    repeated: table.repeated === null ? null : index(table.repeated) };
}
