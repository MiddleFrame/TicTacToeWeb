import assert from "node:assert/strict";
import test from "node:test";
import * as presentation from "../../app/game/game-presentation.ts";
import * as network from "../../app/game/network-message.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as interaction from "../../app/game/card-interaction.ts";
import * as battle from "../../app/game/duel/battle.ts";
import * as bot from "../../app/game/duel/bot.ts";
import { dealt, remaining } from "../../app/game/duel/cards.ts";
import { firstCombo, puzzles, startPuzzle } from "../../scripts/duel-lab/lessons.ts";
import * as targets from "../../app/game/duel/targets.ts";
import * as timing from "../../app/components/game/damage-flight.ts";
import { createAnimationClock, createHookRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

function game(table, { lesson = false, reduced = false, session } = {}) {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const audio = [];
  const playSfx = (sound) => audio.push(sound);
  const { window } = clock.globals;
  window.matchMedia = () => ({ matches: reduced });
  const { useRound } = loadFrontendModule("app/components/game/duel/use-round.ts", {
    "./show-time.ts": loadFrontendModule("app/components/game/duel/show-time.ts", {}, clock.globals),
    "../../../game/game-presentation.ts": presentation, "../../../game/network-message.ts": network, "../../../game/duel/cards.ts": cards,
    react: hooks.react, "../damage-flight.ts": timing, "../../../game/duel/battle.ts": battle,
    "../../../game/duel/targets.ts": targets, "../../../game/duel/bot.ts": bot,
  }, { ...clock.globals, setTimeout: window.setTimeout, clearTimeout: window.clearTimeout });

  function render(active = true, strategy = "defend") {
    const round = hooks.render(() => useRound(() => table, active, strategy, !lesson, "3", playSfx, session));
    hooks.commit();
    return round;
  }
  async function step() {
    if (!clock.frames.size) {
      await clock.tickTimer();
      return render();
    }
    const before = render();
    for (let n = 0; n < 150; n++) {
      await clock.tickFrame();
      const shown = render();
      if (shown.collecting !== before.collecting || shown.hits !== before.hits) return shown;
    }
    throw new Error("Impact did not advance");
  }

  return { hooks, clock, render, step, audio };
}

function choice(table, card) {
  const selected = targets.legalMoves(table, card)[0];
  assert.ok(selected);
  return selected;
}

test("the anchor that stays on the board never flies to the health bar or sounds a third hit", async () => {
  const index = puzzles.findIndex(p => p.trick === "anchor");
  const [pin, finish] = puzzles[index].solution;
  const start = battle.play(startPuzzle(index), pin);
  const g = game(start, { lesson: true });
  g.render().send({ move: finish });
  const frame = g.render();
  assert.equal(frame.table.game.lastGain, 2);
  assert.deepEqual(timing.flyingCells(frame.table), [3, 5]);
  assert.equal(frame.table.game.board[4], 1);
  assert.equal((await g.step()).hits, 1);
  assert.equal((await g.step()).hits, 2);
  assert.equal((await g.step()).collecting, false);
  assert.deepEqual(g.audio.filter(sound => sound === "impact"), ["impact", "impact"]);
  g.hooks.unmount();
  assert.equal(g.clock.timers.size, 0);
});

test("hits follow the moving edge of the health bar and the final one carries every bonus", () => {
  const rect = left => ({ getBoundingClientRect: () => ({ top: 100, left, width: 100, height: 20 }) });
  const flights = timing.buildFlights([0, 1, 2, 3], 1, 6, [rect(0), rect(20), rect(40), rect(60)], rect(100),
    hits => (4 + timing.pendingDamage(6, 4, hits)) / 10);
  assert.deepEqual(flights.map((flight, i) => flight.dx + i * 20 + 50), [190, 180, 170, 140]);
  assert.equal(timing.pendingDamage(6, 4, 0), 6);
  assert.equal(timing.pendingDamage(6, 4, 5), 0);
  assert.equal(timing.pendingDamage(0, 4, 1), 0);
  const simple = timing.duelTiming(3, { card: "place", at: 1 });
  const shift = timing.duelTiming(3, { card: "wind", at: 2, to: 1 });
  const longest = timing.duelTiming(18 * 18, { card: "step", at: 1, to: 0 });
  assert.ok(simple.last < shift.last && shift.last <= longest.finish);
  assert.ok(longest.finish < 1100);
});

test("the bot considers a forced finish once and returns a fresh hand within a simple turn", async () => {
  const start = battle.duel({ x: "basic", o: "basic", unlock: "split", deal: { seed: "3" } });
  const g = game(start);
  g.render().send({ move: { card: "center", at: 4 } });
  let round = g.render();
  const frames = [];
  for (let i=0; (round.waiting || round.passing) && i<15; i++) {
    round = await g.step();
    frames.push(round);
  }
  assert.equal(round.table.turnNumber, 3);
  assert.equal(round.waiting, false);
  assert.equal(dealt(round.table.kits[1]).length, 3);
  assert.ok(frames.some(r => r.waiting && r.table.played.length === 1 && r.passing));
  assert.deepEqual(Array.from(round.commands, c => Object.keys(c)[0]), ["move","end","move","end"]);
  const elapsed = g.clock.globals.performance.now();
  assert.ok(elapsed >= 800 && elapsed <= 950, String(elapsed));
  g.hooks.unmount();
  assert.equal(g.clock.timers.size, 0);
});

test("changing the plan at pause cancels the previous search and leaves both actions for the practice bot", async () => {
  const start = battle.duel({ x: "basic", o: "stone", size: 5, first: 2, unlock: "split", deal: { seed: "3" } });
  const normal = bot.seededDecision(start, "defend", "3", false);
  const direct = bot.seededDecision(start, "direct", "3", false);
  assert.notDeepEqual(normal, direct);
  const g = game(start);
  g.render();
  await g.clock.tickTimer();
  g.render(false);
  g.render(false, "direct");
  await g.clock.tickFrame(5000);
  assert.equal(g.render(false, "direct").table, start);
  let view = g.render(true, "direct");
  for (let n = 0; n < 60 && view.waiting; n++) {
    await g.clock.tickTimer();
    view = g.render(true, "direct");
  }
  assert.equal(view.table.turnNumber, 2);
  assert.deepEqual(view.commands[0].move, direct.move);
  assert.equal(view.commands.filter(c => c.move).length, 2);
  g.hooks.unmount();
  assert.equal(g.clock.timers.size, 0);
});

test("a pause in bot thinking spends only the unfinished part of the reaction", async () => {
  const start = battle.duel({ x: "basic", o: "basic", unlock: "split", deal: { seed: "3" } });
  const g = game(start);
  g.render().send({ move: { card: "center", at: 4 } });
  g.render();
  await g.step();
  await g.step();
  const wait = [...g.clock.timers.values()][0].duration;
  assert.ok(wait > 220);
  await g.clock.tickFrame(220);
  g.render(false);
  await g.clock.tickFrame(9000);
  g.render();
  await g.step();
  assert.equal([...g.clock.timers.values()][0].duration, wait - 220);
  g.hooks.unmount();
  assert.equal(g.hooks.writesAfterUnmount(), 0);
});

test("complete a human turn, pause and exit during bot search without any queued move changing the hand", async () => {
  const start = battle.duel({ x: "stone", o: "echo", unlock: "split", deal: { seed: "3" } });
  const g = game(start);
  const row = (round) => dealt(round.table.kits[1]);
  const first = g.render();
  first.send({ move: choice(start, "corner") });
  const passing = g.render();
  assert.ok(passing.passing);
  assert.deepEqual(row(passing), row(first));
  assert.equal(g.clock.timers.size, 1);
  const reply = await g.step();
  assert.ok(reply.waiting);
  assert.notDeepEqual(row(reply), row(first));
  assert.equal(row(reply).length, 3);
  const thinking = await g.step();
  const late = [...g.clock.timers.values()][0].callback;
  const paused = g.render(false);
  assert.equal(g.clock.timers.size, 0);
  assert.equal(paused.table, thinking.table);
  late();
  assert.equal(g.render(false).table, paused.table);
  g.render();
  await g.step();
  const cancelled = [...g.clock.timers.values()][0].callback;
  g.hooks.unmount();
  cancelled();
  assert.equal(g.clock.timers.size, 0);
  assert.equal(g.hooks.writesAfterUnmount(), 0);
});

test("ending round III after just one action uses a single discard, and undo restores the same partial hand", async () => {
  const t = battle.duel({ x: "echo", o: "ice", unlock: "split", size: 5, deal: { seed: "two" } });
  const g = game(t);
  const first = g.render();
  first.send({ move: choice(t, "center") });
  const partial = g.render();
  assert.equal(remaining(partial.table), 1);
  assert.equal(partial.passing, false);
  assert.equal(g.clock.timers.size, 0);
  partial.send({ end: true });
  partial.send({ end: true });
  const passing = g.render();
  assert.ok(passing.passing);
  assert.equal(g.clock.timers.size, 1);
  assert.equal(passing.table, partial.table);
  const waiting = await g.step();
  assert.equal(waiting.table.turnNumber, 2);
  assert.equal(dealt(waiting.table.kits[1]).length, 3);
  assert.notDeepEqual(dealt(waiting.table.kits[1]).sort(), dealt(t.kits[1]).sort());
  waiting.undo();
  assert.equal(g.render().table, partial.table);
  assert.equal(g.clock.timers.size, 0);
  g.hooks.unmount();
});

for (const reduced of [false, true]) {
  test("undoing an early pass during and after discard returns to the same hand and restores the delay, reduced motion " + reduced, async () => {
    const t = battle.duel({ x: "echo", o: "ice", unlock: "split", size: 5, deal: { seed: "two" } });
    const g = game(t, { reduced });
    g.render().send({ move: choice(t, "center") });
    const partial = g.render();
    partial.send({ end: true });
    const passing = g.render();
    const [initial] = g.clock.timers.values();
    assert.ok(initial.duration > 0);
    await g.clock.tickFrame(32);
    passing.undo();
    assert.equal(g.render().table, partial.table, "undo while cards are leaving");
    initial.callback();
    assert.equal(g.render().passing, false);
    assert.equal(g.clock.timers.size, 0);
    for (let attempt = 0; attempt < 2; attempt++) {
      g.render().send({ end: true });
      assert.equal(g.render().passing, true);
      assert.equal(g.clock.timers.size, 1);
      const [again] = g.clock.timers.values();
      assert.equal(again.duration, initial.duration, "each new discard gets the full animation");
      const reply = await g.step();
      assert.equal(reply.waiting, true);
      reply.undo();
      assert.equal(g.render().table, partial.table, "undo during bot response");
      assert.equal(g.clock.timers.size, 0);
    }
    g.hooks.unmount();
  });
}

test("two actions spend cards in one hand, then exactly one new triple is dealt", async () => {
  const t = battle.duel({ x: "echo", o: "ice", unlock: "split", size: 5, deal: { seed: "two" } });
  const g = game(t);
  g.render().send({ move: choice(t, "center") });
  const second = g.render();
  const next = choice(second.table, "place");
  second.send({ move: next });
  second.send({ move: next });
  const end = g.render();
  assert.equal(next.at, -1);
  assert.deepEqual(end.table.played, ["center", "reserve"]);
  assert.deepEqual(dealt(end.table.kits[1]), dealt(t.kits[1]));
  assert.equal(end.passing, true);
  const botTurn = await g.step();
  assert.equal(botTurn.table.turnNumber, 2);
  assert.notDeepEqual(dealt(botTurn.table.kits[1]).sort(), dealt(t.kits[1]).sort());
  assert.equal(dealt(botTurn.table.kits[1]).length, 3);
  g.hooks.unmount();
  assert.equal(g.clock.timers.size, 0);
});

for (const reduced of [false, true]) {
  test("scoring in Echo pauses at the hit, resumes without duplicate damage, then leaves two actions spent, reduced motion " + reduced, async () => {
    const index = puzzles.findIndex(({ trick }, i) => i >= firstCombo && trick === "twins");
    const start = startPuzzle(index);
    const [trace, twins] = puzzles[index].solution;
    const g = game(start, { lesson: true, reduced });
    g.render().send({ move: trace });
    const first = g.render();
    assert.equal(first.hits, 0);
    assert.equal(first.collecting, true);
    assert.equal(first.table.game.lastGain, 3);
    const partial = await g.step();
    assert.equal(partial.hits, reduced ? 3 : 1);
    const old = [...g.clock.frames.values()][0];
    g.render(false);
    assert.equal(g.clock.frames.size, 0);
    assert.equal(g.clock.timers.size, 0);
    old();
    assert.equal(g.render(false).hits, partial.hits);
    assert.equal(g.render(false).collecting, true);
    assert.deepEqual(g.audio, ["erase", "impact"]);
    let after = g.render();
    while (after.collecting) after = await g.step();
    assert.equal(after.hits, 3);
    assert.deepEqual(g.audio, reduced ? ["erase", "impact"] : ["erase", "impact", "impact", "impact"]);
    assert.equal(g.clock.timers.size, 0);
    after.send({ move: twins });
    const result = g.render();
    assert.equal(result.hits, 0);
    assert.equal(result.table.game.gameWinner, 1);
    assert.equal(result.table.game.lastGain, 8);
    assert.deepEqual(dealt(result.table.kits[1]), dealt(start.kits[1]));
    assert.equal(result.collecting, true);
    g.hooks.unmount();
    assert.equal(g.clock.timers.size, 0);
  });
}

test("duel input uses the release position, cancels drags and closes card details on app pause", async () => {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const events = new EventTarget();
  const view = new EventTarget();
  const selects = [];
  const drops = [];
  const cells = [2, 4].map((cellIndex) => ({ dataset: { cellIndex: String(cellIndex) } }));
  view.elementFromPoint = (x) => ({
    closest: (selector) => selector === ".unity-board" ? view
      : selector === "[data-cell-index]" ? cells[Number(x > 40)] : null,
  });
  const { useHand } = loadFrontendModule("app/components/game/duel/use-hand.ts", {
    react: hooks.react, "../../../game/card-interaction": interaction,
  }, { ...clock.globals, document: view, window: Object.assign(events, clock.globals.window) });
  function render(enabled = true) {
    const input = hooks.render(() => useHand({
      enabled, canDrop: () => true, select: (card) => selects.push(card),
      drop: (card, index) => drops.push([card, index]),
    }));
    hooks.commit();
    return input;
  }
  const pointer = (clientX) => ({
    isPrimary: true, button: 0, pointerId: 7, clientX, clientY: 10,
    currentTarget: { setPointerCapture() {} },
  });
  const card = render().bind("corner");
  card.onPointerDown(pointer(0));
  for (let x = 10; x < 36; x++) card.onPointerMove(pointer(x));
  assert.equal(clock.frames.size, 1);
  const oldFrame = [...clock.frames.values()][0];
  card.onPointerUp(pointer(60));
  card.onClick({ detail: 1 });
  assert.deepEqual(drops, [["corner", 4]]);
  assert.equal(clock.frames.size, 0);
  assert.equal(clock.timers.size, 0);
  oldFrame();
  assert.equal(render().drag, null);
  assert.deepEqual(selects, []);

  card.onPointerDown(pointer(0));
  await clock.tickTimer();
  assert.equal(render().inspect, "corner");
  events.dispatchEvent(new Event("tttp-app-pause"));
  assert.equal(render(false).inspect, null);
  const next = render().bind("center");
  next.onPointerDown(pointer(0));
  next.onPointerMove(pointer(23));
  await clock.tickFrame();
  assert.equal(render().drag.hoverIndex, 2);
  next.onPointerMove(pointer(48));
  view.dispatchEvent(new Event("visibilitychange"));
  next.onPointerUp(pointer(48));
  assert.equal(clock.frames.size, 0);
  assert.equal(render().drag, null);
  assert.equal(drops.length, 1);
  for (const action of ["read", "drag"]) {
    next.onPointerDown(pointer(0));
    if (action === "read") {
      await clock.tickTimer();
      assert.equal(render().inspect, "center");
    } else {
      next.onPointerMove(pointer(23));
      await clock.tickFrame();
      assert.equal(render().drag.card, "center");
    }
    render(false);
    next.onLostPointerCapture(pointer(0));
    next.onPointerUp(pointer(0));
    const resumed = render();
    assert.equal(resumed.inspect, null);
    assert.equal(resumed.drag, null);
    resumed.bind("center").onClick({ detail: 1 });
    assert.deepEqual(selects, []);
    assert.equal(drops.length, 1);
  }
  next.onPointerDown(pointer(0));
  const read = [...clock.timers.values()][0].callback;
  hooks.unmount();
  read();
  events.dispatchEvent(new Event("blur"));
  assert.equal(clock.timers.size, 0);
  assert.equal(hooks.writesAfterUnmount(), 0);
});

test("local Plus passes the device and a fresh hand to O, without production undo or bot scheduling", async () => {
  const opening = battle.duel({ x: "fire", o: "echo", unlock: "split", deal: { seed: "3" } });
  const g = game(opening, { session: { mode: "local", viewer: 1 } });
  const first = g.render();
  assert.equal(first.viewing, 1);
  first.send({ move: choice(opening) });
  assert.equal(g.render().canUndo, false);
  const second = await g.step();
  assert.equal(second.viewing, 2);
  assert.equal(second.waiting, false);
  assert.equal(second.canUndo, false);
  assert.equal(g.clock.timers.size, 0);
  assert.equal(dealt(second.table.kits[2]).length, 3);
  second.send({ move: choice(second.table) });
  assert.ok(g.render().passing);
  const third = await g.step();
  assert.equal(third.viewing, 1);
  assert.equal(third.table.turnNumber, 3);
  assert.equal(dealt(third.table.kits[1]).length, 3);
  assert.equal(g.clock.timers.size, 0);
  g.hooks.unmount();
});

function peers() {
  const t = battle.duel({ x: "echo", o: "ice", unlock: "split", size: 5, deal: { seed: "two" } });
  const queues = [[], []];
  function client(side) {
    const match = { room: "test", id: crypto.randomUUID() + "/" + crypto.randomUUID(), side };
    const peer = {
      match,
      get incoming() { return queues[side - 1][0]; },
      consume(action) { assert.equal(queues[side - 1].shift(), action); },
      send(table, command) {
        const action = network.actionFor(match, table, command);
        if (!network.accepts(match, table, action, side)) return false;
        queues[2 - side].push(JSON.parse(JSON.stringify(action)));
        return true;
      },
    };
    return { ...game(t, { session: { viewer: side, mode: "online", peer }, reduced: side === 2 }), match };
  }
  const x = client(1), o = client(2);
  o.match.id = x.match.id;
  return { x, o, t, queues };
}

test("online peers resolve a voluntary pass and a two-action turn even when animations finish out of sync", async () => {
  const { x, o, t, queues } = peers();
  assert.equal(o.render().waiting, true);
  x.render().send({ move: choice(t, "center") });
  const part = x.render();
  part.send({ end: true });
  assert.equal(x.render().passing, true);
  assert.equal(queues[1].length, 2);
  o.render(false);
  assert.equal(o.clock.timers.size, 0);
  o.render();
  const remotePart = await o.step();
  assert.deepEqual(remotePart.table, part.table);
  assert.equal((await o.step()).passing, true);
  const oMoves = await o.step();
  assert.equal(oMoves.table.game.turn, 2);
  assert.equal(oMoves.waiting, false);
  oMoves.send({ move: choice(oMoves.table) });
  const second = o.render();
  assert.equal(remaining(second.table), 1);
  const target = targets.legalMoves(second.table)[0];
  assert.ok(target);
  second.send({ move: target });
  o.render();
  assert.equal(queues[0].length, 2);
  assert.deepEqual((await x.step()).table, oMoves.table);
  assert.deepEqual((await x.step()).table, second.table);
  await x.step();
  for (const g of [x, o]) {
    while (g.clock.timers.size || g.clock.frames.size) await g.step();
  }
  const resumed = x.render();
  assert.equal(resumed.table.turnNumber, 3);
  assert.deepEqual(resumed.table, o.render().table);
  assert.equal(resumed.canUndo, false);
  assert.deepEqual(queues, [[], []]);
  x.hooks.unmount();
  o.hooks.unmount();
});

test("cancelled remote move processing cannot consume a queued action on pause or write after unmount", () => {
  const { x, o, t, queues } = peers();
  x.render().send({ move: choice(t, "center") });
  o.render();
  const [delayed] = o.clock.timers.values();
  o.render(false);
  assert.equal(o.clock.timers.size, 0);
  delayed.callback();
  assert.equal(queues[1].length, 1);
  assert.equal(o.render().table, t);
  const [resumed] = o.clock.timers.values();
  o.hooks.unmount();
  resumed.callback();
  assert.equal(o.hooks.writesAfterUnmount(), 0);
  assert.equal(queues[1].length, 1);
  x.hooks.unmount();
});

test("Photon orders queued during sleep play the two steps of a slide in sequence without resetting on render", async () => {
  const index = puzzles.findIndex(p => p.solution[0].card === "sail");
  const opening = startPuzzle(index);
  const [sail, wind] = puzzles[index].solution;
  const match = { room: "test", id: crypto.randomUUID() + "/" + crypto.randomUUID(), side: 1 };
  const actions = [network.actionFor(match, opening, { move: sail }),
    network.actionFor(match, battle.play(opening, sail), { move: wind })];
  for (const reduced of [false, true]) {
    const queue = [...actions];
    const consume = a => assert.equal(queue.shift(), a);
    const remote = { ...match, side: 2 };
    const session = { mode: "online", viewer: 2, get peer() { return { match: remote, consume, incoming: queue[0] }; } };
    const g = game(opening, { session, reduced });
    g.render(false);
    assert.equal(g.clock.timers.size, 0);
    g.render();
    assert.equal((await g.step()).move.card, "sail");
    const [timer] = g.clock.timers.values();
    assert.ok(reduced ? timer.duration > 0 && timer.duration < 100 : timer.duration >= 235 && timer.duration <= 300);
    await g.clock.tickFrame(22);
    g.render();
    assert.equal([...g.clock.timers.values()][0], timer);
    g.render(false);
    assert.equal(g.clock.timers.size, 0);
    timer.callback();
    assert.equal(queue.length, 1);
    await g.clock.tickFrame(350);
    g.render();
    assert.equal([...g.clock.timers.values()][0].duration, timer.duration - 22);
    const end = await g.step();
    assert.equal(end.move.card, "wind");
    assert.equal(end.collecting, true);
    assert.equal(queue.length, 0);
    g.hooks.unmount();
    assert.equal(g.clock.timers.size, 0);
  }
});

test("a delayed paint cannot run the final impact and remove the board in the same batch", async () => {
  const start = battle.duel({ x: "basic", o: "basic", unlock: "split", match: true });
  start.game.board[0] = start.game.board[1] = 1;
  start.game.scores[1] = start.game.scoreToWin - 3;
  const g = game(start);
  g.render().send({ move: { card: "corner", at: 2 } });
  assert.equal(g.render().collecting, true);
  assert.equal(g.clock.timers.size, 0);
  assert.equal(g.clock.frames.size, 1);
  await g.clock.tickFrame(1600);
  assert.equal(g.render().hits, 0);
  let frame = g.render();
  let elapsed = 0;
  while (frame.hits < 3 && elapsed < 30) {
    await g.clock.tickFrame(200);
    frame = g.render();
    elapsed++;
  }
  assert.equal(frame.hits, 3);
  assert.ok(frame.collecting);
  const old = [...g.clock.frames.values()][0];
  g.render(false);
  assert.equal(g.clock.frames.size, 0);
  old(16000);
  await g.clock.tickFrame(5000);
  assert.ok(g.render().collecting);
  await g.clock.tickFrame(150);
  assert.ok(g.render().collecting);
  for (let i = 0; i < 10; i++) await g.clock.tickFrame(50);
  assert.equal(g.render().collecting, false);
  assert.equal(g.clock.frames.size, 0);
  g.hooks.unmount();
  assert.equal(g.audio.filter(sound => sound === "impact").length, 3);
});

test("cell hold suppresses the matching tap, guards stale gestures, and leaves the next tap and keyboard usable", async () => {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const events = Object.assign(new EventTarget(), clock.globals.window, { innerHeight: 640 });
  const doc = new EventTarget();
  const { useCellHold } = loadFrontendModule("app/components/game/duel/use-hand.ts", {
    react: hooks.react, "../../../game/card-interaction": interaction,
  }, { ...clock.globals, document: doc, window: events });
  const table = battle.duel({ x: "echo", o: "stone" });
  const taps = [];
  const render = (enabled = true, state = table) => {
    const input = hooks.render(() => useCellHold(state, enabled, at => taps.push(at)));
    hooks.commit();
    return input;
  };
  const button = { setPointerCapture() {}, getBoundingClientRect: () => ({ top: 410 }) };
  const event = { pointerId: 5, isPrimary: true, button: 0, currentTarget: button, clientX: 80, clientY: 123 };
  const release = cell => {
    cell.onPointerUp({ ...event, type: "pointerup" });
    cell.onLostPointerCapture({ ...event, type: "lostpointercapture" });
    cell.onClick({ detail: 1 });
  };
  const cell = render().bind(1);
  cell.onPointerDown(event);
  assert.equal(render().reading, null);
  assert.equal([...clock.timers.values()][0].duration, 420);
  cell.onPointerMove({ ...event, type: "pointermove", clientX: 84 });
  await clock.tickTimer();
  assert.equal(render().reading.at, 1);
  assert.equal(render().reading.above, false);
  release(cell);
  assert.equal(render().reading, null);
  assert.deepEqual(taps, []);
  const next = render().bind(2);
  next.onPointerDown(event);
  cell.onBlur();
  release(next);
  assert.deepEqual(taps, [2]);
  for (const stop of ["blur", "pagehide", "visibilitychange", "tttp-app-pause", "pointermove", "pointercancel", "lostpointercapture", "disabled", "change"]) {
    cell.onPointerDown(event);
    const late = [...clock.timers.values()][0].callback;
    if (stop === "disabled") render(false);
    else if (stop === "change") render(true, { ...table });
    else if (stop === "pointermove") cell.onPointerMove({ ...event, type: stop, clientX: 95 });
    else if (stop === "pointercancel") cell.onPointerCancel({ ...event, type: stop });
    else if (stop === "lostpointercapture") cell.onLostPointerCapture({ ...event, type: stop });
    else (stop === "visibilitychange" ? doc : events).dispatchEvent(new Event(stop));
    late();
    assert.equal(clock.timers.size, 0, stop);
    assert.equal(render().reading, null, stop);
    release(cell);
    assert.deepEqual(taps, [2], stop);
  }
  cell.onKeyDown({ code: "KeyI", currentTarget: button, preventDefault() {} });
  assert.equal(render().reading.above, true);
  cell.onKeyDown({ key: "Escape" });
  assert.equal(render().reading, null);
  cell.onClick({ detail: 0 });
  assert.deepEqual(taps, [2, 1]);
  cell.onPointerDown(event);
  const old = [...clock.timers.values()][0].callback;
  hooks.unmount();
  old();
  assert.equal(clock.timers.size, 0);
  assert.equal(hooks.writesAfterUnmount(), 0);
});
