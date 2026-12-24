import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "vite";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { googleSessionNonce } from "../../app/backend/google-identity.ts";
import { httpServer } from "../../vps/http.mjs";
import { initialLocalPlayerProgress } from "../../app/game/local-player-progress.ts";
import { LEGACY_ORIGIN } from "../../app/game/server-origins.ts";
import { loadout } from "../../app/game/duel/catalog.ts";

async function start(t) {
  const dir = mkdtempSync(join(tmpdir(), "tttp-vps-"));
  await build({
    configFile: "vite.vps.config.ts", logLevel: "error", envFile: false,
    define: { "process.env.GOOGLE_AUTH_CLIENT_ID": JSON.stringify("fixture") },
    build: { ssr: "vps/app.mjs", outDir: dir, emptyOutDir: true },
  });
  const { openApplication } = await import(pathToFileURL(join(dir, "app.mjs")));
  const open = () => openApplication(join(dir, "test.sqlite"));
  let app = open();
  const server = httpServer("https://game.example", r => app.fetch(r));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let token;
  const call = async (path, method, body, status, extra = {}) => {
    const response = await fetch(url + path, {
      method,
      headers: {
        Origin: "https://localhost", "X-TTTP-Client": "android", "X-TTTP-Progression": "2",
        ...(token ? { Authorization: "Bearer " + token } : {}), ...extra,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, status, path + " returned " + response.status);
    if (path === "/api/account/guest" && status === 201) assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax;.*Secure/);
    if (method === "OPTIONS") {
      assert.equal(response.headers.get("access-control-allow-origin"), "https://localhost");
      return;
    }
    const result = await response.json();
    if (result.sessionToken) token = result.sessionToken;
    return result;
  };
  return { call, restart() { app.close(); app = open(); } };
}

test("VPS production bundle serves Android, persists progress, rejects forged ownership and deletes the account", async t => {
  const { call, restart } = await start(t);
  assert.equal((await call("/healthz", "GET", null, 200)).battleVersion, 1);
  await call("/api/progress", "OPTIONS", null, 204);
  await call("/api/progress", "GET", null, 401);
  await call("/api/account/guest", "POST", null, 201);
  const read = async () => (await call("/api/progress", "GET", null, 200)).progress;
  const startState = await read();
  assert.equal(startState.coins, 220);
  assert.equal(startState.battle.owned.length, 34);
  assert.equal(Object.keys(startState.passes).length, 7);
  const command = (body, status = 200) => call("/api/progression", "POST", { operationId: crypto.randomUUID(), battleVersion: 1, progressionVersion: 2, ...body }, status);
  const save = { type: "save-build", change: { seat: "x", deck: "fire" } };
  await command({ ...save, accountId: "another" }, 400);
  const saved = await command(save);
  const cards = loadout(saved.progress.battle, "x");
  assert.equal(cards.deck, "fire");
  const win = { type: "record-round", mode: "bot", outcome: "win", loadout: cards, operationId: crypto.randomUUID() };
  await command(win);
  restart();
  const replay = await command(win);
  assert.equal(replay.progress.passes.fire.xp, 12);
  assert.equal(replay.progress.passes.regular.xp, 18);
  const pack = { count: 1, collectionId: "tiers-v1/fire", progressionVersion: 2, operationId: crypto.randomUUID() };
  const first = await call("/api/store/purchase", "POST", pack, 200);
  assert.equal(first.progress.coins, 170);
  assert.deepEqual((await call("/api/store/purchase", "POST", pack, 200)).progress, first.progress);
  const confirm = { confirm: "DELETE", publicCode: startState.publicCode };
  const { ticket } = await call("/api/account/deletion", "POST", confirm, 200);
  await call("/api/account/deletion", "DELETE", { ...confirm, ticket }, 200);
  await call("/api/progress", "GET", null, 401);
  await call("/api/account/deletion", "DELETE", { ...confirm, ticket }, 410);
  await call("/api/account/guest", "GET", null, 405);
  await call("/api/unavailable", "GET", null, 404);
  for (let i = 1; i <= 10; i++) {
    await call("/api/account/guest", "POST", null, i === 10 ? 429 : 201, {
      "CF-Connecting-IP": "172.16.0." + i, "X-Real-IP": "192.0.2." + i,
    });
  }
});

test("real HTTP handover takes the verified snapshot only, survives lost replies and protects a pending Google link", async t => {
  const snapshot = { ...initialLocalPlayerProgress(), accountId: crypto.randomUUID(), nickname: "Fixture", publicCode: "ACDEF23456", coins: 410 };
  delete snapshot.battle;
  snapshot.passes = { regular: { version: 2, premium: true, claimed: ["1:free"], xp: 1050 }, ice: snapshot.passes.ice };
  const existing = { Authorization: "Bearer " + "c".repeat(64) };
  const nativeFetch = fetch;
  let unreachable = true;
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.startsWith("http://127.0.0.1:")) return nativeFetch(url, init);
    assert.equal(new URL(url).origin, LEGACY_ORIGIN);
    assert.equal(init.headers.Authorization, existing.Authorization);
    assert.equal(init.redirect, "error");
    assert.equal(init.method, "GET");
    reads++;
    if (unreachable) return Response.json({}, { status: 503, headers: { "Retry-After": "123" } });
    if (url.endsWith("/api/progress")) return Response.json({ progress: snapshot });
    assert.equal(url, LEGACY_ORIGIN + "/api/account/google");
    return Response.json({ linked: true, email: "legacy@example.invalid" });
  });
  const { call, restart } = await start(t);
  const path = "/api/account/transfer";
  const request = { accountId: snapshot.accountId, action: "transfer", batchId: crypto.randomUUID(), coins: 1_000_000, progress: { coins: 9_000 } };
  await call(path, "OPTIONS", null, 204);
  await call(path, "POST", request, 409);
  await call(path, "POST", request, 409, { ...existing, "X-TTTP-Client": "web" });
  assert.equal(reads, 0);
  await call(path, "POST", request, 503, existing);
  unreachable = false;
  await call(path, "POST", { ...request, accountId: crypto.randomUUID() }, 409, existing);
  const check = await call(path, "POST", { action: "check", accountId: request.accountId }, 200, existing);
  assert.deepEqual(check, { accountId: snapshot.accountId });
  const transferred = await call(path, "POST", request, 200, existing);
  assert.equal(transferred.progress.coins, 410);
  assert.equal(transferred.progress.battle.version, 1);
  assert.deepEqual(transferred.progress.passes.regular, snapshot.passes.regular);
  assert.equal(transferred.restore, true);
  assert.equal(transferred.batchId, request.batchId);
  assert.equal(transferred.email, null);
  const held = await call("/api/rewards/ad", "POST", { operationId: crypto.randomUUID() }, 503);
  assert.equal(held.error, "transfer-reward-delay");
  const sourceReads = reads;
  restart();
  const recovered = await call(path, "POST", request, 200);
  assert.equal(recovered.sessionToken, undefined);
  assert.equal(recovered.restore, true);
  assert.equal(reads, sourceReads);
  await call("/api/account/google", "POST", { idToken: "wrong" }, 409);
  assert.equal((await call("/api/account/google", "GET", null, 200)).restore, true);
  await call("/api/account/deletion", "POST", { confirm: "DELETE", publicCode: snapshot.publicCode }, 409);
  const pack = { count: 1, collectionId: "tiers-v1/fire", progressionVersion: 2, operationId: crypto.randomUUID() };
  const bought = await call("/api/store/purchase", "POST", pack, 200);
  assert.equal(bought.progress.coins, 360);
  await call(path, "POST", { ...request, batchId: crypto.randomUUID() }, 409, existing);
  await call(path, "POST", { ...request, action: "check" }, 409, existing);
  const retried = await call(path, "POST", request, 200, existing);
  assert.deepEqual(retried.progress, bought.progress);
  assert.equal((await call("/api/progress", "GET", null, 200)).progress.coins, 360);
});

