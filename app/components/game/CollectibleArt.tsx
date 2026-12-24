import { CARD_DEFINITIONS } from "../../game/cards";
import { cardTier, isBattleCard, type Collectible } from "../../game/duel/catalog";
import { useLocalization } from "../../game/localization";
import { Sample } from "./duel/ink";
import { duelText } from "./duel/text";
import "./duel/ink.css";

export function useCollectible() {
  const { card, language } = useLocalization();
  const text = duelText(language === "en");
  return (kind: Collectible) => isBattleCard(kind) ? {
    name: text.name(kind), description: text.info(kind, true), label: cardTier(kind) === 1 ? "I" : "II",
  } : { ...card(kind), label: CARD_DEFINITIONS[kind].cost };
}

export function CollectibleArt({ kind, className }: { kind: Collectible; className: string }) {
  return isBattleCard(kind)
    ? <span className={className + " tier-art"} aria-hidden="true"><Sample card={kind} /></span>
    : <span className={className} style={{ backgroundImage: "url(" + CARD_DEFINITIONS[kind].image[1] + ")" }} aria-hidden="true" />;
}
