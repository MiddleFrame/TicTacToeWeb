import { readLocalState, writeLocalState, type LegacySource } from "./local-state.ts";
import { readProgressOperations, type ProgressOperation } from "./progress-operation-queue.ts";
import { ProgressRequestError } from "./progress-request-error.ts";
import type { PlayerProgressSnapshot } from "./player-progress.ts";

type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Receipt = {
  progress: PlayerProgressSnapshot;
  sessionToken?: string;
  email?: string | null;
  batchId?: string;
  restore?: boolean;
};
type TransferPorts = {
  storage: StoragePort;
  current: () => boolean;
  check: (accountId: string) => Promise<{ accountId: string }>;
  replay: (operation: ProgressOperation) => Promise<Receipt>;
  transfer: (accountId: string) => Promise<Receipt>;
  replace: (token: string) => Promise<void>;
};

function conflict(): never {
  throw new ProgressRequestError("profile-confirmation-required", 409);
}

export function prepareTransfer(storage: StoragePort): LegacySource | undefined {
  const state = readLocalState(storage);
  if (state.cloud) return state.cloud.previous;
  const cached = storage.getItem("tttp-cloud-account");
  const saved = state.snapshot?.accountId;
  if (saved && saved !== "local" && cached && cached !== saved) conflict();
  const owner = cached ?? saved;
  const ids = readProgressOperations(storage).map(item => item.id);
  const previous = owner && owner !== "local"
    ? { owner, ids, acknowledged: 0, batchId: ids.length ? crypto.randomUUID() : undefined }
    : undefined;
  writeLocalState(storage, { ...state, cloud: { version: 1, previous } });
  return previous;
}

export function restoreOwner(storage: StoragePort): string | undefined {
  const { cloud } = readLocalState(storage);
  return cloud?.previous?.owner ?? cloud?.restoreOwner;
}

export function reserveGoogleSelection(storage: StoragePort) {
  const state = readLocalState(storage);
  if (!state.cloud || state.cloud.previous || state.cloud.restoreOwner || state.operations.length) conflict();
  writeLocalState(storage, { ...state, cloud: { ...state.cloud, selecting: true } });
}

export function finishGoogleRestore(storage: StoragePort, owner: string) {
  const state = readLocalState(storage);
  if (state.cloud?.restoreOwner === owner) writeLocalState(storage, { ...state, cloud: { version: 1 } });
}

export function commitTransfer(storage: StoragePort, receipt: Receipt) {
  const state = readLocalState(storage);
  const previous = state.cloud?.previous;
  if (!previous || previous.owner !== receipt.progress.accountId || previous.batchId !== receipt.batchId ||
      previous.ids.length !== previous.acknowledged) conflict();
  writeLocalState(storage, {
    ...state,
    operations: state.operations.slice(previous.ids.length),
    cloud: { version: 1, restoreOwner: receipt.restore ? previous.owner : undefined },
  });
}

async function replay(operation: ProgressOperation, ports: TransferPorts) {
  try {
    return await ports.replay(operation);
  } catch (error) {
    if (error instanceof ProgressRequestError && error.message !== "session-changed" &&
        (error.status === 401 || error.status === 403)) conflict();
    throw error;
  }
}

export async function transferProfile(previous: LegacySource, ports: TransferPorts) {
  const { owner, ids, batchId } = previous;
  let acknowledged = previous.acknowledged;
  const check = () => {
    if (!ports.current()) conflict();
    const state = readLocalState(ports.storage);
    const pending = state.cloud?.previous;
    if (pending?.owner !== owner || pending.batchId !== batchId || pending.acknowledged !== acknowledged) conflict();
    return state;
  };
  check();
  if (acknowledged < ids.length) {
    const source = await ports.check(owner);
    check();
    if (source.accountId !== owner) conflict();
    while (acknowledged < ids.length) {
      const operation = readProgressOperations(ports.storage)[acknowledged];
      if (operation?.id !== ids[acknowledged]) conflict();
      const result = await replay(operation, ports);
      const state = check();
      if (result.progress?.accountId !== owner) conflict();
      acknowledged++;
      writeLocalState(ports.storage, { ...state, cloud: { version: 1, previous: { ...previous, acknowledged } } });
    }
  }
  const result = await ports.transfer(owner);
  check();
  if (result.progress?.accountId !== owner || result.progress.battle?.version !== 1 || result.batchId !== batchId) conflict();
  if (result.sessionToken) await ports.replace(result.sessionToken);
  check();
  commitTransfer(ports.storage, result);
  return result;
}
