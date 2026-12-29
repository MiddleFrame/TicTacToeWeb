import { createContext, useContext, type ReactNode } from "react";
import type { PlaySound } from "../hooks/useGameAudio";
import type { PeerLink } from "../hooks/usePhotonGame";
import type { Loadout } from "../../../game/duel/catalog";
import type { Table, Trick } from "../../../game/duel/cards";
import type { exercises } from "../../../game/duel/puzzles";
import type { ElementPasses } from "../../../game/element-progression";
import type { RoundAccount, RoundProgressResult } from "../hooks/useRoundProgression";
import { duelText } from "./text";

export type ResultStage = "show" | "fly" | "land" | "actions";

export type MatchSession = RoundAccount & {
  passes?: ElementPasses;
  tips?: { enabled: boolean; toggle: () => void };
  opponent: Loadout;
  peer?: PeerLink;
  experience: (result: RoundProgressResult, draw: boolean, automatic: boolean, final: boolean, stage: ResultStage) => ReactNode;
};

type Presentation = {
  exercises?: typeof exercises;
  trialCard?: Trick;
  session?: MatchSession;
  league?: ElementPasses;
  active: boolean;
  en: boolean;
  playSfx?: PlaySound;
  onMenu?: () => void;
};

export const DuelPresentation = createContext<Presentation>({ active: true, en: false });

export function useDuelUI(rules?: Table["rules"]) {
  const ui = useContext(DuelPresentation);
  return { ...ui, ...duelText(ui.en, ui.exercises, rules) };
}
