import assert from "node:assert/strict";
import test from "node:test";
import { completePairing } from "../../vps/league/pairing.mjs";

function possible(neighbors, [first, ...others]) {
  if (first === undefined) return true;
  return others.some(next => neighbors[first].includes(next) &&
    possible(neighbors, others.filter(i => i !== next)));
}

test("all compatibility graphs on six players agree with exhaustive pairing", () => {
  const players = [0,1,2,3,4,5];
  const pairs = players.flatMap(i => players.slice(i + 1).map(j => [i,j]));
  for (let mask = 0; mask < 2 ** pairs.length; mask++) {
    const neighbors = players.map(() => []);
    for (const [bit, [i,j]] of pairs.entries()) {
      if (mask & (1 << bit)) {
        neighbors[i].push(j);
        neighbors[j].push(i);
      }
    }
    const expected = possible(neighbors, players);
    const mate = completePairing(neighbors);
    assert.equal(mate !== null, expected, String(mask));
    if (mate) {
      for (const i of players) {
        assert.ok(neighbors[i].includes(mate[i]));
        assert.equal(mate[mate[i]], i);
      }
    }
  }
});
