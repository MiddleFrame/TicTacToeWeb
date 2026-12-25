import { motionWindow } from "./window-motion";
import type { RewardAttempt } from "../../game/account-operation-gate";
import type { ProgressSyncState } from "../../game/progress-request-error";
import { ProgressSyncNotice, type SyncActions } from "./ProgressSyncNotice";
import { useState, type CSSProperties } from "react";
import { COLLECTIONS } from "../../game/collections";
import { DUPLICATE_XP, PASS_LEVELS, emptyPass, pathXp, levelThreshold, type ElementPasses } from "../../game/element-progression";
import { remainingStudy } from "../../game/path-rewards";
import type { CardDrop } from "../../game/card-purchase";
import { progressionCopy } from "../../game/progression-copy";
import { CollectionArt, ElementProgress } from "./ElementProgress";
import { cardsInCollection, type Collectible } from "../../game/duel/catalog";
import { CARD_PRICE, cardPackCost, STORE_PACK_SIZES } from "../../game/card-purchase";
import { useLocalization } from "../../game/localization";
import type { PlayCardDock, StartCardRevealAudio } from "./hooks/useGameAudio";
import { CardPurchaseFlow } from "./CardPurchaseFlow";
import { Image } from "./Image";
import { BackIcon } from "./Primitives";
import { useRewardedAd } from "./hooks/useRewardedAd";
import { AdPrivacyDialog } from "./AdPrivacyDialog";

type StoreScreenProps = SyncActions & {
  cloudReady: boolean;
  coins: number;
  drops: CardDrop[];
  passes: ElementPasses;
  purchaseError: boolean;
  onDismissReveal: () => void;
  purchasedKinds: Collectible[];
  selectedKinds: Collectible[];
  unlockedKinds: Collectible[];
  onAmbientSuspendedChange: (suspended: boolean) => void;
  onBack: () => void;
  onBuy: (count: number, collectionId: string) => void;
  onStudy: (id: string, count: number) => boolean;
  beginRewardAd: () => RewardAttempt | null;
  syncState: ProgressSyncState;
  onCompleteReveal: (lastKind: Collectible) => void;
  playDock: PlayCardDock;
  startRevealAudio: StartCardRevealAudio;
  transactionPending: boolean;
};

export function StoreScreen(props: StoreScreenProps) {
  const { t, language } = useLocalization();
  const copy = progressionCopy[language];
  const [banner, setBanner] = useState(COLLECTIONS[0].id);
  const [study, setStudy] = useState<{ id: string; xp: number }>();
  const buy = (count: number, id: string) => { setBanner(id); props.onBuy(count, id); };
  const rewardedAd = useRewardedAd(props.beginRewardAd);
  const canBuy = (count: number) => !props.transactionPending && props.coins >= cardPackCost(count);
  const currentId = props.drops[0]?.collectionId ?? banner;
  return (
    <main {...motionWindow("store")} className="store-shell">
      <header className="section-screen-header">
        <button className="back-button" onClick={props.onBack} aria-label={t("back")}><BackIcon /></button>
        <div>
          <span>{t("store")}</span>
          <h1>{t("newCards")}</h1>
        </div>
        <strong data-motion-anchor="coins" className="store-coins">
          {props.coins}
          <Image src="/game/menu/coin.png" alt="" width="25" height="25" unoptimized />
        </strong>
      </header>
      {!props.cloudReady && props.syncState !== "offline" && <ProgressSyncNotice state={props.syncState}
        conflict={props.conflict} onRetrySync={props.onRetrySync} keepCloud={props.keepCloud} />}
      <div className="collection-banners" role="region" aria-label={t("store")} tabIndex={0}>
        {COLLECTIONS.map((collection) => {
          const remaining = cardsInCollection(collection.id).filter((kind) => !props.unlockedKinds.includes(kind)).length;
          const pass = props.passes[collection.id] ?? emptyPass();
          const xp = pathXp(pass);
          const needed = remainingStudy(pass, collection.id);
          const amount = (count: number) => Math.min(count * DUPLICATE_XP, levelThreshold(collection.id, PASS_LEVELS) - xp);
          const studyHere = (count: number) => setStudy({ id: collection.id, xp: props.onStudy(collection.id, count) ? amount(count) : 0 });
          return <section key={collection.id} data-motion-collection={collection.id} className={`collection-banner ${remaining === 0 ? "collection-complete" : ""}`} style={{ "--element-color": collection.color } as CSSProperties}>
            <CollectionArt collection={collection} size={100} className="banner-art" />
            <h2>{collection.name[language]}</h2>
            <strong>{remaining === 0 ? copy.completed : `${copy.remaining}: ${remaining}`}</strong>
            <p>{remaining ? copy.duplicates : pass.pendingPath ? language === "en" ? "Study after your profile syncs."
              : "Изучение откроется после сверки профиля." : needed ? copy.study : copy.maxLevel}</p>
            <ElementProgress collectionId={collection.id} xp={xp} />
            {Boolean(remaining || needed) && <div className="store-buy-actions">
              {STORE_PACK_SIZES.map(count => <button key={count} className={count === 1 ? "primary-button" : "secondary-button"}
                disabled={!canBuy(count) || (!remaining && count > needed)}
                onClick={() => remaining ? buy(count, collection.id) : studyHere(count)}>
                {remaining ? count === 1 ? copy.buy : count + " " + copy.cards :
                  "+" + amount(count) + " " + copy.xp} · {cardPackCost(count)} ◈
              </button>)}
            </div>}
            {study?.id === collection.id && <p role="status">{study.xp ? "+" + study.xp + " " + copy.xp : copy.failed}</p>}
          </section>;
        })}
      </div>
      {props.syncState === "offline" && <p role="status">{t("progressOffline")}</p>}
      {props.purchaseError && <p role="alert">{copy.failed}</p>}
      <section className="store-ad-panel">
        {rewardedAd.supported && (
          <button
            className="secondary-button store-reward-ad"
            disabled={props.transactionPending || rewardedAd.showing || rewardedAd.privacyConfigured && !rewardedAd.loaded}
            onClick={rewardedAd.show}
          >
            {rewardedAd.showing
              ? t("adOpening")
              : rewardedAd.loading
                ? t("adLoading")
                : !rewardedAd.privacyConfigured || rewardedAd.loaded
                  ? t("watchAd")
                  : t("adUnavailable")}
            <span>+{CARD_PRICE}</span>
            <Image src="/game/menu/coin.png" alt="" width="22" height="22" unoptimized />
          </button>
        )}
      </section>
      {rewardedAd.privacyOpen && (
        <AdPrivacyDialog
          onCancel={rewardedAd.closePrivacy}
          onConfirm={(settings) => void rewardedAd.configurePrivacy(settings)}
        />
      )}
      {props.purchasedKinds.length > 0 && (
        <CardPurchaseFlow
          key={props.purchasedKinds.join("-")}
          kinds={props.purchasedKinds}
          drops={props.drops}
          passes={props.passes}
          canBuyAgain={canBuy(1) && cardsInCollection(currentId).some(kind => !props.unlockedKinds.includes(kind))}
          onBuyAgain={() => { props.onDismissReveal(); buy(1, currentId); }}
          onDismiss={props.onDismissReveal}
          onAmbientSuspendedChange={props.onAmbientSuspendedChange}
          onComplete={props.onCompleteReveal}
          playDock={props.playDock}
          selectedKinds={props.selectedKinds}
          startAudio={props.startRevealAudio}
          unlockedKinds={props.unlockedKinds}
        />
      )}
    </main>
  );
}
