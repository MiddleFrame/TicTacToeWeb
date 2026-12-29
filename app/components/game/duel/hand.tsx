import { useId, type CSSProperties } from "react";
import { CARDS, type Card, type Deck, type Table } from "../../../game/duel/cards";
import { useDuelUI } from "./presentation";
import { groupOf } from "../../../game/duel/builds";
import { Face, Sample } from "./ink";
import type { useHand } from "./use-hand";
import { printFor } from "../pass-material";
import { cardCollection } from "../../../game/duel/catalog";

type Input = ReturnType<typeof useHand>;

export function Hand({ viewing = 1, label, deck, deal, discarding, opening, spent, cards, picked, hot, input, allowed, locked, frozen, describe, hint }: {
  label: (card: Card) => string;
  hint?: Card | null;
  viewing?: 1 | 2;
  deck?: Deck;
  deal?: number | string;
  opening: boolean;
  discarding: boolean;
  spent: Table["played"];
  frozen: Card | null; describe: (card: Card) => string;
  cards: Card[]; picked: Card | null; hot: boolean; input: Input; allowed: (card: Card) => boolean; locked: boolean;
}) {
  const { en, session, league, trialCard } = useDuelUI();
  const prefix = useId();
  const level = en ? "Tier " : "Уровень ";
  function tier(card: Card) {
    return deck && groupOf(deck, card) === 1 ? "I" : "II";
  }

  const center = (cards.length - 1) / 2;
  function caption(card: Card) {
    if (!deck) return CARDS[card].rank === 1 ? "Простая" : "Сложная";
    return card === "place" ? en ? "Reserve" : "Резерв" : level + tier(card);
  }
  const { drag, inspect } = input;
  return <section className="unity-hand-zone" aria-label={en ? "Cards in hand" : "Карты в руке"}>
    <div key={deal} className={"unity-hand-cards" + (deck ? " lab-draw" : "")}
      data-reserve={!!deck && cards.includes("place") || undefined} data-first-hand={opening || undefined} data-discard={discarding || undefined}>
      {cards.map((card, i) => {
        const used = spent.includes(deck && card === "place" ? "reserve" : card);
        const primed = card === "place" && hot;
        const chosen = picked === card;
        const lifting = drag?.card === card;
        const classes = ["unity-hand-card", used && "lab-spent", !allowed(card) && "unavailable", primed && "lab-primed",
          frozen === card && "lab-stopped", chosen && "lab-picked", lifting && "lab-lifted"];
        return <div key={card} className="unity-hand-card-slot lab-slot"
          data-motion-anchor={card === trialCard ? "trial-card" : opening && deck ? "duel-card-" + i : undefined} style={{
            "--fan-center": center, "--fan-index": i, "--fan-depth": Math.abs(i - center),
          } as CSSProperties}>
          <button {...(used ? {} : input.bind(card))} {...((session || league) && card !== "place" ? printFor(session?.passes ?? league, cardCollection(card)) : {})}
            aria-label={label(card)} aria-describedby={prefix + card} data-hint={card === hint || undefined}
            disabled={locked || used} aria-pressed={chosen} className={classes.filter(Boolean).join(" ")}>
            {deck && <span className="lab-tier">{card === "place" ? "?" : tier(card)}</span>}
            <Face label={label(card)} viewing={viewing} card={card} hot={primed} />
          </button>
          <span hidden id={prefix + card}>{deck && caption(card) + ". "}{used ? en ? "Already played." : "Уже сыграна." : describe(card)}</span>
        </div>;
      })}
    </div>
    {inspect && <div className="lab-reading" role="status">
      <Sample viewing={viewing} card={inspect} hot={hot} /><strong>{label(inspect)}</strong><p>{describe(inspect)}</p><small>{caption(inspect)}</small>
    </div>}
    {drag && <div className={"lab-carried" + (drag.overField ? " over" : "")}
      style={{ left: drag.x, top: drag.y }}><Face label={label(drag.card)} viewing={viewing} card={drag.card} hot={hot} /></div>}
  </section>;
}
