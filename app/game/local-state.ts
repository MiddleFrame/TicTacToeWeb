import type { PlayerProgressSnapshot } from "./player-progress.ts";
import type { ProgressOperation } from "./progress-operation-queue.ts";
import { playerBattle } from "./duel/catalog.ts";
import { normalizePasses, roundExperience } from "./element-progression.ts";
import { migrateLegacyXp } from "./progression-curve.ts";
import { roundCards } from "./round-progression.ts";

export const LOCAL_STATE_KEY = "tttp-local-state-v3";
export const LEGACY_QUEUE_KEY = "tttp-progress-operations-v1";
export const LEGACY_SNAPSHOT_KEY = "tttp-local-progress-v2";

export type LegacySource = { owner: string; ids: string[]; acknowledged: number; batchId?: string };

type LocalState = {
  cloud?: { version: 1; previous?: LegacySource; restoreOwner?: string; selecting?: true };
  review?: { v: 1; owner: string };
  version: 3;
  snapshot: (Partial<PlayerProgressSnapshot> & { pathQueueVersion?: 1 }) | null;
  operations: ProgressOperation[];
};

function migrateQueue(state: LocalState): LocalState {
  const { snapshot, operations } = state;
  if (!snapshot?.passes || snapshot.pathQueueVersion === 1) return state;
  if (snapshot.pathQueueVersion !== undefined) throw new Error("invalid-path-queue");
  const rounds = operations.flatMap(item => item?.type === "progression" && item.input?.type === "record-round" &&
    item.input.proof === undefined ? [item.input] : []);
  const cloud = !!snapshot.accountId && snapshot.accountId !== "local";
  if (!rounds.length && !cloud) return state;
  const passes = normalizePasses(snapshot.passes);
  const owned = snapshot.unlockedKinds ?? [];
  const battle = playerBattle({ unlockedKinds: owned, battle: snapshot.battle });
  const legacy: Record<string, number> = {};
  const waiting: Record<string, number> = {};
  for (const input of rounds) {
    const { cards, outcome } = roundCards(input, owned, battle);
    const pending = input.progressionVersion === 2 ? waiting : legacy;
    for (const [id, xp] of Object.entries(roundExperience(cards, outcome))) pending[id] = (pending[id] ?? 0) + xp;
  }
  for (const [id, pass] of Object.entries(passes)) {
    if (cloud && pass.xp) pass.pendingPath = true;
    const raw = pass.legacyXp ?? 0;
    const old = migrateLegacyXp(raw, id) - migrateLegacyXp(raw - (legacy[id] ?? 0), id);
    const practice = Math.min(pass.xp, old + (waiting[id] ?? 0));
    if (practice) pass.practiceXp = Math.max(pass.practiceXp ?? 0, practice);
  }
  return { ...state, snapshot: { ...snapshot, pathQueueVersion: 1, passes } };
}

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
    if (state.review !== undefined && (state.review?.v !== 1 || typeof state.review.owner !== "string" ||
        !state.review.owner || state.operations.length === 0 || previous || state.cloud?.selecting)) {
      throw new Error("invalid-pending-review");
    }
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
    return migrateQueue(state);
  }
  const snapshot = legacySnapshot(storage.getItem(LEGACY_SNAPSHOT_KEY));
  const operations = JSON.parse(storage.getItem(LEGACY_QUEUE_KEY) ?? "[]");
  if (!Array.isArray(operations)) throw new Error("invalid-local-queue");
  return migrateQueue({ version: 3, snapshot, operations });
}

export function writeLocalState(storage: Pick<Storage, "setItem">, state: LocalState): void {
  storage.setItem(LOCAL_STATE_KEY, JSON.stringify(state));
}
