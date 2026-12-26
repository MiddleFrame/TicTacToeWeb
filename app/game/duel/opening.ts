import { duel, hasScoreBonus } from "./battle.ts";
import { replaceCard, ROUNDS, type Build, type Tier } from "./builds.ts";
import type { Deck, Trick } from "./cards.ts";
import { openingHands } from "./draw.ts";
import { withKit } from "./effects.ts";
import { legalMoves } from "./targets.ts";

export function openingOptions(deck: Deck, build: Build, tier: Tier) {
  const table = duel({ x: deck, o: "basic", buildX: build, size: tier === 1 ? 3 : 4, unlock: "split" });
  const hands = openingHands(build[tier - 1]);
  const ready = new Set<Trick>();
  const playable = hands.filter(draw => {
    const turn = withKit(table, { draw });
    for (const card of draw.cards) {
      if (!ready.has(card) && legalMoves(turn, card).length) ready.add(card);
    }
    return draw.cards.some(card => ready.has(card));
  }).length;
  return { ready, playable, total: hands.length };
}

export function previewSlot(deck: Deck, build: Build, tier: Tier, focus?: Trick) {
  if (!focus) return 0;
  const row = build[tier - 1];
  if (row.includes(focus)) return row.indexOf(focus);
  const { ready, total } = openingOptions(deck, build, tier);
  const basic = ROUNDS.basic[tier - 1].cards;
  const options = row.filter(card => !ready.has(card));
  const candidates = options.length ? options : row;
  const prefer = candidates.filter(card => basic.includes(card));
  if (!prefer.length) {
    const spare = row.find(card => basic.includes(card) && !hasScoreBonus(card));
    if (spare && openingOptions(deck, replaceCard(deck, build, tier, spare, focus), tier).playable === total) {
      return row.indexOf(spare);
    }
  }
  const slots = prefer.length ? prefer : candidates;
  return row.indexOf(slots.find(card => !hasScoreBonus(card)) ?? slots[0]);
}
