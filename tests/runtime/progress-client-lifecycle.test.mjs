import assert from "node:assert/strict";
import test from "node:test";
import { deferred, memoryStorage, loadFrontendModule } from "../helpers/frontend-runtime.mjs";
import * as transfer from "../../app/game/profile-transfer.ts";
import * as origins from "../../app/game/server-origins.ts";
import * as cache from "../../app/game/account-cache.ts";
import * as queue from "../../app/game/progress-operation-queue.ts";
import * as errors from "../../app/game/progress-request-error.ts";
import * as timeout from "../../app/game/request-timeout.ts";
import * as curve from "../../app/game/progression-curve.ts";
import { readLocalState, LOCAL_STATE_KEY } from "../../app/game/local-state.ts";
import { applyLocalProgressionAction, cacheLocalPlayerProgress, initialLocalPlayerProgress, readLocalPlayerProgress } from "../../app/game/local-player-progress.ts";

function clientFixture(vps = false, storage = memoryStorage()) {
  const navigator = { onLine: true };
  let server = { ...initialLocalPlayerProgress(), accountId: "account-a" };
  let progressGets = 0;
  let requests = 0;
  let responder = null;
  const plugins = {
    SecureSession: { getToken: async () => ({ value: "synthetic-test-token" }), setToken: async () => {}, removeToken: async () => {} },
    GoogleAuth: { signIn: async () => ({ idToken: "synthetic-test-proof" }), isAvailable: async () => ({ available: true }) },
  };
  const client = loadFrontendModule("app/game/player-progress-client.ts", {
    "@capacitor/core": { Capacitor: { getPlatform: () => "android" }, registerPlugin: (name) => plugins[name] },
    "./account-cache": cache, "./profile-transfer": transfer, "./server-origins": origins,
    "./progress-operation-queue": queue,
    "./progress-request-error": errors,
    "./request-timeout": timeout,
    "./progression-curve": curve,
  }, {
    window: { localStorage: storage }, navigator,
    process: { env: { NEXT_PUBLIC_API_ORIGIN: vps ? origins.GAME_ORIGIN : "https://test.invalid" } },
    async fetch(url, options) {
      requests++;
      if (responder) return responder(url, options);
      if (url.endsWith("/api/progress")) { progressGets++; return Response.json({ progress: server }); }
      if (url.endsWith("/api/account/google") && options.method === "POST") {
        server = { ...server, accountId: "account-b", coins: 700 };
        return Response.json({ progress: server, sessionToken: "synthetic-b", email: null, linked: true, switched: true });
      }
      if (url.endsWith("/api/account/google")) return Response.json({ configured: true, nonce: "test-nonce", linked: false, email: null });
      assert.fail(`Unexpected synthetic URL: ${url}`);
    },
  });
  return { client, storage, plugins, navigator, get progressGets() { return progressGets; }, get requests() { return requests; }, setServer: (next) => { server = next; }, get server() { return server; }, respond: (next) => { responder = next; } };
}

test("initialization deduplicates only inflight calls; reconnect fetches the current balance", async () => {
  const fixture = clientFixture();
  const first = fixture.client.initializePlayerProgress();
  assert.equal(fixture.client.initializePlayerProgress(), first);
  assert.equal((await first).coins, 220);
  fixture.setServer({ ...fixture.server, coins: 170 });
  assert.equal((await fixture.client.initializePlayerProgress()).coins, 170);
  assert.equal(fixture.progressGets, 2);
});

test("A to B then reconnect cannot restore A's cached initialization", async () => {
  const fixture = clientFixture();
  await fixture.client.initializePlayerProgress();
  await fixture.client.connectGoogleAccount();
  const reconnected = await fixture.client.initializePlayerProgress();
  assert.equal(reconnected.accountId, "account-b");
  assert.equal(reconnected.coins, 700);
  assert.equal(fixture.storage.getItem("tttp-cloud-account"), "account-b");
});

test("late response bodies from a rotated session are rejected", async () => {
  const fixture = clientFixture();
  await fixture.client.initializePlayerProgress();
  const body = deferred();
  fixture.respond(async () => ({ ok: true, json: () => body.promise }));
  const late = fixture.client.refreshCloudPlayerProgress();
  for (let i = 0; i < 4; i++) await Promise.resolve();
  fixture.respond(null);
  await fixture.client.connectGoogleAccount();
  body.resolve({ progress: { ...fixture.server, accountId: "account-a" } });
  await assert.rejects(late, /session-changed/);
});

