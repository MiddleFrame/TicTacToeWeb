import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import type { Player } from "../../app/game/engine";
import { Figure } from "../../app/components/game/Primitives";
import { other, type Card, type Move, type Table } from "./cards";
import { Sign } from "./ink";
import { anchored, lane } from "./patterns";
import { address } from "./use-round";

type BoardProps = {
  table: Table;
  targets: number[];
  source: number | null;
  hover?: number | null;
  card: Card | null;
  move?: Move;
  collecting: boolean;
  growing: boolean;
  disabled: boolean;
  onCell: (at: number) => void;
  heading: ReactNode;
  text: string;
};

function Health({ table, side, collecting }: { table: Table; side: Player; collecting: boolean }) {
  const { turn, scores, scoreToWin, lastGain } = table.game;
  const attacker = other(side);
  const damaged = collecting && attacker === turn;
  const hp = Math.max(0, scoreToWin - scores[attacker]);
  const before = Math.max(0, scoreToWin - scores[attacker] + lastGain);
  const maximum = table.startingHealth[side];
  const value = <strong aria-live="polite">{hp}/{maximum}</strong>;
  return <section className={"unity-health " + (side === 1 ? "player" : "enemy") + (turn === side ? " active" : "")}
    aria-label={side === 1 ? "Ваше здоровье" : "Здоровье бота"}>
    {side === 2 ? <div className="unity-health-meta"><span>Ход</span><Figure player={turn} small /></div> : value}
    <div className="unity-health-track" data-bar={side}>
      <span className={damaged ? "lab-losing" : ""} style={{
        width: hp / maximum * 100 + "%", "--before": before / maximum * 100 + "%",
        "--impact": Math.max(70, table.lastCells.length * 75) + "ms",
      } as CSSProperties} />
    </div>
    {side === 2 && value}
  </section>;
}

function trails(table: Table, at: number) {
  return ([1, 2] as const).filter((side) => table.kits[side].echo?.at === at);
}

function label(table: Table, at: number) {
  const { size, board, frozen } = table.game;
  const ice = frozen[at];
  const mark = board[at] === 1 ? "X" : board[at] === 2 ? "O" : "Свободно";
  const name = ice ? "Лёд " + (ice.owner === 1 ? "X" : "O") + " · " + ice.turns : mark;
  const repeats = trails(table, at).map((side) => "Эхо " + (side === 1 ? "X" : "O") + " × " + table.kits[side].echo?.left);
  return [address(at, size), name, ...repeats, anchored(table, at) && "Опора", table.burning.includes(at) && "Горит"].filter(Boolean).join(" · ");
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

function position(node: HTMLElement, target: HTMLElement, prefix: string) {
  const a = node.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  const dx = b.left + b.width / 2 - a.left - a.width / 2;
  const dy = b.top + b.height / 2 - a.top - a.height / 2;
  node.style.setProperty("--" + prefix + "-dx", dx + "px");
  node.style.setProperty("--" + prefix + "-dy", dy + "px");
  if (prefix === "flight") {
    node.style.setProperty("--flight-fade-dx", dx * .94 + "px");
    node.style.setProperty("--flight-fade-dy", dy * .94 + "px");
  }
}

function useTrajectory({ table, move, collecting }: BoardProps) {
  const field = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const board = field.current;
    if (!board) return;
    const target = board.closest(".unity-game-stage")?.querySelector<HTMLElement>('[data-bar="' + other(table.game.turn) + '"]');
    const cells = board.querySelectorAll<HTMLButtonElement>("[data-cell-index]");
    if (collecting && target) {
      for (const index of table.lastCells) position(cells[index], target, "flight");
    }
    const shifts = sources(move, table.game.size);
    for (const [end, start] of shifts) position(cells[end], cells[start], "from");
  }, [table, move, collecting]);
  return field;
}

function shadow(card: Card | null, occupied: boolean) {
  if (card === "frost" || card === "sleet" || (card === "thaw" && occupied)) return <span className="lab-frost" />;
  if (card && ["place", "reply", "corner", "thaw", "wall", "trace", "anchor", "bonfire", "center", "rim", "aid", "ember", "follow", "note", "fall", "slab", "span"].includes(card)) {
    if (card === "anchor" && occupied) return null;
    return <Figure player={1} className="placement-preview" />;
  }
  return null;
}

export function Board(props: BoardProps) {
  const { table, targets, source, move, hover, collecting, card } = props;
  const { size, board, frozen, turn, lastGain } = table.game;
  const field = useTrajectory(props);
  const travel = sources(move, size);
  const hot = table.kits[1].hot && card === "place";
  const group = card && ["chain", "arc", "socket", "bolt", "bridge", "short"].includes(card);
  return <>
    <Health table={table} side={2} collecting={collecting} />
    <div className="unity-board-wrap">
      <div className="lab-caption">{props.heading}</div>
      <div className={"board unity-board" + (props.growing ? " lab-expand" : "")} ref={field}
        style={{ "--board-size": size, "--prior-scale": size / (size - 1), "--new-edge": 100 / size + "%" } as CSSProperties}
        aria-label={"Поле " + size + " × " + size} role="group">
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
            aria-label={label(table, at)} data-cell-index={at} onClick={() => props.onCell(at)}>
            {cell && <Sign key={cell + "-" + ink} side={cell} ink={ink} />}
            {ice && <><span className="lab-frost"><Sign side={ice.owner} ink="ice" /></span>
              <span className="freeze-turns">{ice.turns}</span></>}
            {marks.map((side) => <span key={side} className={"lab-trace side-" + side} aria-hidden="true">
              {side === 1 ? "X" : "O"} × {table.kits[side].echo?.left}
            </span>)}
            {hover === at && target && shadow(card, !!cell)}
            {hit >= 0 && <Figure player={turn} className="field-figure-flying"
              style={{ "--flight-delay": hit * 75 + "ms", position: "absolute" } as CSSProperties} />}
          </button>;
        })}
        {collecting && <span className="lab-damage">−{lastGain}</span>}
      </div>
      <div className="lab-prompt" aria-live="polite">{props.text}</div>
    </div>
    <Health table={table} side={1} collecting={collecting} />
  </>;
}
