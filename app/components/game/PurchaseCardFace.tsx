import type { Collectible } from "../../game/duel/catalog";
import { CollectibleArt, useCollectible } from "./CollectibleArt";

type PurchaseCardFaceProps = {
  className?: string;
  kind: Collectible;
};

export function PurchaseCardFace({ className = "", kind }: PurchaseCardFaceProps) {
  const localized = useCollectible()(kind);
  return (
    <article className={`purchase-mini-card ${className}`} data-purchase-kind={kind}>
      <span className="purchase-mini-cost">{localized.label}</span>
      <CollectibleArt className="purchase-mini-art" kind={kind} />
      <strong>{localized.name}</strong>
      <small>{localized.description}</small>
    </article>
  );
}
