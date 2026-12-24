import { canPlayCard, createGame, findScoringCells } from "../../app/game/engine.ts";
import { deckList, secondStarts } from "../../app/game/duel/cards.ts";
import { compareOpenings } from "./survey.mjs";
import { layouts } from "../../app/game/duel/expansion.ts";
import { pairedSeries } from "./simulate.mjs";

function opening() {
  const game = createGame();
  const starter = [...game.hands[1], ...game.decks[1]];
  function choices(a, b) {
    const start = { ...game, hands: { ...game.hands, 1: [a, b] } };
    return new Set([a, b].filter((card) => canPlayCard(start, card.id, 0)).map((c) => c.kind)).size;
  }
  const shuffle = starter.flatMap((a) => starter.filter((b) => b !== a).map((b) => choices(a, b)));
  let hit = 0;
  let total = 0;
  for (let mask = 0; mask < 2 ** game.board.length; mask++) {
    const board = game.board.map((_, i) => mask & (1 << i) ? 1 : null);
    if (board.filter(Boolean).length !== 5) continue;
    if (findScoringCells(board, game.size, 1).length) hit++;
    total++;
  }
  return {
    fixedChoices: choices(...game.hands[1]),
    shuffleTwo: shuffle.filter((n) => n === 2).length,
    shuffleTotal: shuffle.length,
    guaranteedChoices: choices(starter[0], starter.find((c) => c.kind === "place-draw")),
    bigFirstHit: hit, bigTotal: total,
  };
}

function series(a, b) {
  const config = {
    a, b, strategy, against, size, match: field === "match", order, budget, growth, bonus: !flags.includes("no-bonus"),
    find: unlock !== "split" && !flags.includes("no-find"), chill, unlock, penalty, fixed: flags.includes("fixed"),
    ...(unlock === "split" && { secondStart }),
    independent: !flags.includes("fixed") && (a !== b || flags.includes("independent")),
  };
  console.log(JSON.stringify(pairedSeries(config, startSeed, count, flags.includes("survey"))));
}

function single(values, fallback) {
  const matches = flags.filter((flag) => values.includes(flag));
  if (matches.length > 1) throw new Error("Conflicting flags " + matches.join(", "));
  return matches[0] ?? fallback;
}

const [mode = "pairs", samples = "50", field = "match", strategy = "defend", ...options] = process.argv.slice(2);
const seeds = options.filter((option) => /^seed=\d+$/.test(option));
const flags = options.filter((option) => !seeds.includes(option));
const startSeed = seeds.length ? Number(seeds[0].slice(5)) : 0;
const size = field === "match" ? 3 : Number(field);
const count = Number(samples);
const actions = ["stages", "rising", "single", "double", "triple", "answer", "first-reply"];
const orders = ["same", "loser", "rotate"];
const directions = layouts.filter((g) => g !== "fixed");
const controls = [
  "fixed", "independent", "survey", "no-bonus", "no-find", "vs-direct", "vs-combo",
  "minus1", "minus2", "split", "late", "early", "limit", "off", "closed", ...orders, ...secondStarts,
];
if ((flags.some((flag) => secondStarts.includes(flag)) && !flags.includes("split")) ||
    !["opening", "pairs", "mirror", ...deckList].includes(mode) ||
    (orders.some((option) => flags.includes(option)) && field !== "match") || ![3, 4, 5].includes(size) || !["combo", "direct", "defend"].includes(strategy) ||
    flags.some((flag) => ![...controls, ...directions, ...actions].includes(flag)) ||
    (flags.includes("independent") && (flags.includes("fixed") || mode !== "mirror")) ||
    seeds.length > 1 || !Number.isSafeInteger(startSeed + count) || !Number.isSafeInteger(count) || count < 1) {
  throw new Error("Expected mode, sample count, size, strategy and compatible sampling flags");
}
const startRule = single(orders, "loser");
const order = startRule === "rotate" ? "alternate" : startRule;
const budget = single(actions, "stages");
const chill = single(["limit", "off"], "card");
const against = single(["vs-direct", "vs-combo"], "vs-" + strategy).slice(3);
const layout = single([...directions, "closed"], "se");
const growth = layout === "closed" ? "fixed" : layout;
const penalty = Number(single(["minus1", "minus2"], "minus0").at(-1));
const rank = single(["early", "late", "split"], "normal");
const unlock = rank === "split" ? "split" : rank === "early" ? 1 : rank === "late" ? 3 : 2;
const secondStart = single(secondStarts, "diagonal");
if (mode === "opening") {
  console.log(JSON.stringify(unlock === "split" ? compareOpenings() : opening()));
} else if (mode === "mirror") {
  for (const a of deckList) series(a, a);
} else {
  for (const [index, a] of deckList.entries()) {
    for (const b of deckList.slice(index + 1)) {
      if (mode === "pairs" || mode === a || mode === b) series(a, b);
    }
  }
}
