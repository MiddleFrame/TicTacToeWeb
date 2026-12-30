import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { jwtVerify } from "jose";
import { COLLECTIONS } from "../../app/game/collections.ts";
import { productFor, PURCHASE_OPTION } from "../../app/game/pass-products.ts";
import { applyLocalProgressionAction, initialLocalPlayerProgress } from "../../app/game/local-player-progress.ts";
import { createPublisher, verifyPurchase } from "../../vps/billing/publisher.mjs";
import { createReceipts, validPurchase } from "../../vps/billing/receipts.mjs";
import { openBilling } from "../../vps/billing/service.mjs";
import { extendSchema, transaction } from "../../vps/sqlite.mjs";
import { writeProgress } from "../../vps/player.mjs";
import { gameStore, addPlayer } from "../helpers/season-store.mjs";

const schema = readFileSync(new URL("../../vps/billing/001.sql", import.meta.url), "utf8");
const item = { product: productFor("ice"), token: "fixture-purchase.27" };
const pack = (binding, status = "PURCHASED") => ({
  obfuscatedExternalAccountId: binding,
  purchaseStateContext: { purchaseState: status },
  acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
  productLineItem: [{ productId: item.product, productOfferDetails: {
    quantity: 1, refundableQuantity: 1, purchaseOptionId: PURCHASE_OPTION,
    consumptionState: "CONSUMPTION_STATE_YET_TO_BE_CONSUMED",
  } }],
});

function fixtures(t) {
  const db = gameStore(t);
  const first = addPlayer(db);
  const second = addPlayer(db, "two");
  const secret = randomBytes(32);
  const status = { response: pack(first.binding), ack: 0 };
  const client = {
    async purchase(token) {
      assert.equal(token, item.token);
      return status.response;
    },
    async acknowledge(product, token) {
      assert.equal(product, item.product);
      assert.equal(token, item.token);
      assert.equal(db.isTransaction, false);
      assert.equal(db.prepare("SELECT count(*) AS n FROM play_receipts").get().n, 1);
      status.ack++;
    },
    async check() { return true; },
    authorized() { return true; },
    close() {},
  };
  extendSchema(db, "play", [schema]);
  const receipts = createReceipts(db, client, secret);
  const passes = () => JSON.parse(db.prepare("SELECT state FROM element_progress WHERE user_id='one'").get().state).passes;
  const count = (table) => db.prepare("SELECT count(*) AS n FROM " + table).get().n;
  t.after(() => receipts.close());
  return { db, first, second, client, status, receipts, secret, passes, count };
}

test("all seven permanent products are distinct, legacy client activation is locked down", () => {
  const ids = COLLECTIONS.map(c => productFor(c.id));
  assert.equal(new Set(ids).size, 7);
  assert.ok(ids.every(id => /^tttp_pass_[a-z]+_v1$/.test(id)));
  assert.equal(productFor("toString"), null);
  assert.throws(() => applyLocalProgressionAction(initialLocalPlayerProgress(), {
    type: "activate-test-premium", collectionId: "ice",
  }), /unknown-progression-action/);
  assert.ok(!validPurchase({ ...item, price: 1 }));
  assert.ok(!validPurchase({ ...item, token: "../../other" }));
});

test("Play V2 requires the bound owner, exact line item and non-consumable buy option", () => {
  assert.throws(() => verifyPurchase(pack("A"), "B", item.product), /purchase-account/);
  assert.throws(() => verifyPurchase(pack("A"), "A", productFor("echo")), /purchase-invalid/);
  const many = pack("A");
  many.productLineItem.push(many.productLineItem[0]);
  assert.throws(() => verifyPurchase(many, "A", item.product), /purchase-invalid/);
  for (const change of [{ quantity: 2 }, { purchaseOptionId: "other" }, { rentOfferDetails: {} },
    { preorderOfferDetails: {} }, { consumptionState: "CONSUMPTION_STATE_CONSUMED" }, { refundableQuantity: undefined }]) {
    const data = pack("A");
    Object.assign(data.productLineItem[0].productOfferDetails, change);
    assert.throws(() => verifyPurchase(data, "A", item.product), /purchase-invalid/);
  }
  assert.throws(() => verifyPurchase(pack("A", "BOGUS"), "A", item.product), /purchase-invalid/);
});

