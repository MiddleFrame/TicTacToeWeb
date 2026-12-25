import type { Player } from "../../game/engine";

export type { GameMode } from "../../game/game-mode";

export type PlusMode = Exclude<import("../../game/game-mode").GameMode, "roguelike">;

export type GameScreen =
  | "menu"
  | "lineup"
  | "league"
  | "guide"
  | "collection"
  | "settings"
  | "store"
  | "passes"
  | "game";

export type DragState = {
  cardId: string;
  phase: "holding" | "returning" | "settled";
  showMechanics: boolean;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  homeRotation: number;
  pointerOffsetX: number;
  pointerOffsetY: number;
  hoverIndex: number | null;
  overField: boolean;
};

export type DamageFlight = {
  id: string;
  index: number;
  player: Player;
  dx: number;
  dy: number;
  fadeDx: number;
  fadeDy: number;
  delay: number;
};
