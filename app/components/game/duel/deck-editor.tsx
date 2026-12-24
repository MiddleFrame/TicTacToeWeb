import { useState } from "react";
import { useDuelUI } from "./presentation";
import type { Deck, Table, Trick } from "../../../game/duel/cards";
import { pool, replaceCard, ROUNDS, SLOTS, type Tier } from "../../../game/duel/builds";
import { Sample } from "./ink";
import type { Presets } from "../../../game/duel/presets";

type Props = {
  deck: Deck;
  chill?: Table["chill"];
  initial: Presets;
  save: (next: Presets) => void;
};

export function DeckEditor({ deck, chill, initial, save }: Props) {
  const { en, name, info, group } = useDuelUI();
  const [draft, setDraft] = useState(initial);
  const [tier, setTier] = useState<Tier>(1);
  const [slot, setSlot] = useState(0);
  const [candidate, preview] = useState<Trick | null>(null);
  const { choices, index } = draft;
  const build = choices[index];
  const picked = build[tier - 1];
  const chosen = picked[slot];
  const other = pool(deck, tier).filter((card) => !picked.includes(card));
  const card = candidate ?? chosen;
  const shared = deck !== "basic" && ROUNDS.basic[tier - 1].cards.includes(card);

  function switchPage(next: Presets, level: Tier) {
    setDraft(next);
    setTier(level);
    setSlot(0);
    preview(null);
  }

  function replace() {
    if (!candidate) return;
    const updated = replaceCard(deck, build, tier, chosen, candidate);
    const next: Presets = { index, choices: [...choices] };
    next.choices[index] = updated;
    setDraft(next);
    preview(null);
  }

  function row(items: readonly Trick[], selected: boolean) {
    const title = selected ? en ? "In deck" : "В колоде" : en ? "Available" : "На замену";
    return <div className={"lab-tray" + (selected ? " chosen" : "")} role="group" aria-label={title}>
      {items.map((item, i) => <button key={item} className="lab-pack" aria-label={name(item)}
        aria-pressed={selected ? i === slot : item === candidate}
        onClick={() => {
          if (selected) setSlot(i);
          preview(selected || item === candidate ? null : item);
        }}>
        <Sample card={item} />
        <strong>{name(item)}</strong>
      </button>)}
    </div>;
  }

  return <div className="lab-editor">
    <div className="lab-tabs" role="group" aria-label={en ? "Build" : "Сборка"}>
      {([0, 1] as const).map((i) => <button key={i} aria-pressed={i === index}
        onClick={() => switchPage({ ...draft, index: i }, tier)}>{en ? "Build" : "Сборка"} {i + 1}</button>)}
    </div>
    <div className="lab-choices" role="group" aria-label={en ? "Card tier" : "Уровень карт"}>
      <div>{([1, 2] as const).map((n) => <button key={n} aria-pressed={n === tier}
        onClick={() => switchPage(draft, n)}>{n === 1 ? "I" : "II"} · {group(deck, n)}</button>)}</div>
    </div>
    <small>{en ? "Three fresh cards every turn." : "В начале хода игра сдаёт 3 случайные карты."}</small>
    <div key={index + "-" + tier} className="lab-page">
      <div className="lab-label">{en ? "In deck" : "В колоде"} · {picked.length} / {SLOTS}</div>
      {row(picked, true)}
      <div className="lab-label">{en ? "Available" : "Взять на замену"}</div>
      {row(other, false)}
    </div>
    <div className="lab-card-text" aria-live="polite">
      <strong>{name(card)}{shared && (en ? " · Base" : " · Основа")}</strong> {info(card, true, chill)}
    </div>
    {candidate ? <button className="primary-button" onClick={replace}>{en ? "Replace " + name(chosen) : "Взять вместо «" + name(chosen) + "»"}</button>
      : <button className="primary-button" onClick={() => save(draft)}>{en ? "Done" : "Готово"}</button>}
  </div>;
}
