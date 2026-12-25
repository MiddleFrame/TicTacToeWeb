import { readLocalState, writeLocalState } from "./local-state.ts";
import type { CardKind } from "./cards.ts";
import { isOperationId, type PlayerProgressSnapshot } from "./player-progress.ts";
import { applyLocalProgressionAction, purchaseLocalCardPack, rewardLocalCoins, updateLocalProfile } from "./local-player-progress.ts";
import { CARD_PRICE } from "./card-purchase.ts";
import { progressionVersion } from "./progression-curve.ts";

export type ProgressOperation =
  | { id: string; type: "purchase"; count: number; collectionId: string; progressionVersion?: number }
  | { id: string; type: "reward-ad" }
  | { id: string; type: "progression"; input: Record<string, unknown> }
  | { id: string; type: "profile"; input: { nickname?: string; selectedKinds?: CardKind[] } };

type QueueStorage = Pick<Storage, "getItem" | "removeItem" | "setItem">;

export function accountSelectionPending(storage: Pick<Storage, "getItem">): boolean {
  return readLocalState(storage).cloud?.selecting === true;
}

export function reviewOwner(storage: Pick<Storage, "getItem">) {
  return readLocalState(storage).review?.owner;
}

export function holdProgressReview(storage: QueueStorage, id: string, owner: string) {
  const state = readLocalState(storage);
  if (state.operations[0]?.id !== id || state.review?.owner === owner) return;
  writeLocalState(storage, { ...state, review: { v: 1, owner } });
}

export function readProgressOperations(storage: Pick<Storage, "getItem">): ProgressOperation[] {
  const { operations } = readLocalState(storage);
  if (!operations.every(isProgressOperation)) throw new Error("invalid-local-queue");
  return operations;
}

export function enqueueProgressOperation(storage: QueueStorage, operation: ProgressOperation, progress?: PlayerProgressSnapshot): void {
  const state = readLocalState(storage);
  if (state.cloud?.selecting) throw new Error("account-transition-pending");
  if (!state.operations.every(isProgressOperation) || !isProgressOperation(operation)) throw new Error("invalid-local-queue");
  if (state.operations.some((item) => item.id === operation.id)) return;
  const reserved = state.cloud?.previous?.ids.length ?? 0;
  const operations = state.operations.filter((item, index) => index < reserved || !supersededBy(item, operation));
  const snapshot = progress ? { ...progress, pathQueueVersion: 1 as const } : state.snapshot;
  writeLocalState(storage, { ...state, snapshot, operations: [...operations, operation] });
}

function isProgressOperation(item: unknown): item is ProgressOperation {
  if (!item || typeof item !== "object") return false;
  const value = item as Record<string, unknown>;
  if (!isOperationId(value.id)) return false;
  if (value.type === "purchase") return typeof value.collectionId === "string" && [1, 5].includes(Number(value.count));
  if (value.type === "reward-ad") return true;
  if (value.type === "profile") return Boolean(value.input && typeof value.input === "object");
  return value.type === "progression" && Boolean(value.input && typeof value.input === "object");
}

export function supersededBy(current: ProgressOperation, next: ProgressOperation): boolean {
  if (current.type === "profile" && next.type === "profile") {
    return Object.keys(current.input).every(key => Object.hasOwn(next.input, key));
  }
  if (current.type !== "progression" || next.type !== "progression") return false;
  return current.input.type === "save-decks" && next.input.type === "save-decks";
}

function projectPending(progress: PlayerProgressSnapshot, operations: ProgressOperation[]) {
  for (const operation of operations) {
    try {
      switch (operation.type) {
        case "profile":
          if (operation.input.selectedKinds) return { progress, blocked: true };
          if (operation.input.nickname !== undefined) progress = updateLocalProfile(progress, operation.input.nickname);
          break;
        case "reward-ad":
          progress = rewardLocalCoins(progress, CARD_PRICE);
          break;
        case "purchase":
          progress = purchaseLocalCardPack(progress, operation.id, operation.count, operation.collectionId,
            progressionVersion(operation.progressionVersion)).progress;
          break;
        case "progression":
          if (operation.input.accountId !== undefined && operation.input.accountId !== progress.accountId) return { progress, blocked: true };
          progress = applyLocalProgressionAction(progress, operation.input).progress;
          break;
      }
    } catch {
      return { progress, blocked: true };
    }
  }
  return { progress, blocked: false };
}

export function removeProgressOperation(storage: QueueStorage, id: string, progress: PlayerProgressSnapshot, reconciled: boolean) {
  const state = readLocalState(storage);
  if (state.operations[0]?.id !== id) return;
  const operations = state.operations.slice(1);
  const project = state.review || reconciled;
  const pending = project ? projectPending(progress, operations) : undefined;
  const snapshot = operations.length && !pending ? state.snapshot : { ...(pending?.progress ?? progress), pathQueueVersion: 1 as const };
  const review = pending?.blocked ? { v: 1 as const, owner: progress.accountId } : undefined;
  writeLocalState(storage, { ...state, operations, snapshot, review });
  return pending;
}

export function migrateLegacyProgressOperations(storage: QueueStorage, progress: PlayerProgressSnapshot): void {
  const legacyRewards = parseArray(storage.getItem("tttp-pending-rewards"));
  const legacyRounds = parseArray(storage.getItem("tttp-pending-rounds"));
  for (const id of legacyRewards.filter((item): item is string => typeof item === "string")) {
    enqueueProgressOperation(storage, { id, type: "reward-ad" });
  }
  for (const round of legacyRounds) {
    if (!round || typeof round !== "object") continue;
    const value = round as Record<string, unknown>;
    if (typeof value.operationId !== "string") continue;
    enqueueProgressOperation(storage, {
      id: value.operationId,
      type: "progression",
      input: { type: "record-round", kinds: value.kinds, outcome: value.outcome, mode: value.mode, ...(progress.accountId === "local" ? {} : { accountId: progress.accountId }) },
    });
  }
  const nickname = storage.getItem("tttp-pending-name");
  const selectedKinds = parseArray(storage.getItem("tttp-pending-deck")).filter((item): item is CardKind => typeof item === "string") as CardKind[];
  if (nickname || selectedKinds.length >= 5) {
    enqueueProgressOperation(storage, {
      id: crypto.randomUUID(),
      type: "profile",
      input: { ...(nickname ? { nickname } : {}), ...(selectedKinds.length >= 5 ? { selectedKinds } : {}) },
    });
  }
  for (const key of ["tttp-pending-rewards", "tttp-pending-rounds", "tttp-pending-name", "tttp-pending-deck"]) storage.removeItem(key);
}

function parseArray(value: string | null): unknown[] {
  try {
    const parsed = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
