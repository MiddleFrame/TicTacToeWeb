import { useState } from "react";
import type { Options } from "../../game/duel/presets";
import { GameRuntime } from "../GameRuntime";
import { GameNavigation } from "./GameNavigation";
import { RoundExperience } from "./RoundExperience";
import { useGameSession } from "./GameSessionProvider";
import type { WorldSceneProps } from "./WorldControls";

export function PlusWorld({ worldControls }: WorldSceneProps) {
  const { active, audio, collection } = useGameSession();
  const [options, onChange] = useState<Options>();
  return <GameRuntime roguelite={false} active={active} audio={audio} selectedKinds={collection.selectedKinds}
    recordRound={collection.progression.recordRound}
    renderExperience={(result, forfeit, draw) => <RoundExperience result={result} progression={collection.progression} forfeit={forfeit} draw={draw} />}
    renderNavigation={(navigation) => <GameNavigation {...navigation} duel={{ active, options, onChange }} audio={audio} collection={collection} worldControls={worldControls} />}
  />;
}
