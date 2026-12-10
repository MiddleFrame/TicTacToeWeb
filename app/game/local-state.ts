import type { PlayerProgressSnapshot } from "./player-progress.ts";
import type { ProgressOperation } from "./progress-operation-queue.ts";

export const LOCAL_STATE_KEY = "tttp-local-state-v3";
export const LEGACY_QUEUE_KEY = "tttp-progress-operations-v1";
export const LEGACY_SNAPSHOT_KEY = "tttp-local-progress-v2";

type LocalState = {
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