test("one token grants once before acknowledgment, replays and a refund affect only the targeted entitlement", async t => {
  const { db, first, second, status, receipts, passes, count } = fixtures(t);
  status.response = pack(first.binding, "PENDING");
  assert.equal((await receipts.verify(first, item)).status, "pending");
  assert.equal(count("play_receipts"), 0);
  status.response = pack(first.binding);
  const results = await Promise.all([receipts.verify(first, item), receipts.verify(first, item)]);
  assert.deepEqual(results.map(r => r.status), ["active", "active"]);
  assert.equal(status.ack, 1);
  assert.equal(passes().ice.paidSource, "play");
  assert.equal(passes().regular.premium, false);
  assert.equal(db.prepare("SELECT coins FROM wallets WHERE user_id='one'").get().coins, 100);
  assert.ok(!Buffer.from(db.prepare("SELECT encrypted FROM play_receipts").get().encrypted).includes(item.token));
  await receipts.verify(first, item);
  await assert.rejects(receipts.verify(second, item), /purchase-account/);
  status.response = pack(second.binding);
  await assert.rejects(receipts.verify(second, item), /purchase-account/);
  assert.equal(count("progression_operations"), 1);
  status.response = pack(first.binding);
  status.response.productLineItem[0].productOfferDetails.refundableQuantity = 0;
  assert.equal((await receipts.verify(first, item)).status, "revoked");
  status.response = pack(first.binding);
  assert.equal((await receipts.verify(first, item)).status, "revoked");
  assert.equal(passes().ice.premium, false);
  assert.equal(db.prepare("SELECT encrypted FROM play_receipts").get().encrypted, null);
  assert.equal(status.ack, 1);
  assert.equal(count("progression_operations"), 2);
});

test("the shop lists only this player's active Play products, including after server-side reversal", async t => {
  const { db, first, second, client, status, receipts, secret } = fixtures(t);
  const billing = openBilling(db, schema, { secret }, () => client);
  t.after(() => billing.close());
  const shop = player => billing.request({ player, session: player.session, body: null,
    url: new URL("https://local/api/billing/google") });
  assert.deepEqual((await shop(first)).owned, []);
  await receipts.verify(first, item);
  assert.deepEqual((await shop(first)).owned, [item.product]);
  assert.deepEqual((await shop(second)).owned, []);
  status.response = pack(first.binding, "CANCELLED");
  await receipts.verify(first, item);
  assert.deepEqual((await shop(first)).owned, []);
});

