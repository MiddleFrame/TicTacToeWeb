import { createContext, useContext } from "react";
import type { Player } from "../../../game/engine";
import { Figure } from "../Primitives";
import { useDuelUI } from "./presentation";
import type { Card } from "../../../game/duel/cards";

type Ink = "fire" | "stone" | "storm" | "air" | "ice" | "echo" | "";

const Perspective = createContext<Player>(1);

export function Sign({ side, ink = "" }: { side: Player; ink?: Ink }) {
  const viewer = useContext(Perspective);
  return <Figure player={viewer === 1 ? side : side === 1 ? 2 : 1} className={ink ? "ink-" + ink : ""} />;
}

const layouts = {
  brand: ["fire", "o"],
  ember: ["fire", "xO"],
  flash: ["fire", ".X.", "XoX", ".X."],
  bonfire: ["fire", "oxo"],
  wisp: ["fire", ".o", "Xx"],
  burnout: ["fire", "Ox"],
  slide: ["ice", "I.X"],
  fall: ["ice", ".x.", ".X.", ".O."],
  sleet: ["ice", "II"],
  hail: ["ice", "FX", ".."],
  drift: ["ice", "O.F"],
  ram: ["ice", "XFo"],
  bolt: ["storm", "X..", ".O.", "..x"],
  surge: ["storm", "XxO"],
  skip: ["storm", "..x", ".X.", "X.."],
  bridge: ["storm", "XOx"],
  socket: ["storm", "Xx", ".X"],
  short: ["storm", "xx"],
  crossing: ["air", "X..", "...", "..x"],
  sail: ["air", "x.o"],
  span: ["air", "x.x"],
  draft: ["air", ".o.", ".x.", "..."],
  pull: ["air", "XOx"],
  gale: ["air", "OoX"],
  slab: ["stone", "x.", ".x"],
  block: ["stone", "xX", "Xx"],
  truss: ["stone", "Xx"],
  pillar: ["stone", ".x", "X."],
  lintel: ["stone", "OX", "Xx"],
  brace: ["stone", "Xx", "x."],
  mirror: ["echo", "X.x"],
  twins: ["echo", "xOx"],
  note: ["echo", "Ox"],
  copy: ["echo", "O.", ".x"],
  axis: ["echo", "x.", ".x"],
  flank: ["", ".X", ".."],
  cut: ["", "X.", ".X"],
  corner: ["", "X..", "...", "..X"],
  rim: ["", ".X.", "...", "..."],
  aid: ["", "XX"],
  follow: ["", "XOX"],
  exchange: ["", ".O", "X."],
  pivot: ["", "X.O"],
} as const satisfies Partial<Record<Card, readonly [Ink, ...string[]]>>;

function Formation({ card }: { card: keyof typeof layouts }) {
  const [ink, ...rows] = layouts[card];
  return <span className={"lab-formation cols-" + rows[0].length + " rows-" + rows.length}>
    {[...rows.join("")].map((mark, i) => <span key={i}>
      {(mark === "I" || mark === "F") ? <span className="lab-frost"><Sign side={mark === "I" ? 1 : 2} ink="ice" /></span>
        : mark !== "." && <Sign side={mark.toLowerCase() === "x" ? 1 : 2} ink={mark === mark.toLowerCase() ? ink : ""} />}
    </span>)}
  </span>;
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
    case "center": return <Sign side={1} />;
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
    default: return <Formation card={card} />;
  }
}

export function Sample({ card, hot = false, viewing = 1 }: { card: Card; hot?: boolean; viewing?: Player }) {
  return <span className={"lab-sample sample-" + card} aria-hidden="true">
    <Perspective.Provider value={viewing}><Sketch card={card} hot={hot} /></Perspective.Provider>
  </span>;
}

export function Face({ card, hot = false, viewing = 1, label }: { card: Card; label?: string; hot?: boolean; viewing?: Player }) {
  const { name } = useDuelUI();
  return <>
    <span className="unity-card-art"><Sample viewing={viewing} card={card} hot={hot} /></span>
    <strong>{label ?? name(card)}</strong>
  </>;
}
