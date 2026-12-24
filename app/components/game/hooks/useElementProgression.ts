import type { PlusMode } from "../types";
import { useCallback, useRef, useState } from "react";
import { initialPasses, PROGRESSION_VERSION, type RewardTrack, type XpAward, type RoundOutcome } from "../../../game/element-progression";
import { initialDeckLibrary, type DeckLibrary } from "../../../game/saved-decks";
import type { PlayerProgressSnapshot } from "../../../game/player-progress";
import { battleCollection, playerBattle, type BuildChange, type Loadout } from "../../../game/duel/catalog";
import { applyLocalProgressionAction } from "../../../game/local-player-progress";
import type { ProgressOperation } from "../../../game/progress-operation-queue";

export function useElementProgression(
  commitProgress: (operation: ProgressOperation, progress: PlayerProgressSnapshot) => void,
  readProgress: () => PlayerProgressSnapshot,
  assertMutable: () => void,
) {
  const [passes, setPasses] = useState(initialPasses);
  const [battle, setBattle] = useState(() => battleCollection([]));
  const [deckLibrary, setDeckLibrary] = useState(initialDeckLibrary);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const roundQueue = useRef(Promise.resolve());
  const sync = useCallback((progress: PlayerProgressSnapshot) => {
    setBattle(playerBattle(progress));
    setPasses(progress.passes);
    setDeckLibrary(progress.deckLibrary);
  }, []);

  const commit = useCallback((input: Record<string, unknown>) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      assertMutable();
      const versionedInput = { ...input, progressionVersion: PROGRESSION_VERSION };
      const operation = { id: crypto.randomUUID(), type: "progression" as const, input: versionedInput };
      const result = applyLocalProgressionAction(readProgress(), versionedInput);
      commitProgress(operation, result.progress);
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, [assertMutable, commitProgress, readProgress]);

  const recordRound = useCallback((operationId: string, loadout: Loadout, outcome: RoundOutcome, mode: PlusMode): Promise<XpAward[]> => {
    const accountId = readProgress().accountId;
    const run = roundQueue.current.then(async () => {
      assertMutable();
      if (readProgress().accountId !== accountId) throw new Error("round-account-changed");
      const input = { type: "record-round", ...(accountId === "local" ? {} : { accountId }), battleVersion: 1, loadout, outcome, mode, progressionVersion: PROGRESSION_VERSION };
      const result = applyLocalProgressionAction(readProgress(), input);
      commitProgress({ id: operationId, type: "progression", input }, result.progress);
      return result.awards;
    });
    roundQueue.current = run.then(() => undefined, () => undefined);
    return run;
  }, [assertMutable, commitProgress, readProgress]);

  const execute = async (input: Record<string, unknown>) => commit(input);
  return {
    passes, deckLibrary, battle, busy, error, sync, recordRound,
    saveBuild: (change: BuildChange | [BuildChange, BuildChange]) => commit({ type: "save-build", battleVersion: 1, change }),
    saveLibrary: (library: DeckLibrary) => execute({ type: "save-decks", library }),
    claim: (collectionId: string, level: number, track: RewardTrack) => execute({ type: "claim", collectionId, level, track }),
    claimAll: (collectionId: string) => execute({ type: "claim-all", collectionId }),
    activatePremium: (collectionId: string) => execute({ type: "activate-test-premium", collectionId }),
  };
}
