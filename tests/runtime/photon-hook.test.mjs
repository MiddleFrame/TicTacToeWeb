import assert from "node:assert/strict";
import test from "node:test";
import * as photon from "../../app/game/photon.ts";
import * as network from "../../app/game/network-message.ts";
import * as config from "../../app/game/photon-config.ts";
import * as transitions from "../../app/game/round-transition.ts";
import { duel } from "../../app/game/duel/battle.ts";
import { battleCollection, loadout } from "../../app/game/duel/catalog.ts";
import { createAnimationClock, createHookRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

function harness(side) {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const local = loadout(battleCollection([]), side === 1 ? "x" : "o");
  const outbox = [];
  let callbacks;
  let disconnected = 0;
  const factory = (handlers) => {
    callbacks = handlers;
    return {
      async connect() {
        handlers.onSnapshot({ ...photon.INITIAL_PHOTON_SNAPSHOT, phase: "waiting", roomName: "room", side });
      },
      send(message) {
        assert.ok(network.isNetworkMessage(message));
        outbox.push(JSON.parse(JSON.stringify(message)));
        return true;
      },
      disconnect() {
        disconnected++;
        handlers.onSnapshot(photon.INITIAL_PHOTON_SNAPSHOT);
      },
    };
  };
  const { usePhotonGame } = loadFrontendModule("app/components/game/hooks/usePhotonGame.ts", {
    react: hooks.react, "../../../game/photon": photon, "../../../game/network-message": network,
    "../../../game/photon-config": config, "../../../game/round-transition": transitions,
  }, { ...clock.globals, crypto });
  function render() {
    const value = hooks.render(() => usePhotonGame(local, factory));
    hooks.commit();
    return value;
  }
  render();
  callbacks.onSnapshot({ phase: "ready", roomName: "room", side, playerCount: 2, error: "" });
  return { hooks, clock, outbox, render, callbacks, local, disconnected: () => disconnected };
}

test("both clients complete a simultaneous handshake before rendering and share one game with distinct loadouts", async () => {
  const first = harness(1);
  const second = harness(2);
  first.callbacks.onMessage(second.outbox[0]);
  second.callbacks.onMessage(first.outbox[0]);
  first.callbacks.onMessage(second.outbox[1]);
  second.callbacks.onMessage(first.outbox[1]);
  assert.equal(first.outbox.length, 2);
  assert.equal(first.render().link, null);
  await first.clock.tickTimer();
  const a = first.render().link;
  const table = duel({ x: "basic", o: "echo", unlock: "split", match: true });
  const command = { move: { card: "corner", at: 0 } };
  assert.equal(a.send(table, command), true);
  assert.equal(a.send(table, command), false);
  assert.equal(first.outbox.length, 3);
  const move = first.outbox.at(-1);
  second.callbacks.onMessage(move);
  second.callbacks.onMessage(move);
  await second.clock.tickTimer();
  const b = second.render().link;
  assert.equal(b.match.id, a.match.id);
  assert.deepEqual(b.match.x, first.local);
  assert.deepEqual(a.match.o, second.local);
  assert.equal(b.send(table, command), false);
  assert.deepEqual(b.incoming.command, command);
  b.consume(b.incoming);
  assert.equal(second.render().link.incoming, undefined);
  for (const patch of [{ side: 2 }, { room: "stale" }, { match: "other" }]) second.callbacks.onMessage({ ...move, ...patch });
  assert.equal(second.render().link.incoming, undefined);
  second.hooks.unmount();
  first.hooks.unmount();
  assert.equal(a.send(table, command), false);
});

test("handshake timeout, late messages and teardown cannot start or alter another match", async () => {
  const first = harness(1);
  const second = harness(2);
  first.callbacks.onMessage({ ...second.outbox[0], side: 1 });
  first.callbacks.onMessage({ ...second.outbox[0], room: "other" });
  assert.equal(first.render().network.phase, "waiting");
  await first.clock.tickTimer();
  assert.equal(first.render().network.phase, "error");
  assert.equal(first.disconnected(), 1);
  first.callbacks.onMessage(second.outbox[0]);
  assert.equal(first.render().link, null);
  second.callbacks.onMessage(first.outbox[0]);
  const late = [...second.clock.timers.values()][0].callback;
  second.hooks.unmount();
  first.hooks.unmount();
  assert.equal(second.clock.timers.size, 0);
  late();
  second.callbacks.onSnapshot({ phase: "ready" });
  second.callbacks.onOpponentLeave(2);
  assert.equal(second.hooks.writesAfterUnmount(), 0);
});

test("a disconnect during matchmaking discards the delayed transition and never starts a round", () => {
  const first = harness(1);
  const second = harness(2);
  first.callbacks.onMessage(second.outbox[0]);
  first.callbacks.onSnapshot({ phase: "opponent-left", side: 1 });
  assert.equal(first.clock.timers.size, 0);
  assert.equal(first.render().link, null);
  assert.equal(first.render().network.phase, "opponent-left");
  first.hooks.unmount();
  second.hooks.unmount();
});

test("a peer leaving after sending the last action leaves it available for settlement but blocks more input", async () => {
  const first = harness(1), second = harness(2);
  first.callbacks.onMessage(second.outbox[0]);
  second.callbacks.onMessage(first.outbox[0]);
  await first.clock.tickTimer();
  await second.clock.tickTimer();
  const a = first.render().link;
  const table = duel({ x: "basic", o: "echo", unlock: "split", match: true });
  assert.equal(a.send(table, { move: { card: "corner", at: 0 } }), true);
  second.callbacks.onMessage(first.outbox.at(-1));
  second.callbacks.onSnapshot({ phase: "opponent-left", side: 2 });
  const b = second.render().link;
  assert.equal(b.closed, "opponent-left");
  assert.ok(network.accepts(b.match, table, b.incoming, 1));
  b.consume(b.incoming);
  assert.equal(second.render().link.incoming, undefined);
  assert.equal(b.send({ ...table, game: { ...table.game, turn: 2 } }, { move: { card: "place", at: 1 } }), false);
  first.hooks.unmount();
  second.hooks.unmount();
});
