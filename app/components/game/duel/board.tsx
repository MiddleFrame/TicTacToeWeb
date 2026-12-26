import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import type { Player } from "../../../game/engine";
import { buildFlights, duelTiming, flyingCells, movesPiece, pendingDamage } from "../damage-flight";
import { Figure } from "../Primitives";
import { other, type Card, type Move, type Table } from "../../../game/duel/cards";
import { useDuelUI } from "./presentation";
import { Sign } from "./ink";
import { anchored, lane } from "../../../game/duel/patterns";
import { address } from "./use-round";
import { printFor } from "../pass-material";
import { collectionId } from "../../../game/duel/catalog";

type BoardProps = {
  viewing: Player;
  table: Table;
  targets: number[];
  gains?: ReadonlyMap<number, number>;
  threats?: readonly number[];
  source: number | null;
  hover?: number | null;
  card: Card | null;
  move?: Move;
  cue?: "opening" | "turn";
  collecting: boolean;
  hits: number;
  growing: boolean;
  disabled: boolean;
  onCell: (at: number) => void;
  heading: ReactNode;
  text: string;
};

function health(table: Table, side: Player, landed: number, count: number) {
  const { scores, scoreToWin, lastGain } = table.game;
  const pending = pendingDamage(lastGain, count, landed);
  return Math.max(0, scoreToWin - scores[other(side)] + pending);
}

