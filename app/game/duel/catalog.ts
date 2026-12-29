import type { CardKind } from "../cards.ts";
import { PROGRESSION_VERSION } from "../progression-curve.ts";
import { ROUNDS, SLOTS, validateBuild, type Build } from "./builds.ts";
import type { Deck, Trick } from "./cards.ts";
import { defaultsFor, type Options, type Presets, type Seat } from "./presets.ts";

export type Collectible = CardKind | Trick;
export type Loadout = { deck: Deck; build: Build };
export type Lineup = Pick<Options, "x" | "o" | "presets">;
export type BattleCollection = { version: 1; owned: Trick[]; lineup: Lineup };
export type BuildChange = { seat: Seat; deck: Deck; presets?: Presets };

const decks = Object.keys(ROUNDS) as Deck[];
const sources = new Map<string, Deck>();
for (const deck of decks) {
  for (const group of ROUNDS[deck]) for (const card of group.cards) sources.set(card, deck);
}

export const BATTLE_PACK = "tiers-v1/";
export const collectionId = (deck: Deck) => deck === "basic" ? "regular" : deck;
export const isDeck = (value: unknown): value is Deck => typeof value === "string" && Object.hasOwn(ROUNDS, value);
export const isBattleCard = (value: unknown): value is Trick => typeof value === "string" && sources.has(value);

export function cardTier(card: Trick) {
  const deck = sources.get(card);
  if (!deck) throw new Error("invalid-collection-card");
  return ROUNDS[deck][0].cards.includes(card) ? 1 : 2;
}

export function cardCollection(card: Trick) {
  const deck = sources.get(card);
  if (!deck) throw new Error("invalid-collection-card");
  return collectionId(deck);
}

export function cardsInCollection(id: string) {
  const deck = decks.find((key) => collectionId(key) === id);
  if (!deck) throw new Error("unknown-collection");
  return ROUNDS[deck].flatMap((group) => group.cards);
}

const grants: Record<Deck, Build> = {
  fire: [["spark", "brand"], ["ember", "flash"]],
  ice: [["frost", "thaw"], ["slide", "fall"]],
  storm: [["arc", "bolt"], ["chain", "bridge"]],
  air: [["crossing", "sail"], ["wind", "push"]],
  stone: [["anchor", "wall"], ["slab", "block"]],
  basic: [["corner", "flank", "step", "center", "rim"], ["swap", "leap", "follow", "exchange", "aid"]],
  echo: [["trace", "ring"], ["mirror", "twins"]],
};
const startingCards = decks.flatMap((deck) => grants[deck].flat());
export const isStartingCard = (card: Trick) => startingCards.includes(card);

const starterAlternatives: Record<Exclude<Deck, "basic">, Build> = {
  fire: [["brand", "center", "step", "corner", "flank"], ["ember", "flash", "swap", "exchange", "leap"]],
  ice: [["frost", "corner", "center", "rim", "flank"], ["slide", "fall", "follow", "swap", "exchange"]],
  storm: [["bolt", "arc", "rim", "corner", "flank"], ["bridge", "exchange", "follow", "chain", "leap"]],
  air: [["sail", "step", "center", "corner", "flank"], ["wind", "push", "exchange", "leap", "follow"]],
  stone: [["wall", "center", "anchor", "rim", "corner"], ["slab", "block", "exchange", "leap", "follow"]],
  echo: [["ring", "step", "flank", "trace", "corner"], ["mirror", "swap", "leap", "aid", "twins"]],
};

const inherited: Partial<Record<CardKind, Trick>> = {
  "full-house": "cut", shortage: "cut", "place-more": "pivot",
  "destroy-freeze": "ram", "freeze-6-figures": "ram", "freeze-effect": "sleet",
  "place-around-freeze": "sleet", "freeze-cell": "hail", "ice-encirclement": "hail",
  "freeze-all-mana": "drift", "surrounded-by-ice": "drift",
};

export function storedBattle(items: readonly string[], saved?: Pick<BattleCollection, "version" | "lineup">) {
  return battleCollection(items.map((id) => {
    if (!id.startsWith(BATTLE_PACK)) return isBattleCard(id) ? null : id;
    const card = id.slice(BATTLE_PACK.length);
    return isBattleCard(card) ? card : null;
  }), saved);
}

function battleInventory(items: readonly unknown[]): Trick[] {
  const owned = new Set(startingCards);
  for (const item of items) {
    if (isBattleCard(item)) owned.add(item);
    else if (typeof item === "string" && Object.hasOwn(inherited, item)) owned.add(inherited[item as CardKind]!);
  }
  return [...owned];
}