test("late error bodies cannot classify a new session using the old session's rejection", async () => {
  const fixture = clientFixture();
  await fixture.client.initializePlayerProgress();
  const body = deferred();
  fixture.respond(async () => ({ ok: false, status: 401, headers: new Headers(), json: () => body.promise }));
  const late = fixture.client.refreshCloudPlayerProgress();
  for (let index = 0; index < 8; index++) await Promise.resolve();
  fixture.respond(null);
  await fixture.client.connectGoogleAccount();
  body.resolve({ error: "unauthorized" });
  await assert.rejects(late, /session-changed/);
});

test("deletion during native token persistence prevents late account cache adoption", async () => {
  const fixture = clientFixture();
  await fixture.client.initializePlayerProgress();
  const started = deferred();
  const persisted = deferred();
  fixture.plugins.SecureSession.setToken = () => { started.resolve(); return persisted.promise; };
  const connecting = fixture.client.connectGoogleAccount();
  await started.promise;
  await fixture.client.clearDeletedAccount();
  persisted.resolve();
  await assert.rejects(connecting, /session-changed/);
  assert.equal(fixture.storage.getItem("tttp-cloud-account"), null);
  assert.equal(fixture.storage.getItem("tttp-local-state-v3"), null);
});

test("an expired session with pending operations never creates a guest or erases the queue", async () => {
  const fixture = clientFixture();
  await fixture.client.initializePlayerProgress();
  const operation = { id: crypto.randomUUID(), type: "reward-ad" };
  queue.enqueueProgressOperation(fixture.storage, operation);
  fixture.respond(async (url) => { assert.ok(url.endsWith("/api/progress")); return Response.json({ error: "unauthorized" }, { status: 401 }); });
  await assert.rejects(fixture.client.initializePlayerProgress(), /account-session-expired/);
  assert.deepEqual(queue.readProgressOperations(fixture.storage), [operation]);
  assert.equal(fixture.storage.getItem("tttp-cloud-account"), "account-a");
});

test("a known account with an empty queue is never silently replaced after expiry", async () => {
  const fixture = clientFixture();
  await fixture.client.initializePlayerProgress();
  cacheLocalPlayerProgress(fixture.storage, fixture.server);
  let guestRequests = 0;
  fixture.respond(async (url) => {
    if (url.endsWith("/api/account/guest")) guestRequests++;
    return Response.json({ error: "unauthorized" }, { status: 401 });
  });
  await assert.rejects(fixture.client.initializePlayerProgress(), /account-session-expired/);
  assert.equal(guestRequests, 0);
  assert.equal(fixture.storage.getItem("tttp-cloud-account"), "account-a");
  assert.equal(JSON.parse(fixture.storage.getItem("tttp-local-state-v3")).snapshot.accountId, "account-a");
});

test("native Google availability remains discoverable when the existing session expired", async () => {
  const fixture = clientFixture();
  fixture.respond(async () => Response.json({ error: "unauthorized" }, { status: 401 }));
  const status = await fixture.client.getGoogleAccountState();
  assert.equal(status.available, true);
  assert.equal(status.linked, false);
  assert.equal(status.email, null);
});

async function recoveryFixture() {
  const fixture = clientFixture();
  await fixture.client.initializePlayerProgress();
  cacheLocalPlayerProgress(fixture.storage, { ...fixture.server, coins: 270 });
  let token = "expired";
  let target = "account-a";
  let guestRequests = 0;
  const writes = [];
  fixture.plugins.SecureSession.getToken = async () => ({ value: token });
  fixture.plugins.SecureSession.setToken = async ({ value }) => { token = value; };
  fixture.respond(async (url, options) => {
    if (url.endsWith("/api/account/guest")) {
      guestRequests++;
      return Response.json({ sessionToken: "temporary-guest" });
    }
    if (token === "expired") return Response.json({ error: "unauthorized" }, { status: 401 });
    if (url.endsWith("/api/account/google") && options.method === "POST") {
      return Response.json({
        progress: { ...fixture.server, accountId: target }, sessionToken: target,
        linked: true, switched: true, email: null,
      });
    }
    if (url.endsWith("/api/account/google")) return Response.json({ configured: true, nonce: "synthetic-nonce", linked: true, email: null });
    if (url.endsWith("/api/progress")) return Response.json({ progress: { ...fixture.server, accountId: token } });
    writes.push({ url, token });
    throw new Error("Unexpected progression write during recovery");
  });
  return { ...fixture, writes, target: (value) => { target = value; }, token: () => token, guestRequests: () => guestRequests };
}

