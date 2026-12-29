import { duel, outcomes, play } from "./battle.ts";
import { groupOf, replaceCard, SLOTS, type Build } from "./builds.ts";
import { deckList, type Card, type Deck, type Move, type Table, type Trick } from "./cards.ts";
import { battleCollection, battlePresets, cardTier, isDeck, type BattleCollection } from "./catalog.ts";
import { openingHands } from "./draw.ts";
import { previewSlot } from "./opening.ts";
import { firstCombo, puzzles, setupPosition, type Combo } from "./puzzles.ts";

type Step = [card: Card, at: number, to?: number];
type Example = [damage: number, first: Step, second: Step, rows: string[]];

const examples: Record<Deck, Example[]> = {
  basic: [
    [10, ["rim", 22], ["aid", 13], [".O...", "...X.", ".....", "...X.", ".X.XX"]],
    [10, ["aid", 7], ["cut", 22, 18], [".....", ".X...", "..XX.", ".O..X", "..X.X"]],
    [7, ["rim", 3], ["pivot", 10, 13], [".....", "...X.", "X..O.", "...X.", "...X."]],
    [4, ["corner", 0], ["exchange", 0, 6], [".....", ".OXX.", ".....", ".....", "....."]],
    [6, ["flank", 15, 4], ["follow", 9], [".....", "...O.", "....X", "X...X", "....."]],
    [9, ["leap", 14, 12], ["center", 11], [".X...", ".X...", "X..XX", ".....", "....."]],
    [6, ["corner", 4], ["aid", 9], [".....", ".....", "....X", "....X", "....."]],
    [8, ["rim", 2], ["corner", 4], ["...X.", "...X.", "..X..", ".....", "....."]],
    [4, ["step", 24, 19], ["corner", 24], ["O....", ".O..O", ".X..X", ".....", "....X"]],
    [6, ["corner", 24], ["swap", 18, 19], [".X...", "....X", "....X", "O..XO", "....."]],
    [8, ["rim", 19], ["flank", 2, 24], ["..X..", ".....", "....X", ".....", "..XX."]],
    [5, ["step", 11, 6], ["leap", 0, 8], ["X....", "..X.X", ".X...", ".....", "....."]],
    [8, ["center", 12], ["flank", 5, 4], ["..XX.", "X..X.", ".....", ".....", "..X.."]],
    [8, ["leap", 17, 22], ["flank", 3, 20], ["...X.", ".....", "..X..", ".XX..", ".X..."]],
    [9, ["leap", 14, 19], ["follow", 7], [".O...", ".X.XX", ".OOXX", ".....", "....."]],
    [10, ["center", 7], ["follow", 17], [".X...", "X...X", ".X.X.", ".O.O.", "...X."]],
    [6, ["swap", 5, 6], ["exchange", 4, 8], ["....X", "XOXOX", ".....", ".....", "...O."]],
    [6, ["step", 17, 18], ["exchange", 19, 13], ["..O..", "X..X.", "...O.", "..X.X", "...X."]],
  ],
  fire: [
    [3, ["spark", 1, 0], ["flash", 1], [".OX..", ".....", ".....", ".....", "....."]],
    [7, ["ember", 6], ["place", 11], [".....", ".....", "XOX..", ".X...", "....."]],
    [7, ["bonfire", 8], ["flash", 7], [".....", "..O.X", ".X.O.", "X.OX.", "....."]],
    [7, ["wisp", 13, 18], ["flash", 17], [".....", ".....", ".X.X.", ".XO..", "...X."]],
    [5, ["spark", 1, 0], ["burnout", 6, 1], [".OXX.", ".X...", ".....", ".....", "....."]],
    [7, ["fuse", -1], ["place", 12], [".....", "..X..", ".XOX.", "..X..", "....."]],
    [5, ["burnout", 7, 6], ["flash", 16], ["...O.", ".OX..", ".X.O.", ".O...", ".X.X."]],
    [7, ["cut", 15, 11], ["flash", 6], [".X.X.", ".O...", "..X..", "XO.X.", ".X..."]],
    [5, ["pivot", 2, 22], ["flash", 23], [".XX..", ".....", "X....", ".....", ".XOOX"]],
    [5, ["ember", 7], ["burnout", 11, 6], [".....", "XO.X.", ".X...", "O....", "....."]],
    [5, ["pivot", 12, 7], ["ember", 13], [".X...", "..O..", "..X..", "....X", "....O"]],
  ],
  ice: [
    [8, ["frost", 11], ["fall", 6], ["X.X..", "O....", "X.X..", ".....", "....."]],
    [8, ["slide", 16, 17], ["fall", 12], [".X...", ".X..O", ".....", ".X.XO", "..X.."]],
    [6, ["sleet", 21, 22], ["fall", 17], [".....", "X....", ".X...", ".....", "O..X."]],
    [6, ["hail", 24, 23], ["fall", 22], [".....", ".....", ".....", ".....", "XX..O"]],
    [6, ["drift", 12, 22], ["fall", 17], [".....", ".....", "..O..", "XX.X.", "....."]],
    [8, ["ram", 2, 12], ["fall", 11], ["..X..", ".....", "..OX.", ".X...", ".X..."]],
    [6, ["slide", 10, 11], ["cut", 17, 13], [".....", ".....", "X.X.X", ".OXO.", "...O."]],
    [4, ["pivot", 0, 2], ["fall", 4], ["X.OX.", "....O", ".....", ".....", "....."]],
    [7, ["drift", 17, 22], ["slide", 2, 17], [".OX..", "....X", ".X.X.", "..O..", "...X."]],
    [8, ["slide", 14, 13], ["ram", 5, 7], ["OXX..", "X.O..", "..X.X", "..X..", "....."]],
    [5, ["pivot", 15, 0], ["slide", 6, 1], ["O.XXO", ".X...", ".....", "X....", "....."]],
    [8, ["drift", 17, 15], ["ram", 12, 22], [".....", ".....", "..X.X", "..OX.", "XXOX."]],
  ],
  storm: [
    [4, ["arc", 3, 1], ["chain", 1], ["X.OX.", "X....", ".....", ".....", "....."]],
    [6, ["surge", 8, 6], ["chain", 6], [".....", "..XX.", "XXO..", ".....", "....X"]],
    [6, ["skip", 8, 18], ["chain", 13], ["...O.", "...X.", "...X.", "..X..", "O.X.."]],
    [7, ["bolt", 12, 20], ["socket", 16], ["....X", ".....", "..X..", "XO...", ".XO.."]],
    [5, ["bolt", 19, 7], ["short", 19, 24], [".....", ".....", ".X.O.", "X...X", "....X"]],
    [5, ["cut", 22, 18], ["bridge", 14, 9], ["....X", ".....", "....O", "....X", "..X.."]],
    [7, ["pivot", 17, 18], ["bridge", 17, 12], [".....", "O....", "...X.", ".XXOO", "X..O."]],
    [6, ["pivot", 16, 6], ["chain", 1], [".XX..", "XO...", ".....", ".X...", "....."]],
    [6, ["bolt", 21, 13], ["cut", 23, 17], ["O..XO", "....X", ".....", "..OO.", ".X.X."]],
  ],
  air: [
    [7, ["crossing", 0, 14], ["push", 8, 3], ["X.X..", "...O.", "...X.", "...X.", "....."]],
    [7, ["span", 15, 19], ["wind", 15, 10], ["X....", "....X", "O..OX", ".....", "....."]],
    [7, ["draft", 11, 10], ["push", 1, 21], [".OXX.", ".X...", ".O...", ".....", "....."]],
    [8, ["sail", 23, 3], ["pull", 13, 18], [".X...", "..X..", "...OO", "..X.X", ".X.O."]],
    [7, ["gale", 10, 5], ["push", 6, 0], ["..X..", ".O...", "O.X..", "X..X.", "....."]],
    [9, ["cut", 7, 11], ["wind", 11, 6], [".OX..", "..X..", "X....", "X....", ".XX.."]],
    [8, ["pivot", 17, 18], ["push", 14, 5], [".....", "..O.X", "..O.O", "..XO.", "..X.X"]],
    [8, ["pivot", 17, 7], ["wind", 7, 8], ["..X..", "X.O.O", "X....", "..X..", "..X.."]],
    [6, ["gale", 15, 16], ["wind", 11, 16], [".X.X.", ".....", ".X...", "O....", ".X..."]],
    [8, ["push", 17, 13], ["wind", 11, 12], [".....", ".....", ".XX..", "..O..", ".X..."]],
  ],
  stone: [
    [7, ["wall", 6], ["block", 6, 12], [".....", "X....", "..X..", ".....", "....."]],
    [7, ["anchor", 0], ["slab", 13, 19], ["...XX", "..XX.", ".....", ".....", ".O..O"]],
    [5, ["truss", 6, 7], ["block", 7, 11], [".....", ".X...", ".X...", ".....", "....."]],
    [5, ["pillar", 0, 6], ["block", 6, 12], ["X....", ".....", "..X..", ".....", "....."]],
    [5, ["corner", 0], ["lintel", 1, 5], [".O.X.", ".XX..", ".....", ".....", "....."]],
    [11, ["corner", 20], ["brace", 2, 6], ["..XXO", "O....", "XX.X.", "X....", "....."]],
    [10, ["slab", 8], ["cut", 1, 7], [".X..X", "....X", ".XX..", "X..O.", "....."]],
    [9, ["slab", 12], ["pivot", 23, 8], ["..X..", "...O.", "....X", ".X.X.", "..OXX"]],
    [4, ["anchor", 0], ["pivot", 17, 12], [".....", ".X...", "..O..", "..XX.", "....."]],
  ],
  echo: [
    [5, ["ring", 17, 16], ["mirror", 16, 6], [".X...", ".....", ".X...", "..X..", "...OO"]],
    [8, ["note", 11], ["mirror", 11, 13], [".....", "....X", "..X.X", ".OX..", ".O..."]],
    [5, ["chord", 0, 6], ["mirror", 6, 16], ["X...X", "O....", ".X...", ".....", ".X..."]],
    [10, ["trace", 15], ["copy", 7, 17], [".....", "X.O.X", "X..X.", ".X...", "....."]],
    [11, ["trace", 15], ["axis", 7, 17], [".....", "X.X..", "X.X..", ".X...", "....."]],
    [9, ["cut", 21, 17], ["twins", 7, 3], [".....", "..OX.", "..XX.", "....X", ".XOX."]],
    [7, ["pivot", 18, 17], ["twins", 18, 13], [".OO..", "O.O.X", ".X...", ".OOX.", "....."]],
    [7, ["mirror", 18, 16], ["pivot", 5, 10], ["....O", "XOO..", "O....", "X..X.", "X.X.."]],
  ],
};

