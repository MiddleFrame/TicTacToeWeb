import assert from "node:assert/strict";
import test from "node:test";
import { isNetworkMessage, pair, PROTOCOL } from "../../app/game/network-message.ts";
import { battleCollection, loadout } from "../../app/game/duel/catalog.ts";
import { createGame } from "../../app/game/engine.ts";

const hello = (side) => ({ v: PROTOCOL, side, type: "hello", nonce: crypto.randomUUID(), room: "test",
  loadout: loadout(battleCollection([]), side === 1 ? "x" : "o") });
const local = hello(1);
const remote = hello(2);
const match = pair(local, remote);
const action = { type: "act", v: PROTOCOL, side: 1, match: match.id, room: "test",
  round: 1, turn: 1, step: 0, command: { move: { card: "place", at: 0 } } };

test("only complete, bounded versioned messages are accepted, never snapshots or old play intents", () => {
  for (const payload of [local, remote, action]) {
    assert.equal(isNetworkMessage(JSON.parse(JSON.stringify(payload))), true);
    for (const key of Object.keys(payload)) {
      const bad = { ...payload };
      delete bad[key];
      assert.equal(isNetworkMessage(bad), false, key);
    }
    for (const change of [{ v: 1 }, { room: "" }, { side: 3 }, { room: "a".repeat(256) }, { player: 1 }, { state: createGame() }]) {
      assert.equal(isNetworkMessage({ ...payload, ...change }), false);
    }
  }
  for (const value of [null, 1, {}, "act", [], createGame(), { type: "end-turn" }, { type: "play", cardId: "x" }]) {
    assert.equal(isNetworkMessage(value), false);
  }
});

test("handshake locks one validated two-tier loadout per side with the same seed at both peers", () => {
  assert.deepEqual(pair(remote, local), { ...match, side: 2 });
  for (const patch of [{ side: 1 }, { room: "another" }, { nonce: "x" }, { nonce: "-".repeat(36) }, { nonce: local.nonce }, { loadout: {} },
    { loadout: { ...local.loadout, deck: "__proto__" } }, { loadout: { ...local.loadout, build: [["corner"], []] } },
    { loadout: { ...local.loadout, build: [local.loadout.build[1], local.loadout.build[0]] } },
    { loadout: { ...local.loadout, cards: [] } }]) {
    assert.equal(pair(local, { ...remote, ...patch }), null);
  }
  const dirty = structuredClone(remote);
  dirty.loadout.build[0][3] = "brand";
  assert.equal(isNetworkMessage(dirty), false);
});

test("action indices are integers, and invalid, oversized or ambiguous commands never reach game rules", () => {
  for (const patch of [{ round: 0 }, { round: 4 }, { step: 2 }, { step: -1 }, { step: "0" }, { turn: 0 },
    { turn: NaN }, { turn: 2 ** 30 }, { turn: 1.1 }, { match: "short" }, { match: "x".repeat(73) }]) {
    assert.equal(isNetworkMessage({ ...action, ...patch }), false);
  }
  for (const command of [{ end: false }, { end: 1 }, { end: true, move: action.command.move }, null, {},
    ...[null, { card: "place" }, { card: "unknown", at: 1 }, { card: "reply", at: 0 }, { card: "place", at: 0, to: "5" },
      { card: "place", at: 0, to: null }, { card: "place", at: 0, hidden: 0 }, { card: "step", at: 0, to: -1 },
      { card: "place", at: -1, to: 0 }, { card: "center", at: -1 },
      ...[{}, "0", true, null, NaN, -2, 1.1, 65536].map((at) => ({ card: "place", at }))].map(move => ({ move }))]) {
    assert.equal(isNetworkMessage({ ...action, command }), false, JSON.stringify(command));
  }
  for (const command of [{ end: true }, { move: { card: "fuse", at: -1 } }, { move: { card: "leap", at: 30, to: 42 } }]) {
    assert.equal(isNetworkMessage({ ...action, command }), true);
  }
});
