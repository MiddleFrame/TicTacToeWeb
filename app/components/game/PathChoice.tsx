import { useState } from "react";
import { cardsInCollection, cardTier } from "../../game/duel/catalog";
import type { Trick } from "../../game/duel/cards";
import { useLocalization } from "../../game/localization";
import { progressionCopy } from "../../game/progression-copy";
import type { useElementProgression } from "./hooks/useElementProgression";
import { motionWindow } from "./window-motion";
import { Sample } from "./duel/ink";
import { duelText } from "./duel/text";

type Props = {
  progression: ReturnType<typeof useElementProgression>;
  id: string;
  level: number;
  close: () => void;
  received: (card: Trick) => void;
};

export function PathChoice({ progression, id, level, close, received }: Props) {
  const { language } = useLocalization();
  const copy = progressionCopy[language];
  const { info, name } = duelText(language === "en");
  const cards = cardsInCollection(id).filter(card => !progression.battle.owned.includes(card));
  const [picked, choose] = useState<Trick>(cards[0]);
  const card = cards.includes(picked) ? picked : cards[0];
  return <div {...motionWindow("choice")} className="modal-backdrop path-dialog">
    <section role="dialog" aria-modal="true" aria-label={copy.chooseOne}>
      <small>{level === 0 ? copy.first : copy.level + " " + level}</small>
      <h2>{card ? copy.chooseOne : copy.completed}</h2>
      <div className="path-cards">
        {cards.map((kind, index) => <button key={kind} aria-pressed={kind === card} onClick={() => choose(kind)}
          style={{ animationDelay: 100 + 50 * index + "ms" }}>
          <small>{cardTier(kind) === 1 ? "I" : "II"}</small>
          <Sample card={kind} /><strong>{name(kind)}</strong>
        </button>)}
      </div>
      {card && <>
        <p aria-live="polite">{info(card, true)}</p>
        <button className="primary-button" disabled={progression.busy}
          onClick={() => { if (progression.take(id, [level], card)) received(card); }}>{copy.claim} · {name(card)}</button>
      </>}
      {progression.error && <p role="alert">{copy.failed}</p>}
      <button className="secondary-button" onClick={close}>{language === "en" ? "Later" : "Позже"}</button>
    </section>
  </div>;
}
