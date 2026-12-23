import type { Player } from "../../app/game/engine";
import { Figure } from "../../app/components/game/Primitives";
import { CARDS, type Card } from "./cards";

type Ink = "fire" | "stone" | "storm" | "air" | "ice" | "echo" | "";

export function Sign({ side, ink = "" }: { side: Player; ink?: Ink }) {
  return <Figure player={side} className={ink ? "ink-" + ink : ""} />;
}

function Sketch({ card, hot }: { card: Card; hot: boolean }) {
  switch (card) {
    case "place": return <Sign side={1} ink={hot ? "fire" : ""} />;
    case "fuse": return <Sign side={1} ink="fire" />;
    case "spark": return <><Sign side={1} /><Sign side={2} ink="fire" /></>;
    case "frost": return <span className="lab-frost"><Sign side={1} ink="ice" /></span>;
    case "thaw": return <><Sign side={1} /><span className="lab-frost" /></>;
    case "anchor": return <Sign side={1} ink="stone" />;
    case "wall": return <><Sign side={1} ink="stone" /><Sign side={1} /></>;
    case "corner": return <Sign side={1} />;
    case "arc": return <><Sign side={1} /><Sign side={2} /><Sign side={1} ink="storm" /></>;
    case "chain": return <><Sign side={1} /><Sign side={1} ink="storm" /><Sign side={1} /></>;
    case "push": return <><Sign side={1} /><Sign side={1} ink="air" /><Sign side={2} /></>;
    case "wind": return <><Sign side={1} ink="air" /><Sign side={2} /><Sign side={1} /></>;
    case "trace":
    case "ring":
    case "chord": return <><Sign side={1} ink="echo" /><Sign side={1} ink="echo" /></>;
    case "leap": return <><Sign side={1} /><Sign side={1} /></>;
    case "breeze": return <><Sign side={1} /><Sign side={1} ink="air" /></>;
    case "step": return <><Sign side={1} /><Sign side={1} /></>;
    case "reply": return <><Sign side={2} /><Sign side={1} /></>;
    case "swap": return <><Sign side={1} /><Sign side={2} /></>;
  }
}

export function Sample({ card, hot = false }: { card: Card; hot?: boolean }) {
  return <span className={"lab-sample sample-" + card} aria-hidden="true">
    <Sketch card={card} hot={hot} />
  </span>;
}

export function Face({ card, hot = false }: { card: Card; hot?: boolean }) {
  return <>
    <span className="unity-card-art"><Sample card={card} hot={hot} /></span>
    <strong>{CARDS[card].name}</strong>
  </>;
}
