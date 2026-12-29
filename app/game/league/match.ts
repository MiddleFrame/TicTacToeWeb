import { awardMatchByForfeit, type Player } from "../engine.ts";
import { duel, finishTurn, play } from "../duel/battle.ts";
import { other, type Kit, type Move, type Table } from "../duel/cards.ts";
import { validLoadout, type Loadout } from "../duel/catalog.ts";
import { legalMoves } from "../duel/targets.ts";
import { validCommand, type Command } from "../network-message.ts";

export const LEGACY_RULESET = "split-1";
export const RULESET = "split-2";
type Rules = typeof LEGACY_RULESET | typeof RULESET;
export const supportedRules = (rules: unknown): rules is Rules => rules === RULESET || rules === LEGACY_RULESET;
const version = (rules: Rules) => rules === RULESET ? 2 : 1;
export const matchesRules = (rules: Rules, table: Table) => supportedRules(rules) && (table.rules ?? 1) === version(rules);
export const TURN_MS = 60_000;
export const ABSENT_MS = 9_000;
export const ROUND_MS = 4_800;
export const MATCH_LIMIT_MS = 45 * 60_000;
export const MAX_STEPS = 480;
export type Finish = "score" | "timeout" | "resign" | "aborted";
export type Orders = Command | { resign: true };
export type MatchOrder = { v: 1; match: string; step: number; command: Orders };
export type Pair<T> = Record<Player, T>;
export type Frame = { step: number; table: Table; move?: Move };
export type Match = {
  rules: Rules;
  id: string;
  seats: Pair<Loadout>;
  opened: number;
  due: number;
  finish: Finish | null;
  step: number;
  table: Table;
  recent: Frame[];
  rounds: Array<Player | null>;
  recovered: Player[];
  reconnecting: Player | null;
};
export type BoardView = Pick<Match, "id" | "rules" | "due" | "finish" | "step" | "rounds" | "reconnecting"> & {
  side: Player; recent: Frame[];
};

export function validOrder(value: unknown): value is MatchOrder {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 4) return false;
  const { v, match, step, command } = value as MatchOrder;
  return v === 1 && typeof match === "string" && /^[a-f0-9-]{36}$/.test(match) &&
    Number.isSafeInteger(step) && step >= 0 && step < MAX_STEPS && (validCommand(command) ||
      (!!command && typeof command === "object" && Object.keys(command).length === 1 &&
        "resign" in command && command.resign === true));
}

function newRound(seats: Pair<Loadout>, entropy: string, rules: Rules, previous?: Table) {
  return duel({
    match: true, unlock: "split", first: 1, rules: version(rules),
    x: seats[1].deck, o: seats[2].deck, buildX: seats[1].build, buildO: seats[2].build,
    deal: { seed: entropy, independent: true },
  }, previous?.game);
}

export function startMatch(id: string, seats: Pair<Loadout>, entropy: string, now: number, rules: Rules = RULESET): Match {
  if (!supportedRules(rules)) throw new Error("invalid-rules");
  if (!validLoadout(seats[1]) || !validLoadout(seats[2])) throw new Error("invalid-build");
  const table = newRound(seats, entropy, rules);
  return {
    id, seats, rules, opened: now, due: now + TURN_MS, step: 0,
    finish: null, table, recent: [{ step: 0, table }], rounds: [], recovered: [], reconnecting: null,
  };
}

function hide(kit: Kit, own: boolean): Kit {
  return {
    ...kit, pile: [], loan: null, find: null,
    draw: own && kit.draw ? { seed: 0, choice: 0, cards: kit.draw.cards } : null,
  };
}

export function viewMatch(match: Match, side: Player, since = -1): BoardView {
  const { id, rules, step, finish, rounds, due, reconnecting } = match;
  const recent = match.recent.filter((frame) => frame.step > since).map((frame) => {
    const { kits } = frame.table;
    const visible = { 1: hide(kits[1], side === 1), 2: hide(kits[2], side === 2) };
    return { ...frame, table: { ...frame.table, kits: visible } };
  });
  return { id, rules, side, step, finish, due, rounds, recent, reconnecting };
}

function append(match: Match, state: Table, now: number, move?: Move, reason?: Finish): Match {
  const step = match.step + 1;
  const { game } = state;
  const ended = !reason && game.completedRounds > match.rounds.length;
  const rounds = ended ? [...match.rounds, game.roundWinner] : match.rounds;
  const finish = reason ?? (game.phase === "game-over" ? "score" : step >= MAX_STEPS ? "aborted" : null);
  const table = finish === "aborted" ? { ...state, game: { ...game, phase: "game-over" as const, gameWinner: null } } : state;
  const next = table.round !== match.table.round || table.turnNumber !== match.table.turnNumber;
  const due = game.phase === "round-over" ? now + ROUND_MS : next ? now + TURN_MS : match.due;
  const frame: Frame = move ? { step, table, move } : { step, table };
  return {
    ...match, table, step, finish, rounds, reconnecting: null,
    due: finish ? now : Math.min(due, match.opened + MATCH_LIMIT_MS),
    recent: [...match.recent.slice(-7), frame],
  };
}

function forfeit(match: Match, side: Player, now: number, reason: "timeout" | "resign") {
  const game = awardMatchByForfeit(match.table.game, other(side));
  return append(match, { ...match.table, game, lastCells: [] }, now, undefined, reason);
}

function pass(match: Match, now: number, roll: number) {
  const { table } = match;
  const side = table.game.turn;
  const kit = table.kits[side];
  const next = kit.draw ? { ...kit, draw: { ...kit.draw, seed: roll } } : kit;
  return append(match, finishTurn({ ...table, kits: { ...table.kits, [side]: next } }), now);
}

export function giveOrder(match: Match, side: Player, order: MatchOrder, now: number, roll: number): Match | null {
  if (!validOrder(order) || !matchesRules(match.rules, match.table) || order.match !== match.id || order.step !== match.step ||
      match.finish || now < match.opened || now >= match.due || (side !== 1 && side !== 2)) return null;
  const { command } = order;
  if ("resign" in command) return forfeit(match, side, now, "resign");
  const { table } = match;
  if (side !== table.game.turn || table.game.phase !== "playing") return null;
  if ("end" in command) return table.played.length ? pass(match, now, roll) : null;
  const next = play(table, command.move);
  if (next === table) return null;
  const result = append(match, next, now, command.move);
  return !result.finish && next.game.phase === "playing" && !legalMoves(next).length ? pass(result, now, roll) : result;
}

export function runClock(match: Match, now: number, entropy: string, abandoned = false, seen?: number): Match {
  if (match.finish || (!abandoned && now < match.due)) return match;
  if (!matchesRules(match.rules, match.table) || abandoned || now >= match.opened + MATCH_LIMIT_MS) {
    return append(match, { ...match.table, lastCells: [] }, now, undefined, "aborted");
  }
  if (match.table.game.phase === "round-over") return append(match, newRound(match.seats, entropy, match.rules, match.table), now);
  const side = match.table.game.turn;
  if (seen !== undefined && now - seen >= ABSENT_MS && seen + TURN_MS > now &&
      match.step + 1 < MAX_STEPS && !match.recovered.includes(side)) {
    const extra = append(match, { ...match.table, lastCells: [] }, now);
    return { ...extra, reconnecting: side, recovered: [...match.recovered, side],
      due: Math.min(seen + TURN_MS, match.opened + MATCH_LIMIT_MS) };
  }
  return forfeit(match, side, now, "timeout");
}
