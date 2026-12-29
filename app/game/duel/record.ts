import { roundId, type RoundRecord } from "../round-progression.ts";
import { validCommand, nonce } from "../network-message.ts";
import { duel, finishTurn, play } from "./battle.ts";
import { validLoadout, type Loadout } from "./catalog.ts";

function isRecord(value: unknown, online: boolean): value is RoundRecord {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 7) return false;
  const { v, seed, round, first, viewer, opponent, commands } = value as RoundRecord;
  if (typeof seed !== "string" || seed.length > 73) return false;
  const keys = seed.split("/");
  return (v === 1 || v === 2) && keys.length === (online ? 2 : 1) && keys.every(nonce) &&
    (first === 1 || first === 2) && (viewer === 1 || (online && viewer === 2)) &&
    Number.isInteger(round) && round >= 1 && round <= 3 && validLoadout(opponent) &&
    Array.isArray(commands) && commands.length > 0 && commands.length <= 2048;
}

export function replayRound(value: unknown, deck: Loadout, online: boolean, operationId: string) {
  const invalid = () => new Error("invalid-round-record");
  if (!isRecord(value, online) || roundId(value) !== operationId || !validLoadout(deck)) throw invalid();
  const { seed, round, first, viewer, commands, opponent } = value;
  const [x, o] = viewer === 1 ? [deck, opponent] : [opponent, deck];
  const size = round === 1 ? 3 : round === 2 ? 4 : 5;
  let table = duel({ x: x.deck, o: o.deck, buildX: x.build, buildO: o.build,
    first, size, deal: { seed }, unlock: "split", rules: value.v });
  for (const command of commands) {
    if (!validCommand(command) || table.game.phase !== "playing" || table.game.size > 18) throw invalid();
    const next = "move" in command ? play(table, command.move) : finishTurn(table);
    if (next === table) throw invalid();
    table = next;
  }
  if (table.game.phase !== "game-over") throw invalid();
  const { roundWinner } = table.game;
  return roundWinner === null ? "draw" : roundWinner === viewer ? "win" : "loss";
}
