import { useState } from "react";
import { PREMIUM_MILESTONES } from "../../app/game/element-progression";
import { progressionCopy } from "../../app/game/progression-copy";
import { deckList, DECKS, type Deck } from "../../app/game/duel/cards";
import { Sample } from "../../app/components/game/duel/ink";

const skins: Record<Deck, string> = {
  fire: "Медь", ice: "Сияние", air: "Нефрит", stone: "Золото", storm: "Аметист", basic: "Графит", echo: "Перламутр",
};

type Props = { initial: Deck; preview: Deck[]; apply: (next: Deck[]) => void };

export function Looks({ initial, preview, apply }: Props) {
  const [deck, select] = useState(initial);
  const [worn, update] = useState(preview);
  const [first, second] = DECKS[deck].cards;
  const change = (step: number) => select(deckList[(deckList.indexOf(deck) + step + deckList.length) % deckList.length]);
  function wear(choice: boolean) {
    const rest = worn.filter((d) => d !== deck);
    update(choice ? [...rest, deck] : rest);
  }

  return <>
    <div className="lab-cycle">
      <button aria-label="Предыдущая коллекция" onClick={() => change(-1)}>‹</button>
      <strong>{DECKS[deck].name}</strong>
      <button aria-label="Следующая коллекция" onClick={() => change(1)}>›</button>
    </div>
    <div className="lab-materials" key={deck}>
      {[false, true].map((skin) => <button key={String(skin)} data-looks={skin ? deck : ""}
        className="lab-pack" onClick={() => wear(skin)} aria-pressed={worn.includes(deck) === skin}>
        <Sample card={first} />
        <strong>{skin ? skins[deck] : "Обычный"}</strong>
        <small>{skin ? "Из пропуска" : "Базовый"}</small>
      </button>)}
    </div>
    <div className="lab-pair" data-looks={worn.join(" ")}>
      <Sample card={first} /><Sample card={second} />
    </div>
    <div className="lab-sources">
      {[60, 80, 100].map((n) => <span key={n}>
        <b>{n}</b>{progressionCopy.ru[PREMIUM_MILESTONES[n as keyof typeof PREMIUM_MILESTONES]]}
      </span>)}
    </div>
    <small>Примерка на время тренировки. Выбор сбросится при обновлении страницы.</small>
    <button className="primary-button" onClick={() => apply(worn)}>К игре</button>
  </>;
}