test("explicit Google recovery retains pending operations and the local snapshot for the same account", async () => {
  const fixture = await recoveryFixture();
  const operation = { id: crypto.randomUUID(), type: "reward-ad" };
  queue.enqueueProgressOperation(fixture.storage, operation);
  await assert.rejects(fixture.client.initializePlayerProgress(), /account-session-expired/);
  const connected = await fixture.client.connectGoogleAccount();
  assert.equal(connected.progress.accountId, "account-a");
  assert.equal(fixture.guestRequests(), 1);
  assert.equal(fixture.token(), "account-a");
  assert.deepEqual(queue.readProgressOperations(fixture.storage), [operation]);
  assert.equal(JSON.parse(fixture.storage.getItem("tttp-local-state-v3")).snapshot.coins, 270);
  assert.equal((await fixture.client.initializePlayerProgress()).accountId, "account-a");
  assert.deepEqual(fixture.writes, []);
});

test("the wrong Google account cannot adopt a pending queue and the owner can still recover", async () => {
  const fixture = await recoveryFixture();
  const operation = { id: crypto.randomUUID(), type: "reward-ad" };
  queue.enqueueProgressOperation(fixture.storage, operation);
  fixture.target("account-b");
  await assert.rejects(fixture.client.connectGoogleAccount(), /account-progress-conflict/);
  assert.equal(fixture.token(), "account-b");
  assert.equal(fixture.storage.getItem("tttp-cloud-account"), "account-a");
  assert.equal(JSON.parse(fixture.storage.getItem("tttp-local-state-v3")).snapshot.coins, 270);
  await assert.rejects(fixture.client.initializePlayerProgress(), /account-progress-conflict/);
  assert.deepEqual(queue.readProgressOperations(fixture.storage), [operation]);
  fixture.target("account-a");
  assert.equal((await fixture.client.connectGoogleAccount()).progress.accountId, "account-a");
  assert.equal(fixture.token(), "account-a");
  assert.deepEqual(queue.readProgressOperations(fixture.storage), [operation]);
  assert.deepEqual(fixture.writes, []);
});

test("explicit Google recovery may adopt another account when no pending operations exist", async () => {
  const fixture = await recoveryFixture();
  fixture.target("account-b");
  assert.equal((await fixture.client.connectGoogleAccount()).progress.accountId, "account-b");
  assert.equal(fixture.storage.getItem("tttp-cloud-account"), "account-b");
  assert.deepEqual(queue.readProgressOperations(fixture.storage), []);
});

test("HTTP status and Retry-After survive the transport boundary", async () => {
  const fixture = clientFixture();
  fixture.respond(async () => Response.json({ error: "reward-rate-limited" }, { status: 429, headers: { "Retry-After": "75" } }));
  await assert.rejects(fixture.client.grantCloudAdReward(crypto.randomUUID()), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterMs, 75_000);
    return true;
  });
});

test("request deadlines abort stalled fetches and honor an already cancelled caller", async () => {
  await assert.rejects(timeout.withRequestDeadline((signal) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }), null, 5), /aborted/);
  const parent = new AbortController();
  parent.abort();
  await timeout.withRequestDeadline(async (signal) => assert.equal(signal.aborted, true), parent.signal);
});

function previousInstall(storage, operations = []) {
  const snapshot = { ...initialLocalPlayerProgress(), coins: 170, accountId: crypto.randomUUID() };
  delete snapshot.battle;
  storage.setItem("tttp-cloud-account", snapshot.accountId);
  storage.setItem(LOCAL_STATE_KEY, JSON.stringify({ version: 3, snapshot, operations }));
  return snapshot;
}

