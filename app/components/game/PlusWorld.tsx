import { useState } from "react";
import { isPhotonConfigured, PHOTON_GAME_CONFIG } from "../../game/photon-config";
import type { Trick } from "../../game/duel/cards";
import { GameNavigation } from "./GameNavigation";
import { useGameSession } from "./GameSessionProvider";
import { useScenePattern } from "./hooks/useScenePattern";
import type { GameScreen, PlusMode } from "./types";
import type { WorldSceneProps } from "./WorldControls";

export function PlusWorld({ worldControls }: WorldSceneProps) {
  const { active, audio, collection } = useGameSession();
  const [screen, navigate] = useState<GameScreen>("menu");
  const [mode, setMode] = useState<PlusMode>("bot");
  const [focus, setFocus] = useState<Trick | null>(null);
  useScenePattern(screen);
  function start(next: PlusMode) {
    audio.playSfx("click", .38);
    setFocus(null);
    setMode(next);
    navigate("game");
  }
  return <GameNavigation key={collection.owner} active={active} mode={mode} screen={screen}
    focus={focus} onFocus={setFocus} worldControls={worldControls} audio={audio} collection={collection}
    onMenu={() => navigate("menu")} onNavigate={navigate} onStart={start}
    photonAvailable={isPhotonConfigured(PHOTON_GAME_CONFIG)} />;
}
