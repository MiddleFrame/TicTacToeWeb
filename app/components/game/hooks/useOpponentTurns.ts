import { useEffect, type Dispatch, type SetStateAction } from "react";
import { chooseBotTarget, chooseRandomTarget } from "../../../game/bot-player";
import { endTurn, placeFigure, type GameState } from "../../../game/engine";
import { getRoguelikeStage, type RoguelikeRun } from "../../../game/roguelike";
import type { PlaySound } from "./useGameAudio";

type OpponentTurnOptions = {
  active: boolean;
  game: GameState;
  pauseOpen: boolean;
  playSfx: PlaySound;
  random?: () => number;
  roguelike: RoguelikeRun | null;
  screen: string;
  setGame: Dispatch<SetStateAction<GameState>>;
  setRoguelike: Dispatch<SetStateAction<RoguelikeRun | null>>;
};

export function useOpponentTurns(options: OpponentTurnOptions) {
  const { active, game, pauseOpen, playSfx, random = Math.random, roguelike, screen, setGame, setRoguelike } = options;

  useEffect(() => {
    if (
      screen !== "game" ||
      !active ||
      pauseOpen ||
      !roguelike ||
      roguelike.status !== "playing" ||
      game.turn !== 2 ||
      game.phase !== "playing"
    ) {
      return;
    }

    const timeout = window.setTimeout(() => {
      if (roguelike.enemyMovesRemaining <= 0) {
        setGame((current) => endTurn(current));
        return;
      }
      const stage = getRoguelikeStage(roguelike.stageIndex);
      const target = roguelike.enemyMovesRemaining > stage.randomFigures
        ? chooseBotTarget(game)
        : chooseRandomTarget(game, random);
      if (target === null) {
        setRoguelike((current) => current ? { ...current, enemyMovesRemaining: 0 } : null);
        setGame((current) => endTurn(current));
        return;
      }
      setGame((current) => placeFigure(current, target));
      setRoguelike((current) => current ? {
        ...current,
        enemyMovesRemaining: current.enemyMovesRemaining - 1,
        enemyFiguresPlaced: current.enemyFiguresPlaced + 1,
      } : null);
      playSfx("placeScale", 0.48);
    }, 520);
    return () => window.clearTimeout(timeout);
  }, [active, game, pauseOpen, playSfx, random, roguelike, screen, setGame, setRoguelike]);
}