test("VPS handover separates the pending v53 FIFO from new offline deck edits and survives a lost receipt", async () => {
  const f = clientFixture(true);
  const old = { id: crypto.randomUUID(), type: "purchase", count: 1, collectionId: "ice", progressionVersion: 2 };
  const owner = previousInstall(f.storage, [old]).accountId;
  f.navigator.onLine = false;
  await assert.rejects(f.client.initializePlayerProgress(), /offline/);
  assert.equal(f.requests, 0);
  const local = readLocalPlayerProgress(f.storage);
  const input = { type: "save-build", change: { seat: "x", deck: "fire" }, battleVersion: 1, progressionVersion: 2 };
  const edit = { id: crypto.randomUUID(), type: "progression", input };
  const changed = applyLocalProgressionAction(local, input).progress;
  queue.enqueueProgressOperation(f.storage, edit, changed);
  assert.deepEqual(readLocalState(f.storage).cloud.previous.ids, [old.id]);
  let lost = true;
  const calls = [];
  const respond = (url, options) => {
    const { origin, pathname } = new URL(url);
    const body = JSON.parse(options.body);
    calls.push([origin, pathname, body.operationId ?? body.action]);
    if (origin === origins.LEGACY_ORIGIN) {
      assert.equal(pathname, "/api/store/purchase");
      assert.equal(body.operationId, old.id);
      if (lost) { lost = false; throw new Error("lost-response"); }
      return Response.json({ progress: local });
    }
    if (pathname === "/api/account/transfer" && body.action === "check") return Response.json({ accountId: owner });
    if (pathname === "/api/account/transfer") return Response.json({ progress: local, sessionToken: "new-session", batchId: body.batchId });
    assert.equal(body.operationId, edit.id);
    return Response.json({ progress: changed });
  };
  f.navigator.onLine = true;
  f.respond(respond);
  await assert.rejects(f.client.initializePlayerProgress(), /lost-response/);
  assert.deepEqual(queue.readProgressOperations(f.storage), [old, edit]);
  const restarted = clientFixture(true, f.storage);
  restarted.respond(respond);
  assert.equal((await restarted.client.initializePlayerProgress()).accountId, owner);
  assert.equal(readLocalState(f.storage).cloud.previous, undefined);
  assert.deepEqual(queue.readProgressOperations(f.storage), [edit]);
  assert.equal(readLocalPlayerProgress(f.storage).battle.lineup.x, "fire");
  await restarted.client.sendCloudProgressOperation(edit);
  assert.deepEqual(calls.map(c => c[2]), ["check", old.id, "check", old.id, "transfer", edit.id]);
  assert.equal(calls.at(-1)[0], origins.GAME_ORIGIN);
});

test("no login dialog, guest replacement or lost operation after an unreachable VPS or a wrong transfer owner", async () => {
  const f = clientFixture(true);
  const pending = { id: crypto.randomUUID(), type: "reward-ad" };
  const saved = previousInstall(f.storage, [pending]);
  let dialogs = 0;
  f.plugins.GoogleAuth.signIn = () => { dialogs++; };
  f.respond(() => { throw new Error("unreachable"); });
  await assert.rejects(f.client.initializePlayerProgress(), /unreachable/);
  f.respond(url => {
    assert.equal(url, origins.GAME_ORIGIN + "/api/account/transfer");
    return Response.json({ accountId: crypto.randomUUID() });
  });
  await assert.rejects(f.client.initializePlayerProgress(), /profile-confirmation-required/);
  assert.equal(dialogs, 0);
  assert.equal(readLocalPlayerProgress(f.storage).accountId, saved.accountId);
  assert.deepEqual(queue.readProgressOperations(f.storage), [pending]);
  assert.equal(readLocalPlayerProgress(f.storage).coins, 170);
});

test("an interrupted VPS token replacement must leave the handover retryable for the same player", async () => {
  const f = clientFixture(true);
  const saved = previousInstall(f.storage);
  const progress = readLocalPlayerProgress(f.storage);
  let replacement = 0;
  f.respond(() => Response.json({ progress, sessionToken: "new-session" }));
  f.plugins.SecureSession.setToken = async () => {
    replacement++;
    if (replacement === 1) throw new Error("vault-unavailable");
  };
  await assert.rejects(f.client.initializePlayerProgress(), /vault-unavailable/);
  assert.equal(readLocalState(f.storage).cloud.previous.owner, saved.accountId);
  assert.equal((await f.client.initializePlayerProgress()).accountId, saved.accountId);
  assert.equal(replacement, 2);
  assert.deepEqual(readLocalState(f.storage).cloud, { version: 1 });
});

