import { createContext, useContext, type ReactNode } from "react";
import type { PlaySound } from "../hooks/useGameAudio";
import type { PeerLink } from "../hooks/usePhotonGame";
import type { Loadout } from "../../../game/duel/catalog";
import type { ElementPasses } from "../../../game/element-progression";
import type { RoundAccount, RoundProgressResult } from "../hooks/useRoundProgression";
import { duelText } from "./text";

export type MatchSession = RoundAccount & {
  passes?: ElementPasses;
  opponent: Loadout;
  peer?: PeerLink;
  experience: (result: RoundProgressResult, draw: boolean, automatic: boolean) => ReactNode;
};

type Presentation = {
  session?: MatchSession;
  league?: ElementPasses;
  active: boolean;
  en: boolean;
  playSfx?: PlaySound;
  onMenu?: () => void;
};

export const DuelPresentation = createContext<Presentation>({ active: true, en: false });

export function useDuelUI() {
  const ui = useContext(DuelPresentation);
  return { ...ui, ...duelText(ui.en) };
}
