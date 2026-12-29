import assert from "node:assert/strict";
import { duel, finishTurn, play } from "../../app/game/duel/battle.ts";
import { seededDecision } from "../../app/game/duel/bot.ts";
import { loadout, battleCollection } from "../../app/game/duel/catalog.ts";

const initial = battleCollection([]);
const o = loadout(initial, "o");
const seed = "40d385f4-4a2d-4c88-b7c1-a6d323d88520";
export function complete(round, first = 1, viewer = 1, x = loadout(initial, "x"), v = 1) {
  const matchSeed = viewer === 2 ? seed + "/5da92db1-b536-4b2d-b1ab-ce326283597c" : seed;
  const proof = { v, viewer, first, seed: matchSeed, round, opponent: viewer === 1 ? o : x, commands: [] };
  let table = duel({ x: x.deck, o: o.deck, buildX: x.build, buildO: o.build,
    first, size: round + 2, rules: v, unlock: "split", deal: { seed: matchSeed } });
  while (table.game.phase === "playing" && proof.commands.length < 640) {
    const command = seededDecision(table, "direct", matchSeed, table.game.turn === 1);
    proof.commands.push(command);
    table = "move" in command ? play(table, command.move) : finishTurn(table);
  }
  assert.equal(table.game.phase, "game-over");
  const outcome = table.game.roundWinner === viewer ? "win" : "loss";
  return { proof, outcome, type: "record-round", mode: viewer === 1 ? "bot" : "online",
    battleVersion: 1, progressionVersion: 2, loadout: viewer === 1 ? x : o };
}