test("verification rollback, durable acknowledgement retry after restart, cancellation and old premium coexist", async t => {
  const { db, first, client, status, receipts, passes, count, secret } = fixtures(t);
  transaction(db, () => writeProgress(db, first.id, "server/fixture", 50, (state) => {
    state.passes.ice.premium = true;
    state.passes.ice.claimed.push("3:premium");
    return { previous: true };
  }));
  db.exec("CREATE TRIGGER broken BEFORE UPDATE ON element_progress BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  await assert.rejects(receipts.verify(first, item), /interrupted/);
  assert.equal(count("play_receipts"), 0);
  assert.equal(status.ack, 0);
  db.exec("DROP TRIGGER broken");
  const ack = client.acknowledge;
  client.acknowledge = async () => { throw new Error("offline"); };
  assert.equal((await receipts.verify(first, item)).status, "confirming");
  assert.equal(passes().ice.paidSource, "both");
  receipts.close();
  extendSchema(db, "play", [schema]);
  client.acknowledge = ack;
  let time = Date.now() + 120_000;
  const restart = createReceipts(db, client, secret, () => time);
  await restart.reconcile();
  assert.equal(status.ack, 1);
  assert.equal(count("progression_operations"), 2);
  status.response = pack(first.binding, "CANCELLED");
  time += 7 * 3_600_000;
  await restart.reconcile();
  assert.equal(passes().ice.premium, true);
  assert.equal(passes().ice.paidSource, undefined);
  assert.deepEqual(passes().ice.claimed, ["3:premium"]);
  assert.equal(count("progression_operations"), 3);
  db.prepare("DELETE FROM users WHERE id=?").run(first.id);
  assert.equal(count("play_receipts"), 0);
  restart.close();
});

test("a session revoked mid-verification cannot claim, an identity awaiting transfer cannot buy", async t => {
  const { db, first, client, status, receipts, secret, count } = fixtures(t);
  const store = openBilling(db, schema, { secret }, () => client);
  t.after(() => store.close());
  const context = { player: first, session: first.session, body: null, url: new URL("https://local/api/billing/google") };
  assert.equal((await store.request(context)).binding, first.binding);
  const guest = { ...first, binding: null, pending: true };
  assert.equal((await store.request({ ...context, player: guest })).linked, false);
  const pending = Promise.withResolvers();
  client.purchase = () => pending.promise;
  const flight = receipts.verify(first, item);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(first.id);
  pending.resolve(status.response);
  await assert.rejects(flight, /unauthorized/);
  assert.equal(count("play_receipts"), 0);
});

test("the publisher signs service authentication, verifies through V2 and acknowledges through the matching package", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const calls = [];
  const issuer = "fixture@google.test";
  const api = createPublisher({ key: privateKey, issuer }, async (url, init) => {
    assert.equal(init.redirect, "error");
    calls.push(url);
    if (url === "https://oauth2.googleapis.com/token") {
      const { payload } = await jwtVerify(init.body.get("assertion"), publicKey, { issuer, audience: url });
      assert.equal(payload.scope, "https://www.googleapis.com/auth/androidpublisher");
      return Response.json({ access_token: "unit", expires_in: 3600 });
    }
    assert.equal(init.headers.Authorization, "Bearer unit");
    if (init.method === "GET") return Response.json(pack("A"));
    return new Response(null, { status: 204 });
  });
  await Promise.all([api.ready(), api.ready()]);
  await api.purchase("a/b");
  await api.acknowledge(item.product, "a/b");
  assert.equal(calls.length, 3);
  const base = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.MiddleFrame.Tictactoe/purchases/";
  assert.equal(calls[1], base + "productsv2/tokens/a%2Fb");
  assert.equal(calls[2], base + "products/" + item.product + "/tokens/a%2Fb:acknowledge");
  api.close();
  await assert.rejects(api.ready(), /store-unavailable/);
});

test("overlapping Play replies keep the latest retry deadline without extending it on status polls", async t => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const start = Date.UTC(2001, 0, 1);
  const limit = { status: 429, headers: { "Retry-After": "120" } };
  const brief = { status: 503, headers: { "Retry-After": "5" } };
  const dated = { status: 429, headers: { "Retry-After": new Date(start + 120_000).toUTCString() } };

  for (const [name, first, last, deadline] of [
    ["shorter second reply", limit, brief, 120_000],
    ["HTTP date after a short wait", brief, dated, 120_000],
    ["missing header on late failure", limit, { status: 503 }, 120_000],
    ["later deadline despite a shorter delay", limit, { status: 503, headers: { "Retry-After": "119" } }, 121_000],
  ]) {
    await t.test(name, async t => {
      let now = start;
      let sent = 0;
      const calls = [];
      const remote = async url => {
        sent++;
        if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
        if (url.includes("voidedpurchases")) return new Response(null);
        const pending = Promise.withResolvers();
        calls.push(pending);
        return calls.length <= 2 ? pending.promise : Response.json(pack("A"));
      };
      const api = createPublisher({ key: privateKey, issuer: "fixture@test.invalid" }, remote, () => now);
      t.after(() => api.close());
      assert.equal(await api.check(), true);
      const read = assert.rejects(api.purchase("fixture-A"), /store-unavailable/);
      const ack = assert.rejects(api.acknowledge(item.product, "fixture-B"), /store-unavailable/);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls.length, 2);
      calls[0].resolve(new Response(null, first));
      await read;
      now += 2000;
      calls[1].resolve(new Response(null, last));
      await ack;

      const before = sent;
      for (const elapsed of [15_000, 75_000, deadline - 1]) {
        now = start + elapsed;
        await assert.rejects(api.purchase("fixture-A"), /store-unavailable/);
        await assert.rejects(api.acknowledge(item.product, "fixture-B"), /store-unavailable/);
        assert.equal(await api.check(), false);
        assert.equal(sent, before);
      }
      now = start + deadline;
      assert.equal(await api.check(), true);
      await api.purchase("fixture-A");
      assert.equal(calls.length, 3);
    });
  }
});