async function simulatedGoogle(t) {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = { ...await exportJWK(publicKey), kid: "local", alg: "RS256" };
  const existing = { ...initialLocalPlayerProgress(), accountId: crypto.randomUUID(), nickname: "Existing", publicCode: "VXDEF23456", coins: 807 };
  delete existing.battle;
  const legacySession = "c".repeat(64);
  const profiles = new Map([[legacySession, existing]]);
  const link = new Map([["old", existing]]);
  const issued = new Map();
  const nativeFetch = fetch;
  const state = { connected: true, lose: false, links: 0 };
  const sign = async (nonce, subject) => {
    const credential = await new SignJWT({ nonce }).setProtectedHeader({ alg: "RS256", kid: "local" })
      .setIssuer("https://accounts.google.com").setAudience("fixture").setSubject(subject).setIssuedAt()
      .setExpirationTime("2m").sign(privateKey);
    issued.set(credential, subject);
    return credential;
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const target = String(url);
    if (target.startsWith("http://127.0.0.1:")) return nativeFetch(url, init);
    if (target === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [key] });
    assert.equal(new URL(target).origin, LEGACY_ORIGIN);
    if (!state.connected) return Response.json({}, { status: 503, headers: { "Retry-After": "100" } });
    if (target.endsWith("/api/account/guest")) {
      const sessionToken = crypto.randomUUID().replaceAll("-", "").repeat(2);
      const account = { ...existing, accountId: crypto.randomUUID(), coins: 220 };
      profiles.set(sessionToken, account);
      return Response.json({ sessionToken, account: { id: account.accountId } }, { status: 201 });
    }
    const token = init.headers.Authorization.slice(7);
    const profile = profiles.get(token);
    assert.ok(profile);
    if (target.endsWith("/api/progress")) return Response.json({ progress: profile });
    assert.ok(target.endsWith("/api/account/google"));
    if (init.method === "GET") return Response.json({
      linked: [...link.values()].includes(profile), nonce: await googleSessionNonce(token),
    });
    const subject = issued.get(JSON.parse(init.body).idToken);
    assert.ok(subject);
    const switched = link.has(subject);
    if (!switched) link.set(subject, profile);
    const progress = link.get(subject);
    const sessionToken = crypto.randomUUID().replaceAll("-", "").repeat(2);
    profiles.set(sessionToken, progress);
    state.links++;
    if (state.lose) { state.lose = false; throw new Error("lost reply"); }
    return Response.json({ progress, switched, sessionToken, linked: true });
  });
  const { call, restart } = await start(t);
  const path = "/api/account/transfer";
  const challenge = async (subject, accountId) => {
    const { ticket, nonce } = await call(path, "POST", { action: "challenge", accountId }, 200);
    return { action: "google", accountId, ticket, idToken: await sign(nonce, subject) };
  };
  const login = async (subject, accountId, status = 200) =>
    call(path, "POST", await challenge(subject, accountId), status);
  return { call, restart, path, existing, state, challenge, login, sign, old: { Authorization: "Bearer " + legacySession } };
}

