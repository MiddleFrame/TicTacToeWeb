import { useState, type ReactNode } from "react";
import { BackIcon, Figure } from "../Primitives";
import { flyingCells } from "../damage-flight";
import { motionWindow } from "../window-motion";
import { other, allowance, availableCards, dealt, hand, lockedCard, remaining, turnLimit, type Card, type Deck, type Table } from "../../../game/duel/cards";
import { Board } from "./board";
import { ConnectionNotice, damageText, Finish, type Page } from "./dialogs";
import { Hand } from "./hand";
import { legalMoves } from "../../../game/duel/targets";
import { useHand } from "./use-hand";
import { useRound } from "./use-round";
import { useRoundProgression, type RoundProgressResult } from "../hooks/useRoundProgression";
import { useDuelUI } from "./presentation";
import { useDuelCues } from "./use-duel-cues";
import { lessonRange, nextClue, solved } from "../../../game/duel/puzzles";
import type { Strategy } from "../../../game/duel/bot";

type PlayProps = {
  previewLooks: Deck[];
  start: () => Table;
  visible: boolean;
  paused: boolean;
  strategy: Strategy;
  seed?: string;
  index?: number;
  open: (page: Page) => void;
  swapMode: () => void;
  prepare?: (table: Table) => Table;
  advance: (next?: Table) => void;
  rematch?: () => void;
};

export function Play({ start, visible, paused, strategy, seed, index, ...props }: PlayProps) {
  const { active: foreground, playSfx, session } = useDuelUI();
  const running = foreground && visible && !paused;
  const round = useRound(start, running, strategy, index === undefined, seed, playSfx, session);
  const { table } = round;
  const progress = useRoundProgression(table.game, session, session && seed ? {
    v: 1, seed, round: table.round, first: round.first, viewer: session.viewer, opponent: session.opponent, commands: round.commands,
  } : undefined);
  return <PlaySurface {...props} visible={visible} paused={paused} round={round} index={index} progress={progress} />;
}

export type RoundPort = Omit<ReturnType<typeof useRound>, "first" | "commands">;
type SurfaceProps = Omit<PlayProps, "start" | "strategy" | "seed"> & {
  round: RoundPort;
  progress?: RoundProgressResult;
  clock?: ReactNode;
  blocked?: boolean;
};

