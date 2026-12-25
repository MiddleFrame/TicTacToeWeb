import { apiJson, apiOptions } from "../app/backend/responses";
import { connectGoogleIdentity, createAccountSession, findAccountByUserId, findGoogleIdentity, revokeSession } from "../app/backend/accounts";
import { hashSessionToken } from "../app/backend/session";
import { getPlayerProgress } from "../app/backend/progress";
import { authenticateRequest } from "../app/backend/request-session";
import { importProfile, needsGoogleProof, previousImport, TransferConflict, validId } from "./import-profile.mjs";
import { legacyService } from "./legacy-service.mjs";
import { env } from "./environment.mjs";

const source = legacyService();
const blocked = request => apiJson(request, { error: "profile-confirmation-required" }, { status: 409 });

async function issue(owner, email, batchId) {
  const account = await findAccountByUserId(owner);
  if (account?.status !== "active") throw new TransferConflict();
  const result = await createAccountSession(owner);
  const progress = await getPlayerProgress(owner);
  const restore = await needsGoogleProof(env.DB, owner);
  return { progress, sessionToken: result.sessionToken, email, batchId, restore };
}

async function fromSource(session, batchId) {
  const verified = await source.read(session.token, session.owner);
  await importProfile(env.DB, session.owner, verified.progress, verified.linked, verified.identity, batchId);
  const account = await issue(session.owner, verified.identity?.email ?? null, batchId);
  verified.finish();
  return account;
}

async function signIn(current, input) {
  const { action, accountId, batchId, pending, idToken, ticket } = input;
  const owner = current?.account.id;
  const protectedOwner = owner && await needsGoogleProof(env.DB, owner);
  if (!env.GOOGLE_AUTH_CLIENT_ID || protectedOwner && owner !== accountId) throw new TransferConflict();
  const binding = await hashSessionToken((current?.token ?? "") + "/" + (accountId ?? ""));
  if (action === "challenge") return source.challenge(binding);
  const attempt = await source.verifyLogin(ticket, binding, idToken, env.GOOGLE_AUTH_CLIENT_ID);
  const { subject, email } = attempt.identity;
  const known = await findGoogleIdentity(subject);
  if (known) {
    if (pending || accountId && known.userId !== accountId ||
        batchId && !await previousImport(env.DB, known.userId, batchId)) throw new TransferConflict();
    return issue(known.userId, email, batchId);
  }
  const session = await source.login(env.DB, attempt, idToken, accountId);
  if (!session) {
    if (!current || accountId || protectedOwner) throw new TransferConflict();
    const linked = await connectGoogleIdentity(owner, subject, email);
    if ((await findAccountByUserId(linked.userId))?.status !== "active") throw new TransferConflict();
    return { progress: await getPlayerProgress(linked.userId), sessionToken: linked.sessionToken, email, restore: false };
  }
  if (pending) {
    if (await previousImport(env.DB, session.owner)) throw new TransferConflict();
    return { accountId: session.owner, legacySession: session.token };
  }
  return fromSource(session, batchId);
}

async function resume(current, token, input) {
  const { action, accountId, batchId } = input;
  if (current) {
    if (current.account.id !== accountId || action !== "transfer") throw new TransferConflict();
    const prior = await previousImport(env.DB, accountId, batchId);
    if (!prior) throw new TransferConflict();
    return { progress: await getPlayerProgress(accountId), batchId, restore: Boolean(prior.google_pending) };
  }
  if (action === "check") {
    if (await previousImport(env.DB, accountId)) throw new TransferConflict();
    await source.read(token, accountId);
    return { accountId };
  }
  return fromSource({ token, owner: accountId }, batchId);
}

export async function transfer(request) {
  if (request.method === "OPTIONS") return apiOptions(request);
  if (request.method !== "POST" || request.headers.get("x-tttp-client") !== "android") return blocked(request);
  const input = await request.json().catch(() => null);
  const token = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!input || !["check", "transfer", "challenge", "google"].includes(input.action)) return blocked(request);
  const google = input.action === "challenge" || input.action === "google";
  if (!google && !token || (input.accountId !== undefined || !google) && !validId(input.accountId)) return blocked(request);
  if (input.batchId !== undefined && (!validId(input.batchId) || !input.accountId)) return blocked(request);
  if (input.pending !== undefined && (typeof input.pending !== "boolean" || input.action !== "google" ||
      input.pending && !input.batchId)) return blocked(request);
  try {
    const current = await authenticateRequest(request);
    const result = google ? await signIn(current, input) : await resume(current, token, input);
    if (input.action === "google" && current && result.sessionToken) await revokeSession(current.token);
    return apiJson(request, result);
  } catch (error) {
    if (error instanceof TransferConflict) return blocked(request);
    const retry = error?.message === "source-unavailable" ? error.retryAfter : 60;
    return apiJson(request, { error: "transfer-unavailable" }, { status: 503, headers: { "Retry-After": String(retry) } });
  }
}

export async function protectPendingIdentity(request, path) {
  if (!["/api/account/google", "/api/account/deletion"].includes(path) || request.method === "OPTIONS") return null;
  if (path === "/api/account/google" && request.method === "POST" && request.headers.get("x-tttp-client") === "android") return blocked(request);
  const auth = await authenticateRequest(request);
  if (!auth || !await needsGoogleProof(env.DB, auth.account.id)) return null;
  if (path === "/api/account/google" && request.method === "GET") {
    return apiJson(request, { configured: Boolean(env.GOOGLE_AUTH_CLIENT_ID), linked: false, email: null, nonce: null, restore: true });
  }
  return blocked(request);
}
