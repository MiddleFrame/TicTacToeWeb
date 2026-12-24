import { useState } from "react";
import { BackIcon, Figure } from "../../app/components/game/Primitives";
import { motionWindow } from "../../app/components/game/window-motion";
import { allowance, availableCards, CARDS, dealt, DECKS, description, hand, lockedCard, remaining, turnLimit, type Card, type Deck, type Table } from "./cards";
import { Board } from "./board";
import { damageText, Finish, type Page } from "./dialogs";
import { Hand } from "./hand";
import { legalMoves } from "./targets";
import { useHand } from "./use-hand";
import { useRound } from "./use-round";
import { lessonRange, nextClue, puzzles, solved } from "./puzzles";
import type { Strategy } from "./bot";

const directions: Record<Card, string> = {
  place: "Поставьте X на свободную клетку.",
  step: "Выберите X и соседнюю свободную клетку.",
  reply: "Поставьте X рядом с O по прямой.",
  fuse: "Сначала нужен свой X на поле.",
  spark: "Выберите O рядом со свободным углом, затем этот угол.",
  frost: "Заморозьте клетку. В начале вашего следующего хода появится X.",
  thaw: "Растопите свой лёд или заморозьте соседний O.",
  arc: "Выберите X и перепрыгните через O или лёд по прямой.",
  chain: "Выберите группу X, соединённых сторонами.",
  wind: "Выберите X и направление сдвига всего ряда.",
  push: "Выберите O рядом с X и толкните его по прямой.",
  anchor: "Укрепите X или выберите угол без соседних X по стороне.",
  wall: "Поставьте X у опоры. Он станет новой опорой.",
  swap: "Выберите X и соседний O.",
  corner: "Займите свободный угол.",
  breeze: "Бесплатный шаг X, можно по диагонали.",
  leap: "Перенесите X в любую свободную клетку.",
  trace: "Поставьте X на краю поля.",
  ring: "Сдвиньте X на клетку по прямой.",
  chord: "Сдвиньте X на клетку по диагонали.",
  brand: "Подожгите O без опоры. У соперника будет ход на спасение.",
  ember: "Поставьте X рядом с O, чтобы усилить обычный ход.",
  flash: "Заберите горящий O или O рядом хотя бы с двумя X по сторонам.",
  slide: "Выберите X или свой лёд. На старте останется льдина.",
  fall: "Выберите, где остановится летящий сверху X.",
  bolt: "Пробейте своим X чужой O или лёд по диагонали.",
  bridge: "Выберите O рядом с X. Поставьте ещё один X рядом с этим O.",
  crossing: "Перенесите X с края на противоположный край, даже на O.",
  sail: "Отправьте O с края на противоположную сторону.",
  slab: "Выберите противоположные углы пустого квадрата 2 × 2.",
  block: "Выберите два X по диагонали квадрата 2 × 2.",
  flank: "Перенесите X в свободный угол.",
  mirror: "Отразите X по горизонтали или вертикали.",
  twins: "Выберите O и займите две клетки по обе стороны от него.",
  bonfire: "Поставьте X рядом хотя бы с двумя O по сторонам.",
  wisp: "Сделайте шаг к O. Соседние O загорятся.",
  burnout: "Переместите X на соседний O по прямой.",
  sleet: "Займите льдом две соседние клетки одного края.",
  hail: "Заморозьте угловой O и поставьте рядом X.",
  drift: "Отправьте O до упора. Он замёрзнет на финише.",
  ram: "Переместите X до первого O или льда и разбейте его.",
  surge: "Перепрыгните своим X через другой X.",
  skip: "Перепрыгните своим X через любой знак или лёд.",
  socket: "Замкните цепь в клетке, касающейся по стороне двух X.",
  short: "Выберите два соседних по стороне X.",
  span: "Выберите оба края пустого ряда или столбца.",
  draft: "Отправьте O из глубины поля на край по прямой.",
  pull: "Притяните O к своему X через одну клетку по прямой.",
  gale: "Выберите O и направление сдвига всего ряда.",
  truss: "Выберите X для укрепления и поставьте ещё один рядом.",
  pillar: "Сделайте шаг по диагонали. X станет опорой.",
  lintel: "Выберите O между двумя X и замкните квадрат 2 × 2.",
  brace: "Выберите X и пустой угол по диагонали квадрата 2 × 2.",
  note: "Поставьте X рядом с O и оставьте след.",
  copy: "Отразите O через центр. На другой стороне появится X.",
  axis: "Отразите свой X через центр на свободную клетку.",
  cut: "Передвиньте X на клетку по диагонали.",
  center: "Поставьте X в любую клетку внутри поля, кроме края.",
  rim: "Поставьте X на край поля, кроме углов.",
  aid: "Поставьте X рядом с другим X по прямой.",
  follow: "Займите клетку у O по прямой.",
  exchange: "Поменяйте X и O местами по диагонали.",
  pivot: "Поменяйте X и O по прямой, если между ними нет преград.",
};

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

