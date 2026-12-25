"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";
import { GAME_ORIGIN, LEGACY_ORIGIN } from "./server-origins";
import { commitTransfer, finishGoogleRestore, prepareTransfer, reserveGoogleSelection, restoreOwner, transferProfile } from "./profile-transfer";
import type { LegacySource } from "./local-state";
import type { XpAward } from "./element-progression";
import { PROGRESSION_VERSION } from "./progression-curve";
import type { PlayerProgressSnapshot } from "./player-progress";
import type { Reconciliation } from "./progress-reconciliation";
import { adoptCloudAccount, clearAccountCache } from "./account-cache";
import { readProgressOperations, type ProgressOperation } from "./progress-operation-queue";
import { parseRetryAfter, ProgressRequestError } from "./progress-request-error";
import { withRequestDeadline } from "./request-timeout";

type SecureSessionPlugin = {
  getToken(): Promise<{ value: string | null }>;
  setToken(options: { value: string }): Promise<void>;
  removeToken(): Promise<void>;
};

type GoogleAuthPlugin = {
  isAvailable(): Promise<{ available: boolean }>;
  signIn(options: { nonce: string }): Promise<{ idToken: string }>;
};

type ProgressResponse = { progress: PlayerProgressSnapshot };
type GoogleAccountStatus = {
  configured: boolean;
  email: string | null;
  linked: boolean;
  nonce: string | null;
  restore?: boolean;
};

export type GoogleAccountState = {
  restore?: boolean;
  available: boolean;
  email: string | null;
  linked: boolean;
};

type GoogleAccountResponse = ProgressResponse & {
  email: string | null;
  linked: boolean;
  sessionToken?: string;
  switched: boolean;
};

const SecureSession = registerPlugin<SecureSessionPlugin>("SecureSession");
const GoogleAuth = registerPlugin<GoogleAuthPlugin>("GoogleAuth");
const android = Capacitor.getPlatform() === "android";
const configuredOrigin = process.env.NEXT_PUBLIC_API_ORIGIN?.trim().replace(/\/$/, "") ?? "";
const apiOrigin = android ? configuredOrigin : "";
const onVps = android && apiOrigin === GAME_ORIGIN;
let initializationPromise: Promise<PlayerProgressSnapshot> | null = null;
let accountCleared = false;
let sessionGeneration = 0;

async function sessionToken(): Promise<string | null> {
  if (!android) return null;
  try {
    return (await SecureSession.getToken()).value ?? null;
  } catch {
    throw new ProgressRequestError("native-session-unavailable", 503);
  }
}

export function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return requestAt(apiOrigin, path, init);
}

