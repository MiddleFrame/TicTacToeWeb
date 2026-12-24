import type { Card, Deck, Trick } from "./cards.ts";

type Group = { name: string; cards: readonly Trick[] };
export type Tier = 1 | 2;
export type Build = readonly [readonly Trick[], readonly Trick[]];
export const SLOTS = 3;

export const ROUNDS: Record<Deck, readonly [Group, Group]> = {
  fire: [
    { name: "Поджог", cards: ["spark", "brand", "bonfire", "wisp"] },
    { name: "Захват", cards: ["ember", "flash", "burnout", "fuse"] },
  ],
  ice: [
    { name: "Заморозка", cards: ["frost", "thaw", "sleet", "hail"] },
    { name: "Скольжение", cards: ["slide", "fall", "drift", "ram"] },
  ],
  storm: [
    { name: "Прыжки", cards: ["arc", "bolt", "surge", "skip"] },
    { name: "Проводники", cards: ["chain", "bridge", "socket", "short"] },
  ],
  air: [
    { name: "Края поля", cards: ["crossing", "sail", "span", "draft"] },
    { name: "Сдвиг", cards: ["wind", "push", "pull", "gale"] },
  ],
  stone: [
    { name: "Укрепление", cards: ["anchor", "wall", "truss", "pillar"] },
    { name: "Квадраты", cards: ["slab", "block", "lintel", "brace"] },
  ],
  basic: [
    { name: "Постановка", cards: ["corner", "flank", "step", "cut", "center"] },
    { name: "Ответ", cards: ["swap", "leap", "follow", "exchange", "pivot"] },
  ],
  echo: [
    { name: "Повтор", cards: ["trace", "ring", "chord", "note"] },
    { name: "Отражение", cards: ["mirror", "twins", "copy", "axis"] },
  ],
};

export function pool(deck: Deck, tier: Tier) {
  const local = ROUNDS[deck][tier - 1].cards;
  return deck === "basic" ? local : [...local, ...ROUNDS.basic[tier - 1].cards];
}

export function groupOf(deck: Deck, card: Card) {
  if (card === "place") return null;
  return pool(deck, 1).includes(card) ? 1 : pool(deck, 2).includes(card) ? 2 : null;
}

export function starter(deck: Deck): Build {
  const [a, b] = ROUNDS[deck];
  return [a.cards.slice(0, SLOTS), deck === "storm" ? ["chain", "bridge", "leap"] : b.cards.slice(0, SLOTS)];
}

export function validateBuild(deck: Deck, build: Build) {
  if (!Array.isArray(build) || build.length !== 2) throw new Error("Expected two card groups");
  for (const tier of [1, 2] as const) {
    const row = build[tier - 1];
    const allowed = pool(deck, tier);
    if (!Array.isArray(row) || row.length !== SLOTS || new Set(row).size !== SLOTS ||
        !Array.from(row).every((card) => allowed.includes(card))) {
      throw new Error("Invalid tier " + tier + " for " + deck);
    }
  }
}

export function replaceCard(deck: Deck, build: Build, tier: Tier, from: Trick, to: Trick): Build {
  const index = tier - 1;
  if (!build[index].includes(from)) throw new Error("Card not in this group");
  const row = build[index].map((card) => card === from ? to : card);
  const next: Build = tier === 1 ? [row, build[1]] : [build[0], row];
  validateBuild(deck, next);
  return next;
}