test("a previous Google profile must match the saved owner before a new session can replace it", async () => {
  const f = clientFixture(true);
  const saved = previousInstall(f.storage);
  const success = readLocalPlayerProgress(f.storage);
  const tokens = [];
  f.plugins.SecureSession.setToken = async options => { tokens.push(options.value); };
  let correct = false;
  f.respond((url, options) => {
    assert.equal(url, origins.GAME_ORIGIN + "/api/account/transfer");
    assert.equal(options.headers.Authorization, undefined);
    const input = JSON.parse(options.body);
    assert.equal(input.accountId, saved.accountId);
    if (input.action === "challenge") return Response.json({ nonce: "bound", ticket: "one-use" });
    assert.equal(input.ticket, "one-use");
    return Response.json({ progress: correct ? success : { ...success, accountId: crypto.randomUUID() }, sessionToken: "restored" });
  });
  await assert.rejects(f.client.connectGoogleAccount(), /profile-confirmation-required/);
  assert.equal(tokens.length, 0);
  assert.equal(f.storage.getItem("tttp-cloud-account"), saved.accountId);
  correct = true;
  assert.equal((await f.client.connectGoogleAccount()).progress.accountId, saved.accountId);
  assert.deepEqual(tokens, ["restored"]);
});

test("newer transfer metadata stays untouched if this client cannot understand it", async () => {
  const f = clientFixture(true);
  const raw = JSON.stringify({ version: 3, snapshot: null, operations: [], cloud: { version: 5 } });
  f.storage.setItem(LOCAL_STATE_KEY, raw);
  await assert.rejects(f.client.initializePlayerProgress(), /invalid-cloud-state/);
  assert.equal(f.requests, 0);
  assert.equal(f.storage.getItem(LOCAL_STATE_KEY), raw);
});

test("a missing final handover receipt keeps the whole old queue, without repeating acknowledged legacy writes", async () => {
  const f = clientFixture(true);
  const old = [{ id: crypto.randomUUID(), type: "purchase", count: 1, collectionId: "ice", progressionVersion: 2 },
    { id: crypto.randomUUID(), type: "profile", input: { nickname: "Original" } }];
  const saved = previousInstall(f.storage, old);
  const progress = readLocalPlayerProgress(f.storage);
  const calls = [];
  let verifications = 0;
  let committed = false;
  const transfers = [];
  function respond(url, options) {
    const body = JSON.parse(options.body);
    if (url.startsWith(origins.LEGACY_ORIGIN)) {
      calls.push(body.operationId ?? body.nickname);
      return Response.json({ progress });
    }
    if (body.action === "check") {
      verifications++;
      return Response.json({ accountId: saved.accountId });
    }
    transfers.push(body.batchId);
    if (!committed) throw new Error("lost-final-response");
    return Response.json({ progress, batchId: body.batchId, sessionToken: "confirmed" });
  }
  f.respond(respond);
  await assert.rejects(f.client.initializePlayerProgress(), /lost-final-response/);
  assert.deepEqual(queue.readProgressOperations(f.storage), old);
  const current = { id: crypto.randomUUID(), type: "profile", input: { nickname: "Latest" } };
  queue.enqueueProgressOperation(f.storage, current);
  assert.deepEqual(queue.readProgressOperations(f.storage), [...old, current]);
  const next = clientFixture(true, f.storage);
  next.respond(respond);
  committed = true;
  await next.client.initializePlayerProgress();
  assert.equal(verifications, 1);
  assert.deepEqual(calls, [old[0].id, "Original"]);
  assert.ok(transfers[0] && transfers[0] === transfers[1]);
  assert.deepEqual(queue.readProgressOperations(f.storage), [current]);
});

test("expiry during an old replay preserves the same command and still allows local play", async () => {
  const f = clientFixture(true);
  const operation = { id: crypto.randomUUID(), type: "reward-ad" };
  const saved = previousInstall(f.storage, [operation]);
  f.respond(url => url.startsWith(origins.LEGACY_ORIGIN)
    ? Response.json({ error: "unauthorized" }, { status: 401 })
    : Response.json({ accountId: saved.accountId }));
  await assert.rejects(f.client.initializePlayerProgress(), error => {
    assert.equal(errors.classifyProgressError(error), "offline");
    assert.equal(errors.progressRetryDelay(error, 0), null);
    return true;
  });
  assert.deepEqual(queue.readProgressOperations(f.storage), [operation]);
});