function Health({ table, side, collecting, hits, viewing, cue, move }: Pick<BoardProps, "table" | "collecting" | "hits" | "viewing" | "cue" | "move"> & { side: Player }) {
  const { en, session, league } = useDuelUI();
  const mine = viewing === side;
  const label = session?.mode === "local" ? (en ? "Health " : "Здоровье ") + (side === 1 ? "X" : "O")
    : mine ? en ? "Your health" : "Ваше здоровье" : session?.peer || league ? en ? "Opponent health" : "Здоровье соперника" : en ? "Bot health" : "Здоровье бота";
  const { turn, lastGain } = table.game;
  const damaged = collecting && other(side) === turn;
  const count = flyingCells(table).length;
  const hp = health(table, side, damaged ? hits : count, count);
  const maximum = table.startingHealth[side];
  const { hit, last } = duelTiming(count, move);
  const value = <strong aria-live="polite">
    {hp}/{maximum}
    {damaged && <em aria-hidden="true" className="lab-damage"
      style={{ "--impact": hit - 215 + "ms", "--duration": last - hit + 300 + "ms" } as CSSProperties}>−{lastGain}</em>}
  </strong>;
  return <section className={"unity-health " + (mine ? "player" : "enemy") + (turn === side ? " active" : "")}
    aria-label={label}>
    {!mine ? <div className="unity-health-meta" data-cue={cue} key={table.round + "-" + table.turnNumber}>
      <span>{en ? "Turn" : "Ход"}</span><Figure player={turn} small />
    </div> : value}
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

function sources(move: Move | undefined, size: number, before: Table["game"]["board"]) {
  const from = new Map<number, number>();
  if (!movesPiece(move)) return from;
  const { card, at, to } = move;
  if (card === "wind" || card === "gale") {
    const row = lane(size, at, to);
    row.forEach((start, i) => {
      if (before[start]) from.set(row[(i + 1) % size], start);
    });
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
  const previous = useRef(table);
  const travel = useRef(new Map<number, number>());
  useLayoutEffect(() => {
    const board = field.current;
    if (!board) return;
    const target = board.closest(".unity-game-stage")?.querySelector<HTMLDivElement>('[data-bar="' + other(table.game.turn) + '"]');
    const cells = board.querySelectorAll<HTMLButtonElement>("[data-cell-index]");
    if (previous.current !== table) {
      const before = previous.current.game;
      travel.current = sources(move, table.game.size, before.board);
      cells.forEach((cell, index) => {
        const mark = table.game.board[index] ?? (collecting && table.lastCells.includes(index) ? table.game.turn : null);
        const trail = move?.card === "wind" && move.at === index && !travel.current.has(index) && !!mark;
        cell.toggleAttribute("data-written", !!mark && before.size === table.game.size && before.board[index] !== mark);
        cell.toggleAttribute("data-wind", trail);
        cell.toggleAttribute("data-slide", travel.current.has(index));
      });
      previous.current = table;
    }
    if (collecting && target) {
      const { turn, scores } = table.game;
      const side = other(turn);
      const strikes = flyingCells(table);
      const edge = (hits: number) => Math.min(.98, Math.max(.02, health(table, side, hits, strikes.length) / table.startingHealth[side]));
      for (const flight of buildFlights(strikes, turn, scores[turn], cells, target, edge)) {
        const { style } = cells[flight.index];
        style.setProperty("--flight-dx", flight.dx + "px");
        style.setProperty("--flight-dy", flight.dy + "px");
        style.setProperty("--flight-fade-dx", flight.fadeDx + "px");
        style.setProperty("--flight-fade-dy", flight.fadeDy + "px");
      }
    }
    for (const [end, start] of travel.current) position(cells[end], cells[start]);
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
  const { en, session, league } = useDuelUI();
  const { table, targets, source, move, hover, collecting, card } = props;
  const { size, board, frozen, turn } = table.game;
  const field = useTrajectory(props);
  const paper = printFor(session?.passes ?? league, collectionId(table.kits[props.viewing].deck));
  const strikes = flyingCells(table);
  const { lead, gap } = duelTiming(strikes.length, move);
  const hot = table.kits[props.viewing].hot && card === "place";
  const group = card && ["chain", "arc", "socket", "bolt", "bridge", "short"].includes(card);
  return <>
    <Health table={table} viewing={props.viewing} side={other(props.viewing)} collecting={collecting} hits={props.hits} cue={props.cue} move={move} />
    <div className="unity-board-wrap">
      <div className="lab-caption">{props.heading}</div>
      <div className={"board unity-board" + (props.growing ? " lab-expand" : "")} ref={field}
        style={{ "--board-size": size, "--prior-scale": size / (size - 1), "--new-edge": 100 / size + "%" } as CSSProperties}
        aria-label={(en ? "Board " : "Поле ") + size + " × " + size} role="group">
        {board.map((cell, at) => {
          const ice = frozen[at];
          const target = targets.includes(at);
          const gain = target ? props.gains?.get(at) : undefined;
          const threat = props.threats?.includes(at);
          const hit = collecting ? strikes.indexOf(at) : -1;
          const pinned = anchored(table, at);
          const burnt = table.burning.includes(at);
          const marks = trails(table, at);
          const owner = hit >= 0 ? turn : ice?.owner ?? cell;
          const ink = burnt ? "fire" : pinned ? "stone" : cell && marks.includes(cell) ? "echo" : "";
          const classes = ["cell", target && "targetable", source === at && "lab-source", hover === at && "drag-hover",
            target && (hot || card === "brand" || card === "flash") && (cell || ice) && "lab-burnable", target && group && "lab-live",
            ice && "lab-ice", pinned && "lab-anchor", burnt && "lab-heat", hit >= 0 && "clearing"];
          return <button key={at} className={classes.filter(Boolean).join(" ")} disabled={props.disabled}
            {...(owner === props.viewing ? paper : {})}
            aria-label={label(table, at, en) + (gain ? (en ? " · Damage " : " · Урон ") + gain : threat ? en ? " · Threat" : " · Угроза" : "")}
            data-cell-index={at} onClick={() => props.onCell(at)}>
            {cell && <Sign key={"mark-" + cell} side={cell} ink={ink} />}
            {threat && <span className="lab-threat" aria-hidden="true" />}
            {ice && <><span className="lab-frost"><Sign side={ice.owner} ink="ice" /></span>
              <span className="freeze-turns">{ice.turns}</span></>}
            {marks.map((side) => <span key={side} className={"lab-trace side-" + side} aria-hidden="true">
              {side === 1 ? "X" : "O"} × {table.kits[side].echo?.left}
            </span>)}
            {hover === at && target && shadow(card, !!cell, turn)}
            {gain && <b className="lab-forecast" aria-hidden="true">−{gain}</b>}
            {hit >= 0 && <Figure player={turn} className="field-figure-flying"
              style={{ "--flight-delay": lead + hit * gap + "ms", position: "absolute" } as CSSProperties} />}
          </button>;
        })}
      </div>
      <div className="lab-prompt" aria-live="polite">{props.text}</div>
    </div>
    <Health table={table} viewing={props.viewing} side={props.viewing} collecting={collecting} hits={props.hits} move={move} />
  </>;
}
