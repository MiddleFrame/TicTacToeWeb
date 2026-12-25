import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { openLeague } from "../../vps/league/service.mjs";
import { SEASON_START } from "../../app/game/league/season.ts";
import { gameStore, addPlayer } from "../helpers/season-store.mjs";
import * as errors from "../../app/game/progress-request-error.ts";
import * as engine from "../../app/game/league/match.ts";
import { loadout, battleCollection } from "../../app/game/duel/catalog.ts";
import { createAnimationClock, createHookRuntime, deferred, flushMicrotasks, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

const deck = loadout(battleCollection([]), "x");
const owner = "profile";
const id = crypto.randomUUID();
const profile = { linked: true, active: true, medals: [], season: { id: "ink-1" } };
const initial = engine.startMatch(id, { 1: deck, 2: deck }, "test", 0);
const first = engine.viewMatch(initial, 1);

test("the menu never blocks local play or offers a different account's game after a late response", async () => {
  const runtime = createHookRuntime();
  const calls = [];
  const medals = [];
  const remember = value => medals.push({ ...value });
  const clock = createAnimationClock();
  const events = new Map();
  Object.assign(clock.globals.window, {
    addEventListener(key, callback) { events.set(key, callback); },
    removeEventListener(key, callback) { if (events.get(key) === callback) events.delete(key); },
  });
  const { useMenuRank } = loadFrontendModule("app/components/game/hooks/useMenuRank.ts", {
    react: runtime.react, "../../../game/progress-request-error.ts": errors,
    "../../../game/player-progress-client": { apiRequest(url,{ signal }) {
      assert.equal(url, "/api/league?view=summary");
      const task = deferred();
      calls.push({ signal, ...task });
      return task.promise;
    } },
  }, { ...clock.globals, AbortController });
  const render = value => {
    const result = runtime.render(owner => useMenuRank(owner, remember), value);
    runtime.commit();
    return result;
  };
  const state = { owner: "owner", v: 1, games: 12, rating: 1463, playing: true };
  assert.equal(render("local"), undefined);
  assert.equal(render(), undefined);
  assert.equal(calls.length, 0);
  assert.equal(render("older"), undefined);
  assert.equal(render("owner"), undefined);
  assert.ok(calls[0].signal.aborted);
  calls[1].resolve({ ...state, pending: true, playing: false });
  await flushMicrotasks();
  assert.equal(render("owner").playing, false);
  await clock.tickTimer();
  calls[2].reject(new TypeError("disconnected"));
  await flushMicrotasks();
  assert.equal(clock.timers.size, 1);
  void events.get("online")();
  assert.equal(clock.timers.size, 0);
  calls[3].resolve(state);
  await flushMicrotasks();
  assert.equal(render("owner"), state);
  calls[0].resolve({ ...state, owner: "older" });
  await flushMicrotasks();
  assert.equal(render("owner"), state);
  assert.equal(render("third"), undefined);
  runtime.unmount();
  calls[4].resolve({ ...state, owner: "third" });
  await flushMicrotasks();
  assert.equal(runtime.writesAfterUnmount(), 0);
  assert.equal(runtime.stateWrites, 2);
  assert.deepEqual(medals, Array(2).fill({ owner: "owner", games: 12, rating: 1463 }));
  assert.equal(clock.timers.size, 0);
  assert.equal(events.size, 0);
});

function fixture(t) {
  const clock = createAnimationClock();
  const calls = [];
  const views = [];
  let refreshes = 0;
  const now = clock.globals.performance.now;
  const apiRequest = (url, init) => {
    const body = init.body && JSON.parse(init.body);
    const wait = deferred();
    const params = new URL(url, "https://example.test/").searchParams;
    const good = async patch => {
      wait.resolve({ owner, now: now() + 200, v: 1, queue: null, match: null, accepted: body?.id ?? null, ...patch });
      await flushMicrotasks();
    };
    const fail = async (...values) => {
      wait.reject(values.length ? new errors.ProgressRequestError(...values) : new TypeError("network disconnected"));
      await flushMicrotasks();
    };
    calls.push({ signal: init.signal, body, params, good, fail });
    return wait.promise;
  };
  const { leagueClient } = loadFrontendModule("app/game/league/client.ts", {
    "./match.ts": engine, "../player-progress-client": { apiRequest }, "../progress-request-error.ts": errors,
  }, { ...clock.globals, AbortController, URLSearchParams, Date: class extends Date { static now = now; } });
  const client = leagueClient(owner, s => views.push(s), () => refreshes++);
  t.after(() => {
    client.close();
    assert.equal(clock.timers.size, 0);
  });
  client.load();
  return { client, calls, clock, views, view: () => views.at(-1), last: () => calls.at(-1), refreshes: () => refreshes };
}

test("a stale page, a late account and a late acknowledgement never change a ranked game", async t => {
  const { client, calls, view, last, views, clock } = fixture(t);
  client.load("ladder");
  assert.ok(calls[0].signal.aborted);
  await last().good({ profile, ladder: { places: [] } });
  const shown = view();
  await calls[0].good({ match: first });
  assert.equal(view(), shown);
  client.load();
  await last().good({ owner: "another", match: first, profile });
  assert.equal(view().error, "account-changed");
  assert.equal(view().match, null);
  assert.equal(clock.timers.size, 0);
  client.retry();
  await last().good({ profile, match: first });
  const command = { resign: true };
  assert.equal(client.play(id, 1, command), false);
  assert.equal(client.play(crypto.randomUUID(), 0, command), false);
  assert.equal(client.play(id, 0, command), true);
  assert.equal(client.play(id, 0, command), false);
  await last().good({ accepted: crypto.randomUUID(), match: first });
  assert.equal(view().error, "account-changed");
  client.retry();
  const count = views.length;
  client.close();
  assert.ok(last().signal.aborted);
  await last().good({ match: first });
  assert.equal(views.length, count);
});

test("reopening a page after a profile update never shows an old place or match during a slow or failed request", async t => {
  const { client, last, view } = fixture(t);
  const newer = { ...profile, rank: { rating: 1732 } };
  for (const [page, data] of [["ladder", { places: [], place: 17 }], ["history", [{ id: "previous" }]]]) {
    client.load(page);
    await last().good({ profile, [page]: data });
    assert.deepEqual(view()[page], data);
    client.load("lobby");
    await last().good({ profile: newer });
    client.load(page);
    assert.equal(view().profile, newer);
    assert.equal(view()[page], undefined);
    await last().fail();
    assert.equal(view().error, "unavailable");
    assert.equal(view()[page], undefined);
    client.retry();
    const updated = page === "ladder" ? { places: [], place: 2 } : [];
    await last().good({ profile: newer, [page]: updated });
    assert.deepEqual(view()[page], updated);
  }
});

test("lost moves keep their id and step through suspension, Retry-After and repeat acknowledgements", async t => {
  const { client, last, calls, view, clock, refreshes } = fixture(t);
  await last().good({ profile, match: first });
  const command = { move: { card: "place", at: 4 } };
  client.play(id, 0, command);
  const old = last();
  assert.equal(old.body.order.match, id);
  assert.equal(old.body.order.step, 0);
  const sent = engine.giveOrder(initial, 1, old.body.order, 300, 888);
  const response = engine.viewMatch(sent, 1, 0);
  assert.ok(response.step > 0);
  client.suspend(true);
  await old.good({ match: response });
  assert.equal(view().match.step, 0);
  assert.equal(clock.timers.size, 0);
  client.suspend(false);
  assert.deepEqual(last().body, old.body);
  await last().fail("rate-limited", 429, 9500);
  client.retry();
  assert.equal(calls.length, 3);
  assert.equal(clock.timers.size, 1);
  await clock.tickTimer();
  assert.equal(clock.globals.performance.now(), 9500);
  assert.deepEqual(last().body, old.body);
  await last().fail("down", 503, 16300);
  client.suspend(true);
  client.suspend(false);
  client.retry();
  assert.equal(calls.length, 4);
  await clock.tickTimer();
  assert.equal(clock.globals.performance.now(), 25800);
  assert.deepEqual(last().body, old.body);
  await last().good({ match: response });
  const shown = view().match.recent;
  assert.equal(shown[0].step, 0);
  assert.equal(shown.at(-1).step, response.step);
  assert.equal(view().busy, false);
  assert.equal(view().offset, 200);
  await clock.tickTimer();
  assert.equal(last().body, undefined);
  assert.equal(last().params.get("since"), String(sent.step));
  await last().good({ match: engine.viewMatch(sent, 1, sent.step) });
  assert.equal(view().match.recent, shown);
  client.play(id, sent.step, { resign: true });
  const end = engine.giveOrder(sent, 1, last().body.order, 27000, 41);
  await last().good({ match: engine.viewMatch(end, 1, sent.step) });
  assert.equal(view().match.finish, "resign");
  assert.equal(refreshes(), 1);
  assert.equal(clock.timers.size, 0);
  client.load();
  assert.equal(last().params.has("match"), false);
  assert.equal(view().match, null);
});

test("a confirmed search is renewed only while visible, cancellation racing a match displays the match", async t => {
  const { client, view, last, clock } = fixture(t);
  await last().good({ profile });
  assert.equal(client.search(deck), true);
  const ticket = last().body.id;
  const queue = { ticket, deck, joined: 200 };
  await last().good({ queue });
  assert.equal(client.search(deck), false);
  await clock.tickTimer();
  assert.equal(last().params.get("ticket"), ticket);
  const tick = last();
  assert.equal(client.leave(), true);
  assert.ok(tick.signal.aborted);
  assert.equal(last().body.ticket, ticket);
  await last().good({ match: first });
  await tick.good({ queue });
  assert.equal(view().match.id, id);
  assert.equal(view().queue, null);
  client.suspend(true);
  assert.equal(clock.timers.size, 0);
  client.suspend(false);
  assert.equal(last().params.get("match"), id);
});

test("a slow search can be cancelled even while the first reply is in flight", async t => {
  const { client, last, view, clock } = fixture(t);
  await last().good({ profile });
  assert.ok(client.search(deck));
  const pending = last();
  assert.equal(view().queue?.ticket, pending.body.id);
  assert.equal(client.leave(), true);
  assert.ok(pending.signal.aborted);
  assert.equal(last().body.ticket, pending.body.id);
  await pending.good({ queue: { ticket: pending.body.id, deck } });
  await last().good({ profile });
  assert.equal(view().queue, null);
  assert.equal(clock.timers.size, 0);
});

test("a paused search cancels its original ticket even if the late POST reaches SQLite after the cancellation", async t => {
  const { client, last, clock, view } = fixture(t);
  const db = gameStore(t);
  const a = addPlayer(db, owner);
  const b = addPlayer(db, "other");
  const schema = readFileSync(new URL("../../vps/league/001.sql", import.meta.url), "utf8");
  const server = openLeague(db, schema, { clock: () => SEASON_START + clock.globals.performance.now(), schedule: false });
  t.after(() => server.close());
  const send = (player, call) => server.request({
    session: player.session, body: call.body, url: new URL("https://example.test/api/league?" + call.params),
  });
  await last().good(send(a, last()));
  assert.ok(client.search(deck));
  const old = last();
  client.suspend(true);
  await clock.tickFrame(16_000);
  client.suspend(false);
  const attempt = last();
  send(a, attempt);
  await attempt.fail("unavailable", 503, 25_000);
  await clock.tickTimer();
  assert.deepEqual(last().body, attempt.body);
  await last().good(send(a, last()));
  await old.good(send(a, old));
  const other = { ...old.body, owner: b.id, id: crypto.randomUUID() };
  assert.equal(send(b, { body: other }).match, null);
  assert.equal(send(a, {}).match, null);
  assert.equal(last().body.action, "leave");
  assert.equal(last().body.ticket, old.body.id);
  assert.equal(view().queue, null);
  assert.equal(clock.timers.size, 0);
});

for (const event of ["retry", "resume"]) {
  test(event + " recovers an active turn immediately after network errors, keeping a server quota", async t => {
    const { client, last, clock, calls, view } = fixture(t);
    await last().good({ profile, match: first });
    for (let i=0; i<6; i++) {
      await clock.tickTimer();
      await last().fail();
    }
    const gap = Array.from(clock.timers.values())[0].duration;
    assert.ok(gap >= 24_000);
    const n = calls.length;
    if (event === "resume") client.suspend(true);
    await clock.tickFrame(1000);
    if (event === "resume") client.suspend(false);
    else client.retry();
    assert.equal(calls.length, n+1);
    assert.equal(last().params.get("match"), first.id);
    await last().good({ match: first });
    assert.equal(view().error, undefined);
    await clock.tickTimer();
    await last().fail("rate-limited", 429);
    client.retry();
    assert.equal(calls.length, n+2);
    await clock.tickTimer();
    assert.equal(calls.length, n+3);
  });
}
