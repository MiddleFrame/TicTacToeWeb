import { createContext, useContext } from "react";
import type { PlaySound } from "../hooks/useGameAudio";
import { duelText } from "./text";

type Presentation = {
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