test("only a 401 for the active Play credential can invalidate its successful check", async t => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let now = Date.now();
  let issued = 0;
  let checks = 0;
  const started = Promise.withResolvers();
  const late = Promise.withResolvers();
  const remote = async (url, init) => {
    if (url.startsWith("https://oauth2.googleapis.com")) {
      issued++;
      return Response.json({ access_token: "unit-" + issued, expires_in: issued === 1 ? 60 : 3600 });
    }
    if (url.includes("voidedpurchases")) {
      checks++;
      return new Response(null);
    }
    if (init.headers.Authorization === "Bearer unit-1") {
      started.resolve();
      return late.promise;
    }
    return new Response(null, { status: 401 });
  };
  const api = createPublisher({ key: privateKey, issuer: "fixture@test.invalid" }, remote, () => now);
  t.after(() => api.close());
  assert.equal(await api.check(), true);
  now += 14_000;
  const older = assert.rejects(api.purchase("fixture-A"), /store-unavailable/);
  await started.promise;
  now += 1000;
  assert.equal(await api.check(), true);
  assert.equal(issued, 2);
  assert.equal(checks, 2);
  late.resolve(new Response(null, { status: 401 }));
  await older;
  assert.equal(api.authorized(), true);
  await assert.rejects(api.acknowledge(item.product, "fixture-B"), /store-unavailable/);
  assert.equal(issued, 2);
  assert.equal(await api.check(), false);
  now += 60_000;
  assert.equal(await api.check(), true);
  assert.equal(issued, 3);
  assert.equal(checks, 3);
});

test("a refreshed OAuth token cannot inherit a Play check during a probe, after a 404 or on a receipt-first refresh", async t => {
  const { privateKey: key } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let now = Date.now();
  let issued = 0;
  let checks = 0;
  const started = Promise.withResolvers();
  const late = Promise.withResolvers();
  const api = createPublisher({ key, issuer: "fixture@test.invalid" }, async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) {
      issued++;
      return Response.json({ access_token: "unit-" + issued, expires_in: issued === 1 ? 60 : 240 });
    }
    if (!url.includes("voidedpurchases")) return new Response(null, { status: 404 });
    checks++;
    if (checks === 2) {
      started.resolve();
      return late.promise;
    }
    return new Response(null, { status: checks === 3 ? 404 : 200 });
  }, () => now);
  t.after(() => api.close());
  assert.equal(await api.check(), true);
  now += 15_000;
  const pending = api.check();
  await started.promise;
  assert.equal(issued, 2);
  assert.equal(api.authorized(), false);
  const overlapping = api.check();
  late.resolve(new Response(null, { status: 404 }));
  assert.deepEqual(await Promise.all([pending, overlapping]), [false, false]);
  now += 60_000;
  assert.equal(await api.check(), false);
  assert.equal(checks, 3);
  now += 60_000;
  assert.equal(await api.check(), true);
  now += 75_000;
  await assert.rejects(api.purchase(item.token), { message: "store-unavailable", status: 503 });
  assert.equal(issued, 3);
  assert.equal(api.authorized(), false);
  assert.equal(await api.check(), true);
  assert.equal(checks, 5);
});