export function Play({ start, visible, paused, strategy, seed, index, open, swapMode, prepare, advance, rematch, previewLooks }: PlayProps) {
  const round = useRound(start, visible && !paused, strategy, index === undefined, seed);
  const { table, waiting, passing, collecting, growing, move } = round;
  const [picked, pick] = useState<Card | null>(null);
  const [source, setSource] = useState<number | null>(null);
  const [hint, showHint] = useState(false);
  const [notice, tell] = useState("");
  const split = table.unlock === "split";
  const range = lessonRange(index ?? 0);
  const puzzle = index === undefined ? null : puzzles[index];
  const success = index !== undefined && solved(index, table);
  const done = table.game.phase !== "playing" || (!!puzzle && legalMoves(table).length === 0);
  const locked = !visible || paused || done || waiting || passing || collecting || growing;
  const available = availableCards(table);
  const mine = table.kits[1];
  const bot = table.kits[2];
  const frozen = lockedCard(table, 1);
  const clue = index === undefined ? null : nextClue(index, table);
  const stuck = !!puzzle && !done && !clue;
  const after = table.played.length > 0;
  const input = useHand({
    enabled: !locked, select, drop: act,
    canDrop: (card, at) => legalMoves(table, card).some((m) => m.at === at),
  });

  if (!visible) return null;
  const next = table.game.phase === "round-over" && !collecting && !paused ? prepare?.(table) : undefined;
  const dragging = input.drag?.card;
  const choosing = dragging ?? picked;
  const active = choosing ?? (!locked && mine.hot && available.includes("place") ? "place" : null);
  const moves = active ? legalMoves(table, active) : [];
  const suggested = source === null ? clue?.at : source === clue?.at ? clue.to : undefined;
  const targets = hint && suggested !== undefined && suggested >= 0 ? [suggested]
      : moves.flatMap((m) => source === null || dragging ? [m.at] : m.at === source && m.to !== undefined ? [m.to] : []);
  const cards: Card[] = table.game.turn === 2 ? dealt(mine) : hand(table);
  if (!split && (table.game.turn === 2 || !table.played.includes("place"))) cards.unshift("place");
  const usable = new Set(locked ? [] : cards.filter((card) => legalMoves(table, card).length));
  const selecting = !!(picked || hint || notice);
  const optional = !puzzle && after && !locked;
  const free = !waiting && legalMoves(table, "breeze").length > 0;
  const left = remaining(table);

  function describe(card: Card) {
    const note = frozen === card ? "Карта во льду до конца вашего хода. " : "";
    const text = note + description(card, split, table.chill);
    if (card === "place" && mine.hot) return text + " Теперь можно заменить чужой знак или лёд рядом с X по прямой.";
    if (card === "corner" && mine.find) return text + " В следующий ход получите случайную сложную карту.";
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
    if (card === frozen) return "Карта во льду до конца вашего хода.";
    return card === "fuse" && !mine.hot ? directions.fuse : "Сейчас для этой карты нет цели.";
  }

  function select(card: Card) {
    clear();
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
      tell("Здесь так сыграть нельзя.");
      return;
    }
    clear();
    if (match.to === undefined || directed) round.send({ move: match });
    else {
      pick(card);
      setSource(at === source ? null : at);
      showHint(hint && card === clue?.card && at === clue.at);
    }
  }

  function tap(at: number) {
    if (split && !picked && table.played.includes("place")) return tell("X уже поставлен. Выберите карту.");
    act(picked ?? "place", at);
  }

  function message() {
    if (growing) return table.game.lastAction + ". Раунд продолжается.";
    if (collecting) return damageText(table);
    if (done) return "";
    if (waiting) return move ? CARDS[move.card].name : "";
    if (passing) return table.repeated !== null ? "Эхо вернуло фигуру." : "";
    if (notice) return notice;
    if (source !== null && picked === "spark") return "Поставьте X в соседний свободный угол.";
    if (source !== null && picked === "arc") return "Выберите клетку за O или льдом.";
    if (source !== null && picked === "twins") return "Выберите клетку. Парная займётся автоматически.";
    if (source !== null && picked === "brace") return "Укажите пустой угол. Два других займут X.";
    if (source !== null) return "Выберите вторую клетку.";
    if (stuck) return "Одним действием уже не успеть. Верните ход.";
    if (hint && puzzle && clue) return after && clue.at >= 0 ? "Сыграйте карту «" + CARDS[clue.card].name + "» на выделенной клетке." : puzzle.tip;
    if (active && !moves.length) return unavailable(active);
    if (active === "wall" && split && mine.anchor === null) return "Поставьте X рядом со своим. Новый X станет опорой.";
    if (active === "place" && mine.hot) return "Можно занять O или лёд рядом с X.";
    if (active === "corner" && mine.find) return "Займите угол и получите сложную карту на следующий ход.";
    if (active) return directions[active];
    if (puzzle?.expand && after && clue) return "Сыграйте карту «" + CARDS[clue.card].name + "» в правом нижнем углу.";
    if (puzzle) return after && clue ? directions[clue.card] : puzzle.guide;
    if (after && split) return table.played.includes("place")
      ? "Можно сыграть ещё карту." : usable.size ? "Выберите карту или поставьте X." : directions.place;
    if (after) return !left && free ? "Можно бесплатно сыграть «Бриз»." : "Можно сыграть ещё карту.";
    if (frozen) return "«" + CARDS[frozen].name + "» во льду до конца хода.";
    if (mine.loan) return "«" + CARDS[mine.loan].name + "» останется у вас до розыгрыша.";
    if (mine.echo && !table.game.board[mine.echo.at] && !table.game.frozen[mine.echo.at]) return "Карта Эха вернёт X на свободный след.";
    if (allowance(table) < turnLimit(table)) return "Иней уменьшил лимит на одну карту.";
    if (split) {
      if (!usable.size) return "У карт нет цели. Поставьте X на свободную клетку.";
      if (table.turnNumber <= 2) return "Нажмите на поле для X или выберите карту.";
    }
    if (table.turnNumber <= 2 && allowance(table) > 1) return "В этот ход можно сыграть до " + left + " карт.";
    if (table.turnNumber <= 2) {
      const alternative = cards.some((card) => card !== "place" && usable.has(card));
      return alternative ? "Поставьте X или сыграйте карту." : directions.place;
    }
    return "";
  }

  function undo() {
    if (!selecting || stuck) round.undo();
    clear();
  }

  function end() {
    clear();
    round.send({ end: true });
  }

  function menu(page: Page) {
    input.cancel();
    open(page);
  }

  const title = puzzle ? <button className="lab-quiet" onClick={() => menu("lessons")}>
    {puzzle.title} <small>{(index ?? 0) - range.start + 1} / {range.end - range.start}</small>
  </button> : <span>{DECKS[bot.deck].name}{bot.hot ? " · Запал" : ""}</span>;

  return <>
    <main {...motionWindow("battle")} data-looks={previewLooks.join(" ")} inert={paused || (done && !collecting)}
      className={"unity-game-shell lab-game" + (waiting ? " opponent-turn" : "")}>
      <section className="unity-game-stage">
        <button className="lab-undo" aria-label="Отменить" disabled={!round.canUndo && !selecting} onClick={undo}><BackIcon /></button>
        <button className="unity-pause-button" aria-label="Пауза и меню" onClick={() => menu("pause")} />
        <Board table={table} targets={targets} source={source} hover={input.drag?.hoverIndex} card={active} move={move}
          collecting={collecting} growing={growing} disabled={locked} onCell={tap} heading={title} text={message()} />
        <section className="unity-controls">
          <div className="lab-round">
            {puzzle ? <strong>{DECKS[mine.deck].name}</strong> : <>
              <strong>Раунд {table.round}</strong>
              {!table.game.singleRound && <span>{table.game.roundWins[1]} — {table.game.roundWins[2]}</span>}
              {split ? <button className="lab-quiet" onClick={() => menu("options")}>{DECKS[mine.deck].name}</button>
                : <span>{DECKS[mine.deck].name}</span>}
            </>}
          </div>
          {stuck ? <button className="unity-end-turn" onClick={undo}>Вернуть ход</button> : puzzle
            ? <button className="unity-end-turn" disabled={locked} aria-pressed={hint}
              onClick={() => { clear(); showHint(!hint); }}>{hint ? "Скрыть подсказку" : "Подсказка"}</button>
            : optional ? <button className="unity-end-turn" onClick={end}>Конец хода</button>
              : <span className="lab-action">{done || passing ? "" : waiting ? "Ход бота"
                : left === 0 ? "" : split ? left + (left === 1 ? " действие" : " действия")
                  : left === 1 ? "Одна карта" : "До " + left + " карт"}</span>}
        </section>
        <Hand key={mine.draw?.choice} deck={split ? mine.deck : undefined} cards={cards} hot={mine.hot} input={input} picked={active} describe={describe} frozen={frozen}
          allowed={(card) => usable.has(card)} locked={locked} />
        {!puzzle && <div className="unity-turn-banner" key={table.turnNumber}>
          <span>Ход</span><Figure player={table.game.turn} />
        </div>}
      </section>
    </main>
    {done && !collecting && !paused && <Finish table={table} next={next} index={index} success={success} advance={() => advance(next)}
      rematch={rematch} swapMode={swapMode} retry={() => { clear(); round.reset(); }}
      choose={() => menu(puzzle ? "lessons" : "options")} />}
  </>;
}
