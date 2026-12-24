import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { deckList } from "./cards.ts";
import { starter, validateBuild } from "./builds.ts";

function checkSeat(seat, count) {
  const { outcomes, wins, losses, draws, timeouts, rounds, paths } = seat;
  if (timeouts > 0) throw new Error("Unfinished match. Complete both seats before comparing win rates.");
  if (outcomes.length !== count || !/^[AB?-]+$/.test(outcomes) ||
      [wins, losses, draws, timeouts].some((n, i) => n !== outcomes.split("AB-?"[i]).length - 1)) {
    throw new Error("Missing match results");
  }
  const totals = [0, 0, 0];
  const reconstructed = {};
  for (const winner of outcomes) {
    let path = "";
    let a = 0;
    let b = 0;
    while (a < 2 && b < 2 && path.length < 3) {
      const index = path.length;
      const stage = rounds[index]?.outcomes[totals[index]++];
      if (!stage || !"AB-".includes(stage)) throw new Error("Missing round in a match");
      path += stage;
      if (stage === "A") a++;
      if (stage === "B") b++;
    }
    const result = a === b ? "-" : a > b ? "A" : "B";
    if (result !== winner) throw new Error("Match winner does not agree with the rounds");
    reconstructed[path] = (reconstructed[path] ?? 0) + 1;
  }
  if (rounds.length > 3 || totals.some((n, i) => n !== (rounds[i]?.count ?? 0) || n !== (rounds[i]?.outcomes.length ?? 0)) ||
      Object.keys({ ...paths, ...reconstructed }).some((p) => reconstructed[p] !== paths[p])) {
    throw new Error("Unexpected rounds or match paths");
  }
}

function settings(row) {
  const { a, b, independent, seats, buildX, buildO, ...rules } = row;
  const uneven = row.fixed && (row.offsetX ?? 0) !== (row.offsetO ?? 0);
  if (!row.match || ![1, 2].includes(row.first ?? 1) || row.strategy !== row.against || !row.strategy || seats.length !== 2 ||
      !Number.isSafeInteger(row.count) || row.count < 1 || !Number.isSafeInteger(row.startSeed) ||
      (a === b ? independent || uneven : !independent && !row.fixed)) {
    throw new Error("Use complete matches, equal strategies and identical deals in mirrors");
  }
  if (row.unlock !== "split" && (buildX || buildO)) throw new Error("Custom builds require split rules");
  for (const seat of seats) checkSeat(seat, row.count);
  return JSON.stringify(rules);
}

function readPair(line) {
  const [x, o] = line.seats;
  const n = 2 * line.count;
  const wins = x.wins + o.wins;
  const losses = x.losses + o.losses;
  const draws = x.draws + o.draws;
  const timeouts = x.timeouts + o.timeouts;
  const paths = {};
  let turns = 0;
  let finals = 0;
  let sweeps = 0;
  for (const seat of line.seats) {
    for (const [path, games] of Object.entries(seat.paths)) paths[path] = (paths[path] ?? 0) + games;
    turns += seat.rounds.reduce((sum, stage) => sum + stage.turns, 0);
    finals += seat.rounds[2]?.count ?? 0;
    sweeps += (seat.paths.AA ?? 0) + (seat.paths.BB ?? 0);
  }
  return { n, wins, losses, draws, timeouts, turns, finals, sweeps, paths };
}

function byInitiative({ first, seats }) {
  return first === 2 ? [seats[1], seats[0]] : seats;
}

function firstMove(row) {
  const [starts, answers] = byInitiative(row);
  const result = readPair(row);
  const started = starts.wins + answers.losses;
  const answered = starts.losses + answers.wins;
  let bothFirst = 0;
  let bothSecond = 0;
  for (let i = 0; i < row.count; i++) {
    if (starts.outcomes[i] === "A" && answers.outcomes[i] === "B") bothFirst++;
    if (starts.outcomes[i] === "B" && answers.outcomes[i] === "A") bothSecond++;
  }
  return {
    n: result.n, started, answered, bothFirst, bothSecond, finals: result.finals,
    turns: result.turns, draws: result.draws, timeouts: result.timeouts,
  };
}

function add(target, numbers) {
  for (const [k, n] of Object.entries(numbers)) target[k] = (target[k] ?? 0) + n;
}