function move([card, at, to]: Step): Move {
  return to === undefined ? { card, at } : { card, at, to };
}

export const combos: Combo[] = [
  ...puzzles.slice(firstCombo),
  ...deckList.flatMap(deck => examples[deck].map(([health, first, second, rows]) =>
    ({ deck, rows, health, solution: [move(first), move(second)] }))),
];

export function inBuild(combo: Combo, build: Build) {
  const cards = build.flat();
  return combo.solution.every(({ card }) => card === "place" || cards.includes(card));
}

export function comboFor(deck: Deck, focus?: Trick, build?: Build) {
  const available = combos.filter(combo => (combo.deck === deck || combo.deck === "basic")
    && (!focus || combo.solution.some(move => move.card === focus)));
  return (build && available.find(combo => combo.deck === deck && inBuild(combo, build)))
    ?? (build && available.find(combo => inBuild(combo, build))) ?? available.find(combo => combo.deck === deck) ?? available[0];
}

export function rewardCombo(collection: BattleCollection, id: string, focus: Trick) {
  const deck = isDeck(id) ? id : collection.lineup.x;
  const { choices, index } = battlePresets(collection, "x", deck);
  const current = choices[index];
  const tier = cardTier(focus);
  const slot = previewSlot(deck, current, tier, focus);
  const build = replaceCard(deck, current, tier, current[tier - 1][slot], focus);
  const combo = comboFor(deck, focus, build);
  return combo ? { combo, deck, build, focus } : null;
}

