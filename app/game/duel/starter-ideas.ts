import type { Deck, Trick } from "./cards.ts";
import { replaceCard, ROUNDS, sameCards, starter, type Build } from "./builds.ts";
import { isStartingCard } from "./catalog.ts";
import { comboFor, combos } from "./combos.ts";

type Three = readonly [Trick, Trick, Trick];
type Plan = [Trick, Trick, Three, Three];

const positions: Three = ["corner", "center", "rim"];
const support: Three = ["follow", "swap", "exchange"];
const plans: Record<Exclude<Deck, "basic">, [Plan, Plan]> = {
  fire: [
    ["brand", "flash", positions, ["follow", "exchange", "swap"]],
    ["spark", "flash", ["step", "center", "rim"], ["aid", "swap", "leap"]],
  ],
  ice: [
    ["frost", "fall", positions, ["leap", "exchange", "aid"]],
    ["thaw", "fall", ["corner", "flank", "rim"], ["follow", "swap", "aid"]],
  ],
  storm: [
    ["arc", "chain", positions, ["aid", "leap", "exchange"]],
    ["bolt", "bridge", ["corner", "flank", "rim"], support],
  ],
  air: [
    ["crossing", "push", positions, ["leap", "swap", "aid"]],
    ["sail", "wind", ["flank", "center", "rim"], support],
  ],
  stone: [
    ["wall", "block", positions, ["aid", "exchange", "leap"]],
    ["anchor", "slab", ["flank", "center", "rim"], ["follow", "exchange", "swap"]],
  ],
  echo: [
    ["trace", "twins", positions, ["aid", "swap", "follow"]],
    ["ring", "mirror", ["step", "center", "corner"], ["exchange", "leap", "aid"]],
  ],
};

function idea(deck: Deck, first: Trick, second: Trick, build: Build) {
  const combo = combos.find(c => c.deck === deck && c.solution[0].card === first && c.solution[1].card === second);
  if (!combo) throw new Error("Missing build example");
  return { build, combo, focus: comboFor(deck, first, build) === combo ? first : second };
}

export function starterIdeas(deck: Deck) {
  if (deck === "basic") return [
    idea(deck, "aid", "cut", replaceCard(deck, starter(deck), 1, "step", "cut")),
    idea(deck, "rim", "pivot", replaceCard(deck, starter(deck), 2, "leap", "pivot")),
  ];
  const own = ROUNDS[deck].map(row => row.cards.filter(isStartingCard));
  return plans[deck].map(([first, second, one, two]) => idea(deck, first, second, [
    [...own[0], ...one], [...own[1], ...two],
  ]));
}

export function featuredCombo(deck: Deck, build: Build) {
  const idea = starterIdeas(deck).find(item => sameCards(item.build, build));
  return idea?.combo ?? comboFor(deck, undefined, build);
}

export function initialIdea(deck: Deck, build: Build, owned: readonly Trick[]) {
  const options = starterIdeas(deck);
  const active = options.findIndex(item => sameCards(item.build, build));
  return active >= 0 ? active : Math.max(0, options.findIndex(item => item.build.flat().every(c => owned.includes(c))));
}
