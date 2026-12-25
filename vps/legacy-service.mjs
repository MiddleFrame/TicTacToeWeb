import { googleSessionNonce, verifyGoogleIdToken } from "../app/backend/google-identity.ts";
import { createSessionToken, hashSessionToken } from "../app/backend/session.ts";
import { deletedImport, isLoginGuest, rememberLoginGuest, TransferConflict, validId } from "./import-profile.mjs";
import { parseRetryAfter } from "../app/game/progress-request-error.ts";
import { LEGACY_ORIGIN as origin } from "../app/game/server-origins.ts";

const validToken = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function legacyService(fetcher = fetch, verify = verifyGoogleIdToken) {
  const proofs = new Map();
  const challenges = new Map();

  async function request(path, token, body) {
    if (path !== "/api/account/guest" && !validToken(token)) throw new TransferConflict();
    const response = await fetcher(origin + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers: {
        "X-TTTP-Client": "android", "X-TTTP-Progression": "2",
        ...(token && { Authorization: "Bearer " + token }),
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
    });
    if ([400, 401, 403, 409].includes(response.status)) throw new TransferConflict();
    if (!response.ok) {
      const ms = parseRetryAfter(response.headers.get("Retry-After"));
      throw Object.assign(new Error("source-unavailable"), { retryAfter: Math.ceil((ms ?? 60_000) / 1000) });
    }
    return response.json();
  }

  function expire() {
    for (const entries of [challenges, proofs]) {
      for (const [key, item] of entries) if (item.expires <= Date.now()) entries.delete(key);
    }
  }

  function remember(entries, key, value) {
    expire();
    if (entries.size >= 128) entries.delete(entries.keys().next().value);
    entries.set(key, { ...value, expires: Date.now() + 300_000 });
  }

  async function challenge(binding) {
    let source;
    let retryAfter;
    try {
      const guest = await request("/api/account/guest", null, {});
      if (!validToken(guest.sessionToken) || !validId(guest.account?.id)) throw new TransferConflict();
      source = { token: guest.sessionToken, owner: guest.account.id };
    } catch (error) {
      retryAfter = error?.retryAfter ?? 60;
    }
    const nonce = await googleSessionNonce(source?.token ?? createSessionToken());
    const ticket = createSessionToken();
    remember(challenges, ticket, { source, nonce, binding, retryAfter });
    return { nonce, ticket };
  }

  async function verifyLogin(ticket, binding, idToken, clientId) {
    expire();
    const item = challenges.get(ticket);
    if (!item || item.binding !== binding || !clientId || typeof idToken !== "string" || !idToken || idToken.length > 8192) {
      throw new TransferConflict();
    }
    challenges.delete(ticket);
    const identity = await verify(idToken, clientId, item.nonce, true).catch(() => { throw new TransferConflict(); });
    return { ...item, identity };
  }

  async function login(db, attempt, idToken, expected) {
    const { source, identity, nonce, retryAfter } = attempt;
    if (!source) throw Object.assign(new Error("source-unavailable"), { retryAfter });
    const status = await request("/api/account/google", source.token);
    if (status.linked !== false || status.nonce !== nonce) throw new TransferConflict();
    await rememberLoginGuest(db, source.owner);
    const connected = await request("/api/account/google", source.token, { idToken });
    const owner = connected.progress?.accountId;
    if (connected.linked !== true || !validId(owner) || !validToken(connected.sessionToken) ||
        connected.switched !== (owner !== source.owner)) throw new TransferConflict();
    if (!connected.switched || await isLoginGuest(db, owner)) return null;
    if (expected && owner !== expected) throw new TransferConflict();
    if (await deletedImport(db, owner)) {
      if (expected) throw new TransferConflict();
      return null;
    }
    remember(proofs, await hashSessionToken(connected.sessionToken), { owner, identity });
    return { owner, token: connected.sessionToken };
  }

  async function read(token, owner) {
    const { progress } = await request("/api/progress", token);
    if (!owner || progress?.accountId !== owner) throw new TransferConflict();
    const status = await request("/api/account/google", token);
    if (typeof status.linked !== "boolean") throw new TransferConflict();
    expire();
    const key = await hashSessionToken(token);
    const proof = proofs.get(key);
    if (proof && (!status.linked || proof.owner !== owner)) throw new TransferConflict();
    return { progress, linked: status.linked, identity: proof?.identity, finish: () => proofs.delete(key) };
  }

  return { challenge, verifyLogin, login, read };
}
