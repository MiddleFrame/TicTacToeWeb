import { readLocalState, writeLocalState } from "./local-state.ts";
import { cardPackCost, drawCollectionPack, operationRandom, type CardDrop } from "./card-purchase.ts";
import { STARTER_SELECTED_KINDS } from "./cards.ts";
import {
  awardExperience,
  canClaim,
  claimableRewards,
  claimKey,
  initialPasses,
  normalizePasses,
  PROGRESSION_VERSION,
  rewardsFor,
  roundExperience,
  type RewardTrack,
  type XpAward,
} from "./element-progression.ts";
import { progressionVersion, type ProgressionVersion } from "./progression-curve.ts";
import { applyBuild, isBattleCard, playerBattle, type Collectible } from "./duel/catalog.ts";
import {
  normalizeCoins,
  normalizeNickname,
  normalizeSelectedKinds,
  normalizeUnlockedKinds,
  parseStoredKinds,
  STARTER_COINS,
  type PlayerProgressSnapshot,
} from "./player-progress.ts";
import { roundCards } from "./round-progression.ts";
import { applyPath } from "./path-rewards.ts";
import { initialDeckLibrary, validateLibrary, type DeckLibrary } from "./saved-decks.ts";

const DECK_KEY = "tttp-deck";
const UNLOCKED_KEY = "tttp-unlocked";
const COINS_KEY = "tttp-coins";
const NAME_KEY = "tttp-player-name";

type ProgressionInput = Record<string, unknown>;

export type LocalPurchaseResult = {
  progress: PlayerProgressSnapshot;
  drops: CardDrop[];
  purchasedKinds: Collectible[];
  awards: XpAward[];
};

export function initialLocalPlayerProgress(): PlayerProgressSnapshot {
  return {
    accountId: "local",
    publicCode: "",
    nickname: "Игрок",
    coins: STARTER_COINS,
    cosmeticCurrency: 0,
    selectedKinds: [...STARTER_SELECTED_KINDS],
    unlockedKinds: [...STARTER_SELECTED_KINDS],
    legacyImported: false,
    passes: initialPasses(),
    deckLibrary: initialDeckLibrary(),
    battle: playerBattle({ unlockedKinds: STARTER_SELECTED_KINDS }),
  };
}

export function readLocalPlayerProgress(storage: Pick<Storage, "getItem">): PlayerProgressSnapshot {
  const stored = readLocalState(storage).snapshot ?? {};
  const unlockedKinds = normalizeUnlockedKinds(
    stored.unlockedKinds ?? parseStoredKinds(storage.getItem(UNLOCKED_KEY)),
  );
  const selectedKinds = normalizeSelectedKinds(
    stored.selectedKinds ?? parseStoredKinds(storage.getItem(DECK_KEY)),
    unlockedKinds,
  );
  const legacyCoins = storage.getItem(COINS_KEY);
  const coins = normalizeCoins(stored.coins ?? (legacyCoins === null ? STARTER_COINS : Number(legacyCoins)));
  const candidateLibrary = stored.deckLibrary;
  const deckLibrary = validateLibrary(candidateLibrary, unlockedKinds)
    ? candidateLibrary
    : initialDeckLibrary(selectedKinds);
  return {
    accountId: typeof stored.accountId === "string" ? stored.accountId : storage.getItem("tttp-cloud-account") ?? "local",
    publicCode: typeof stored.publicCode === "string" ? stored.publicCode : "",
    nickname: normalizeNickname(stored.nickname ?? storage.getItem(NAME_KEY), "Игрок"),
    coins,
    cosmeticCurrency: normalizeCoins(stored.cosmeticCurrency),
    selectedKinds: normalizeSelectedKinds(deckLibrary.decks.find((deck) => deck.id === deckLibrary.activeId)?.kinds, unlockedKinds),
    unlockedKinds,
    legacyImported: stored.legacyImported === true,
    passes: normalizePasses(stored.passes),
    deckLibrary,
    battle: playerBattle({ unlockedKinds, battle: stored.battle }),
  };
}

export function cacheLocalPlayerProgress(storage: Pick<Storage, "setItem" | "getItem">, progress: PlayerProgressSnapshot): void {
  const state = readLocalState(storage);
  if (state.cloud?.selecting) {
    if (progress.accountId !== storage.getItem("tttp-cloud-account")) throw new Error("unconfirmed-progress-owner");
    delete state.cloud.selecting;
  }
  writeLocalState(storage, { ...state, snapshot: { ...progress, pathQueueVersion: 1, battle: playerBattle(progress) } });
}