test("a fresh phone opening Google finds the original account before it can bind an empty VPS guest", async t => {
  const { call, restart, path, existing, old, state, challenge, login } = await simulatedGoogle(t);
  const transferred = await call(path, "POST", { action: "transfer", accountId: existing.accountId }, 200, old);
  assert.equal(transferred.restore, true);
  const first = { Authorization: "Bearer " + transferred.sessionToken };
  const fresh = await call("/api/account/guest", "POST", null, 201);
  assert.notEqual(fresh.account.id, existing.accountId);
  await call("/api/account/google", "POST", { idToken: "direct" }, 409);
  const proof = await challenge("old");
  const restored = await call(path, "POST", proof, 200);
  assert.equal(restored.progress.accountId, existing.accountId);
  assert.equal(restored.progress.coins, 807);
  assert.equal(restored.restore, false);
  await call(path, "POST", proof, 409);
  restart();
  assert.equal((await call("/api/account/google", "GET", null, 200, first)).linked, true);
  state.connected = false;
  await call("/api/account/guest", "POST", null, 201);
  assert.equal((await login("old")).progress.accountId, existing.accountId);
  await login("old", crypto.randomUUID(), 409);
  assert.equal(state.links, 1);
});

test("a lost reply and server restart cannot turn the temporary legacy guest into a replacement profile", async t => {
  const { call, restart, state, login } = await simulatedGoogle(t);
  const guest = await call("/api/account/guest", "POST", null, 201);
  const purchased = await call("/api/store/purchase", "POST", {
    count: 1, collectionId: "tiers-v1/fire", progressionVersion: 2, operationId: crypto.randomUUID(),
  }, 200);
  state.lose = true;
  await login("new", undefined, 503);
  restart();
  const linked = await login("new");
  assert.equal(linked.progress.accountId, guest.account.id);
  assert.deepEqual(linked.progress, purchased.progress);
  assert.equal(state.links, 2);
  assert.equal((await call("/api/account/google", "GET", null, 200)).linked, true);
});

