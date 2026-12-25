import type { PlayerProgressSnapshot } from "./player-progress.ts";
import {
  holdProgressReview, readProgressOperations, removeProgressOperation, reviewOwner, supersededBy, type ProgressOperation,
} from "./progress-operation-queue.ts";
import { canKeepCloud, canReconcile, isResolution, type ReconciledAction, type Reconciliation, type Resolution } from "./progress-reconciliation.ts";
import { ProgressRequestError } from "./progress-request-error.ts";
import { isBattleCard } from "./duel/catalog.ts";
import type { Trick } from "./duel/cards.ts";

type SyncStorage = Pick<Storage, "getItem" | "removeItem" | "setItem">;
type Reply = { progress: PlayerProgressSnapshot; operationId?: string; resolution?: Resolution };
type SendProgressOperation = (operation: ProgressOperation, reconcile?: Reconciliation) => Promise<Reply>;
export type ProgressConflict = { id: string; owner: string; action: ReconciledAction; reason: string; card?: Trick; cloudCard?: Trick };

export class QueueConflict extends ProgressRequestError {
  readonly conflict: ProgressConflict;

  constructor(error: ProgressRequestError, conflict: ProgressConflict) {
    super(error.message, error.status, error.retryAfterMs);
    this.conflict = conflict;
  }
}

function mismatch(): never {
  throw new ProgressRequestError("account-progress-conflict", 409);
}

function checkOwner(storage: SyncStorage, owner: string, isCurrent: () => boolean) {
  if (!isCurrent()) throw new ProgressRequestError("session-changed", 401);
  const stored = storage.getItem("tttp-cloud-account");
  if (stored && stored !== owner) mismatch();
}

function policy(operation: ProgressOperation, owner: string, approved?: ProgressConflict): Reconciliation | undefined {
  const { id } = operation;
  const input = operation.type === "progression" ? operation.input : undefined;
  const action = input ? input.type : operation.type;
  if (input?.accountId !== undefined && input.accountId !== owner) mismatch();
  if (approved && (owner !== approved.owner || id !== approved.id || action !== approved.action ||
      !canKeepCloud(approved.action, approved.reason))) mismatch();
  if (canReconcile(action)) return { v: 1, id, owner, ...(approved && { keep: approved.reason }) };
}

function rejection(operation: ProgressOperation, progress: PlayerProgressSnapshot, error: unknown) {
  const input = operation.type === "progression" ? operation.input : undefined;
  const action = input ? input.type : operation.type;
  if (!(error instanceof ProgressRequestError) || !canReconcile(action) ||
      error.status !== (action === "purchase" ? 409 : 400) || !canKeepCloud(action, error.message)) return error;
  const card = action === "take-path" && isBattleCard(input?.card) ? input.card : undefined;
  const level = Array.isArray(input?.levels) ? input.levels[0] : undefined;
  const cloudCard = card && typeof input?.collectionId === "string" ?
    progress.passes[input.collectionId]?.path?.earned.find(item => item.level === level)?.card : undefined;
  return new QueueConflict(error, { id: operation.id, owner: progress.accountId, action, reason: error.message, card, cloudCard });
}

export async function flushProgressOperations(
  storage: SyncStorage,
  initial: PlayerProgressSnapshot,
  send: SendProgressOperation,
  isCurrent: () => boolean = () => true,
  approved?: ProgressConflict,
  onProjection?: (progress: PlayerProgressSnapshot, blocked: boolean) => void,
): Promise<PlayerProgressSnapshot> {
  const owner = initial.accountId;
  const review = reviewOwner(storage);
  if (review && review !== owner) mismatch();
  let progress = initial;
  while (true) {
    checkOwner(storage, owner, isCurrent);
    const operation = readProgressOperations(storage)[0];
    if (!operation) {
      if (approved) mismatch();
      return progress;
    }
    let response: Reply;
    try {
      response = await send(operation, policy(operation, owner, approved));
    } catch (error) {
      checkOwner(storage, owner, isCurrent);
      const current = readProgressOperations(storage);
      if (current[0]?.id !== operation.id) {
        if (!approved && current.some(next => supersededBy(operation, next)) && error instanceof ProgressRequestError &&
            error.status === 400 && !error.retryAfterMs && ["invalid-deck-library", "invalid-profile"].includes(error.message)) continue;
        throw error;
      }
      const problem = rejection(operation, progress, error);
      if (problem instanceof QueueConflict) holdProgressReview(storage, operation.id, owner);
      throw problem;
    }
    checkOwner(storage, owner, isCurrent);
    if (response.progress.accountId !== initial.accountId) throw new ProgressRequestError("account-progress-conflict", 409);
    if (response.resolution !== undefined && (!isResolution(response.resolution) ||
        response.resolution.action !== (operation.type === "progression" ? operation.input.type : operation.type))) mismatch();
    if ((approved || response.resolution || response.operationId !== undefined) && response.operationId !== operation.id) mismatch();
    if (approved && readProgressOperations(storage)[0]?.id !== operation.id) mismatch();
    progress = response.progress;
    const projection = removeProgressOperation(storage, operation.id, progress, Boolean(response.resolution || approved));
    if (projection) onProjection?.(projection.progress, projection.blocked);
    approved = undefined;
  }
}