export function purchaseLocalCardPack(
  progress: PlayerProgressSnapshot,
  operationId: string,
  count: number,
  collectionId: string,
  version: ProgressionVersion = PROGRESSION_VERSION,
): LocalPurchaseResult {
  const cost = cardPackCost(count);
  if (progress.coins < cost) throw new Error("insufficient-coins");
  const battle = playerBattle(progress);
  const drops = drawCollectionPack(collectionId, count, [...progress.unlockedKinds, ...battle.owned], operationRandom(operationId), version);
  const passes = normalizePasses(progress.passes);
  const unlockedKinds = [...progress.unlockedKinds];
  const awards: XpAward[] = [];
  for (const drop of drops) {
    if (drop.duplicate) {
      const award = awardExperience(passes, { [drop.collectionId]: drop.xp }, version)[0];
      drop.xp = award.amount;
      drop.xpBefore = award.before;
      drop.xpAfter = award.after;
      awards.push(award);
    } else if (isBattleCard(drop.kind)) {
      battle.owned.push(drop.kind);
    } else {
      unlockedKinds.push(drop.kind);
    }
  }
  return {
    progress: { ...progress, coins: progress.coins - cost, passes, unlockedKinds, battle: playerBattle({ unlockedKinds, battle }) },
    drops,
    awards,
    purchasedKinds: drops.map((drop) => drop.kind),
  };
}

export function rewardLocalCoins(progress: PlayerProgressSnapshot, amount: number): PlayerProgressSnapshot {
  return { ...progress, coins: normalizeCoins(progress.coins + Math.max(0, Math.floor(amount))) };
}

export function updateLocalProfile(progress: PlayerProgressSnapshot, nickname: string): PlayerProgressSnapshot {
  return { ...progress, nickname: normalizeNickname(nickname, progress.nickname) };
}

export function applyLocalProgressionAction(
  progress: PlayerProgressSnapshot,
  input: ProgressionInput,
): { progress: PlayerProgressSnapshot; awards: XpAward[] } {
  const type = String(input.type);
  const passes = normalizePasses(progress.passes);
  const version = progressionVersion(input.progressionVersion ?? PROGRESSION_VERSION);
  if (type === "take-path" || type === "study" || type === "equip") {
    const battle = playerBattle(progress);
    const result = applyPath(passes, battle.owned, input);
    const coins = progress.coins + result.coins;
    if (coins < 0) throw new Error("insufficient-coins");
    for (const entry of result.earned) if (entry.card) battle.owned.push(entry.card);
    return { progress: { ...progress, coins, passes, battle }, awards: result.awards };
  }
  if (type === "save-build") {
    const battle = playerBattle(progress);
    const lineup = applyBuild(battle, input);
    return { progress: { ...progress, battle: { ...battle, lineup } }, awards: [] };
  }
  if (type === "save-decks") {
    if (!validateLibrary(input.library, progress.unlockedKinds)) throw new Error("invalid-deck-library");
    const library = structuredClone(input.library as DeckLibrary);
    const selectedKinds = library.decks.find((deck) => deck.id === library.activeId)!.kinds;
    return { progress: { ...progress, selectedKinds, deckLibrary: library }, awards: [] };
  }
  if (type === "claim") {
    const collectionId = String(input.collectionId);
    const level = Number(input.level);
    const track = input.track as RewardTrack;
    const pass = passes[collectionId];
    if (!pass || !canClaim(pass, level, track)) throw new Error("reward-unavailable");
    const rewards = rewardsFor(pass, level, track);
    pass.claimed.push(claimKey(level, track));
    const coins = rewards.reduce((total, reward) => total + (reward.currency === "coins" ? reward.amount : 0), progress.coins);
    return { progress: { ...progress, coins, passes }, awards: [] };
  }
  if (type === "claim-all") {
    const collectionId = String(input.collectionId);
    const pass = passes[collectionId];
    if (!pass) throw new Error("unknown-collection");
    const rewards = claimableRewards(pass);
    if (rewards.keys.length === 0) throw new Error("reward-unavailable");
    pass.claimed.push(...rewards.keys);
    return { progress: { ...progress, coins: progress.coins + rewards.coins, passes }, awards: [] };
  }
  if (type === "record-round") {
    const { cards, outcome } = roundCards(input, progress.unlockedKinds, playerBattle(progress));
    const awards = awardExperience(passes, roundExperience(cards, outcome), version, input.proof === undefined);
    return { progress: { ...progress, passes }, awards };
  }
  throw new Error("unknown-progression-action");
}
