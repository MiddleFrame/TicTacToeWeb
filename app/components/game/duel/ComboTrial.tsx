import { useEffect } from "react";
import type { Build } from "../../../game/duel/builds";
import type { Deck, Trick } from "../../../game/duel/cards";
import { startCombo } from "../../../game/duel/combos";
import type { Combo } from "../../../game/duel/puzzles";
import { Play } from "./play";
import { DuelPresentation, useDuelUI } from "./presentation";
import "./style.css";
import "./ink.css";
import "./mobile.css";
import "./deck-editor.css";
import "./screen.css";

export type Trial = { combo: Combo; deck: Deck; build?: Build; focus?: Trick };

export function ComboTrial({ trial, en, close }: { trial: Trial; en: boolean; close: () => void }) {
  const { active, playSfx } = useDuelUI();
  const { combo, deck, build } = trial;
  useEffect(() => {
    function back(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [close]);
  return <div className="combo-trial" role="dialog" aria-modal="true" aria-label={en ? "Try a combo" : "Проба связки"}>
    <DuelPresentation.Provider value={{ en, active, playSfx, trialCard: trial.focus }}>
      <Play example={combo} start={() => startCombo(combo, deck, build)} visible paused={false} strategy="combo"
        open={close} swapMode={close} advance={close} previewLooks={[]} />
    </DuelPresentation.Provider>
  </div>;
}
