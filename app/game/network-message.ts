import type { Player } from "./engine.ts";
import { isBattleCard, validLoadout, type Loadout } from "./duel/catalog.ts";
import type { Move, Table } from "./duel/cards.ts";
import { isLegal } from "./duel/targets.ts";

export const PROTOCOL = 4;
export type Command = { move: Move } | { end: true };
type Envelope = { v: typeof PROTOCOL; room: string; side: Player };
export type Hello = Envelope & { type: "hello"; nonce: string; loadout: Loadout };
export type Action = Envelope & {
  type: "act"; match: string; round: number; turn: number; step: number; command: Command;
};
export type NetworkMessage = Hello | Action;
export type PeerMatch = { id: string; room: string; side: Player; x: Loadout; o: Loadout };

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const bounded = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
export const nonce = (value: unknown) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

export function validCommand(value: unknown): value is Command {
  if (!record(value) || Object.keys(value).length !== 1) return false;
  if (Object.hasOwn(value, "end")) return value.end === true;
  const { move } = value;
  return record(move) && Object.hasOwn(value, "move") && Object.hasOwn(move, "card") && Object.hasOwn(move, "at") &&
    (move.card === "place" || isBattleCard(move.card)) && bounded(move.at, move.card === "fuse" || move.card === "place" ? -1 : 0, 65535) &&
    (Object.hasOwn(move, "to") ? move.at !== -1 && Object.keys(move).length === 3 && bounded(move.to, 0, 65535) : Object.keys(move).length === 2);
}

export function isNetworkMessage(value: unknown): value is NetworkMessage {
  if (!record(value) || value.v !== PROTOCOL || (value.side !== 1 && value.side !== 2) ||
      typeof value.room !== "string" || !value.room.length || value.room.length > 255) return false;
  if (value.type === "hello") {
    return Object.keys(value).length === 6 && nonce(value.nonce) && validLoadout(value.loadout);
  }
  return value.type === "act" && Object.keys(value).length === 9 &&
    typeof value.match === "string" && value.match.length === 73 && value.match.split("/").every(nonce) &&
    bounded(value.round, 1, 3) && bounded(value.turn, 1, 1_000_000) && bounded(value.step, 0, 1) &&
    validCommand(value.command);
}

export function pair(local: Hello, remote: Hello): PeerMatch | null {
  if (!isNetworkMessage(local) || !isNetworkMessage(remote) || local.side === remote.side ||
      local.room !== remote.room || local.nonce === remote.nonce) return null;
  const [first, second] = local.side === 1 ? [local, remote] : [remote, local];
  return { id: first.nonce + "/" + second.nonce, side: local.side, room: local.room, x: first.loadout, o: second.loadout };
}

export function actionFor(match: PeerMatch, table: Table, command: Command): Action {
  return { v: PROTOCOL, type: "act", room: match.room, side: match.side, match: match.id,
    round: table.round, turn: table.turnNumber, step: table.played.length, command };
}

export function accepts(match: PeerMatch, table: Table, action: Action, sender: Player) {
  if (!isNetworkMessage(action) || action.type !== "act" || action.match !== match.id ||
      action.room !== match.room || sender !== action.side || sender !== table.game.turn ||
      table.game.phase !== "playing" || action.round !== table.round || action.turn !== table.turnNumber ||
      action.step !== table.played.length) return false;
  return "move" in action.command ? isLegal(table, action.command.move) : table.played.length > 0;
}
