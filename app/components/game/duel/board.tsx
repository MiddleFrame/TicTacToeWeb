import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import type { Player } from "../../../game/engine";
import { buildFlights, hitMs, staggerMs } from "../damage-flight";
import { Figure } from "../Primitives";
import { other, type Card, type Move, type Table } from "../../../game/duel/cards";
import { useDuelUI } from "./presentation";
import { Sign } from "./ink";
import { anchored, lane } from "../../../game/duel/patterns";
import { address } from "./use-round";

type BoardProps = {
  viewing: Player;
  table: Table;
  targets: number[];
  source: number | null;
  hover?: number | null;
  card: Card | null;
  move?: Move;
  collecting: boolean;
  hits: number;
  growing: boolean;
  disabled: boolean;
  onCell: (at: number) => void;
  heading: ReactNode;
  text: string;
};

function Health({ table, side, collecting, hits, viewing }: Pick<BoardProps, "table" | "collecting" | "hits" | "viewing"> & { side: Player }) {
  const { en, session } = useDuelUI();
  const mine = viewing === side;
  const label = session?.mode === "local" ? (en ? "Health " : "Здоровье ") + (side === 1 ? "X" : "O")
    : mine ? en ? "Your health" : "Ваше здоровье" : session?.peer ? en ? "Opponent health" : "Здоровье соперника" : en ? "Bot health" : "Здоровье бота";
  const { turn, scores, scoreToWin, lastGain } = table.game;
  const attacker = other(side);
  const damaged = collecting && attacker === turn;
  const pending = damaged && hits < table.lastCells.length ? lastGain - hits : 0;
  const hp = Math.max(0, scoreToWin - scores[attacker] + pending);
  const maximum = table.startingHealth[side];
  const value = <strong aria-live="polite">
    {hp}/{maximum}
    {damaged && <em aria-hidden="true" className="lab-damage"
      style={{ "--impact": hitMs - 250 + "ms" } as CSSProperties}>−{lastGain}</em>}
  </strong>;
  return <section className={"unity-health " + (mine ? "player" : "enemy") + (turn === side ? " active" : "")}
    aria-label={label}>
    {!mine ? <div className="unity-health-meta"><span>{en ? "Turn" : "Ход"}</span><Figure player={turn} small /></div> : value}
    <div className="unity-health-track" data-bar={side}>
      <span style={{ width: hp / maximum * 100 + "%" }} />
    </div>
    {!mine && value}
  </section>;
}

function trails(table: Table, at: number) {
  return ([1, 2] as const).filter((side) => table.kits[side].echo?.at === at);
}

function label(table: Table, at: number, en: boolean) {
  const { size, board, frozen } = table.game;
  const ice = frozen[at];
  const mark = board[at] === 1 ? "X" : board[at] === 2 ? "O" : en ? "Empty" : "Свободно";
  const name = ice ? (en ? "Ice " : "Лёд ") + (ice.owner === 1 ? "X" : "O") + " · " + ice.turns : mark;
  const repeats = trails(table, at).map((side) => (en ? "Echo " : "Эхо ") + (side === 1 ? "X" : "O") + " × " + table.kits[side].echo?.left);
  return [address(at, size), name, ...repeats, anchored(table, at) && (en ? "Anchor" : "Опора"), table.burning.includes(at) && (en ? "Burning" : "Горит")].filter(Boolean).join(" · ");
}

function sources(move: Move | undefined, size: number) {
  const from = new Map<number, number>();
  if (move?.to === undefined || [
    "spark", "slab", "block", "brace", "lintel", "sleet", "hail", "twins", "bridge", "truss", "short", "span",
  ].includes(move.card)) return from;
  const { card, at, to } = move;
  if (card === "wind" || card === "gale") {
    const row = lane(size, at, to);
    row.forEach((start, i) => from.set(row[(i + 1) % size], start));
  } else {
    from.set(to, at);
    if (["swap", "crossing", "mirror", "pivot", "exchange"].includes(card)) from.set(at, to);
  }
  return from;
}

function position(node: HTMLElement, target: HTMLElement) {
  const a = node.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  const dx = b.left + b.width / 2 - a.left - a.width / 2;
  const dy = b.top + b.height / 2 - a.top - a.height / 2;
  node.style.setProperty("--from-dx", dx + "px");
  node.style.setProperty("--from-dy", dy + "px");
}

