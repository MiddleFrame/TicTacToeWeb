import { motionWindow } from "./window-motion";
import type { RewardAttempt } from "../../game/account-operation-gate";
import type { ProgressSyncState } from "../../game/progress-request-error";
import { ProgressSyncNotice } from "./ProgressSyncNotice";
import { useState, type CSSProperties } from "react";
import { COLLECTIONS } from "../../game/collections";
import { emptyPass, type ElementPasses } from "../../game/element-progression";
import type { CardDrop } from "../../game/card-purchase";
import { progressionCopy } from "../../game/progression-copy";
import { CollectionArt, ElementProgress } from "./ElementProgress";
import { cardsInCollection, type Collectible } from "../../game/duel/catalog";
import { CARD_PRICE, cardPackCost } from "../../game/card-purchase";
import { useLocalization } from "../../game/localization";
import type { PlayCardDock, StartCardRevealAudio } from "./hooks/useGameAudio";
import { CardPurchaseFlow } from "./CardPurchaseFlow";
import { Image } from "./Image";
import { BackIcon } from "./Primitives";
import { useRewardedAd } from "./hooks/useRewardedAd";
import { AdPrivacyDialog } from "./AdPrivacyDialog";

type StoreScreenProps = {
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
  beginRewardAd: () => RewardAttempt | null;
  syncState: ProgressSyncState;
  onRetrySync: () => void;
  onCompleteReveal: (lastKind: Collectible) => void;
  playDock: PlayCardDock;
  startRevealAudio: StartCardRevealAudio;
  transactionPending: boolean;
};

export function StoreScreen(props: StoreScreenProps) {
  const { t, language } = useLocalization();
  const copy = progressionCopy[language];
  const [banner, setBanner] = useState(COLLECTIONS[0].id);
  const buy = (count: number, id: string) => { setBanner(id); props.onBuy(count, id); };
  const rewardedAd = useRewardedAd(props.beginRewardAd);
  const canBuy = (count: number) => !props.transactionPending && props.coins >= cardPackCost(count);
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
      <div className="collection-banners" role="region" aria-label={t("store")} tabIndex={0}>
        {COLLECTIONS.map((collection) => {
          const remaining = cardsInCollection(collection.id).filter((kind) => !props.unlockedKinds.includes(kind)).length;
          return <section key={collection.id} data-motion-collection={collection.id} className={`collection-banner ${remaining === 0 ? "collection-complete" : ""}`} style={{ "--element-color": collection.color } as CSSProperties}>
            <CollectionArt collection={collection} size={100} className="banner-art" />
            <h2>{collection.name[language]}</h2>
            <strong>{remaining === 0 ? copy.completed : `${copy.remaining}: ${remaining}`}</strong>
            <p>{copy.duplicates}</p>
            <ElementProgress collectionId={collection.id} xp={(props.passes[collection.id] ?? emptyPass()).xp} />
            <div className="store-buy-actions">
              <button className="primary-button" disabled={!canBuy(1)} onClick={() => buy(1, collection.id)}>{copy.buy} · 50 ◈</button>
              <button className="secondary-button" disabled={!canBuy(5)} onClick={() => buy(5, collection.id)}>5 {copy.cards} · 250 ◈</button>
            </div>
          </section>;
        })}
      </div>
      {!props.cloudReady && (props.syncState === "offline"
        ? <p role="status">{t("progressOffline")}</p>
        : <ProgressSyncNotice state={props.syncState} onRetry={props.onRetrySync} />)}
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
          canBuyAgain={canBuy(1)}
          onBuyAgain={() => { props.onDismissReveal(); buy(1, props.drops[0]?.collectionId ?? banner); }}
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
