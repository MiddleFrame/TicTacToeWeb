import { useId, useState } from "react";
import type { Deck, Trick } from "../../../game/duel/cards";
import type { Build } from "../../../game/duel/builds";
import { starterIdeas } from "../../../game/duel/starter-ideas";
import { openingOptions } from "../../../game/duel/opening";
import type { Trial } from "./ComboTrial";
import { useDuelUI } from "./presentation";
import { Sample } from "./ink";

type Props = {
  deck: Deck;
  build: Build;
  index: number;
  picked: number;
  pick: (index: number) => void;
  tray: (node: HTMLDivElement | null) => void;
  owned: readonly Trick[];
  saving?: boolean;
  practice: (trial: Trial) => void;
  apply: (next: Build, first: Trick) => void;
};

export function openingLabel(en: boolean, before: number, opening: ReturnType<typeof openingOptions>) {
  return <div className="lab-label" aria-live="polite">
    {en ? "Open with a card" : "Первый ход картой"} · {before !== opening.playable && before + " → "}
    {opening.playable} / {opening.total} {en ? "hands" : "рук"}
  </div>;
}

export function BuildIdeas({ deck, build, index, picked, pick, tray, owned, saving, practice, apply }: Props) {
  const { en, name, info, group } = useDuelUI();
  const options = starterIdeas(deck);
  const [view, inspect] = useState<Trick | null>(null);
  const description = useId();
  const { build: next, combo, focus } = options[picked];
  const cards = next.flat();
  const card = view ?? focus;
  const missing = cards.find(c => !owned.includes(c));
  const current = build.flat();
  const added = cards.filter(c => !current.includes(c));
  const trial = () => practice({ deck, build: next, combo });
  return <div className="lab-editor" data-ideas="">
    <div className="lab-tabs" role="group" aria-label={en ? "Build ideas" : "Идеи сборок"}>
      {options.map((item, i) => <button key={i} aria-pressed={i === picked} onClick={() => { pick(i); inspect(null); }}>
        {item.combo.solution.map(m => name(m.card)).join(" → ")}
      </button>)}
    </div>
    {openingLabel(en, openingOptions(deck, build, 1).playable, openingOptions(deck, next, 1))}
    <div className="lab-page" key={picked} ref={tray}>
      {next.map((row, i) => <div key={i}>
        <div className="lab-label">{i ? "II" : "I"} · {group(deck, i ? 2 : 1)}</div>
        <div className={"lab-tray" + (i ? "" : " chosen")}>
          {row.map(c => <button key={c} className="lab-pack" data-trick={c} aria-label={name(c)} onClick={() => inspect(c)}
            aria-pressed={c === card} data-locked={!owned.includes(c) || undefined} data-added={added.includes(c) || undefined}
            aria-describedby={!owned.includes(c) ? description + "-locked" : added.includes(c) ? description : undefined}>
            <Sample card={c} />
            <strong>{name(c)}</strong>
          </button>)}
        </div>
      </div>)}
    </div>
    <span hidden id={description}>{en ? "New in this build" : "Добавится в сборку"}</span>
    {missing && <span hidden id={description + "-locked"}>{en ? "Unlock this card first" : "Сначала откройте карту"}</span>}
    <div className="lab-card-text" aria-live="polite"><strong>{name(card)}</strong> {info(card, true, "card")}</div>
    <button className="secondary-button" onClick={trial}>
      {missing ? en ? "Try example" : "Сыграть пример" : en ? "Try combo" : "Сыграть связку"}
    </button>
    {missing ? <small>{en ? "Requires " + name(missing) : "Нужна карта «" + name(missing) + "»"}</small>
      : !added.length ? <small>{en ? "Already in this build" : "Эта сборка уже выбрана"}</small>
      : <>
        <button className="primary-button" disabled={saving} onClick={() => apply(next, focus)}>
          {en ? "Try in build " + (index + 1) : "Примерить в сборке " + (index + 1)}
        </button>
        <small>{en ? "Replace " + added.length + " of " + cards.length + " cards · Save separately"
          : "Карт на замену " + added.length + " из " + cards.length + " · Пока без сохранения"}</small>
      </>}
  </div>;
}