test("closing the Play client while a response body is pending rejects the late result", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  for (const stage of ["oauth", "purchase"]) {
    const reading = Promise.withResolvers();
    const body = Promise.withResolvers();
    const remote = async url => {
      const oauth = url.startsWith("https://oauth2.googleapis.com");
      const data = oauth ? { access_token: "unit", expires_in: 3600 } : pack("A");
      if (stage === "purchase" && oauth) return Response.json(data);
      return {
        status: 200, ok: true,
        async json() {
          reading.resolve();
          await body.promise;
          return data;
        },
      };
    };
    const api = createPublisher({ key: privateKey, issuer: "fixture@test.invalid" }, remote);
    const task = stage === "oauth" ? api.ready() : api.purchase(item.token);
    await reading.promise;
    api.close();
    body.resolve();
    await assert.rejects(task, /store-unavailable/);
    assert.equal(api.authorized(), false);
  }
});

test("a Play probe interrupted by a quota pause can retry on time, an actual failed probe keeps its cooldown", async t => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let now = Date.now();
  let checks = 0;
  let issued = 0;
  const reading = Promise.withResolvers();
  const response = Promise.withResolvers();
  const renewing = Promise.withResolvers();
  const token = Promise.withResolvers();
  const remote = async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) {
      if (++issued === 1) return Response.json({ access_token: "unit-1", expires_in: 345 });
      renewing.resolve();
      return token.promise;
    }
    if (url.includes("voidedpurchases")) {
      if (++checks === 2) return new Response(null, { status: 503, headers: { "Retry-After": "5" } });
      return new Response(null);
    }
    reading.resolve();
    return response.promise;
  };
  const api = createPublisher({ key: privateKey, issuer: "fixture@test.invalid" }, remote, () => now);
  t.after(() => api.close());
  assert.equal(await api.check(), true);
  now += 299_000;
  const purchase = assert.rejects(api.purchase(item.token), /store-unavailable/);
  await reading.promise;
  now += 1000;
  const status = api.check();
  await renewing.promise;
  response.resolve(new Response(null, { status: 429, headers: { "Retry-After": "5" } }));
  await purchase;
  token.resolve(Response.json({ access_token: "unit-2", expires_in: 3600 }));
  assert.equal(await status, false);
  now += 4999;
  assert.equal(await api.check(), false);
  assert.equal(checks, 1);
  now++;
  assert.equal(await api.check(), false);
  assert.equal(checks, 2);
  now += 59_999;
  assert.equal(await api.check(), false);
  assert.equal(checks, 2);
  now++;
  assert.equal(await api.check(), true);
  assert.equal(checks, 3);
});

test("scheduled Play retries count a real 429 once and resume without manual restoration", async t => {
  const { db, first, second, secret } = fixtures(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let now = Date.now();
  const start = now;
  const reading = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const other = { ...item, token: "fixture-purchase.28" };
  let reads = 0;
  let acks = 0;
  const remote = async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
    if (url.includes("voidedpurchases")) return new Response(null);
    if (url.endsWith(":acknowledge")) {
      if (++acks === 1) return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
      return new Response(null, { status: 204 });
    }
    reads++;
    if (url.endsWith(other.token)) {
      reading.resolve();
      await resume.promise;
      return Response.json(pack(second.binding));
    }
    return Response.json(pack(first.binding));
  };
  const api = createPublisher({ key: privateKey, issuer: "fixture@test.invalid" }, remote, () => now);
  const receipts = createReceipts(db, api, secret, () => now);
  t.after(() => receipts.close());
  const rows = () => db.prepare("SELECT errors,acknowledged FROM play_receipts ORDER BY user_id").all()
    .map(r => [r.errors, r.acknowledged]);
  assert.equal(await api.check(), true);
  const delayed = receipts.verify(second, other);
  await reading.promise;
  assert.equal((await receipts.verify(first, item)).status, "confirming");
  resume.resolve();
  assert.equal((await delayed).status, "confirming");
  for (let elapsed = 15; elapsed < 120; elapsed += 15) {
    now = start + elapsed * 1000;
    assert.equal(await api.check(), false);
    await receipts.reconcile();
    assert.deepEqual(rows(), [[1, 0], [0, 0]]);
    assert.equal(reads, 2);
    assert.equal(acks, 1);
  }
  now = start + 120_000;
  assert.equal(await api.check(), true);
  await receipts.reconcile();
  assert.deepEqual(rows(), [[0, 1], [0, 1]]);
  assert.equal(reads, 4);
  assert.equal(acks, 3);
  assert.equal(db.prepare("SELECT count(*) n FROM progression_operations").get().n, 2);
});