function starterBuild(deck: Deck, build: Build): Build {
  const row = (i: 0 | 1) => {
    const cards = build[i].filter((card) => startingCards.includes(card));
    if (!cards.some((card) => grants[deck][i].includes(card))) cards.unshift(grants[deck][i][0]);
    if (deck === "storm") cards.push(i === 0 ? "center" : "follow");
    return [...new Set([...cards, ...grants.basic[i]])].slice(0, SLOTS);
  };
  return [row(0), row(1)];
}

export function battlePresets(collection: BattleCollection, seat: Seat, deck: Deck): Presets {
  const saved = collection.lineup.presets?.[seat]?.[deck];
  if (saved) return saved;
  const [a, b] = defaultsFor(deck).choices;
  const second = deck === "basic" ? b : starterAlternatives[deck];
  return { index: 0, choices: [starterBuild(deck, a), starterBuild(deck, second)] };
}

export function loadout(collection: BattleCollection, seat: Seat): Loadout {
  const deck = collection.lineup[seat];
  const presets = battlePresets(collection, seat, deck);
  return { deck, build: presets.choices[presets.index] };
}

export function validLoadout(value: unknown, owned?: readonly Trick[]): value is Loadout {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2) return false;
  const { deck, build } = value as Loadout;
  if (!isDeck(deck)) return false;
  try {
    validateBuild(deck, build);
    return !owned || build.every((row) => row.every((card) => owned.includes(card)));
  } catch {
    return false;
  }
}

function validPresets(deck: Deck, value: unknown, owned: readonly Trick[]): value is Presets {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2) return false;
  const { index, choices } = value as Presets;
  return (index === 0 || index === 1) && Array.isArray(choices) && choices.length === 2
    && Array.from(choices).every((build) => validLoadout({ deck, build }, owned));
}

export function applyBuild(collection: BattleCollection, input: Record<string, unknown>): Lineup {
  if (input.battleVersion !== 1 || input.progressionVersion !== PROGRESSION_VERSION) throw new Error("invalid-build");
  const { change } = input;
  if (Array.isArray(change)) {
    if (change.length !== 2 || !change.every((item) => item && typeof item === "object" && !Array.isArray(item)) ||
        change[0].seat === change[1].seat) throw new Error("invalid-build");
    return selectBuild({ ...collection, lineup: selectBuild(collection, change[0]) }, change[1]);
  }
  return selectBuild(collection, change);
}

function selectBuild(collection: BattleCollection, change: unknown): Lineup {
  if (!change || typeof change !== "object" || Array.isArray(change)) throw new Error("invalid-build");
  const { seat, deck, presets } = change as BuildChange;
  const editing = Object.hasOwn(change, "presets");
  if ((seat !== "x" && seat !== "o") || !isDeck(deck) || !Object.hasOwn(change, "seat") ||
      !Object.hasOwn(change, "deck") || Object.keys(change).length !== (editing ? 3 : 2)) throw new Error("invalid-build");
  const current = collection.lineup;
  if (!editing) return { ...current, [seat]: deck };
  if (!validPresets(deck, presets, collection.owned)) throw new Error("invalid-build");
  return { ...current, [seat]: deck, presets: {
    ...current.presets, [seat]: { ...current.presets?.[seat], [deck]: presets },
  } };
}

export function playerBattle(progress: { battle?: BattleCollection; unlockedKinds: readonly CardKind[] }) {
  const { battle, unlockedKinds } = progress;
  return battleCollection([...unlockedKinds, ...(battle?.owned ?? [])], battle);
}

export function battleCollection(items: readonly unknown[], saved?: Pick<BattleCollection, "version" | "lineup">): BattleCollection {
  const owned = battleInventory(items);
  if (!saved) return { version: 1, owned, lineup: { x: "basic", o: "echo" } };
  if (saved.version !== 1) throw new Error("unsupported-battle-version");
  const { x, o, presets } = saved.lineup;
  if (!isDeck(x) || !isDeck(o)) throw new Error("invalid-build");
  for (const seat of ["x", "o"] as const) {
    for (const [deck, value] of Object.entries(presets?.[seat] ?? {})) {
      if (!isDeck(deck) || !validPresets(deck, value, owned)) throw new Error("invalid-build");
    }
  }
  return { version: 1, owned, lineup: saved.lineup };
}