function standardError(rows, deck) {
  const count = rows[0]?.count;
  if (!count || count < 2) return null;
  const rates = Array(count).fill(0);
  for (const row of rows) {
    for (const [index, seat] of byInitiative(row).entries()) {
      const target = deck ? row.a === deck ? "A" : "B" : index === 0 ? "A" : "B";
      for (let i = 0; i < count; i++) {
        if (seat.outcomes[i] === target) rates[i]++;
      }
    }
  }
  const mean = rates.reduce((sum, n) => sum + n, 0) / count;
  const squared = rates.reduce((sum, n) => sum + (n - mean) ** 2, 0);
  return Math.sqrt(squared / (count * (count - 1))) / (2 * rows.length);
}

export function winRate(row, weights) {
  let total = 0;
  let points = 0;
  for (const [opponent, result] of Object.entries(row)) {
    const weight = weights[opponent] ?? 0;
    if (!Number.isFinite(weight) || weight < 0) throw new Error("Expected finite non-negative encounter weights");
    if (weight <= 0) continue;
    total += weight;
    points += weight * result.wins / result.n;
  }
  return total ? points / total : null;
}

function record(result, reverse) {
  const { n, wins, losses, draws, timeouts, paths, finals } = result;
  const side = reverse ? "B" : "A";
  const comeback = reverse ? "ABB" : "BAA";
  const inThree = reverse ? "BAB" : "ABA";
  const sweep = reverse ? "BB" : "AA";
  return {
    n, wins: reverse ? losses : wins, draws, timeouts, finals,
    wonOpening: Object.entries(paths).reduce((sum, [path, games]) => sum + (path[0] === side ? games : 0), 0),
    sweeps: paths[sweep] ?? 0, deciders: (paths[comeback] ?? 0) + (paths[inThree] ?? 0), comebacks: paths[comeback] ?? 0,
  };
}

export function report(rows, decks = deckList) {
  const checked = new Set(rows.map(settings));
  if (checked.size !== 1) throw new Error("A report needs one set of rules, seeds and sample size");
  const matrix = Object.fromEntries(decks.map((name) => [name, {}]));
  const mirrors = {};
  const field = {};
  const initiative = {};
  const builds = {};
  const seen = new Set();
  for (const row of rows) {
    const { a, b } = row;
    const key = [a, b].sort().join("/");
    if (seen.has(key) || !decks.includes(a) || !decks.includes(b)) throw new Error("Duplicate or unknown deck");
    seen.add(key);
    if (row.unlock === "split") {
      for (const [deck, build = starter(deck)] of [[a, row.buildX], [b, row.buildO]]) {
        validateBuild(deck, build);
        if (builds[deck] && JSON.stringify(builds[deck]) !== JSON.stringify(build)) {
          throw new Error("Use identical builds for the same deck throughout the report");
        }
        builds[deck] = build;
      }
    }
    if (a === b) {
      mirrors[a] = firstMove(row);
      add(initiative, mirrors[a]);
      continue;
    }
    const result = readPair(row);
    matrix[a][b] = record(result, false);
    matrix[b][a] = record(result, true);
    for (const metric of ["n", "sweeps", "finals", "turns", "draws", "timeouts"]) {
      field[metric] = (field[metric] ?? 0) + result[metric];
    }
  }
  const withBasic = Object.fromEntries(decks.map((deck) => [deck, 1]));
  const elements = { ...withBasic, basic: 0 };
  const strength = {};
  for (const deck of decks) {
    if (!mirrors[deck] || Object.keys(matrix[deck]).length !== decks.length - 1) throw new Error("Incomplete field");
    const counts = {};
    for (const [opponent, record] of Object.entries(matrix[deck])) {
      if (opponent !== "basic") add(counts, record);
    }
    const fieldRows = rows.filter(({ a, b }) => a !== b &&
      ((a === deck && b !== "basic") || (b === deck && a !== "basic")));
    strength[deck] = {
      ...counts, elements: winRate(matrix[deck], elements), withBasic: winRate(matrix[deck], withBasic),
      standardError: standardError(fieldRows, deck),
    };
  }
  initiative.standardError = standardError(rows.filter(({ a, b }) => a === b));
  const rules = JSON.parse([...checked][0]);
  if (rules.unlock === "split") rules.builds = builds;
  return { rules, field, strength, matrix, initiative, mirrors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = [];
  for (const path of process.argv.slice(2)) {
    const data = await readFile(path, "utf8");
    rows.push(...data.trim().split(/\r?\n/).map((line) => JSON.parse(line)));
  }
  console.log(JSON.stringify(report(rows), null, 2));
}