test("a permanent visual pass gives no legacy premium claims to a version 54 client", async t => {
  const { first, receipts, passes } = fixtures(t);
  await receipts.verify(first, item);
  const pass = passes().ice;
  assert.equal(pass.premium, false);
  assert.equal(pass.paidSource, "play");
});

test("OAuth alone cannot enable sales, a Publisher denial pauses checkout and keeps recovery possible", async t => {
  const { db, first, secret } = fixtures(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let allowed = false;
  let receiptsAllowed = true;
  let canAck = false;
  let checks = 0;
  let now = Date.now();
  const publisher = ({ denied }) => createPublisher({ key: privateKey, issuer: "fixture@test.invalid", denied }, async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
    if (url.includes("/purchases/voidedpurchases?")) {
      checks++;
      assert.equal(new URL(url).searchParams.get("fields"), "pageInfo(resultPerPage)");
      return new Response(null, { status: allowed ? 200 : 403 });
    }
    if (!receiptsAllowed) return new Response(null, { status: 403 });
    if (url.endsWith(":acknowledge")) return new Response(null, { status: canAck ? 204 : 403 });
    return Response.json(pack(first.binding));
  }, () => now);
  const billing = openBilling(db, schema, { secret }, publisher);
  t.after(() => billing.close());
  assert.equal(billing.configured, true);
  const request = (body = null) => billing.request({ player: first, session: first.session, body,
    url: new URL("https://local/api/billing/google" + (body ? "/restore" : "")) });
  assert.equal((await request()).available, false);
  assert.equal(billing.authorized(), false);
  allowed = true;
  now += 360000;
  assert.equal((await request()).available, true);
  assert.ok(checks >= 2);
  assert.equal(billing.authorized(), true);
  receiptsAllowed = false;
  const body = { v: 1, items: [item], owner: first.id };
  await assert.rejects(request(body), /store-unavailable/);
  assert.equal(billing.authorized(), false);
  assert.equal((await request()).available, false);
  receiptsAllowed = true;
  now += 360000;
  assert.equal((await request()).available, false);
  assert.equal((await request(body)).results[0].status, "confirming");
  now += 360000;
  assert.equal((await request()).available, false);
  canAck = true;
  assert.equal((await request(body)).results[0].status, "active");
  now += 360000;
  assert.equal((await request()).available, true);
});

test("a missing Play application keeps receipt 404s retryable and a recovered shop does not grant twice", async t => {
  const { db, first, secret, passes, count } = fixtures(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let now = Date.now();
  let visible = true;
  let checks = 0;
  let acknowledgements = 0;
  const started = Promise.withResolvers();
  const late = Promise.withResolvers();
  const remote = async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
    if (url.includes("/purchases/voidedpurchases?")) {
      checks++;
      return new Response(null, { status: visible ? 200 : 404 });
    }
    if (url.endsWith(":acknowledge")) {
      acknowledgements++;
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("fixture-late")) {
      started.resolve();
      return late.promise;
    }
    if (!visible || !url.endsWith(item.token)) return new Response(null, { status: 404 });
    return Response.json(pack(first.binding));
  };
  const billing = openBilling(db, schema, { secret, issuer: "fixture@test.invalid", key: privateKey },
    config => createPublisher(config, remote, () => now));
  t.after(() => billing.close());
  const request = (path = "", entry = item) => billing.request({ player: first, session: first.session,
    url: new URL("https://local/api/billing/google" + path),
    body: path ? { v: 1, items: [entry], owner: first.id } : null });
  assert.equal((await request()).available, true);
  assert.equal((await request("/verify")).results[0].status, "active");
  visible = false;
  now += 300_000;
  const shop = await request();
  assert.equal(shop.available, false);
  assert.deepEqual(shop.owned, [item.product]);
  const unavailable = { message: "store-unavailable", status: 503 };
  await assert.rejects(request("/restore"), unavailable);
  await assert.rejects(request("/verify", { ...item, token: "fixture-new" }), unavailable);
  assert.equal(passes().ice.paidSource, "play");
  assert.equal(count("play_receipts"), 1);
  assert.equal(count("progression_operations"), 1);
  const pending = assert.rejects(request("/restore", { ...item, token: "fixture-late" }), unavailable);
  await started.promise;
  visible = true;
  now += 59_999;
  assert.equal((await request()).available, false);
  assert.equal(checks, 2);
  now++;
  assert.equal((await request()).available, true);
  late.resolve(new Response(null, { status: 404 }));
  await pending;
  assert.equal((await request("/restore")).results[0].status, "active");
  assert.equal((await request("/verify", { ...item, token: "fixture-missing" })).results[0].status, "purchase-invalid");
  assert.equal(billing.authorized(), true);
  assert.equal(checks, 3);
  assert.equal(acknowledgements, 1);
  assert.equal(count("progression_operations"), 1);
});

