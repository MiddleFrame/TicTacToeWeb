import { operationRandom } from "../card-purchase.ts";
import { squares } from "./patterns.ts";
import { buildSquare } from "./effects.ts";
import type { GameState, Player } from "../engine.ts";
import { extraDamage, finishTurn, outcomes } from "./battle.ts";
import { other, type Move, type Table } from "./cards.ts";

type Choice = { move: Move } | { end: true };
export type Strategy = "direct" | "combo" | "defend";

function lines(size: number) {
  const runs: number[][] = [];
  for (let i = 0; i < size * size; i++) {
    for (const [dx, dy] of [[1, 0], [1, 1], [0, 1], [-1, 1]]) {
      const x = i % size + 2 * dx;
      const y = Math.floor(i / size) + 2 * dy;
      if (x >= 0 && x < size && y < size) runs.push([i, i + dy * size + dx, i + 2 * (dy * size + dx)]);
    }
  }
  return runs;
}

const windows = new Map<number, number[][]>();

function runs(size: number) {
  const cached = windows.get(size);
  if (cached) return cached;
  const result = lines(size);
  windows.set(size, result);
  return result;
}

function shape(game: GameState, actor: Player, danger: boolean) {
  let score = 0;
  for (const line of runs(game.size)) {
    let own = 0;
    let enemy = 0;
    for (const index of line) {
      const side = game.board[index] ?? game.frozen[index]?.owner;
      if (side === actor) own++;
      else if (side) enemy++;
    }
    if (!enemy) score += own === 1 ? 0.45 : own >= 2 ? 5 : 0;
    if (!own) score -= enemy === 1 ? 0.45 : enemy >= 2 ? (danger ? 18 : 10) : 0;
    if (danger && own === 1 && enemy === 2 && game.board[line[1]] === actor) score -= 9;
  }
  return score;
}

function stalled(table: Table) {
  return table.turnNumber - table.lastScoreTurn >= table.game.scoreToWin;
}

function blockThreat(table: Table, enemy: Player) {
  const { game, kits } = table;
  if (table.unlock !== "split" || table.round < 2 || kits[enemy].deck !== "stone" || game.turn !== enemy) return 0;
  let worst = 0;
  for (let at = 0; at < game.board.length; at++) {
    if (game.board[at] !== enemy) continue;
    for (const to of squares(game, at, "block", kits[enemy].anchor)) {
      if (to < at) continue;
      const count = buildSquare(table, "block", at, to).game.clearingCells.length;
      const damage = count + (table.bonus ? extraDamage(count) : 0);
      if (game.scores[enemy] + damage >= game.scoreToWin) return 800;
      worst = Math.max(worst, 25 * damage);
    }
  }
  return worst;
}

function value(table: Table, actor: Player, defend: boolean) {
  const { game, kits } = table;
  const enemy = other(actor);
  if (game.phase !== "playing") {
    const winner = table.unlock === "split" ? game.gameWinner ?? game.roundWinner : game.roundWinner;
    if (winner) return winner === actor ? 10000 : -10000;
    return table.unlock === "split" && table.growth === "fixed" && stalled(table) ? 1000 : 0;
  }
  const danger = kits[enemy].hot;
  let score = (game.scores[actor] - game.scores[enemy]) * 40 + shape(game, actor, danger);
  for (let i = 0; i < game.board.length; i++) {
    const owner = game.board[i] ?? game.frozen[i]?.owner;
    if (!owner) continue;
    const frozen = game.frozen[i];
    const strength = table.burning.includes(i) ? 1 : frozen && frozen.turns > 1 ? 4 : 6;
    score += owner === actor ? strength : -strength;
  }
  const trace = kits[enemy].echo;
  if (trace && !game.board[trace.at] && !game.frozen[trace.at]) score -= 12;
  if (kits[actor].anchor !== null) score += 5;
  if (kits[actor].hot) score += 1;
  if (kits[actor].echo) score += 2;
  if (kits[actor].loan) score += 2;
  if (kits[enemy].chilled) score += 1;
  if (defend) {
    score -= blockThreat(table, enemy);
    for (const line of runs(game.size)) {
      let open = 0;
      let threats = 0;
      for (const i of line) {
        if (game.board[i] === enemy || (game.frozen[i]?.owner === enemy && game.frozen[i].turns === 1)) threats++;
        if (!game.board[i] && !game.frozen[i]) open++;
      }
      if (threats === 2 && open === 1) score -= game.scores[enemy] + 3 >= game.scoreToWin ? 800 : 75;
    }
  }
  return score;
}

function bestTurn(table: Table, side: Player, strategy: Strategy) {
  let score = value(finishTurn(table), side, strategy === "defend");
  if (strategy === "direct" || table.game.phase !== "playing") return score;
  for (const { next } of outcomes(table)) {
    score = Math.max(score, bestTurn(next, side, strategy));
    if (score === 10000) break;
  }
  return score;
}

export function seededSearch(table: Table, strategy: Strategy, seed: string | number, playerA: boolean) {
  const pair = Math.ceil(table.turnNumber / 2);
  return search(table, strategy, operationRandom([seed, table.round, playerA, pair, table.played.length].join("/")));
}

function* search(table: Table, strategy: Strategy, random: () => number): Generator<void, Choice> {
  const side = table.game.turn;
  const plan = strategy === "defend" && stalled(table) ? "combo" : strategy;
  let best: Choice = { end: true };
  let bestScore = table.played.length ? value(finishTurn(table), side, plan === "defend") : -Infinity;
  for (const { move, next } of outcomes(table)) {
    const score = bestTurn(next, side, plan) + random() * 3;
    if (score > bestScore) {
      best = { move };
      bestScore = score;
    }
    yield;
  }
  return best;
}

function complete(steps: Generator<void, Choice>) {
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

export function decide(table: Table, strategy: Strategy, random: () => number) {
  return complete(search(table, strategy, random));
}

export function seededDecision(table: Table, strategy: Strategy, seed: string | number, playerA: boolean) {
  return complete(seededSearch(table, strategy, seed, playerA));
}
