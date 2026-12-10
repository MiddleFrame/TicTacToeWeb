import { enqueueProgressOperation, type ProgressOperation } from "./progress-operation-queue.ts";
import type { PlayerProgressSnapshot } from "./player-progress.ts";

export function commitLocalProgressOperation(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  operation: ProgressOperation,
  progress: PlayerProgressSnapshot,
): void {
  enqueueProgressOperation(storage, operation, progress);
}
