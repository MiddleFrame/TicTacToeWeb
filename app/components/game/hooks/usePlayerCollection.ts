import { BATTLE_PACK, type Collectible } from "../../../game/duel/catalog";
import { compatibleDeck } from "../../../game/collections";
import { useCallback, useEffect, useRef, useState } from "react";
import { DECK_BUILDING_KINDS, type CardKind } from "../../../game/cards";
import {
  cacheLocalPlayerProgress,
  purchaseLocalCardPack,
  readLocalPlayerProgress,
  rewardLocalCoins,
  updateLocalProfile,
} from "../../../game/local-player-progress";
import {
  accountSelectionPending,
  readProgressOperations,
  migrateLegacyProgressOperations,
  type ProgressOperation,
} from "../../../game/progress-operation-queue";
import { createAccountOperationGate } from "../../../game/account-operation-gate";
import { useCloudAccount } from "./useCloudAccount";
import { usePlayBilling } from "./usePlayBilling";
import { CARD_PRICE, type CardDrop } from "../../../game/card-purchase";
import { PROGRESSION_VERSION } from "../../../game/element-progression";
import { commitLocalProgressOperation } from "../../../game/local-progress-commit";
import type { PlayerProgressSnapshot } from "../../../game/player-progress";
import type { PlaySound } from "./useGameAudio";
import { useElementProgression } from "./useElementProgression";

export function usePlayerCollection(playSfx: PlaySound) {
  const [initial] = useState(() => readLocalPlayerProgress(window.localStorage));
  const progressRef = useRef(initial);
  const syncElements = useRef<(progress: PlayerProgressSnapshot) => void>(() => undefined);
  const requestSync = useRef<() => void>(() => undefined);
  const [accountGate] = useState(createAccountOperationGate);
  const [selectedKinds, setSelectedKinds] = useState<CardKind[]>(initial.selectedKinds);
  const [unlockedKinds, setUnlockedKinds] = useState<CardKind[]>(initial.unlockedKinds);
  const [coins, setCoins] = useState(initial.coins);
  const [drops, setDrops] = useState<CardDrop[]>([]);
  const [purchaseError, setPurchaseError] = useState(false);
  const purchaseLock = useRef(false);
  const [purchasedKinds, setPurchasedKinds] = useState<Collectible[]>([]);
  const [owner, setOwner] = useState(0);
  const [accountId, setAccountId] = useState(initial.accountId);
  const [profileName, setProfileName] = useState(initial.nickname);
  const [transactionPending, setTransactionPending] = useState(false);

  const displayProgress = useCallback((progress: PlayerProgressSnapshot) => {
    const previous = progressRef.current.accountId;
    if (previous !== "local" && progress.accountId !== previous) {
      setOwner((current) => current + 1);
      setPurchasedKinds([]);
      setDrops([]);
    }
    progressRef.current = progress;
    setAccountId(progress.accountId);
    setSelectedKinds(progress.selectedKinds);
    setUnlockedKinds(progress.unlockedKinds);
    setCoins(progress.coins);
    setProfileName(progress.nickname);
    syncElements.current(progress);
  }, []);

  const applyProgress = useCallback((progress: PlayerProgressSnapshot) => {
    cacheLocalPlayerProgress(window.localStorage, progress);
    displayProgress(progress);
  }, [displayProgress]);
  const commitProgress = useCallback((operation: ProgressOperation, progress: PlayerProgressSnapshot) => {
    commitLocalProgressOperation(window.localStorage, operation, progress);
    displayProgress(progress);
    requestSync.current();
  }, [displayProgress]);
  const cloud = useCloudAccount(applyProgress, accountGate, displayProgress);
  const readProgress = useCallback(() => progressRef.current, []);
  const billing = usePlayBilling(accountId, accountGate, readProgress, cloud);

  const progression = useElementProgression(
    commitProgress,
    readProgress,
    cloud.assertMutable,
    initial,
  );
  useEffect(() => { syncElements.current = progression.sync; }, [progression.sync]);

  useEffect(() => { requestSync.current = cloud.requestSync; }, [cloud.requestSync]);

  useEffect(() => {
    const restore = window.setTimeout(() => {
      if (!accountSelectionPending(window.localStorage)) migrateLegacyProgressOperations(window.localStorage, progressRef.current);
      requestSync.current();
    }, 0);
    return () => window.clearTimeout(restore);
  }, []);

  const toggleCard = (kind: CardKind) => {
    if (cloud.mutationsBlocked || !unlockedKinds.includes(kind)) return;
    setSelectedKinds((current) => current.includes(kind)
      ? current.length <= 5 ? current : current.filter((item) => item !== kind)
      : compatibleDeck([...current, kind]) ? [...current, kind] : current);
  };

  const saveDeck = async () => {
    const library = { ...progression.deckLibrary, decks: progression.deckLibrary.decks.map((deck) =>
      deck.id === progression.deckLibrary.activeId ? { ...deck, kinds: selectedKinds } : deck) };
    return progression.saveLibrary(library);
  };

  const changeName = (name: string) => {
    if (cloud.mutationsBlocked) return;
    cloud.assertMutable();
    const next = updateLocalProfile(progressRef.current, name);
    if (next.nickname === progressRef.current.nickname) return;
    commitLocalProgressOperation(window.localStorage, {
      type: "profile", id: crypto.randomUUID(), input: { nickname: next.nickname },
    }, next);
    displayProgress(next);
  };

  const saveProfile = () => {
    if (!cloud.mutationsBlocked && readProgressOperations(window.localStorage).some(op => op.type === "profile")) {
      requestSync.current();
    }
  };

  const buyCards = async (count: number, id: string) => {
    const collectionId = BATTLE_PACK + id;
    if (purchaseLock.current) return;
    purchaseLock.current = true;
    setTransactionPending(true);
    setPurchaseError(false);
    try {
      cloud.assertMutable();
      const operation = { id: crypto.randomUUID(), type: "purchase" as const, count, collectionId, progressionVersion: PROGRESSION_VERSION };
      const result = purchaseLocalCardPack(progressRef.current, operation.id, count, collectionId);
      commitProgress(operation, result.progress);
      setDrops(result.drops);
      playSfx("click", 0.38);
      setPurchasedKinds(result.purchasedKinds);
    } catch {
      setPurchaseError(true);
    } finally {
      purchaseLock.current = false;
      setTransactionPending(false);
    }
  };

  const creditCoins = (amount: number) => {
    const normalized = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
    if (normalized === 0) return;
    const operation = { id: crypto.randomUUID(), type: "reward-ad" as const };
    playSfx("click", 0.38);
    commitProgress(operation, rewardLocalCoins(progressRef.current, normalized));
  };

  const beginRewardAd = () => {
    try {
      cloud.assertMutable();
      return accountGate.beginReward(() => creditCoins(CARD_PRICE));
    } catch {
      return null;
    }
  };

  return {
    ...cloud, owner, accountId, billing, progression, drops, purchaseError, beginRewardAd,
    buyCards,
    changeName,
    coins,
    lockedKinds: DECK_BUILDING_KINDS.filter((kind) => !unlockedKinds.includes(kind)),
    profileName,
    purchasedKinds,
    saveDeck,
    saveProfile,
    selectedKinds,
    setPurchasedKinds,
    toggleCard,
    transactionPending: transactionPending || cloud.mutationsBlocked,
    unlockedKinds,
  };
}
