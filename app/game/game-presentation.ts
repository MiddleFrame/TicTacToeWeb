import { canTargetCardAtCell, type GameState, type Player } from "./engine.ts";
import type { GameMode } from "./game-mode.ts";

type StatusKey =
  | "circles"
  | "crosses"
  | "roundDraw"
  | "roundDefeat"
  | "roundVictory"
  | "wonRound";

export type ResultTone = "victory" | "defeat" | "draw";

export function getGamePlayers(
  mode: GameMode,
  turn: Player,
  networkSide: Player | null,
) {
  const displayedPlayer: Player = mode === "local"
    ? turn
    : mode === "online"
      ? (networkSide ?? 1)
      : 1;
  const topPlayer: Player = displayedPlayer === 1 ? 2 : 1;
  return { bottomPlayer: displayedPlayer, displayedPlayer, topPlayer };
}

export function remainingHealth(
  game: GameState,
  player: Player,
  previewDamage: Record<Player, number>,
): number {
  const opponent: Player = player === 1 ? 2 : 1;
  return Math.max(0, game.scoreToWin - game.scores[opponent] - previewDamage[player]);
}

export function canTargetCard(
  game: GameState,
  cardId: string,
  index: number,
  enabled: boolean,
): boolean {
  return enabled && canTargetCardAtCell(game, cardId, index);
}

export function getRoundResult(
  game: GameState,
  viewer: Player | null,
  translate: (key: StatusKey) => string,
): { headline: string; tone: ResultTone; winner: Player | null } {
  const winner = game.roundWinner;
  if (winner === null) {
    return { headline: translate("roundDraw"), tone: "draw", winner };
  }
  if (viewer === null) {
    const side = winner === 1 ? translate("crosses") : translate("circles");
    return {
      headline: `${translate("wonRound")} ${side.toLowerCase()}`,
      tone: "victory",
      winner,
    };
  }
  return {
    headline: translate(winner === viewer ? "roundVictory" : "roundDefeat"),
    tone: winner === viewer ? "victory" : "defeat",
    winner,
  };
}
