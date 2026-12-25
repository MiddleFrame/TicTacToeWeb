import assert from "node:assert/strict";
import test from "node:test";
import { createAccountOperationGate } from "../../app/game/account-operation-gate.ts";
import * as products from "../../app/game/pass-products.ts";
import * as errors from "../../app/game/progress-request-error.ts";
import { createAnimationClock, deferred, flushMicrotasks, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

const ice = products.PASS_PRODUCTS.ice;
const price = "€5,39";
const catalog = { owner: "one", binding: "x".repeat(43), available: true, linked: true,
  products: Object.values(products.PASS_PRODUCTS), option: "permanent" };
const checked = { status: "checked", products: { [ice]: "active" } };

function fixture(t) {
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
      return { [ice]: price, unrelated: "$1", [products.at(-1)]: "" };
    },
    restore: async session => f.restore(session),
    buy: async input => { f.buys.push(input); return f.buy(input); },
  };
  const { startBilling } = loadFrontendModule("app/game/play-billing.ts", {
    "@capacitor/core": { registerPlugin: () => plugin, Capacitor: { getPlatform: () => "android", isPluginAvailable: () => true } },
    "./player-progress-client": { apiRequest: async path => { f.requests.push(path); return f.getShop(); } },
    "./progress-request-error": errors, "./pass-products": products,
  }, { window: { ...clock.globals.window,
    addEventListener: (key, fn) => events.set(key, fn),
    removeEventListener: (key, fn) => { if (events.get(key) === fn) events.delete(key); },
  }, Date: { now: clock.globals.performance.now } });
  f.store = startBilling("one", {
    gate, current: () => f.owner === "one", premium: () => f.active,
    refresh: async () => { f.updates++; f.active = true; return true; },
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

test("catalog reads respect retry-after, reject another owner and hide stale prices", async t => {
  const f = fixture(t);
  f.getShop = () => { throw new errors.ProgressRequestError("quota", 429, 23000); };
  await f.clock.tickTimer();
  f.events.get("online")();
  await f.store.restore();
  assert.equal(f.requests.length, 1);
  assert.equal([...f.clock.timers.values()][0].duration, 23000);
  f.getShop = () => ({ ...catalog, owner: "two" });
  await f.clock.tickTimer();
  assert.equal(f.queries.length, 0);
  f.getShop = () => catalog;
  await f.store.restore();
  f.buy = () => { throw new Error("price-changed"); };
  await f.cart();
  assert.equal(f.states.at(-1).notice, "price-changed");
  assert.equal(f.states.at(-1).prices[ice], undefined);
  assert.equal(f.updates, 0);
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
