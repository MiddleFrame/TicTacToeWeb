import { applyProgressionAction } from "./progression-actions";
import { eq } from "drizzle-orm";
import { getDb, getRawDb } from "../../db";
import { storedBattle } from "../game/duel/catalog";
import { readElementProgress } from "./element-progress";
import { purchaseCollectionPack } from "./collection-store";
import { grantRewardedAd } from "./rewarded-rewards";
import type { ProgressionVersion } from "../game/progression-curve";
import {
  inventory,
  playerProgress,
  profiles,
  wallets,
} from "../../db/schema";
import {
  STARTER_SELECTED_KINDS,
} from "../game/cards";
import {
  normalizeNickname,
  normalizeSelectedKinds,
  normalizeUnlockedKinds,
  parseStoredKinds,
  type PlayerProgressSnapshot,
} from "../game/player-progress";

async function ensureProgressRows(userId: string, now: Date): Promise<void> {
  const db = getDb();
  await db.batch([
    db.insert(playerProgress).values({
      userId,
      selectedKinds: JSON.stringify(STARTER_SELECTED_KINDS),
      createdAt: now,
      updatedAt: now,
    }).onConflictDoNothing(),
    ...STARTER_SELECTED_KINDS.map((itemId) => db.insert(inventory).values({
      userId,
      itemId,
      quantity: 1,
      acquiredAt: now,
    }).onConflictDoNothing()),
  ]);
}

export async function getPlayerProgress(
  userId: string,
  now = new Date(),
): Promise<PlayerProgressSnapshot> {
  const db = getDb();
  await ensureProgressRows(userId, now);
  const { state } = await readElementProgress(getRawDb(), userId);
  const [account, items] = await Promise.all([
    db.select({
      publicCode: profiles.publicCode,
      nickname: profiles.nickname,
      coins: wallets.coins,
      cosmeticCurrency: wallets.cosmeticCurrency,
      selectedKinds: playerProgress.selectedKinds,
      legacyImportedAt: playerProgress.legacyImportedAt,
    })
      .from(profiles)
      .innerJoin(wallets, eq(wallets.userId, profiles.userId))
      .innerJoin(playerProgress, eq(playerProgress.userId, profiles.userId))
      .where(eq(profiles.userId, userId))
      .get(),
    db.select({ itemId: inventory.itemId })
      .from(inventory)
      .where(eq(inventory.userId, userId))
      .all(),
  ]);
  if (!account) throw new Error("Account progress is unavailable");
  const itemIds = items.map((item) => item.itemId);
  const unlockedKinds = normalizeUnlockedKinds(itemIds);
  return {
    ...state,
    battle: storedBattle(itemIds, state.battle),
    accountId: userId,
    publicCode: account.publicCode,
    nickname: account.nickname,
    coins: account.coins,
    cosmeticCurrency: account.cosmeticCurrency,
    selectedKinds: normalizeSelectedKinds(
      parseStoredKinds(account.selectedKinds),
      unlockedKinds,
    ),
    unlockedKinds,
    legacyImported: account.legacyImportedAt !== null,
  };
}

export async function updatePlayerProfile(
  userId: string,
  input: { nickname?: unknown; selectedKinds?: unknown },
  now = new Date(),
): Promise<PlayerProgressSnapshot> {
  const db = getDb();
  const current = await getPlayerProgress(userId, now);
  const nickname = input.nickname === undefined
    ? current.nickname
    : normalizeNickname(input.nickname, current.nickname);
  const selectedKinds = input.selectedKinds === undefined
    ? current.selectedKinds
    : normalizeSelectedKinds(input.selectedKinds, current.unlockedKinds);
  await db.update(profiles).set({ nickname, updatedAt: now }).where(eq(profiles.userId, userId));
  if (input.selectedKinds !== undefined) {
    const library = current.deckLibrary;
    await applyProgressionAction(getRawDb(), userId, crypto.randomUUID(), {
      type: "save-decks",
      library: { ...library, decks: library.decks.map((deck) => deck.id === library.activeId ? { ...deck, kinds: selectedKinds } : deck) },
    });
  }
  return getPlayerProgress(userId, now);
}

export async function purchaseCardPack(
  userId: string,
  operationId: string,
  countValue: number,
  collectionId: string,
  version: ProgressionVersion,
  reconcile?: unknown,
) {
  await getPlayerProgress(userId);
  const result = await purchaseCollectionPack(getRawDb(), userId, operationId, countValue, collectionId, version, reconcile);
  return { ...result, progress: await getPlayerProgress(userId) };
}

export async function grantRewardedAdCoins(
  userId: string,
  operationId: string,
  now = new Date(),
): Promise<PlayerProgressSnapshot> {
  await grantRewardedAd(getRawDb(), userId, operationId, now.getTime());
  return getPlayerProgress(userId, now);
}