test("the wrong Google selection cannot bind or replace a protected old account even on a second attempt", async t => {
  const { call, restart, path, existing, old, login } = await simulatedGoogle(t);
  const id = existing.accountId;
  await call(path, "POST", { action: "transfer", accountId: id }, 200, old);
  await login("other", id, 409);
  restart();
  await login("other", id, 409);
  await call(path, "POST", { action: "challenge" }, 409);
  assert.equal((await call("/api/account/google", "GET", null, 200)).restore, true);
  const confirmed = await login("old", id);
  assert.equal(confirmed.progress.accountId, id);
  assert.equal(confirmed.restore, false);
  assert.equal(confirmed.progress.coins, 807);
});

test("browser sign-in accepts established VPS identities without allowing a direct first link to a guest", async t => {
  const { call, login, sign, existing } = await simulatedGoogle(t);
  await call("/api/account/guest", "POST", null, 201);
  const endpoint = "/api/account/google";
  const browser = { "X-TTTP-Client": "web" };
  const submit = async status => {
    const { nonce } = await call(endpoint, "GET", null, 200, browser);
    return call(endpoint, "POST", { idToken: await sign(nonce, "old") }, status, browser);
  };
  await submit(409);
  await login("old");
  await call("/api/account/guest", "POST", null, 201);
  const connected = await submit(200);
  assert.equal(connected.progress.accountId, existing.accountId);
  assert.equal(connected.sessionToken, undefined);
});

test("a successful Google handover invalidates only the replaced VPS token and a lost reply permits fresh proof", async t => {
  const { call, login, existing, path, challenge, sign } = await simulatedGoogle(t);
  const target = await call("/api/account/guest", "POST", null, 201);
  const replaced = { Authorization: "Bearer " + target.sessionToken };
  const incorrect = await challenge("other", existing.accountId);
  await call(path, "POST", incorrect, 409);
  assert.equal((await call("/api/progress", "GET", null, 200, replaced)).progress.accountId, target.account.id);
  const linked = await login("new");
  await call("/api/progress", "GET", null, 401, replaced);
  const second = await call("/api/account/guest", "POST", null, 201);
  const other = { Authorization: "Bearer " + second.sessionToken };
  await login("new");
  await call("/api/progress", "GET", null, 401, other);
  const another = { Authorization: "Bearer " + linked.sessionToken };
  assert.equal((await call("/api/progress", "GET", null, 200, another)).progress.accountId, target.account.id);
  const retry = await call(path, "POST", { action: "challenge", accountId: target.account.id }, 200, other);
  const recovered = await call(path, "POST", {
    action: "google", ticket: retry.ticket, accountId: target.account.id, idToken: await sign(retry.nonce, "new"),
  }, 200, other);
  assert.equal(recovered.progress.accountId, target.account.id);
});
