import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as progression from "../../app/game/element-progression.ts";
import { createAccountOperationGate } from "../../app/game/account-operation-gate.ts";
import * as products from "../../app/game/pass-products.ts";
import * as errors from "../../app/game/progress-request-error.ts";
import { createAnimationClock, createHookRuntime, deferred, flushMicrotasks, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

const ice = products.PASS_PRODUCTS.ice;
const price = "€5,39";
const catalog = { owner: "one", binding: "x".repeat(43), available: true, linked: true,
  products: Object.values(products.PASS_PRODUCTS), option: "permanent" };
const checked = { status: "checked", products: { [ice]: "active" } };

function environment() {
  const clock = createAnimationClock();
  const events = new Map();
  const gate = createAccountOperationGate();
  const f = {
    gate, events, clock, states: [], requests: [], buys: [], queries: [], owner: "one", active: false, updates: 0,
    getShop: () => catalog, buy: () => checked, restore: () => ({ status: "none" }),
  };
  const plugin = {
    offers: async ({ products }) => {
      f.queries.push(products);
      if (f.offers) return f.offers();
      return { [ice]: price, unrelated: "$1", [products.at(-1)]: "" };
    },
    restore: async session => f.restore(session),
    buy: async input => { f.buys.push(input); return f.buy(input); },
  };
  f.bridge = loadFrontendModule("app/game/play-billing.ts", {
    "@capacitor/core": { registerPlugin: () => plugin, Capacitor: { getPlatform: () => "android", isPluginAvailable: () => true } },
    "./player-progress-client": { apiRequest: async path => { f.requests.push(path); return f.getShop(); } },
    "./progress-request-error": errors, "./pass-products": products,
  }, { window: { ...clock.globals.window,
    addEventListener: (key, fn) => events.set(key, fn),
    removeEventListener: (key, fn) => { if (events.get(key) === fn) events.delete(key); },
  }, Date: { now: clock.globals.performance.now } });
  return f;
}

function fixture(t, activeAfterRefresh = true) {
  const f = environment();
  const { gate, clock, events } = f;
  f.store = f.bridge.startBilling("one", {
    gate, current: () => f.owner === "one", premium: () => f.active, fromPlay: id => id === "ice" && f.active,
    refresh: async () => { f.updates++; f.active = activeAfterRefresh; return true; },
  }, s => f.states.push(s));
  f.cart = (live = () => true) => f.store.buy("ice", price, live);
  t.after(() => { f.store.close(); assert.equal(clock.timers.size + events.size, 0); });
  return f;
}

test("only a fresh price from the matching shop can initiate one checkout, no JS entitlement is claimed", async t => {
  const f = fixture(t);
  await f.cart();
  assert.equal(f.buys.length, 0);
  await f.clock.tickTimer();
  assert.deepEqual(Object.entries(f.states.at(-1).prices), [[ice, price]]);
  await f.store.buy("ice", "$5.99", () => true);
  await f.cart(() => false);
  assert.equal(f.buys.length, 0);
  const payment = deferred();
  f.buy = () => payment.promise;
  const checkout = f.cart();
  await f.cart();
  f.events.get("tttp-app-resume")();
  await flushMicrotasks();
  assert.equal(f.buys.length, 1);
  assert.deepEqual({ ...f.buys[0] }, { binding: catalog.binding, owner: "one", price, product: ice });
  assert.throws(() => f.gate.beginTransition(), /operation-pending/);
  assert.equal(f.updates, 0);
  payment.resolve(checked);
  await checkout;
  assert.equal(f.updates, 1);
  assert.equal(f.states.at(-1).notice, "active");
  await f.cart();
  assert.equal(f.buys.length, 1);
  f.gate.beginTransition()();
});

test("cancel, pending, manual restoration after network loss and automatic retry never relaunch payment", async t => {
  const f = fixture(t);
  await f.clock.tickTimer();
  f.buy = () => ({ status: "cancelled" });
  await f.cart();
  assert.equal(f.states.at(-1).notice, "cancelled");
  assert.equal(f.clock.timers.size, 0);
  f.buy = () => ({ status: "pending" });
  await f.cart();
  assert.equal(f.states.at(-1).notice, "pending");
  f.restore = () => { throw new Error("verify-later"); };
  await f.store.restore();
  assert.equal(f.states.at(-1).notice, "verify-later");
  assert.equal(f.updates, 0);
  f.restore = () => checked;
  await f.clock.tickTimer();
  assert.equal(f.updates, 1);
  assert.equal(f.clock.timers.size, 0);
  assert.equal(f.buys.length, 2);
});

test("a Play outage during checkout retries verification without showing the old price or charging again", async t => {
  const f = fixture(t);
  const retry = { status: "retry", httpStatus: 503 };
  await f.clock.tickTimer();
  f.buy = () => retry;
  await f.cart();
  assert.equal(f.states.at(-1).notice, "verify-later");
  assert.equal(f.states.at(-1).prices[ice], undefined);
  f.getShop = () => ({ ...catalog, available: false });
  f.restore = () => retry;
  await f.clock.tickTimer();
  await f.cart();
  assert.equal(f.updates, 0);
  assert.equal(f.states.at(-1).notice, "verify-later");
  assert.equal(f.states.at(-1).prices[ice], undefined);
  f.getShop = () => catalog;
  f.restore = () => checked;
  await f.clock.tickTimer();
  assert.equal(f.active, true);
  assert.equal(f.updates, 1);
  assert.equal(f.states.at(-1).prices[ice], undefined);
  assert.equal(f.buys.length, 1);
  assert.equal(f.clock.timers.size, 0);
});

test("catalog reads respect retry-after, reject another owner and hide stale prices", async t => {
  const f = fixture(t, false);
  f.getShop = () => { throw new errors.ProgressRequestError("quota", 429, 23000); };
  await f.clock.tickTimer();
  f.events.get("online")();
  await f.store.restore();
  assert.equal(f.requests.length, 1);
  assert.equal([...f.clock.timers.values()][0].duration, 23000);
  f.getShop = () => ({ ...catalog, owner: "two" });
  await f.clock.tickTimer();
  assert.equal(f.queries.length, 0);
  assert.equal(f.updates, 0);
  f.getShop = () => catalog;
  await f.store.restore();
  assert.equal(f.updates, 1);
  f.buy = () => { throw new Error("price-changed"); };
  await f.cart();
  assert.equal(f.states.at(-1).notice, "price-changed");
  assert.equal(f.states.at(-1).prices[ice], undefined);
  assert.equal(f.updates, 1);
});

test("an account switch or teardown invalidates late store results while checkout keeps its gate", async t => {
  const f = fixture(t);
  await f.clock.tickTimer();
  const result = deferred();
  f.buy = () => result.promise;
  const pending = f.cart();
  await flushMicrotasks();
  f.store.close();
  assert.throws(() => f.gate.beginTransition(), /operation-pending/);
  const writes = f.states.length;
  result.resolve(checked);
  await pending;
  assert.equal(f.updates, 0);
  assert.equal(f.states.length, writes);
  f.gate.beginTransition()();
  const g = fixture(t);
  await g.clock.tickTimer();
  g.restore = () => { g.owner = "two"; return checked; };
  await g.store.restore();
  assert.equal(g.updates, 0);
  assert.equal(g.queries.length, 1);
});

test("pending plus owned results continue restoration, including native Retry-After, without re-opening checkout", async t => {
  const f = fixture(t);
  f.restore = () => ({ ...checked, pending: true });
  await f.clock.tickTimer();
  assert.equal(f.states.at(-1).notice, "pending");
  assert.equal(f.updates, 1);
  assert.equal(f.clock.timers.size, 1);
  for (let n = 0; n < 8; n++) await f.clock.tickTimer();
  f.restore = () => ({ status: "retry", httpStatus: 429, retryAfter: "128" });
  await f.clock.tickTimer();
  assert.equal(f.states.at(-1).notice, "verify-later");
  assert.equal([...f.clock.timers.values()][0].duration, 128000);
  f.events.get("online")();
  await f.store.restore();
  assert.equal(f.requests.length, 10);
  f.restore = () => checked;
  await f.clock.tickTimer();
  assert.equal(f.updates, 10);
  assert.equal(f.buys.length, 0);
  assert.equal(f.clock.timers.size, 0);
});

function storefront(t) {
  const f = environment();
  const hook = createHookRuntime();
  const { usePlayBilling } = loadFrontendModule("app/components/game/hooks/usePlayBilling.ts", {
    react: hook.react, "../../../game/element-progression": progression,
    "../../../game/pass-products": products, "../../../game/play-billing": f.bridge,
  });
  const { PlayPass } = loadFrontendModule("app/components/game/PlayPass.tsx", {
    react: React, "react/jsx-runtime": jsxRuntime, "../../game/localization": { useLocalization: () => ({ language: "en" }) },
  });
  const snapshot = { accountId: "one", passes: progression.initialPasses() };
  const read = () => snapshot;
  const cloud = { googleLinked: true, googleAvailable: true, refreshAfterWrite: async () => true };
  const render = () => {
    const billing = hook.render(() => usePlayBilling("one", f.gate, read, cloud));
    hook.commit();
    return billing;
  };
  f.show = id => renderToStaticMarkup(React.createElement(PlayPass, {
    id, account: { ...cloud, billing: render() }, active: progression.hasPremium(snapshot.passes[id]),
  }));
  f.access = (id, value) => products.applyStoreAccess(snapshot.passes[id], value);
  f.legacy = id => { snapshot.passes[id].premium = true; };
  f.cloud = cloud;
  f.render = render;
  render();
  t.after(() => { hook.unmount(); assert.equal(f.clock.timers.size + f.events.size, 0); });
  return f;
}

test("a purchase and its cancellation are shown only on the matching collection", async t => {
  const f = storefront(t);
  await f.clock.tickTimer();
  f.buy = () => ({ status: "cancelled" });
  await f.render().buy("ice", price, () => true);
  assert.match(f.show("ice"), /Purchase cancelled/);
  assert.doesNotMatch(f.show("fire"), /Purchase cancelled/);
  f.buy = () => { f.access("ice", true); return checked; };
  await f.render().buy("ice", price, () => true);
  assert.match(f.show("ice"), /Pass saved/);
  assert.doesNotMatch(f.show("fire"), /Pass saved/);
});

test("restoring and revoking different products never puts a success message next to an unrelated price", async t => {
  const f = storefront(t);
  const { fire, stone } = products.PASS_PRODUCTS;
  f.access("fire", true);
  f.restore = () => ({ status: "checked", products: { [fire]: "active", [stone]: "revoked" } });
  await f.render().restore();
  assert.match(f.show("fire"), /Pass saved/);
  assert.match(f.show("stone"), /reversed/);
  assert.match(f.show("ice"), /Buy pass/);
  assert.doesNotMatch(f.show("ice"), /Pass saved|reversed/);
  f.events.get("tttp-app-resume")();
  await flushMicrotasks();
  assert.doesNotMatch(f.show("fire"), /Pass saved|reversed/);
  assert.match(f.show("stone"), /reversed/);
  assert.doesNotMatch(f.show("ice"), /Pass saved|reversed/);
  f.cloud.refreshAfterWrite = async () => false;
  await f.render().restore();
  assert.doesNotMatch(f.show("fire"), /Pass saved/);
  assert.match(f.show("stone"), /check the purchase again/);
});

test("restoration waits for the pass to reach the profile, even on a manual refresh", async t => {
  const f = storefront(t);
  f.restore = () => checked;
  await f.render().restore();
  assert.doesNotMatch(f.show("ice"), /Pass saved|Buy pass/);
  assert.match(f.show("ice"), /check the purchase again/);
  f.access("ice", true);
  await f.clock.tickTimer();
  assert.doesNotMatch(f.show("ice"), /Buy pass|check the purchase again/);
  assert.equal(f.buys.length, 0);
});

test("an owned pass stays usable offline without a disabled Google linking prompt", t => {
  const f = storefront(t);
  f.access("ice", true);
  f.cloud.googleLinked = f.cloud.googleAvailable = false;
  assert.doesNotMatch(f.show("ice"), /Link Google|Check your connection|Buy pass/);
  f.cloud.googleAvailable = true;
  assert.match(f.show("fire"), /Link Google/);
});

test("a later profile change invalidates a successful restoration, including during offer lookup", async t => {
  const f = storefront(t);
  f.access("ice", true);
  f.restore = () => checked;
  await f.render().restore();
  assert.match(f.show("ice"), /Pass saved/);
  f.access("ice", false);
  assert.doesNotMatch(f.show("ice"), /Pass saved/);
  f.access("ice", true);
  const offers = deferred();
  f.offers = () => offers.promise;
  const restoring = f.render().restore();
  await flushMicrotasks();
  assert.equal(f.queries.length, 2);
  f.access("ice", false);
  offers.resolve({ [ice]: price });
  await restoring;
  assert.doesNotMatch(f.show("ice"), /Pass saved/);
});

test("an empty Play query cannot reopen payment before a checked grant reaches the profile", async t => {
  const f = storefront(t);
  let arrived = false;
  f.cloud.refreshAfterWrite = async () => { if (arrived) f.access("ice", true); return true; };
  f.render();
  await f.clock.tickTimer();
  f.restore = () => checked;
  await f.render().restore();
  f.restore = () => ({ status: "none" });
  await f.clock.tickTimer();
  assert.match(f.show("ice"), /check the purchase again/);
  assert.doesNotMatch(f.show("ice"), /Buy pass|Pass saved/);
  await f.render().buy("ice", price, () => true);
  assert.equal(f.buys.length, 0);
  arrived = true;
  await f.clock.tickTimer();
  assert.doesNotMatch(f.show("ice"), /Buy pass|check the purchase again/);
  assert.equal(f.clock.timers.size, 0);
});

test("a revoked receipt settles a previously missing grant even with an older catalog", async t => {
  const f = storefront(t);
  f.restore = () => checked;
  await f.render().restore();
  f.restore = () => ({ status: "checked", products: { [ice]: "revoked" } });
  await f.clock.tickTimer();
  assert.match(f.show("ice"), /reversed/);
  assert.match(f.show("ice"), /Buy pass/);
});

test("server ownership guards an empty native query at startup and a last-second checkout on another device", async t => {
  const f = storefront(t);
  f.getShop = () => ({ ...catalog, owned: [ice] });
  await f.clock.tickTimer();
  assert.doesNotMatch(f.show("ice"), /Buy pass/);
  assert.match(f.show("ice"), /check the purchase again/);
  f.getShop = () => ({ ...catalog, owned: [] });
  await f.clock.tickTimer();
  assert.match(f.show("ice"), /Buy pass/);
  f.getShop = () => ({ ...catalog, owned: [ice] });
  await f.render().buy("ice", price, () => true);
  assert.equal(f.buys.length, 0);
  assert.doesNotMatch(f.show("ice"), /Buy pass/);
  assert.match(f.show("ice"), /check the purchase again/);
});

test("mixed pending receipts keep their own messages in either order, unknown payments stay visible", async t => {
  const { fire } = products.PASS_PRODUCTS;
  const f = storefront(t);
  f.access("fire", true);
  for (const states of [{ [ice]: "pending", [fire]: "confirming" }, { [fire]: "confirming", [ice]: "pending" }]) {
    f.restore = () => ({ status: "checked", products: states });
    await f.render().restore();
    assert.match(f.show("ice"), /still processing/);
    assert.match(f.show("fire"), /Confirming/);
    assert.match(f.show("stone"), /Purchases checked/);
    await f.clock.tickTimer();
    assert.match(f.show("ice"), /still processing/);
    assert.match(f.show("fire"), /Confirming/);
    assert.doesNotMatch(f.show("stone"), /still processing|Confirming|Purchases checked/);
  }
  f.restore = () => ({ status: "checked", products: { [fire]: "confirming" }, pending: true });
  await f.render().restore();
  assert.match(f.show("stone"), /still processing/);
});

test("manual and background checks resolve a server-side refund even when Play returns an empty list", async t => {
  for (const manual of [true, false]) {
    const f = storefront(t);
    let updated = false;
    f.cloud.refreshAfterWrite = async () => {
      f.updates++;
      if (updated) f.access("ice", false);
      return updated;
    };
    f.access("ice", true);
    f.getShop = () => ({ ...catalog, owned: [ice] });
    f.render();
    await f.clock.tickTimer();
    assert.equal(f.updates, 0);
    f.getShop = () => ({ ...catalog, owned: [] });
    if (manual) await f.render().restore();
    else { f.events.get("tttp-app-resume")(); await flushMicrotasks(); }
    assert.equal(f.updates, 1);
    assert.match(f.show("ice"), /check the purchase again/);
    assert.doesNotMatch(f.show("ice"), /Buy pass|No other purchases/);
    updated = true;
    await f.clock.tickTimer();
    assert.equal(f.updates, 2);
    assert.match(f.show("ice"), /Buy pass/);
    assert.equal(f.clock.timers.size, 0);
    assert.equal(f.buys.length, 0);
  }
});

test("restoring with no items refreshes an older catalog and preserves a legacy pass across refunds", async t => {
  const f = storefront(t);
  f.legacy("ice");
  f.cloud.refreshAfterWrite = async () => { f.updates++; f.access("ice", false); return true; };
  f.render();
  await f.clock.tickTimer();
  await f.render().restore();
  assert.equal(f.updates, 1);
  f.getShop = () => ({ ...catalog, owned: [] });
  f.events.get("online")();
  await flushMicrotasks();
  assert.equal(f.updates, 1);
  f.access("ice", true);
  f.events.get("online")();
  await flushMicrotasks();
  assert.equal(f.updates, 2);
  assert.doesNotMatch(f.show("ice"), /Buy pass|check the purchase again/);
  assert.equal(f.clock.timers.size, 0);
});
