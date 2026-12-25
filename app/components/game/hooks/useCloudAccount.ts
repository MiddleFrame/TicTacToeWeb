import { useCallback, useEffect, useRef, useState } from "react";
import { connectGoogleAccount, getGoogleAccountState, initializePlayerProgress, sendCloudProgressOperation } from "../../../game/player-progress-client";
import { accountSelectionPending, readProgressOperations, reviewOwner } from "../../../game/progress-operation-queue";
import { flushProgressOperations, QueueConflict, type ProgressConflict } from "../../../game/progress-sync";
import { classifyProgressError, ProgressRequestError, progressRetryDelay, type ProgressSyncState } from "../../../game/progress-request-error";
import type { PlayerProgressSnapshot } from "../../../game/player-progress";
import type { createAccountOperationGate } from "../../../game/account-operation-gate";

type Gate = ReturnType<typeof createAccountOperationGate>;

export function useCloudAccount(applyProgress: (progress: PlayerProgressSnapshot) => void, gate: Gate,
  displayProgress: (progress: PlayerProgressSnapshot) => void = applyProgress) {
  const [syncState, setSyncState] = useState<ProgressSyncState>("restoring");
  const stateRef = useRef<ProgressSyncState>("restoring");
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const retries = useRef(0);
  const retryAfter = useRef(0);
  const lifecycle = useRef(0);
  const active = useRef(false);
  const syncLock = useRef<Promise<boolean> | null>(null);
  const accountRecoveryRequired = useRef(false);
  const vaultUnavailable = useRef(false);
  const googleRetryAfter = useRef(0);
  const [googlePaused, setGooglePaused] = useState(false);
  const reconciliationState = useRef<"conflict" | "auth-required" | null>(null);
  const pending = useRef<ProgressConflict | null>(null);
  const [conflict, setConflict] = useState<ProgressConflict | null>(null);
  const [google, setGoogle] = useState<Awaited<ReturnType<typeof getGoogleAccountState>>>({ available: false, email: null, linked: false });
  const [unconfirmed, setUnconfirmed] = useState(() => accountSelectionPending(window.localStorage) || Boolean(reviewOwner(window.localStorage)));
  const [googlePending, setGooglePending] = useState(false);
  const [googleError, setGoogleError] = useState(false);

  const updateState = useCallback((state: ProgressSyncState) => {
    stateRef.current = state;
    setSyncState(state);
  }, []);

  const runSync = useCallback((decision?: ProgressConflict): Promise<boolean> => {
    if (!active.current || Date.now() < retryAfter.current) return Promise.resolve(false);
    if (syncLock.current) return syncLock.current;
    const generation = lifecycle.current;
    const current = () => active.current && lifecycle.current === generation;
    const run = (async () => {
      pending.current = null;
      setConflict(null);
      if (stateRef.current === "ready" || stateRef.current === "restoring") updateState("syncing");
      try {
        let progress = await initializePlayerProgress();
        if (!current()) return false;
        const account = await getGoogleAccountState().catch(() => null);
        if (!current()) return false;
        const project = (snapshot: PlayerProgressSnapshot, blocked: boolean) => {
          if (!current()) return;
          displayProgress(snapshot);
          setUnconfirmed(blocked);
          if (!blocked) reconciliationState.current = null;
        };
        do {
          progress = await flushProgressOperations(window.localStorage, progress, sendCloudProgressOperation, current, decision, project);
          if (!current()) return false;
          decision = undefined;
        } while (readProgressOperations(window.localStorage).length > 0);
        applyProgress(progress);
        setUnconfirmed(false);
        updateState("ready");
        accountRecoveryRequired.current = false;
        vaultUnavailable.current = false;
        reconciliationState.current = null;
        retries.current = 0;
        retryAfter.current = 0;
        setRetryAt(null);
        if (current() && account) setGoogle(account);
        return current();
      } catch (error) {
        if (!current()) return false;
        const state = classifyProgressError(error);
        if (error instanceof QueueConflict) {
          accountRecoveryRequired.current = false;
          pending.current = error.conflict;
          setConflict(error.conflict);
        }
        if (state === "conflict" || state === "auth-required") reconciliationState.current = state;
        updateState(reconciliationState.current ?? state);
        const delay = progressRetryDelay(error, retries.current++);
        retryAfter.current = error instanceof ProgressRequestError && error.retryAfterMs ? Date.now() + error.retryAfterMs : 0;
        setRetryAt(delay === null ? null : Date.now() + delay);
        accountRecoveryRequired.current ||= state === "auth-required" ||
          error instanceof Error && ["account-progress-conflict", "profile-confirmation-required"].includes(error.message);
        vaultUnavailable.current = error instanceof Error && error.message === "native-session-unavailable";
        if (accountRecoveryRequired.current || vaultUnavailable.current) {
          const account = await getGoogleAccountState().catch(() => null);
          if (current() && account) setGoogle(account);
        }
        return false;
      } finally {
        if (current()) syncLock.current = null;
      }
    })();
    syncLock.current = run;
    return run;
  }, [applyProgress, displayProgress, updateState]);

  const synchronize = useCallback(() => runSync(), [runSync]);
  const keepCloud = useCallback(async (decision: ProgressConflict) => {
    if (!active.current || !decision || pending.current !== decision || syncLock.current || stateRef.current !== "conflict" ||
        accountRecoveryRequired.current || Date.now() < retryAfter.current) return false;
    let release;
    try { release = gate.beginTransition(); } catch { return false; }
    try { return await runSync(decision); } finally { release(); }
  }, [gate, runSync]);

  const refreshAfterWrite = useCallback(async () => {
    const generation = lifecycle.current;
    if (syncLock.current) await syncLock.current;
    if (!active.current || lifecycle.current !== generation || gate.transitioning ||
        accountRecoveryRequired.current || ["conflict", "auth-required"].includes(stateRef.current)) return false;
    return synchronize();
  }, [gate, synchronize]);

  const refreshRecovery = useCallback(async () => {
    if (gate.transitioning || syncLock.current || Date.now() < retryAfter.current) return;
    const generation = lifecycle.current;
    const account = await getGoogleAccountState().catch(() => null);
    if (active.current && generation === lifecycle.current && !gate.transitioning && accountRecoveryRequired.current && account) setGoogle(account);
  }, [gate]);

  const requestSync = useCallback(() => {
    if (gate.transitioning || accountRecoveryRequired.current || ["conflict", "auth-required", "rate-limited"].includes(stateRef.current)) return;
    void synchronize();
  }, [gate, synchronize]);

  useEffect(() => {
    active.current = true;
    const generation = lifecycle.current;
    const reconnect = () => {
      if (accountRecoveryRequired.current) void refreshRecovery();
      else if (stateRef.current !== "rate-limited") requestSync();
    };
    const foreground = () => { if (document.visibilityState === "visible") reconnect(); };
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", foreground);
    return () => {
      active.current = false;
      lifecycle.current = generation + 1;
      syncLock.current = null;
      pending.current = null;
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [refreshRecovery, requestSync]);

  useEffect(() => {
    if (retryAt === null) return;
    const retry = () => {
      const remaining = retryAt - Date.now();
      if (remaining > 0 || gate.transitioning) timer = window.setTimeout(retry, Math.min(2_147_483_647, Math.max(500, remaining)));
      else void synchronize();
    };
    let timer = window.setTimeout(retry, Math.min(2_147_483_647, Math.max(0, retryAt - Date.now())));
    return () => window.clearTimeout(timer);
  }, [gate, retryAt, synchronize]);

  useEffect(() => {
    if (!googlePaused) return;
    const resume = () => {
      const remaining = googleRetryAfter.current - Date.now();
      if (remaining > 0) timer = window.setTimeout(resume, Math.min(2_147_483_647, remaining));
      else setGooglePaused(false);
    };
    let timer: number;
    resume();
    return () => window.clearTimeout(timer);
  }, [googlePaused]);

  const assertMutable = useCallback(() => {
    gate.assertMutable();
    if (accountSelectionPending(window.localStorage)) throw new Error("account-transition-pending");
    if (reviewOwner(window.localStorage)) throw new Error("progress-reconciliation-required");
    if (["conflict", "auth-required", "rate-limited"].includes(stateRef.current)) throw new Error("progress-reconciliation-required");
  }, [gate]);

  const connectGoogle = useCallback(async () => {
    if (!google.available || Date.now() < Math.max(retryAfter.current, googleRetryAfter.current)) return;
    let release: (() => void) | undefined;
    try {
      release = gate.beginTransition();
      setGooglePending(true);
      setGoogleError(false);
      if (syncLock.current) await syncLock.current;
      if (!active.current || Date.now() < retryAfter.current) return;
      const ready = !accountRecoveryRequired.current && await synchronize();
      if (!active.current) return;
      const recovering = accountRecoveryRequired.current || vaultUnavailable.current;
      if (!recovering && (!ready || readProgressOperations(window.localStorage).length > 0)) throw new Error("progress-sync-pending");
      const generation = lifecycle.current;
      const connected = await connectGoogleAccount(recovering || Boolean(google.restore));
      if (!active.current || lifecycle.current !== generation) return;
      if ("resumeTransfer" in connected || recovering && readProgressOperations(window.localStorage).length) {
        accountRecoveryRequired.current = false;
        vaultUnavailable.current = false;
        reconciliationState.current = null;
        await synchronize();
        return;
      }
      applyProgress(connected.progress);
      setUnconfirmed(false);
      setGoogle({ available: true, email: connected.email, linked: connected.linked, restore: !connected.linked });
      updateState("ready");
      accountRecoveryRequired.current = false;
      reconciliationState.current = null;
    } catch (error) {
      if (active.current) {
        setGoogleError(true);
        if (error instanceof ProgressRequestError && error.retryAfterMs) {
          googleRetryAfter.current = Date.now() + error.retryAfterMs;
          setGooglePaused(true);
        }
        if (classifyProgressError(error) === "auth-required" ||
          error instanceof Error && error.message === "account-progress-conflict") {
          accountRecoveryRequired.current = true;
          const state = classifyProgressError(error) === "auth-required" ? "auth-required" : "conflict";
          reconciliationState.current = state;
          updateState(state);
          setRetryAt(null);
        }
        if (accountSelectionPending(window.localStorage)) {
          setUnconfirmed(true);
          void synchronize();
        }
      }
    } finally {
      if (release) {
        release();
        if (active.current) setGooglePending(false);
      }
    }
  }, [applyProgress, gate, google.available, google.restore, synchronize, updateState]);

  return {
    assertMutable, connectGoogle, requestSync, synchronize, refreshAfterWrite, syncState, conflict, keepCloud,
    cloudReady: syncState === "ready", googleAvailable: google.available,
    googleRestore: google.restore,
    googleEmail: google.email, googleLinked: google.linked, googlePending, googleError, googlePaused,
    mutationsBlocked: googlePending || unconfirmed || ["conflict", "auth-required", "rate-limited"].includes(syncState),
  };
}
