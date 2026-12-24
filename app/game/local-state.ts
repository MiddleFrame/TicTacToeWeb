import type { PlayerProgressSnapshot } from "./player-progress.ts";
import type { ProgressOperation } from "./progress-operation-queue.ts";

export const LOCAL_STATE_KEY = "tttp-local-state-v3";
export const LEGACY_QUEUE_KEY = "tttp-progress-operations-v1";
export const LEGACY_SNAPSHOT_KEY = "tttp-local-progress-v2";

export type LegacySource = { owner: string; ids: string[]; acknowledged: number; batchId?: string };

type LocalState = {
  cloud?: { version: 1; previous?: LegacySource; restoreOwner?: string; selecting?: true };
  version: 3;
  snapshot: Partial<PlayerProgressSnapshot> | null;
  operations: ProgressOperation[];
};

function legacySnapshot(serialized: string | null): LocalState["snapshot"] {
  try {
    const value = JSON.parse(serialized ?? "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function readLocalState(storage: Pick<Storage, "getItem">): LocalState {
  const serialized = storage.getItem(LOCAL_STATE_KEY);
  if (serialized !== null) {
    const state = JSON.parse(serialized);
    if (state?.version !== 3 || !Array.isArray(state.operations) ||
      !(state.snapshot === null || (state.snapshot && typeof state.snapshot === "object"))) {
      throw new Error("invalid-local-state");
    }
    const previous = state.cloud?.previous;
    if (state.cloud !== undefined && (state.cloud?.version !== 1 ||
        state.cloud.selecting !== undefined && (state.cloud.selecting !== true || previous || state.operations.length > 0) ||
        state.cloud.restoreOwner !== undefined && typeof state.cloud.restoreOwner !== "string" ||
        previous !== undefined && (!previous || typeof previous.owner !== "string" || !previous.owner ||
          !Array.isArray(previous.ids) || !previous.ids.every((id: unknown, i: number) =>
            typeof id === "string" && state.operations[i]?.id === id) ||
          !Number.isInteger(previous.acknowledged) || previous.acknowledged < 0 || previous.acknowledged > previous.ids.length ||
          (previous.ids.length ? typeof previous.batchId !== "string" || !previous.batchId : previous.batchId !== undefined)))) {
      throw new Error("invalid-cloud-state");
    }
    return state;
  }
  const snapshot = legacySnapshot(storage.getItem(LEGACY_SNAPSHOT_KEY));
  const operations = JSON.parse(storage.getItem(LEGACY_QUEUE_KEY) ?? "[]");
  if (!Array.isArray(operations)) throw new Error("invalid-local-queue");
  return { version: 3, snapshot, operations };
}

export function writeLocalState(storage: Pick<Storage, "setItem">, state: LocalState): void {
  storage.setItem(LOCAL_STATE_KEY, JSON.stringify(state));
}
