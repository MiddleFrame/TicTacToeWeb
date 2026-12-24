import { operationRandom } from "../../app/game/card-purchase.ts";
import { SLOTS } from "./builds.ts";
import type { Trick } from "./cards.ts";

export type Draw = { seed: number; choice: number; cards: Trick[] };

export function shuffle(cards: Trick[], k: number) {
  for (let i = 0; i < cards.length - 1; i++) {
    const n = cards.length - i;
    const j = i + k % n;
    [cards[i], cards[j]] = [cards[j], cards[i]];
    k = Math.floor(k / n);
  }
  return cards;
}

function triples(count: number) {
  const hands: number[][] = [];
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++) {
      for (let c = b + 1; c < count; c++) {
        if (count > SLOTS && (a >= SLOTS || c < SLOTS)) continue;
        hands.push([a, b, c]);
      }
    }
  }
  return hands;
}

const single = triples(SLOTS);
const mixed = triples(SLOTS * 2);

export function draw(pile: readonly Trick[], seed: number, turn = 0, previous?: number): Draw {
  const hands = pile.length === SLOTS ? single : mixed;
  const count = previous === undefined ? hands.length : hands.length - 1;
  const roll = turn === 0 ? seed : Math.floor(operationRandom([seed, turn, "hand"].join("/"))() * 2 ** 32);
  const position = roll % count;
  const choice = previous !== undefined && position >= previous ? position + 1 : position;
  const cards = hands[choice].map((i) => pile[i]);
  return { seed, choice, cards: shuffle(cards, Math.floor(roll / count)) };
}