test("an ambiguous 404 cannot strand the next receipt in a mixed restore after a Play denial", async t => {
  const { db, first, secret, passes, count } = fixtures(t);
  const { privateKey: key } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const missing = { product: productFor("fire"), token: "fixture-missing" };
  let now = Date.now();
  let failure = 403;
  let reads = 0;
  let acknowledgements = 0;
  const remote = async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
    if (url.includes("voidedpurchases")) return new Response(null);
    if (url.endsWith(missing.token)) return new Response(null, { status: failure });
    if (url.endsWith(":acknowledge")) {
      acknowledgements++;
      return new Response(null, { status: 204 });
    }
    reads++;
    return Response.json(pack(first.binding));
  };
  const billing = openBilling(db, schema, { secret, issuer: "fixture@test.invalid", key },
    config => createPublisher(config, remote, () => now));
  t.after(() => billing.close());
  const request = body => billing.request({ player: first, session: first.session, body,
    url: new URL("https://local/api/billing/google" + (body ? "/restore" : "")) });
  const restore = () => request({ v: 1, items: [missing, item], owner: first.id });
  assert.equal((await request()).available, true);
  await assert.rejects(restore(), /store-unavailable/);
  assert.equal(reads, 0);
  now += 60_000;
  assert.equal((await request()).available, false);
  failure = 404;
  await assert.rejects(restore(), { message: "store-unavailable", status: 503 });
  assert.equal(reads, 1);
  assert.equal(passes().ice.paidSource, "play");
  assert.equal((await request()).available, true);
  assert.deepEqual((await restore()).results.map(r => r.status), ["purchase-invalid", "active"]);
  assert.equal(acknowledgements, 1);
  assert.equal(count("play_receipts"), 1);
  assert.equal(count("progression_operations"), 1);
});