async function requestAt<T>(origin: string, path: string, init: RequestInit, bearer?: string | null): Promise<T> {
  if (accountCleared) throw new ProgressRequestError("unauthorized", 401);
  if (android && !apiOrigin) throw new Error("api-unavailable");
  const generation = sessionGeneration;
  const token = bearer === undefined ? await sessionToken() : bearer;
  if (accountCleared || generation !== sessionGeneration) throw new ProgressRequestError("session-changed", 401);
  return withRequestDeadline(async (signal) => {
    const response = await fetch(`${origin}${path}`, {
      redirect: "error",
      ...init,
      signal,
      credentials: android ? "omit" : "same-origin",
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        "X-TTTP-Progression": String(PROGRESSION_VERSION),
        ...(android ? { "X-TTTP-Client": "android" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
    if (accountCleared || generation !== sessionGeneration) throw new ProgressRequestError("session-changed", 401);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: string } | null;
      if (accountCleared || generation !== sessionGeneration) throw new ProgressRequestError("session-changed", 401);
      if (!body?.error && [401, 403, 404].includes(response.status)) throw new Error("api-unavailable");
      const delay = parseRetryAfter(response.headers.get("Retry-After"));
      if (response.status === 429 && (path === "/api/account/transfer" || path === "/api/account/guest" ||
          path === "/api/progress" && !init.method)) {
        throw new ProgressRequestError("profile-temporarily-limited", response.status, delay);
      }
      throw new ProgressRequestError(body?.error ?? `request-${response.status}`, response.status, delay);
    }
    const result = await response.json() as T;
    if (accountCleared || generation !== sessionGeneration) throw new ProgressRequestError("session-changed", 401);
    return result;
  }, init.signal);
}

async function createGuestSession(): Promise<void> {
  const response = await apiRequest<{ sessionToken?: string }>("/api/account/guest", {
    method: "POST",
  });
  if (!android) return;
  if (!response.sessionToken) throw new Error("native-session-missing");
  await replaceNativeSession(response.sessionToken);
}

async function replaceNativeSession(token: string): Promise<void> {
  const generation = ++sessionGeneration;
  await SecureSession.setToken({ value: token });
  if (accountCleared || generation !== sessionGeneration) throw new ProgressRequestError("session-changed", 401);
}

function migrating(previous: LegacySource) {
  let generation = sessionGeneration;
  return transferProfile(previous, {
    storage: window.localStorage,
    current: () => !accountCleared && generation === sessionGeneration,
    check: accountId => apiRequest("/api/account/transfer", post({ action: "check", accountId })),
    replay: operation => submitOperation(operation, LEGACY_ORIGIN),
    transfer: accountId => apiRequest("/api/account/transfer", post({ action: "transfer", accountId, batchId: previous.batchId })),
    async replace(token) {
      await replaceNativeSession(token);
      generation = sessionGeneration;
    },
  });
}

async function initialize(): Promise<PlayerProgressSnapshot> {
  const previous = onVps ? prepareTransfer(window.localStorage) : undefined;
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error("offline");
  if (previous) {
    const { progress } = await migrating(previous);
    adoptCloudAccount(window.localStorage, progress.accountId);
    return progress;
  }
  let current: PlayerProgressSnapshot | null = null;
  try {
    current = (await apiRequest<ProgressResponse>("/api/progress")).progress;
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "unauthorized") throw error;
    const previousAccount = window.localStorage.getItem("tttp-cloud-account");
    if (previousAccount) {
      throw new ProgressRequestError("account-session-expired", 401);
    }
    if (onVps && await sessionToken()) throw new ProgressRequestError("profile-confirmation-required", 409);
    if (android && !onVps) await SecureSession.removeToken().catch(() => undefined);
    await createGuestSession();
    current = (await apiRequest<ProgressResponse>("/api/progress")).progress;
  }
  if (!current) throw new Error("progress-unavailable");
  adoptCloudAccount(window.localStorage, current.accountId);
  return current;
}

export function initializePlayerProgress(): Promise<PlayerProgressSnapshot> {
  if (!initializationPromise) {
    const pending = initialize().finally(() => {
      if (initializationPromise === pending) initializationPromise = null;
    });
    initializationPromise = pending;
  }
  return initializationPromise;
}

export async function refreshCloudPlayerProgress(): Promise<PlayerProgressSnapshot> {
  return (await apiRequest<ProgressResponse>("/api/progress")).progress;
}

function post(input: object): RequestInit {
  return { method: "POST", body: JSON.stringify(input) };
}

function submitOperation(operation: ProgressOperation, origin: string, reconcile?: Reconciliation): Promise<ProgressResponse & { awards?: XpAward[] }> {
  const operationId = operation.id;
  switch (operation.type) {
    case "purchase":
      return requestAt(origin, "/api/store/purchase", post({
        count: operation.count, collectionId: operation.collectionId, operationId, reconcile,
        progressionVersion: operation.progressionVersion ?? 1,
      }));
    case "reward-ad":
      return requestAt(origin, "/api/rewards/ad", post({ operationId }));
    case "progression":
      return requestAt(origin, "/api/progression", post({ ...operation.input, operationId, reconcile }));
    case "profile":
      return requestAt(origin, "/api/progress", { method: "PATCH", body: JSON.stringify(operation.input) });
  }
}

export function cloudProgressionAction(input: Record<string, unknown>, operationId = crypto.randomUUID()) {
  return submitOperation({ type: "progression", input, id: operationId }, apiOrigin);
}

export async function grantCloudAdReward(operationId: string): Promise<PlayerProgressSnapshot> {
  return (await submitOperation({ type: "reward-ad", id: operationId }, apiOrigin)).progress;
}

export function sendCloudProgressOperation(operation: ProgressOperation, reconcile?: Reconciliation): Promise<ProgressResponse> {
  return submitOperation(operation, apiOrigin, reconcile);
}

export async function getGoogleAccountState(): Promise<GoogleAccountState> {
  let status: GoogleAccountStatus;
  try {
    status = await apiRequest<GoogleAccountStatus>("/api/account/google");
  } catch (error) {
    const restoring = onVps && Boolean(restoreOwner(window.localStorage));
    if (accountCleared || !android || !restoring && (!(error instanceof ProgressRequestError) ||
        !["unauthorized", "profile-confirmation-required", "native-session-unavailable"].includes(error.message))) throw error;
    const native = await GoogleAuth.isAvailable().catch(() => ({ available: false }));
    return { available: native.available, email: null, linked: false, ...(onVps ? { restore: true } : {}) };
  }
  if (!android) return { available: false, email: status.email, linked: status.linked };
  const owner = window.localStorage.getItem("tttp-cloud-account");
  if (onVps && owner && status.linked) finishGoogleRestore(window.localStorage, owner);
  const native = await GoogleAuth.isAvailable().catch(() => ({ available: false }));
  return {
    available: status.linked || status.configured && native.available,
    ...(onVps ? { restore: status.restore } : {}),
    email: status.email,
    linked: status.linked,
  };
}

type GoogleResult = GoogleAccountResponse | { resumeTransfer: true };

async function signInOnVps(recovering: boolean): Promise<GoogleResult> {
  const generation = sessionGeneration;
  const check = () => {
    if (accountCleared || generation !== sessionGeneration) throw new ProgressRequestError("session-changed", 401);
  };
  const storage = window.localStorage;
  const previous = prepareTransfer(storage);
  const old = storage.getItem("tttp-cloud-account");
  const token = previous ? null : await sessionToken().catch(() => null);
  check();
  const queued = readProgressOperations(storage).length > 0;
  const accountId = restoreOwner(storage) ?? (recovering && (!token || queued) ? old ?? undefined : undefined);
  const pending = previous && previous.acknowledged < previous.ids.length;
  if (!previous && queued && (!accountId || accountId !== old)) {
    throw new ProgressRequestError("account-progress-conflict", 409);
  }
  const path = "/api/account/transfer";
  const challenge = await requestAt<{ nonce: string; ticket: string }>(
    apiOrigin, path, post({ action: "challenge", accountId }), token);
  check();
  if (!challenge.nonce || !challenge.ticket) throw new Error("google-auth-unavailable");
  const credential = await GoogleAuth.signIn({ nonce: challenge.nonce });
  check();
  if (!accountId) reserveGoogleSelection(storage);
  const result = await requestAt<GoogleAccountResponse & { legacySession?: string; accountId?: string; batchId?: string; restore?: boolean }>(
    apiOrigin, path, post({
      action: "google", accountId, ticket: challenge.ticket, idToken: credential.idToken, pending, batchId: previous?.batchId,
    }), token);
  check();
  if (previous && pending && result.legacySession && result.accountId === previous.owner) {
    await replaceNativeSession(result.legacySession);
    initializationPromise = null;
    return { resumeTransfer: true };
  }
  if (pending || !result.sessionToken || result.progress?.battle?.version !== 1 || previous?.batchId !== result.batchId ||
      accountId && result.progress.accountId !== accountId || !previous && result.progress.accountId !== old && readProgressOperations(storage).length) {
    throw new ProgressRequestError("profile-confirmation-required", 409);
  }
  await replaceNativeSession(result.sessionToken);
  if (previous) commitTransfer(storage, result);
  else finishGoogleRestore(storage, result.progress.accountId);
  initializationPromise = null;
  adoptCloudAccount(storage, result.progress.accountId);
  return { progress: result.progress, email: result.email ?? null, linked: !result.restore, switched: old !== result.progress.accountId };
}

export async function connectGoogleAccount(recovering = false): Promise<GoogleResult> {
  if (!android) throw new Error("google-auth-unavailable");
  if (onVps) return signInOnVps(recovering);
  let status: GoogleAccountStatus;
  try {
    status = await apiRequest<GoogleAccountStatus>("/api/account/google");
  } catch (error) {
    if (accountCleared || !(error instanceof ProgressRequestError) || error.message !== "unauthorized") throw error;
    await createGuestSession();
    status = await apiRequest<GoogleAccountStatus>("/api/account/google");
  }
  if (!status.configured || !status.nonce) {
    throw new Error("google-auth-unavailable");
  }
  const credential = await GoogleAuth.signIn({ nonce: status.nonce });
  const connected = await apiRequest<GoogleAccountResponse>("/api/account/google", {
    method: "POST",
    body: JSON.stringify({ idToken: credential.idToken }),
  });
  if (!connected.sessionToken) throw new Error("native-session-missing");
  await replaceNativeSession(connected.sessionToken);
  initializationPromise = null;
  adoptCloudAccount(window.localStorage, connected.progress.accountId);
  return connected;
}

export function isNativeAccountClient(): boolean {
  return android;
}

export async function confirmNativeGoogleIdentity(nonce: string): Promise<string> {
  return (await GoogleAuth.signIn({ nonce })).idToken;
}

export async function clearDeletedAccount(): Promise<void> {
  accountCleared = true;
  sessionGeneration++;
  initializationPromise = null;
  clearAccountCache(window.localStorage);
  if (android) await SecureSession.removeToken();
}
