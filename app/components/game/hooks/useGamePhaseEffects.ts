import { useEffect, type Dispatch, type SetStateAction } from "react";
import { settleThaw, type GameState } from "../../../game/engine";
import type { PlaySound } from "./useGameAudio";

type GamePhaseEffectsOptions = {
  active: boolean;
  game: GameState;
  setGame: Dispatch<SetStateAction<GameState>>;
  playSfx: PlaySound;
};

export function useGamePhaseEffects(options: GamePhaseEffectsOptions) {
  const { active, game, playSfx, setGame } = options;

  useEffect(() => {
    if (!active || (game.phase !== "round-over" && game.phase !== "game-over")) return;
    const cues = game.roundWinner
      ? [
          window.setTimeout(() => playSfx("placeFill", 0.42), 265),
          window.setTimeout(() => playSfx("impact", 0.62), 505),
          window.setTimeout(() => playSfx("placeScale", 0.55), 690),
        ]
      : [
          window.setTimeout(() => playSfx("impact", 0.46), 575),
          window.setTimeout(() => playSfx("placeScale", 0.42), 740),
        ];
    return () => cues.forEach((cue) => window.clearTimeout(cue));
  }, [active, game.phase, game.roundWinner, playSfx]);

  useEffect(() => {
    if (!active || game.phase !== "thawing") return;
    const revealTimeout = window.setTimeout(() => playSfx("placeScale", 0.46), 390);
    const settleTimeout = window.setTimeout(() => {
      setGame((current) => settleThaw(current));
    }, 760);
    return () => {
      window.clearTimeout(revealTimeout);
      window.clearTimeout(settleTimeout);
    };
  }, [active, game.phase, game.thawingCells, playSfx, setGame]);
}
