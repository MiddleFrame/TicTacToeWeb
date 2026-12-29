import type { Player } from "../../game/engine";
import type { Move, Table } from "../../game/duel/cards";
import type { DamageFlight } from "./types";

export const staggerMs = 75;
export const hitMs = 800;
export const flightMs = 850;

export function flyingCells(table: Table) {
  return table.lastCells.filter(at => table.game.board[at] === null);
}

export function movesPiece(move?: Move): move is Move & { to: number } {
  return move?.to !== undefined && ![
    "spark", "slab", "block", "brace", "lintel", "sleet", "hail", "twins", "bridge", "truss", "short", "span",
  ].includes(move.card);
}

export function duelTiming(count: number, move?: Move) {
  const lead = movesPiece(move) ? 295 : 200;
  const gap = Math.min(64, Math.floor(240 / Math.max(1, count - 1)));
  const hit = lead + 500;
  const last = hit + Math.max(0, count - 1) * gap;
  return { lead, gap, hit, last, finish: last + 270 };
}

export function pendingDamage(gain: number, count: number, landed: number) {
  if (!gain || landed >= count) return 0;
  return Math.max(1, gain - landed);
}

export function buildFlights(
  clearingCells: number[],
  turn: Player,
  score: number,
  cells: Record<number, HTMLButtonElement | null>,
  target: HTMLDivElement | null,
  fraction?: (hits: number) => number,
): DamageFlight[] {
  const targetRect = target?.getBoundingClientRect();
  if (!targetRect) return [];
  return clearingCells.flatMap((index, order) => {
    const sourceRect = cells[index]?.getBoundingClientRect();
    if (!sourceRect) return [];
    const x = sourceRect.left + sourceRect.width / 2;
    const y = sourceRect.top + sourceRect.height / 2;
    const dx = targetRect.left + targetRect.width * (fraction?.(order + 1) ?? .5) - x;
    const dy = targetRect.top + targetRect.height / 2 - y;
    return [{
      id: `${turn}-${index}-${score}`,
      index,
      player: turn,
      dx,
      dy,
      fadeDx: dx * 0.94,
      fadeDy: dy * 0.94,
      delay: order * staggerMs,
    }];
  });
}
