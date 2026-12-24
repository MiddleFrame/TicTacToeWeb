import assert from "node:assert/strict";
import test from "node:test";
import { googleSessionNonce } from "../../app/backend/google-identity.ts";
import { LEGACY_ORIGIN } from "../../app/game/server-origins.ts";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { sqliteBinding } from "../../vps/sqlite.mjs";
import { TransferConflict } from "../../vps/import-profile.mjs";
import { legacyService } from "../../vps/legacy-service.mjs";

const temporary = "a".repeat(64);
const restored = "b".repeat(64);
const owner = crypto.randomUUID();

function database(t) {
  const store = new DatabaseSync(":memory:");
  t.after(() => store.close());
  store.exec("CREATE TABLE identities (user_id TEXT, provider TEXT)");
  store.exec(readFileSync(new URL("../../vps/migrations/0001_profile_transfers.sql", import.meta.url), "utf8"));
  return sqliteBinding(store);
}

async function fixture(t, options = {}) {
  const db = database(t);
  const calls = [];
  const nonce = await googleSessionNonce(temporary);
  const verify = async (proof, audience, challenge, fresh) => {
    assert.equal(proof, "test-credential");
    assert.equal(audience, "test-audience");
    assert.equal(challenge, nonce);
    assert.equal(fresh, true);
    if (options.unverified) throw new Error("invalid");
    return { subject: "verified-subject", email: null };
  };
  const fetcher = async (url, init) => {
    const { origin, pathname } = new URL(url);
    assert.equal(origin, LEGACY_ORIGIN);
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers["X-TTTP-Progression"], "2");
    if (pathname === "/api/account/guest") {
      assert.equal(init.method, "POST");
      assert.equal(init.headers.Authorization, undefined);
      return Response.json({ sessionToken: temporary, account: { id: crypto.randomUUID() } }, { status: 201 });
    }
    const guest = init.headers.Authorization === "Bearer " + temporary;
    if (!guest) assert.equal(init.headers.Authorization, "Bearer " + restored);
    calls.push([pathname, init.method]);
    if (pathname === "/api/progress") return Response.json({ progress: { accountId: owner } });
    assert.equal(pathname, "/api/account/google");
    if (init.method === "GET") return Response.json({
      linked: guest ? Boolean(options.alreadyLinked) : !options.unlinked,
      nonce: options.wrongNonce ? "stale" : nonce,
    });
    assert.equal(guest, true);
    assert.deepEqual(JSON.parse(init.body), { idToken: "test-credential" });
    return Response.json({
      progress: { accountId: owner }, switched: !options.noSwitch, linked: true,
      sessionToken: restored, email: "untrusted@example.invalid",
    });
  };
  const service = legacyService(fetcher, verify);
  return { calls, service, async login(id = owner) {
    const { ticket } = await service.challenge("binding");
    const attempt = await service.verifyLogin(ticket, "binding", "test-credential", "test-audience");
    await assert.rejects(service.verifyLogin(ticket, "binding", "test-credential", "test-audience"), TransferConflict);
    return service.login(db, attempt, "test-credential", id);
  } };
}

test("VPS restores Google only from a fresh challenge and the exact former profile, never from an email", async t => {
  const { login, service } = await fixture(t);
  const result = await login();
  assert.equal(result.owner, owner);
  await assert.rejects(service.read(result.token, crypto.randomUUID()), TransferConflict);
  const account = await service.read(result.token, owner);
  assert.deepEqual(account.identity, { subject: "verified-subject", email: null });
  account.finish();
  assert.equal((await service.read(result.token, owner)).identity, undefined);
});

test("no Google identity is imported after a malformed, stale, unverified or non-switching legacy login", async t => {
  for (const flags of [{ alreadyLinked: true }, { wrongNonce: true }, { unverified: true }, { noSwitch: true }]) {
    const { login, calls } = await fixture(t, flags);
    await assert.rejects(login(), TransferConflict);
    assert.equal(calls.length, flags.noSwitch ? 2 : flags.unverified ? 0 : 1);
  }
  const { login, service } = await fixture(t);
  await assert.rejects(login(crypto.randomUUID()), TransferConflict);
  assert.equal((await service.read(restored, owner)).identity, undefined);
  const unlinked = await fixture(t, { unlinked: true });
  await unlinked.login();
  await assert.rejects(unlinked.service.read(restored, owner), TransferConflict);
});

test("missing credentials, temporary failure and an expired session are distinct during source verification", async () => {
  let calls = 0;
  let status = 401;
  const service = legacyService(async () => {
    calls++;
    return Response.json({}, { status, headers: { "Retry-After": "123" } });
  });
  await assert.rejects(service.read("invalid", owner), TransferConflict);
  assert.equal(calls, 0);
  await assert.rejects(service.read(restored, owner), TransferConflict);
  for (status of [429, 503]) {
    await assert.rejects(service.read(restored, owner), error =>
      error.message === "source-unavailable" && error.retryAfter === 123);
  }
});

test("repeating a login must never promote the guest created by a previous unsuccessful recovery", async t => {
  const guestId = crypto.randomUUID();
  let requests = 0;
  let active;
  const service = legacyService(async (url, init) => {
    if (url.endsWith("/api/account/guest")) {
      active = requests ? restored : temporary;
      return Response.json({ account: { id: requests ? crypto.randomUUID() : guestId }, sessionToken: active }, { status: 201 });
    }
    const token = init.headers.Authorization.slice(7);
    if (init.method === "GET") return Response.json({ linked: false, nonce: await googleSessionNonce(token) });
    return Response.json({ linked: true, switched: Boolean(requests++), progress: { accountId: guestId }, sessionToken: "c".repeat(64) });
  }, async () => ({ subject: "new-google", email: null }));
  const db = database(t);
  for (let index = 0; index < 2; index++) {
    const { ticket } = await service.challenge("binding");
    const attempt = await service.verifyLogin(ticket, "binding", "proof", "test-audience");
    assert.equal(await service.login(db, attempt, "proof"), null);
  }
  assert.equal(requests, 2);
});
