import { duel, finishTurn, play } from "../../app/game/duel/battle.ts";
import { seededDecision } from "../../app/game/duel/bot.ts";
import { allowance } from "../../app/game/duel/cards.ts";
import { starter as defaultBuild } from "../../app/game/duel/builds.ts";
import { survey } from "./survey.mjs";

function simulateRound(config, previous, details) {
  const { a, b, strategy, against, seed, reverse, fixed, independent } = config;
  const record = details && survey(config.unlock);
  let table = duel({
    ...config, x: reverse ? b : a, o: reverse ? a : b,
    buildX: reverse ? config.buildO : config.buildX, buildO: reverse ? config.buildX : config.buildO,
    offsetX: reverse ? config.offsetO : config.offsetX, offsetO: reverse ? config.offsetX : config.offsetO,
    deal: fixed ? undefined : { seed, reverse, independent },
  }, previous);
  const starter = table.game.turn;
  const result = {
    hits: 0, big: 0, firstHit: 0, moves: 0, doubles: 0, techniques: 0,
    cards: {}, wins: 0, losses: 0, draws: 0, timeouts: 0, lethal: 0,
    freeTurns: 0, freeHits: 0, expanded: 0, repeat: 0, filledFirst: 0, fillerWins: 0, growsAt: 0,
    triples: 0, answered: 0, thirdHits: 0, thirdWins: 0, bursts: 0, repeatedHits: 0, firstPly: 0,
  };
  const maxTurns = 160;
  let filler;
  let turnDamage = 0;
  let turnHits = 0;
  while (table.game.phase === "playing" && table.turnNumber <= maxTurns) {
    const side = table.game.turn;
    const playerA = reverse ? side === 2 : side === 1;
    const choice = seededDecision(table, playerA ? strategy : against, seed, playerA);
    let next;
    if ("move" in choice) {
      next = play(table, choice.move);
      const card = choice.move.card;
      result.cards[card] = (result.cards[card] ?? 0) + 1;
      result.moves++;
      if (card !== "place") result.techniques++;
      if (next.played.length > allowance(table) && next.played.includes("breeze")) {
        result.freeTurns++;
        if (next.game.lastGain) result.freeHits++;
      }
      if (next.played.length === 2) result.doubles++;
      if (next.played.length === 2 && table.turnNumber === 2) result.answered++;
      if (next.played.length === 3) {
        result.triples++;
        if (next.game.lastGain) result.thirdHits++;
        if (next.game.roundWinner === side) result.thirdWins++;
      }
    } else {
      next = finishTurn(table);
      turnDamage = 0;
      turnHits = 0;
    }
    if (next === table) throw new Error("No legal progress");
    if (next.game.size > table.game.size) {
      if (!filler) {
        filler = side;
        result.expanded = 1;
        result.filledFirst = Number(side === starter);
        result.growsAt = table.turnNumber;
      } else result.repeat++;
    }
    record?.log(table, choice, next);
    if (next.game.lastGain) {
      result.hits++;
      if (turnDamage < 6 && turnDamage + next.game.lastGain >= 6) result.bursts++;
      turnDamage += next.game.lastGain;
      turnHits++;
      if (next.turnNumber === 1) result.firstPly = 1;
      if (turnHits === 2) result.repeatedHits++;
      if (!result.firstHit) result.firstHit = next.turnNumber;
      if (next.lastCells.length > 3) result.big++;
    }
    table = next;
  }
  const { roundWinner, phase, scoreToWin, scores } = table.game;
  if (filler && roundWinner === filler) result.fillerWins++;
  record?.finish(roundWinner, details);
  if (phase === "playing") result.timeouts++;
  else if (!roundWinner) result.draws++;
  else if (roundWinner === (reverse ? 2 : 1)) result.wins++;
  else result.losses++;
  if (roundWinner && scores[roundWinner] >= scoreToWin) result.lethal++;
  result.turns = Math.min(maxTurns, table.turnNumber);
  result.scored = Number(!!result.firstHit);
  return { result, game: table.game };
}

function add(target, numbers) {
  for (const [k, n] of Object.entries(numbers)) target[k] = (target[k] ?? 0) + n;
}

function totals(detailed) {
  return { count: 0, cards: {}, details: detailed ? {} : undefined, outcomes: "" };
}

function outcome(player, reverse) {
  if (!player) return "-";
  return player === (reverse ? 2 : 1) ? "A" : "B";
}

export function pairedSeries(config, startSeed, count, detailed) {
  const seats = [];
  for (const reverse of [false, true]) {
    const sum = { wins: 0, losses: 0, draws: 0, timeouts: 0, outcomes: "", rounds: [], paths: {} };
    for (let seed = startSeed; seed < startSeed + count; seed++) {
      let previous;
      let path = "";
      do {
        const round = sum.rounds[previous?.completedRounds ?? 0] ??= totals(detailed);
        const { game, result } = simulateRound({ ...config, seed, reverse }, previous, round.details);
        const { cards, ...numbers } = result;
        add(round, numbers);
        add(round.cards, cards);
        round.count++;
        round.largestBoard = Math.max(round.largestBoard ?? 0, game.size);
        const winner = result.timeouts ? "?" : outcome(game.roundWinner, reverse);
        round.outcomes += winner;
        path += winner;
        previous = game;
      } while (previous.phase === "round-over");
      const winner = previous.phase === "playing" ? "?" : outcome(previous.gameWinner, reverse);
      sum.outcomes += winner;
      sum.paths[path] = (sum.paths[path] ?? 0) + 1;
      if (winner === "?") sum.timeouts++;
      else if (winner === "A") sum.wins++;
      else if (winner === "B") sum.losses++;
      else sum.draws++;
    }
    seats.push(sum);
  }
  const builds = config.unlock === "split" ? {
    buildX: config.buildX ?? defaultBuild(config.a),
    buildO: config.buildO ?? defaultBuild(config.b),
  } : {};
  return { ...config, ...builds, startSeed, count, seats };
}
