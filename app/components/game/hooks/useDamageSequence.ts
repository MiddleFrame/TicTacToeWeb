import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { settleClear, type GameState, type Player } from "../../../game/engine";
import { buildFlights, flightMs, hitMs, staggerMs } from "../damage-flight";
import type { DamageFlight, GameMode } from "../types";
import type { PlaySound } from "./useGameAudio";

export function useDamageSequence(
  active: boolean,
  game: GameState,
  mode: GameMode,
  networkSide: Player | null,
  setGame: Dispatch<SetStateAction<GameState>>,
  playSfx: PlaySound,
) {
  const [flights, setFlights] = useState<DamageFlight[]>([]);
  const [previewDamage, setPreviewDamage] = useState<Record<Player, number>>({ 1: 0, 2: 0 });
  const cellRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const healthRefs = useRef<Record<Player, HTMLDivElement | null>>({ 1: null, 2: null });
  const clearingCells = game.clearingCells;
  const phase = game.phase;
  const scores = game.scores;
  const turn = game.turn;

  useEffect(() => {
    if (!active || phase !== "clearing") return;
    const canSettle = mode !== "online" || networkSide === 1;
    const targetPlayer: Player = turn === 1 ? 2 : 1;
    const nextFlights = buildFlights(clearingCells, turn, scores[turn], cellRefs.current, healthRefs.current[targetPlayer]);
    playSfx("erase", 0.31);
    setFlights(nextFlights);
    setPreviewDamage((current) => ({ ...current, [targetPlayer]: 0 }));
    const impacts = nextFlights.map((flight) => window.setTimeout(() => {
      playSfx("impact", 0.46);
      setPreviewDamage((current) => ({ ...current, [targetPlayer]: current[targetPlayer] + 1 }));
    }, hitMs + flight.delay));
    const settle = window.setTimeout(() => {
      setFlights([]);
      if (canSettle) setGame((current) => settleClear(current));
      setPreviewDamage((current) => ({ ...current, [targetPlayer]: 0 }));
    }, flightMs + Math.max(0, nextFlights.length - 1) * staggerMs);
    return () => {
      window.clearTimeout(settle);
      impacts.forEach((timeout) => window.clearTimeout(timeout));
    };
  }, [active, clearingCells, mode, networkSide, phase, playSfx, scores, setGame, turn]);

  return {
    flights,
    previewDamage,
    clearFlights: () => setFlights([]),
    setCellRef: (index: number, node: HTMLButtonElement | null) => { cellRefs.current[index] = node; },
    setHealthRef: (player: Player, node: HTMLDivElement | null) => { healthRefs.current[player] = node; },
  };
}
