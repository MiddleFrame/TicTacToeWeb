import { useId, type CSSProperties } from "react";
import { CARDS, type Card, type Deck } from "../../../game/duel/cards";
import { useDuelUI } from "./presentation";
import { groupOf } from "../../../game/duel/builds";
import { Face, Sample } from "./ink";
import type { useHand } from "./use-hand";
import { printFor } from "../pass-material";
import { cardCollection } from "../../../game/duel/catalog";

type Input = ReturnType<typeof useHand>;

export function Hand({ viewing = 1, deck, deal, discarding, opening, spent, cards, picked, hot, input, allowed, locked, frozen, describe, hint }: {
  hint?: Card | null;
  viewing?: 1 | 2;
  deck?: Deck;
  deal?: number | string;
  opening: boolean;
  discarding: boolean;
  spent: Card[];
  frozen: Card | null; describe: (card: Card) => string;
  cards: Card[]; picked: Card | null; hot: boolean; input: Input; allowed: (card: Card) => boolean; locked: boolean;
}) {
  const { en, name, session, league, trialCard } = useDuelUI();
  const prefix = useId();
  const level = en ? "Tier " : "Уровень ";
  function tier(card: Card) {
    return deck && groupOf(deck, card) === 1 ? "I" : "II";
  }

  const center = (cards.length - 1) / 2;
  const { drag, inspect } = input;
  return <section className="unity-hand-zone" aria-label={en ? "Cards in hand" : "Карты в руке"}>
    <div key={deal} className={"unity-hand-cards" + (deck ? " lab-draw" : "")}
      data-first-hand={opening || undefined} data-discard={discarding || undefined}>
      {cards.map((card, i) => {
        const used = spent.includes(card);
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
            aria-label={name(card)} aria-describedby={prefix + card} data-hint={card === hint || undefined}
            disabled={locked || used} aria-pressed={chosen} className={classes.filter(Boolean).join(" ")}>
            {deck && <span className="lab-tier">{tier(card)}</span>}
            <Face viewing={viewing} card={card} hot={primed} />
          </button>
          <span hidden id={prefix + card}>{deck && level + tier(card) + ". "}{used ? en ? "Already played." : "Уже сыграна." : describe(card)}</span>
        </div>;
      })}
    </div>
    {inspect && <div className="lab-reading" role="status">
      <Sample viewing={viewing} card={inspect} hot={hot} /><strong>{name(inspect)}</strong><p>{describe(inspect)}</p><small>{deck ? level + tier(inspect)
        : CARDS[inspect].rank === 1 ? "Простая" : "Сложная"}</small>
    </div>}
    {drag && <div className={"lab-carried" + (drag.overField ? " over" : "")}
      style={{ left: drag.x, top: drag.y }}><Face viewing={viewing} card={drag.card} hot={hot} /></div>}
  </section>;
}