test("a replay completion after account deletion cannot acknowledge or recreate its queue", async () => {
  const f = clientFixture(true);
  const saved = previousInstall(f.storage, [{ id: crypto.randomUUID(), type: "reward-ad" }]);
  const started = deferred(), late = deferred();
  f.respond(url => {
    if (url.startsWith(origins.LEGACY_ORIGIN)) { started.resolve(); return late.promise; }
    return Response.json({ accountId: saved.accountId });
  });
  const migrating = f.client.initializePlayerProgress();
  await started.promise;
  await f.client.clearDeletedAccount();
  late.resolve(Response.json({ progress: saved }));
  await assert.rejects(migrating, /session-changed/);
  assert.equal(f.storage.getItem(LOCAL_STATE_KEY), null);
  assert.equal(f.storage.getItem("tttp-cloud-account"), null);
});

test("a throttled background handover remains playable while actual reward quotas stay blocked", async () => {
  const f = clientFixture(true);
  previousInstall(f.storage);
  f.respond(() => Response.json({ error: "rate-limited" }, { status: 429, headers: { "Retry-After": "100" } }));
  await assert.rejects(f.client.initializePlayerProgress(), error =>
    errors.classifyProgressError(error) === "offline" && errors.progressRetryDelay(error, 0) === 100_000);
  await assert.rejects(f.client.grantCloudAdReward(crypto.randomUUID()), error =>
    errors.classifyProgressError(error) === "rate-limited" && errors.progressRetryDelay(error, 0) === 100_000);
});

test("a batch receipt for another device never rotates the secure session or clears the old queue", async () => {
  const f = clientFixture(true);
  const pending = { id: crypto.randomUUID(), type: "reward-ad" };
  const saved = previousInstall(f.storage, [pending]);
  const progress = readLocalPlayerProgress(f.storage);
  let rotations = 0;
  f.plugins.SecureSession.setToken = async () => { rotations++; };
  f.respond((url, options) => {
    if (JSON.parse(options.body).action === "check") return Response.json({ accountId: saved.accountId });
    if (url.startsWith(origins.LEGACY_ORIGIN)) return Response.json({ progress });
    return Response.json({ progress, batchId: crypto.randomUUID(), sessionToken: "wrong-batch" });
  });
  await assert.rejects(f.client.initializePlayerProgress(), /profile-confirmation-required/);
  assert.deepEqual(queue.readProgressOperations(f.storage), [pending]);
  assert.equal(rotations, 0);
});

test("an interrupted confirmation after vault rotation resumes at the VPS and retains the original Google owner", async () => {
  const f = clientFixture(true);
  const saved = previousInstall(f.storage);
  const progress = readLocalPlayerProgress(f.storage);
  let rotated = false;
  const setItem = f.storage.setItem;
  f.storage.setItem = (key, value) => {
    if (rotated && key === LOCAL_STATE_KEY) throw new Error("quota");
    setItem(key, value);
  };
  f.plugins.SecureSession.setToken = async () => { rotated = true; };
  f.respond(() => Response.json({ progress, restore: true, sessionToken: "new-session" }));
  await assert.rejects(f.client.initializePlayerProgress(), /quota/);
  f.storage.setItem = setItem;
  const next = clientFixture(true, f.storage);
  next.plugins.SecureSession.getToken = async () => ({ value: "new-session" });
  next.respond((url, options) => {
    assert.equal(url, origins.GAME_ORIGIN + "/api/account/transfer");
    assert.equal(options.headers.Authorization, "Bearer new-session");
    return Response.json({ progress, restore: true });
  });
  await next.client.initializePlayerProgress();
  assert.deepEqual(readLocalState(f.storage).cloud, { version: 1, restoreOwner: saved.accountId });
  next.respond(() => Response.json({ error: "unauthorized" }, { status: 401 }));
  assert.equal((await next.client.getGoogleAccountState()).restore, true);
});