export function PlaySurface({ round, progress, visible, paused, index, open, swapMode, prepare, advance, rematch,
  previewLooks, clock, blocked }: SurfaceProps) {
  const { active: foreground, en, name, info, deckName, direct, lesson, playSfx, session, league } = useDuelUI();
  const running = foreground && visible && !paused;
  const { table, waiting, passing, collecting, growing, move } = round;
  const viewing = round.viewing ?? 1;
  const local = session?.mode === "local";
  const mark = (text: string) => viewing === 1 ? text : text.replace(/\b[XO]\b/g, (letter) => letter === "X" ? "O" : "X");
  const [picked, pick] = useState<Card | null>(null);
  const [source, setSource] = useState<number | null>(null);
  const [hint, showHint] = useState(false);
  const [notice, tell] = useState("");
  const split = table.unlock === "split";
  const range = lessonRange(index ?? 0);
  const puzzle = index === undefined ? null : lesson(index);
  const success = index !== undefined && solved(index, table);
  const done = table.game.phase !== "playing" || (!!puzzle && legalMoves(table).length === 0);
  const peer = session?.peer;
  const locked = !running || done || waiting || passing || collecting || growing || !!peer?.closed || !!blocked;
  const cue = useDuelCues(round, running, !!puzzle, playSfx);
  const wins = (side: 1 | 2) => table.game.roundWins[side] - Number(collecting && round.hits < flyingCells(table).length && table.game.roundWinner === side);
  const available = availableCards(table);
  const mine = table.kits[viewing];
  const opponent = table.kits[other(viewing)];
  const frozen = lockedCard(table, viewing);
  const clue = index === undefined ? null : nextClue(index, table);
  const stuck = !!puzzle && !done && !clue;
  const after = table.played.length > 0;
  const input = useHand({
    enabled: !locked, select, drop: act,
    canDrop: (card, at) => legalMoves(table, card).some((m) => m.at === at),
  });

  if (!visible) return null;
  if (peer?.closed && !peer.incoming && !done && !paused && !collecting && !growing && !passing) {
    return <ConnectionNotice reason={peer.closed} />;
  }
  const next = table.game.phase === "round-over" && !collecting && !paused ? prepare?.(table) : undefined;
  const dragging = input.drag?.card;
  const choosing = dragging ?? picked;
  const active = choosing ?? (!locked && mine.hot && available.includes("place") ? "place" : null);
  const moves = active ? legalMoves(table, active) : [];
  const askCard = hint && clue && clue.card !== "place" && !choosing ? clue.card : null;
  const suggested = source === null ? clue?.at : source === clue?.at ? clue.to : undefined;
  const targets = askCard ? [] : hint && suggested !== undefined && suggested >= 0 ? [suggested]
      : moves.flatMap((m) => source === null || dragging ? [m.at] : m.at === source && m.to !== undefined ? [m.to] : []);
  const cards: Card[] = split || table.game.turn === 2 ? dealt(mine) : hand(table);
  if (!split && (table.game.turn === 2 || !table.played.includes("place"))) cards.unshift("place");
  const usable = new Set(locked ? [] : cards.filter((card) => legalMoves(table, card).length));
  const selecting = !!(picked || hint || notice);
  const optional = !puzzle && after && !locked;
  const free = !waiting && legalMoves(table, "breeze").length > 0;
  const left = remaining(table);

  function describe(card: Card) {
    const note = frozen === card ? en ? "Frozen until the end of your turn. " : "Карта во льду до конца вашего хода. " : "";
    const text = note + info(card, split, table.chill);
    if (card === "place" && mine.hot) return text + (en ? " Replace an adjacent O or ice." : " Теперь можно заменить чужой знак или лёд рядом с X по прямой.");
    if (card === "corner" && mine.find) return text + (en ? " Get a random advanced card next turn." : " В следующий ход получите случайную сложную карту.");
    return text;
  }

  function clear() {
    input.cancel();
    pick(null);
    setSource(null);
    showHint(false);
    tell("");
  }

  function unavailable(card: Card) {
    if (card === frozen) return en ? "Frozen until the end of your turn." : "Карта во льду до конца вашего хода.";
    if (card === "slab") return en ? "Find a completely empty 2 × 2 square." : "Нужен целиком свободный квадрат 2 × 2.";
    if (card === "block") return after
      ? en ? "Your second action needs an anchor inside the square." : "Вторым действием нужна опора внутри квадрата."
      : en ? "Start with two X marks diagonally across a 2 × 2 square." : "Для начала нужны два X на диагонали квадрата 2 × 2.";
    if (card === "wall" && split && mine.anchor === null) return en ? "Start beside X without completing a line." : "Начните рядом со своим X, не завершая линию.";
    return card === "fuse" && !mine.hot ? direct("fuse") : en ? "No target for this card yet." : "Сейчас для этой карты нет цели.";
  }

  function select(card: Card) {
    clear();
    playSfx?.("click", .26);
    if (picked !== card) {
      if (split && !usable.has(card)) return tell(unavailable(card));
      if (card === "fuse" && usable.has(card)) act(card, -1);
      else {
        pick(card);
        showHint(hint && card === clue?.card);
      }
    }
  }

  function act(card: Card, at: number) {
    const candidates = legalMoves(table, card);
    const directed = source !== null && card === picked && !dragging
      ? candidates.find((m) => m.at === source && m.to === at) : undefined;
    const match = directed ?? candidates.find((m) => m.at === at);
    if (!match) {
      setSource(null);
      tell(en ? "You cannot play here." : "Здесь так сыграть нельзя.");
      return;
    }
    clear();
    if (match.to === undefined || directed) {
      showHint(hint && card === clue?.card && match.at === clue.at && match.to === clue.to);
      round.send({ move: match });
    }
    else {
      pick(card);
      setSource(at === source ? null : at);
      showHint(hint && card === clue?.card && at === clue.at);
    }
  }

  function tap(at: number) {
    if (askCard) return;
    if (split && !picked && table.played.includes("place")) return tell(en ? "You placed X already. Choose a card." : "X уже поставлен. Выберите карту.");
    act(picked ?? "place", at);
  }

  function message() {
    if (growing) return en ? "Board expanded to " + table.game.size + " × " + table.game.size + ". Keep playing." : table.game.lastAction + ". Раунд продолжается.";
    if (collecting) return damageText(table, en);
    if (done) return "";
    if (waiting) return move ? name(move.card) : "";
    if (passing) return table.repeated !== null ? en ? "Echo restored a mark." : "Эхо вернуло фигуру." : "";
    if (notice) return notice;
    if (askCard) return en ? "First, choose " + name(askCard) + "." : "Сначала выберите карту «" + name(askCard) + "».";
    if (source !== null) {
      if (picked === "spark") return en ? "Take the adjacent empty corner." : "Поставьте X в соседний свободный угол.";
      if (picked === "arc") return en ? "Choose the cell beyond O or ice." : "Выберите клетку за O или льдом.";
      if (picked === "twins") return en ? "Pick one cell. The other fills automatically." : "Выберите клетку. Парная займётся автоматически.";
      if (picked === "brace") return en ? "Pick the opposite corner. X splits to both sides." : "Выберите угол напротив. X разделится на два по бокам.";
      if (picked === "slab") return en ? "Choose the opposite corner. Both marks lose protection." : "Выберите угол напротив. Оба X останутся без защиты.";
      if (picked === "push") return en ? "Choose where O lands. X takes its place." : "Куда толкнуть O? Его место займёт X.";
      if (picked === "wind") return en ? "Pick a direction. Moving O can leave an extra X." : "Выберите направление. Сдвиг O может оставить ещё один X.";
      return en ? "Choose the second cell." : "Выберите вторую клетку.";
    }
    if (stuck) return en ? "One move is not enough. Undo and try again." : "Одним действием уже не успеть. Верните ход.";
    if (hint && puzzle && clue) {
      if (after && clue.at >= 0) return en ? "Play " + name(clue.card) + " on the marked cell." : "Сыграйте карту «" + name(clue.card) + "» на выделенной клетке.";
      return puzzle.tip;
    }
    if (active && !moves.length) return unavailable(active);
    if (active === "wall" && split && mine.anchor === null) return en ? "Anchor beside X without completing a line." : "Поставьте опору рядом с X, не завершая линию.";
    if (active === "slab") return mine.anchor === null
      ? en ? "Anchor one corner of an empty 2 × 2 square." : "Поставьте опору в углу пустого квадрата 2 × 2."
      : en ? "Move the anchor to an empty 2 × 2 square." : "Перенесите опору в пустой квадрат 2 × 2.";
    if (active === "place" && mine.hot) return en ? "Take O or ice beside X." : "Можно занять O или лёд рядом с X.";
    if (active === "corner" && mine.find) return en ? "Take the corner to draw an advanced card next turn." : "Займите угол и получите сложную карту на следующий ход.";
    if (active) return direct(active);
    if (puzzle?.expand && after && clue) return en ? "Play " + name(clue.card) + " in the bottom right corner." : "Сыграйте карту «" + name(clue.card) + "» в правом нижнем углу.";
    if (puzzle) return after && clue ? direct(clue.card) : puzzle.guide;
    if (after && split) {
      if (table.played.includes("place")) return en ? "You can play one more card." : "Можно сыграть ещё карту.";
      return usable.size ? en ? "Choose a card or place X." : "Выберите карту или поставьте X." : direct("place");
    }
    if (after) return !left && free ? "Можно бесплатно сыграть «Бриз»." : "Можно сыграть ещё карту.";
    if (frozen) return en ? name(frozen) + " is frozen this turn." : "«" + name(frozen) + "» во льду до конца хода.";
    if (mine.loan) return "«" + name(mine.loan) + "» останется у вас до розыгрыша.";
    if (mine.echo && !table.game.board[mine.echo.at] && !table.game.frozen[mine.echo.at]) return en ? "Play an Echo card to restore X on the trace." : "Карта Эха вернёт X на свободный след.";
    if (allowance(table) < turnLimit(table)) return "Иней уменьшил лимит на одну карту.";
    if (split) {
      if (!usable.size) return en ? "No card targets. Place X in an empty cell." : "У карт нет цели. Поставьте X на свободную клетку.";
      if (table.turnNumber <= 2) return en ? "Tap the board for X or pick a card." : "Нажмите на поле для X или выберите карту.";
    }
    if (table.turnNumber <= 2 && allowance(table) > 1) return "В этот ход можно сыграть до " + left + " карт.";
    if (table.turnNumber <= 2) {
      const alternative = cards.some((card) => card !== "place" && usable.has(card));
      return alternative ? "Поставьте X или сыграйте карту." : direct("place");
    }
    return "";
  }

  function undo() {
    playSfx?.("click", .38);
    if (!selecting || stuck) round.undo();
    clear();
  }

  function end() {
    clear();
    playSfx?.("click", .38);
    round.send({ end: true });
  }

  function menu(page: Page) {
    input.cancel();
    playSfx?.("click", .38);
    open(page);
  }

  const title = puzzle ? <button className="lab-quiet" onClick={() => menu("lessons")}>
    {puzzle.title} <small>{(index ?? 0) - range.start + 1} / {range.end - range.start}</small>
  </button> : <span>{deckName(opponent.deck)}{opponent.hot ? en ? " · Fuse" : " · Запал" : ""}{clock}</span>;

  return <>
    <main {...motionWindow("battle")} data-looks={previewLooks.join(" ")} data-resting={!running || undefined} inert={!running || (done && !collecting)}
      className={"unity-game-shell lab-game" + (waiting ? " opponent-turn" : "")}>
      <section className="unity-game-stage">
        <button className="lab-undo" aria-label={en ? "Undo" : "Отменить"} disabled={!round.canUndo && !selecting} onClick={undo}><BackIcon /></button>
        <button className="unity-pause-button" aria-label={league ? en ? "Match menu" : "Меню матча" : en ? "Pause and menu" : "Пауза и меню"} onClick={() => menu("pause")} />
        <Board viewing={viewing} table={table} targets={targets} source={source} hover={input.drag?.hoverIndex} card={active} move={move} cue={cue}
          collecting={collecting} hits={round.hits} growing={growing} disabled={locked} onCell={tap} heading={title} text={mark(message())} />
        <section className="unity-controls">
          <div className="lab-round">
            {puzzle ? <strong>{deckName(mine.deck)}</strong> : <>
              <strong>{en ? "Round" : "Раунд"} {table.round}</strong>
              {!table.game.singleRound && <span className="lab-score" aria-label={"X " + wins(1) + ", O " + wins(2)}>
                <Figure small player={1} />{wins(1)} – {wins(2)}<Figure small player={2} />
              </span>}
              {split && !session && !league ? <button className="lab-quiet" onClick={() => menu("options")}>{deckName(mine.deck)}</button>
                : <span>{local && (viewing === 1 ? "X · " : "O · ")}{deckName(mine.deck)}</span>}
            </>}
          </div>
          {stuck ? <button className="unity-end-turn" onClick={undo}>{en ? "Undo move" : "Вернуть ход"}</button> : puzzle
            ? <button className="unity-end-turn" disabled={locked} aria-pressed={hint}
              onClick={() => { clear(); showHint(!hint); }}>{hint ? en ? "Hide hint" : "Скрыть подсказку" : en ? "Hint" : "Подсказка"}</button>
            : optional ? <button className="unity-end-turn" onClick={end}>{en ? "End turn" : "Конец хода"}</button>
              : <span className="lab-action">{done || passing ? "" : waiting ? session?.peer || league ? en ? "Their turn" : "Ход соперника" : en ? "Bot turn" : "Ход бота"
                : left === 0 ? "" : en ? left + (left === 1 ? " action" : " actions") : split ? left + (left === 1 ? " действие" : " действия")
                  : left === 1 ? "Одна карта" : "До " + left + " карт"}</span>}
        </section>
        <Hand key={viewing} viewing={viewing} hint={askCard} discarding={!waiting && passing && !collecting && !growing} opening={table.turnNumber === 1}
          deal={league ? cards.join("-") : mine.draw?.choice} spent={split && table.game.turn === viewing ? table.played : []}
          deck={split ? mine.deck : undefined} cards={cards} hot={mine.hot} input={input} picked={active} describe={(card) => mark(describe(card))} frozen={frozen}
          allowed={(card) => usable.has(card)} locked={locked} />
      </section>
    </main>
    {!league && done && !collecting && !paused && <Finish table={table} progress={progress} next={next} index={index} success={success} advance={() => advance(next)}
      rematch={rematch} swapMode={swapMode} retry={() => { clear(); round.reset(); }}
      choose={() => menu(puzzle ? "lessons" : "options")} />}
  </>;
}
