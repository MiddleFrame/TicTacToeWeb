import { CARD_COUNTS, DECK_BUILDING_KINDS, type CardKind } from "./cards.ts";
import type { GameMode } from "./game-mode.ts";
import { validLoadout, type BattleCollection, type Collectible, type Loadout } from "./duel/catalog.ts";
import type { Player } from "./engine.ts";
import type { Command } from "./network-message.ts";
import { PROGRESSION_VERSION, ROUND_XP, type RoundOutcome } from "./element-progression.ts";
import { validateDeck } from "./saved-decks.ts";

export type RoundRecord = {
  v: 1 | 2;
  seed: string;
  round: number;
  first: Player;
  viewer: Player;
  opponent: Loadout;
  commands: Command[];
};

export function roundId({ seed, round, viewer }: RoundRecord) {
  return seed.split("/")[viewer - 1] + "-55-" + round;
}

type RoundDeckRule = {
  cards: (kinds: readonly CardKind[]) => CardKind[];
  valid: (kinds: CardKind[], owned: readonly CardKind[]) => boolean;
};
const configured: RoundDeckRule = {
  cards: (kinds) => kinds.flatMap((kind) => Array.from({ length: CARD_COUNTS[kind] }, () => kind)),
  valid: validateDeck,
};
const exact: RoundDeckRule = {
  cards: (kinds) => [...kinds],
  valid: (kinds) => kinds.length > 0 && kinds.length <= 40,
};
export const ROUND_DECK_RULES: Record<GameMode, RoundDeckRule> = {
  bot: configured, local: configured, online: configured, roguelike: exact,
};

export function validRoundCards(mode: unknown, kinds: unknown, owned: readonly CardKind[]): CardKind[] {
  if (typeof mode !== "string" || !Object.hasOwn(ROUND_DECK_RULES, mode)) throw new Error("invalid-round-mode");
  if (!Array.isArray(kinds) || !kinds.every((kind) => DECK_BUILDING_KINDS.includes(kind))) throw new Error("invalid-round-deck");
  const rule = ROUND_DECK_RULES[mode as GameMode];
  if (!rule.valid(kinds, owned)) throw new Error("invalid-round-deck");
  return rule.cards(kinds);
}

export function roundCards(input: Record<string, unknown>, owned: readonly CardKind[], battle: BattleCollection) {
  const { mode, outcome, loadout } = input;
  if (typeof outcome !== "string" || !Object.hasOwn(ROUND_XP, outcome)) throw new Error("invalid-round-outcome");
  let cards: Collectible[];
  if (input.battleVersion === undefined && loadout === undefined) {
    cards = validRoundCards(mode, input.kinds, owned);
  } else {
    if (mode !== "bot" && mode !== "local" && mode !== "online") throw new Error("invalid-round-mode");
    if (input.battleVersion !== 1 || input.progressionVersion !== PROGRESSION_VERSION ||
        input.kinds !== undefined || !validLoadout(loadout, battle.owned)) throw new Error("invalid-round-deck");
    cards = loadout.build.flat();
  }
  return { cards, outcome: outcome as RoundOutcome };
}