test("an unreadable native entry cannot be treated as an empty vault before or after adopting the account", async () => {
  for (const known of [false, true]) {
    const f = clientFixture(true);
    if (known) previousInstall(f.storage);
    let writes = 0;
    f.plugins.SecureSession.getToken = async () => { throw new Error("unreadable"); };
    f.plugins.SecureSession.setToken = f.plugins.SecureSession.removeToken = () => { writes++; };
    await assert.rejects(f.client.initializePlayerProgress(), error =>
      error instanceof errors.ProgressRequestError && error.message === "native-session-unavailable" &&
      errors.progressRetryDelay(error, 0) > 0);
    assert.equal((await f.client.getGoogleAccountState()).available, true);
    assert.equal(f.requests, 0);
    assert.equal(writes, 0);
  }
});

test("old owner recovery remains available with the metadata endpoint offline", async () => {
  const f = clientFixture(true);
  previousInstall(f.storage);
  transfer.prepareTransfer(f.storage);
  f.respond(() => { throw new Error("offline"); });
  const state = await f.client.getGoogleAccountState();
  assert.equal(state.available, true);
  assert.equal(state.restore, true);
  assert.equal(state.linked, false);
});

test("the normal VPS sign-in searches for an existing profile before linking a blank installation", async () => {
  const f = clientFixture(true);
  await f.client.initializePlayerProgress();
  const calls = [];
  const previous = { ...f.server, accountId: crypto.randomUUID(), coins: 807 };
  f.respond((url, options) => {
    const body = JSON.parse(options.body ?? "{}");
    calls.push([url, body.action]);
    assert.equal(url, origins.GAME_ORIGIN + "/api/account/transfer");
    assert.equal(options.headers.Authorization, "Bearer synthetic-test-token");
    if (body.action === "challenge") return Response.json({ ticket: "single-use", nonce: "bound" });
    assert.equal(body.ticket, "single-use");
    assert.equal(body.accountId, undefined);
    return Response.json({ progress: previous, sessionToken: "restored", linked: true });
  });
  const result = await f.client.connectGoogleAccount();
  assert.equal(result.progress.coins, 807);
  assert.deepEqual(calls.map(call => call[1]), ["challenge", "google"]);
  assert.equal(f.storage.getItem("tttp-cloud-account"), previous.accountId);
});

test("recovered Google sessions with a previous purchase return to the ordinary retry and conflict handler", async () => {
  const f = clientFixture(true);
  const old = { id: crypto.randomUUID(), type: "purchase", count: 1, collectionId: "ice", progressionVersion: 2 };
  const saved = previousInstall(f.storage, [old]);
  let writes = 0;
  let stored;
  f.plugins.SecureSession.setToken = async ({ value }) => { stored = value; };
  f.plugins.SecureSession.getToken = async () => ({ value: stored });
  f.respond((url, options) => {
    const body = JSON.parse(options.body ?? "{}");
    if (url.startsWith(origins.LEGACY_ORIGIN)) {
      writes++;
      assert.equal(options.headers.Authorization, "Bearer restored-old");
      assert.equal(body.operationId, old.id);
      return Response.json({ error: "insufficient-coins" }, { status: 409 });
    }
    if (body.action === "challenge") return Response.json({ ticket: "single-use", nonce: "bound" });
    if (body.action === "check") return Response.json({ accountId: saved.accountId });
    assert.equal(body.accountId, saved.accountId);
    assert.equal(body.pending, true);
    return Response.json({ accountId: saved.accountId, legacySession: "restored-old" });
  });
  assert.equal((await f.client.connectGoogleAccount()).resumeTransfer, true);
  assert.equal(writes, 0);
  await assert.rejects(f.client.initializePlayerProgress(), /insufficient-coins/);
  assert.equal(writes, 1);
  assert.deepEqual(queue.readProgressOperations(f.storage), [old]);
});

test("an interrupted first vault write is not erased when the account cache has not been written yet", async () => {
  const f = clientFixture(true);
  let rotations = 0;
  f.plugins.SecureSession.setToken = f.plugins.SecureSession.removeToken = async () => { rotations++; };
  f.respond(() => Response.json({ error: "unauthorized" }, { status: 401 }));
  await assert.rejects(f.client.initializePlayerProgress(), /profile-confirmation-required/);
  assert.equal(rotations, 0);
  assert.equal(f.requests, 1);
  assert.equal(f.storage.getItem("tttp-cloud-account"), null);
});

