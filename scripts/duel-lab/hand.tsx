import type { CSSProperties } from "react";
import { CARDS, type Card, type Deck } from "./cards";
import { groupOf } from "./builds";
import { Face, Sample } from "./ink";
import type { useHand } from "./use-hand";

type Input = ReturnType<typeof useHand>;

export function Hand({ deck, cards, picked, hot, input, allowed, locked, frozen, describe }: {
  deck?: Deck;
  frozen: Card | null; describe: (card: Card) => string;
  cards: Card[]; picked: Card | null; hot: boolean; input: Input; allowed: (card: Card) => boolean; locked: boolean;
}) {
  function tier(card: Card) {
    return deck && groupOf(deck, card) === 1 ? "I" : "II";
  }

  const center = (cards.length - 1) / 2;
  const { drag, inspect } = input;
  return <section className="unity-hand-zone" aria-label="Карты в руке">
    <div className="unity-hand-cards">
      {cards.map((card, i) => {
        const primed = card === "place" && hot;
        const chosen = picked === card;
        const lifting = drag?.card === card;
        const classes = ["unity-hand-card", !allowed(card) && "unavailable", primed && "lab-primed",
          frozen === card && "lab-stopped", chosen && "lab-picked", lifting && "lab-lifted"];
        return <div key={card} className="unity-hand-card-slot" style={{
          "--fan-center": center, "--fan-index": i, "--fan-depth": Math.abs(i - center),
        } as CSSProperties}>
          <button {...input.bind(card)} aria-label={CARDS[card].name} aria-describedby={"note-" + card}
            disabled={locked} aria-pressed={chosen} className={classes.filter(Boolean).join(" ")}>
            {deck && card !== "place" && <span className="lab-tier">{tier(card)}</span>}
            <Face card={card} hot={primed} />
          </button>
          <span hidden id={"note-" + card}>{deck && card !== "place" && "Уровень " + tier(card) + ". "}{describe(card)}</span>
        </div>;
      })}
    </div>
    {inspect && <div className="lab-reading" role="status">
      <Sample card={inspect} hot={hot} /><strong>{CARDS[inspect].name}</strong><p>{describe(inspect)}</p><small>{deck ? inspect === "place" ? "Всегда в руке" : "Уровень " + tier(inspect)
        : CARDS[inspect].rank === 1 ? "Простая" : "Сложная"}</small>
    </div>}
    {drag && <div className={"lab-carried" + (drag.overField ? " over" : "")}
      style={{ left: drag.x, top: drag.y }}><Face card={drag.card} hot={hot} /></div>}
  </section>;
}