test("a purchase denial without a receipt and an ack denial after a refund survive restarts until that permission works", async t => {
  const { db, first, second, secret } = fixtures(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let now = Date.now();
  let purchaseAllowed = false;
  let ackAllowed = false;
  let cancelled = false;
  const remote = async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
    if (url.includes("/purchases/voidedpurchases?")) return new Response(null);
    if (url.endsWith(":acknowledge")) return new Response(null, { status: ackAllowed ? 204 : 403 });
    return purchaseAllowed ? Response.json(pack(first.binding, cancelled ? "CANCELLED" : "PURCHASED")) :
      new Response(null, { status: 403 });
  };
  const make = config => createPublisher(config, remote, () => now);
  const start = () => openBilling(db, schema, { secret, issuer: "fixture@test.invalid", key: privateKey }, make);
  let billing = start();
  t.after(() => billing.close());
  function restart() {
    billing.close();
    now += 360_000;
    billing = start();
  }
  const status = (player = first) => billing.request({ player, session: player.session, body: null,
    url: new URL("https://local/api/billing/google") });
  const restore = (entry = item) => billing.request({ player: first, session: first.session,
    body: { owner: first.id, v: 1, items: [entry] }, url: new URL("https://local/api/billing/google/restore") });
  assert.ok((await status()).available);
  await assert.rejects(restore(), /store-unavailable/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM play_receipts").get().n, 0);
  restart();
  assert.equal((await status()).available, false);
  assert.equal((await status(second)).available, false);
  assert.equal(billing.authorized(), false);
  purchaseAllowed = true;
  assert.equal((await restore()).results[0].status, "confirming");
  cancelled = true;
  assert.equal((await restore()).results[0].status, "revoked");
  restart();
  assert.equal((await status()).available, false);
  assert.equal(billing.authorized(), false);
  cancelled = false;
  ackAllowed = true;
  assert.equal((await restore({ ...item, token: "fixture-purchase.28" })).results[0].status, "active");
  assert.ok((await status()).available);
  restart();
  assert.ok((await status()).available);
  assert.equal(billing.authorized(), true);
});

test("an older success cannot clear a new 403, and a late answer cannot mutate storage after close", async t => {
  const { db, first, secret } = fixtures(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const calls = [];
  let now = Date.now();
  const remote = async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
    if (url.includes("voidedpurchases")) return new Response(null);
    const pending = Promise.withResolvers();
    calls.push(pending);
    return pending.promise;
  };
  let api;
  const store = openBilling(db, schema, { secret, issuer: "fixture@test.invalid", key: privateKey },
    config => api = createPublisher(config, remote, () => now));
  t.after(() => store.close());
  assert.equal(await api.check(), true);
  const older = api.purchase("fakeA");
  const newer = api.purchase("fakeB");
  await new Promise(resolve => setImmediate(resolve));
  calls[1].resolve(new Response(null, { status: 403 }));
  await assert.rejects(newer, /store-unavailable/);
  calls[0].resolve(Response.json(pack(first.binding)));
  await older;
  now += 360_000;
  assert.equal(await api.check(), false);
  const late = api.purchase("fakeC");
  await new Promise(resolve => setImmediate(resolve));
  store.close();
  calls[2].resolve(Response.json(pack(first.binding)));
  await assert.rejects(late, /store-unavailable/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM play_denials").get().n, 1);
});

test("permission changes during another method do not discard a real successful acknowledgement", async t => {
  const { db, first, secret } = fixtures(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let now = Date.now();
  let denied = true;
  const marker = Promise.withResolvers();
  const ack = Promise.withResolvers();
  const remote = async url => {
    if (url.startsWith("https://oauth2.googleapis.com")) return Response.json({ access_token: "unit", expires_in: 3600 });
    if (url.includes("voidedpurchases")) return new Response(null);
    if (url.endsWith(":acknowledge")) {
      if (denied) return new Response(null, { status: 403 });
      marker.resolve();
      return ack.promise;
    }
    if (url.endsWith(".29")) return new Response(null, { status: 403 });
    return Response.json(pack(first.binding));
  };
  const make = config => createPublisher(config, remote, () => now);
  const start = () => openBilling(db, schema, { secret, issuer: "fixture@test.invalid", key: privateKey }, make);
  let billing = start();
  t.after(() => billing.close());
  const status = () => billing.request({ player: first, session: first.session, body: null,
    url: new URL("https://local/api/billing/google") });
  const restore = (entry = item) => billing.request({ player: first, session: first.session,
    body: { owner: first.id, v: 1, items: [entry] }, url: new URL("https://local/api/billing/google/restore") });
  assert.equal((await restore()).results[0].status, "confirming");
  billing.close();
  denied = false;
  billing = start();
  const grant = restore();
  await marker.promise;
  await assert.rejects(restore({ ...item, token: "fixture-purchase.29" }), /store-unavailable/);
  ack.resolve(new Response(null, { status: 204 }));
  assert.equal((await grant).results[0].status, "active");
  assert.equal(db.prepare("SELECT acknowledged FROM play_receipts").get().acknowledged, 1);
  assert.equal((await status()).available, false);
  now += 360_000;
  assert.equal((await restore()).results[0].status, "active");
  billing.close();
  billing = start();
  assert.ok((await status()).available);
});