test("a genuinely empty Android vault can still create an account on the VPS and start syncing", async () => {
  const f = clientFixture(true);
  let saved;
  f.plugins.SecureSession.getToken = async () => ({ value: saved });
  f.plugins.SecureSession.setToken = async ({ value }) => { saved = value; };
  f.respond((url, init) => {
    if (url.endsWith("/api/account/guest")) return Response.json({ sessionToken: "first" }, { status: 201 });
    if (!saved) return Response.json({ error: "unauthorized" }, { status: 401 });
    assert.equal(init.headers.Authorization, "Bearer first");
    return Response.json({ progress: f.server });
  });
  assert.equal((await f.client.initializePlayerProgress()).accountId, f.server.accountId);
  assert.equal(f.storage.getItem("tttp-cloud-account"), f.server.accountId);
});

test("lost Google rotation replies permit an explicit retry but never move a queued purchase to another account", async () => {
  for (const queued of [true, false]) {
    const f = clientFixture(true);
    await f.client.initializePlayerProgress();
    const saved = f.server;
    const purchase = { id: crypto.randomUUID(), type: "purchase", count: 1, collectionId: "ice", progressionVersion: 2 };
    let rotations = 0;
    f.plugins.SecureSession.setToken = async () => { rotations++; };
    let lost = true;
    f.respond((url, options) => {
      if (url.endsWith("/api/progress")) return Response.json({ error: "unauthorized" }, { status: 401 });
      const body = JSON.parse(options.body);
      if (queued) assert.equal(body.accountId, saved.accountId);
      else assert.equal(body.accountId, undefined);
      if (body.action === "challenge") return Response.json({ nonce: "bound", ticket: "ticket" });
      if (lost) { lost = false; throw new Error("lost"); }
      return Response.json({ progress: { ...saved, accountId: "confirmed-other" }, sessionToken: "recovered" });
    });
    if (queued) queue.enqueueProgressOperation(f.storage, purchase);
    await assert.rejects(f.client.connectGoogleAccount(true), /lost/);
    if (!queued) {
      assert.equal(queue.accountSelectionPending(f.storage), true);
      assert.throws(() => queue.enqueueProgressOperation(f.storage, purchase), /account-transition-pending/);
    }
    await assert.rejects(f.client.initializePlayerProgress(), /account-session-expired/);
    if (queued) {
      await assert.rejects(f.client.connectGoogleAccount(true), /profile-confirmation-required/);
      assert.equal(rotations, 0);
      assert.deepEqual(queue.readProgressOperations(f.storage), [purchase]);
      assert.equal(f.storage.getItem("tttp-cloud-account"), saved.accountId);
    } else {
      const result = await f.client.connectGoogleAccount(true);
      assert.equal(result.progress.accountId, "confirmed-other");
      assert.throws(() => cacheLocalPlayerProgress(f.storage, saved), /unconfirmed-progress-owner/);
      assert.equal(queue.accountSelectionPending(f.storage), true);
      cacheLocalPlayerProgress(f.storage, result.progress);
      assert.equal(queue.accountSelectionPending(f.storage), false);
      assert.equal(rotations, 1);
    }
  }
});

test("only the current sync decision goes on the wire, never a stored instruction to skip", async () => {
  const f = clientFixture(true);
  const sent = [];
  f.respond(async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push([new URL(url).pathname, body.operationId, body.reconcile]);
    return Response.json({ progress: f.server, operationId: body.operationId });
  });
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const cmd = { type: "progression", id: a, input: { type: "take-path", reconcile: { keep: "reward-unavailable" } } };
  const decision = { owner: f.server.accountId, id: a, v: 1, keep: "reward-unavailable" };
  const pack = { type: "purchase", id: b, count: 5, collectionId: "tiers-v1/ice", progressionVersion: 2 };
  const skip = { ...decision, id: b, keep: "insufficient-coins" };
  await f.client.sendCloudProgressOperation(cmd);
  const result = await f.client.sendCloudProgressOperation(cmd, decision);
  assert.equal(result.operationId, a);
  await f.client.sendCloudProgressOperation(pack, skip);
  assert.deepEqual(sent, [["/api/progression", a, undefined], ["/api/progression", a, decision], ["/api/store/purchase", b, skip]]);
});