export function startCombo(combo: Combo, deck = combo.deck, build?: Build): Table {
  const base = build ?? battlePresets(battleCollection([]), "x", deck).choices[0];
  const cards = combo.solution.map(step => step.card).filter(card => card !== "place");
  const row = (i: 0 | 1) => {
    const pair = cards.filter(card => groupOf(deck, card) === i + 1);
    return [...new Set([...pair, ...base[i]])].slice(0, SLOTS);
  };
  const buildX: Build = inBuild(combo, base) ? base : [row(0), row(1)];
  for (const hand of openingHands(buildX.flat())) {
    if (!cards.every(card => hand.cards.includes(card))) continue;
    const table = duel({ x: deck, o: combo.ice === undefined ? "basic" : "ice", buildX, unlock: "split", size: 5, offsetX: hand.seed });
    const position = setupPosition(table, combo);
    if (!outcomes(position).some(({ next }) => next.game.gameWinner === 1)) return position;
  }
  throw new Error("Missing practice hand");
}

export function comboSolved(combo: Combo, table: Table) {
  return table.game.gameWinner === 1 && combo.solution.every(move => table.played.includes(move.card));
}

export function comboClue(combo: Combo, table: Table): Move | null {
  if (table.game.phase !== "playing") return null;
  if (!table.played.length) return combo.solution[0];
  const second = combo.solution[1];
  if (comboSolved(combo, play(table, second))) return second;
  const options = outcomes(table);
  return options.find(({ next }) => comboSolved(combo, next))?.move
    ?? options.find(({ next }) => next.game.gameWinner === 1)?.move ?? null;
}
