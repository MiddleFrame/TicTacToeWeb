import type { Player } from "../../game/engine";
import type { DamageFlight } from "./types";

export const staggerMs = 75;
export const hitMs = 800;
export const flightMs = 850;

export function buildFlights(
  clearingCells: number[],
  turn: Player,
  score: number,
  cells: Record<number, HTMLButtonElement | null>,
  target: HTMLDivElement | null,
): DamageFlight[] {
  const targetRect = target?.getBoundingClientRect();
  if (!targetRect) return [];
  return clearingCells.flatMap((index, order) => {
    const sourceRect = cells[index]?.getBoundingClientRect();
    if (!sourceRect) return [];
    const x = sourceRect.left + sourceRect.width / 2;
    const y = sourceRect.top + sourceRect.height / 2;
    const dx = targetRect.left + targetRect.width / 2 - x;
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