function useTrajectory({ table, move, collecting }: BoardProps) {
  const field = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const board = field.current;
    if (!board) return;
    const target = board.closest(".unity-game-stage")?.querySelector<HTMLDivElement>('[data-bar="' + other(table.game.turn) + '"]');
    const cells = board.querySelectorAll<HTMLButtonElement>("[data-cell-index]");
    if (collecting && target) {
      const { turn, scores } = table.game;
      for (const flight of buildFlights(table.lastCells, turn, scores[turn], cells, target)) {
        const { style } = cells[flight.index];
        style.setProperty("--flight-dx", flight.dx + "px");
        style.setProperty("--flight-dy", flight.dy + "px");
        style.setProperty("--flight-fade-dx", flight.fadeDx + "px");
        style.setProperty("--flight-fade-dy", flight.fadeDy + "px");
      }
    }
    const shifts = sources(move, table.game.size);
    for (const [end, start] of shifts) position(cells[end], cells[start]);
  }, [table, move, collecting]);
  return field;
}

function shadow(card: Card | null, occupied: boolean, side: Player) {
  if (card === "frost" || card === "sleet" || (card === "thaw" && occupied)) return <span className="lab-frost" />;
  if (card && ["place", "reply", "corner", "thaw", "wall", "trace", "anchor", "bonfire", "center", "rim", "aid", "ember", "follow", "note", "fall", "slab", "span"].includes(card)) {
    if (card === "anchor" && occupied) return null;
    return <Figure player={side} className="placement-preview" />;
  }
  return null;
}

export function Board(props: BoardProps) {
  const { en } = useDuelUI();
  const { table, targets, source, move, hover, collecting, card } = props;
  const { size, board, frozen, turn } = table.game;
  const field = useTrajectory(props);
  const travel = sources(move, size);
  const hot = table.kits[props.viewing].hot && card === "place";
  const group = card && ["chain", "arc", "socket", "bolt", "bridge", "short"].includes(card);
  return <>
    <Health table={table} viewing={props.viewing} side={other(props.viewing)} collecting={collecting} hits={props.hits} />
    <div className="unity-board-wrap">
      <div className="lab-caption">{props.heading}</div>
      <div className={"board unity-board" + (props.growing ? " lab-expand" : "")} ref={field}
        style={{ "--board-size": size, "--prior-scale": size / (size - 1), "--new-edge": 100 / size + "%" } as CSSProperties}
        aria-label={(en ? "Board " : "Поле ") + size + " × " + size} role="group">
        {board.map((cell, at) => {
          const ice = frozen[at];
          const target = targets.includes(at);
          const hit = collecting ? table.lastCells.indexOf(at) : -1;
          const pinned = anchored(table, at);
          const burnt = table.burning.includes(at);
          const sliding = travel.has(at);
          const marks = trails(table, at);
          const ink = burnt ? "fire" : pinned ? "stone" : cell && marks.includes(cell) ? "echo" : "";
          const classes = ["cell", target && "targetable", source === at && "lab-source", hover === at && "drag-hover",
            target && (hot || card === "brand" || card === "flash") && (cell || ice) && "lab-burnable", target && group && "lab-live",
            ice && "lab-ice", pinned && "lab-anchor", burnt && "lab-heat", hit >= 0 && "clearing", sliding && "lab-slide"];
          return <button key={at} className={classes.filter(Boolean).join(" ")} disabled={props.disabled}
            aria-label={label(table, at, en)} data-cell-index={at} onClick={() => props.onCell(at)}>
            {cell && <Sign key={cell + "-" + ink} side={cell} ink={ink} />}
            {ice && <><span className="lab-frost"><Sign side={ice.owner} ink="ice" /></span>
              <span className="freeze-turns">{ice.turns}</span></>}
            {marks.map((side) => <span key={side} className={"lab-trace side-" + side} aria-hidden="true">
              {side === 1 ? "X" : "O"} × {table.kits[side].echo?.left}
            </span>)}
            {hover === at && target && shadow(card, !!cell, turn)}
            {hit >= 0 && <Figure player={turn} className="field-figure-flying"
              style={{ "--flight-delay": hit * staggerMs + "ms", position: "absolute" } as CSSProperties} />}
          </button>;
        })}
      </div>
      <div className="lab-prompt" aria-live="polite">{props.text}</div>
    </div>
    <Health table={table} viewing={props.viewing} side={props.viewing} collecting={collecting} hits={props.hits} />
  </>;
}
