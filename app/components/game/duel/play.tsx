import { useMemo, useState, type ReactNode } from "react";
import { BackIcon, Figure } from "../Primitives";
import { flyingCells } from "../damage-flight";
import { motionWindow } from "../window-motion";
import { other, allowance, availableCards, dealt, hand, lockedCard, remaining, turnLimit, type Card, type Deck, type Table } from "../../../game/duel/cards";
import { Board } from "./board";
import { ConnectionNotice, damageText, Finish, Sheet, type Page } from "./dialogs";
import { Hand } from "./hand";
import { blockedByAnchor, legalMoves } from "../../../game/duel/targets";
import { hasScoreBonus, targetDamage, turnAdvice } from "../../../game/duel/battle";
import { useHand } from "./use-hand";
import { useRound } from "./use-round";
import { useRoundProgression, type RoundProgressResult } from "../hooks/useRoundProgression";
import { useDuelUI } from "./presentation";
import { useDuelCues } from "./use-duel-cues";
import type { Combo } from "../../../game/duel/puzzles";
import { comboClue, comboSolved } from "../../../game/duel/combos";
import type { Strategy } from "../../../game/duel/bot";

type PlayProps = {
  previewLooks: Deck[];
  start: () => Table;
  visible: boolean;
  paused: boolean;
  strategy: Strategy;
  seed?: string;
  index?: number;
  example?: Combo;
  open: (page: Page) => void;
  swapMode: () => void;
  prepare?: (table: Table) => Table;
  advance: (next?: Table) => void;
  rematch?: () => void;
};

export function Play({ start, visible, paused, strategy, seed, index, ...props }: PlayProps) {
  const { active: foreground, playSfx, session } = useDuelUI();
  const running = foreground && visible && !paused;
  const round = useRound(start, running, strategy, index === undefined && !props.example, seed, playSfx, session);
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

export function PlaySurface({ round, progress, visible, paused, index, example, open, swapMode, prepare, advance, rematch,
  previewLooks, clock, blocked }: SurfaceProps) {
  const { active: foreground, en, name, info, deckName, direct, need, lesson, playSfx, session, league, exercises } = useDuelUI();
  const { lessonRange, nextClue, solved } = exercises;
  const running = foreground && visible && !paused;
  const { table, waiting, passing, collecting, growing, move } = round;
  const viewing = round.viewing ?? 1;
  const local = session?.mode === "local";
  const mark = (text: string) => viewing === 1 ? text : text.replace(/\b[XO]\b/g, (letter) => letter === "X" ? "O" : "X");
  const [picked, pick] = useState<Card | null>(null);
  const [source, setSource] = useState<number | null>(null);
  const [hint, showHint] = useState(!!example);
  const [notice, tell] = useState("");
  const split = table.unlock === "split";
  const range = lessonRange(index ?? 0);
  const puzzle = index === undefined ? null : lesson(index);
  const practice = !!puzzle || !!example;
  const success = example ? comboSolved(example, table) : index !== undefined && solved(index, table);
  const done = table.game.phase !== "playing" || (practice && legalMoves(table).length === 0);
  const peer = session?.peer;
  const locked = !running || done || waiting || passing || collecting || growing || !!peer?.closed || !!blocked;
  const cue = useDuelCues(round, running, practice, playSfx);
  const wins = (side: 1 | 2) => table.game.roundWins[side] - Number(collecting && round.hits < flyingCells(table).length && table.game.roundWinner === side);
  const available = availableCards(table);
  const mine = table.kits[viewing];
  const opponent = table.kits[other(viewing)];
  const frozen = lockedCard(table, viewing);
  const clue = useMemo(() => example ? comboClue(example, table) : index === undefined ? null : nextClue(index, table),
    [example, index, table, nextClue]);
  const stuck = practice && !done && !clue;
  const after = table.played.length > 0;
  const input = useHand({
    enabled: !locked, select, drop: (card, at) => act(card, at, null),
    canDrop: (card, at) => legalMoves(table, card).some((m) => m.at === at),
  });
  const dragging = input.drag?.card;
  const choosing = dragging ?? picked;
  const active = choosing ?? (!locked && (mine.hot || (hint && clue?.card === "place")) && available.includes("place") ? "place" : null);
  const guided = !locked && !practice && session?.mode === "bot" && session.tips?.enabled;
  const from = dragging ? null : source;
  const forecast = guided || (example && hint && !locked);
  const preview = useMemo(() => forecast && active ? targetDamage(table, active, from) : undefined, [forecast, active, from, table]);
  const advice = useMemo(() => guided && !active && !notice ? turnAdvice(table) : undefined, [guided, active, notice, table]);
  const finish = advice?.finish;
  const bonus = advice?.bonus;
  const threats = advice?.threats;
  const follow = advice?.follow;

  if (!visible) return null;
  if (peer?.closed && !peer.incoming && !done && !paused && !collecting && !growing && !passing) {
    return <ConnectionNotice reason={peer.closed} />;
  }
  const next = table.game.phase === "round-over" && !collecting && !paused ? prepare?.(table) : undefined;
  const moves = active ? legalMoves(table, active) : [];
  const askCard = hint && clue && clue.card !== "place" && !choosing ? clue.card : null;
  const hintMove = hint && active === clue?.card ? clue : null;
  const suggested = from === null ? hintMove?.at : from === hintMove?.at ? hintMove.to : undefined;
  const targets = finish ? [...finish.keys()] : askCard ? [] : suggested !== undefined && suggested >= 0 ? [suggested]
      : moves.flatMap((m) => from === null ? [m.at] : m.at === from && m.to !== undefined ? [m.to] : []);
  const cards: Card[] = split || table.game.turn === 2 ? dealt(mine) : hand(table);
  if (!split && (table.game.turn === 2 || !table.played.includes("place"))) cards.unshift("place");
  const usable = new Set(locked ? [] : cards.filter((card) => legalMoves(table, card).length));
  const selecting = !!(picked || (hint && !example) || notice);
  const optional = !practice && after && !locked;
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
    if (left <= 0 && card !== "breeze") return en ? "No actions left this turn." : "В этом ходу действия закончились.";
    if (card === "slab") return en ? "Find a completely empty 2 × 2 square." : "Нужен целиком свободный квадрат 2 × 2.";
    if (card === "block") return after
      ? en ? "Your second action needs an anchor inside the square." : "Вторым действием нужна опора внутри квадрата."
      : en ? "Start with two X marks diagonally across a 2 × 2 square." : "Для начала нужны два X на диагонали квадрата 2 × 2.";
    if (card === "wall" && split && mine.anchor === null) return en ? "Start beside X without completing a line." : "Начните рядом со своим X, не завершая линию.";
    if (card === "fuse" && !mine.hot) return direct("fuse");
    if ((guided || practice) && blockedByAnchor(table, card)) {
      return en ? "An anchor protects the mark from this card." : "Опора защищает фигуру от этой карты.";
    }
    const reason = guided || practice ? need(card) : undefined;
    return reason ?? (en ? "No target for this card yet." : "Сейчас для этой карты нет цели.");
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

  function act(card: Card, at: number, origin = source) {
    const candidates = legalMoves(table, card);
    const directed = origin !== null && card === picked
      ? candidates.find((m) => m.at === origin && m.to === at) : undefined;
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
      setSource(at === origin ? null : at);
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
    if (notice && !dragging) return notice;
    if (askCard) return en ? "Choose " + name(askCard) + "." : "Выберите карту «" + name(askCard) + "».";
    if (from !== null) {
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
    if (hint && puzzle && clue && (!dragging || dragging === clue.card)) {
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
    if (active) {
      if (guided && hasScoreBonus(active)) return direct(active) + (en ? " +1 damage if you score." : " +1 урон за сбор.");
      return direct(active);
    }
    if (example) {
      const need = table.game.scoreToWin - table.game.scores[1];
      return en ? "Deal " + need + " damage this turn." : "Нанесите " + need + " урона за этот ход.";
    }
    if (puzzle?.expand && after && clue) return en ? "Play " + name(clue.card) + " in the bottom right corner." : "Сыграйте карту «" + name(clue.card) + "» в правом нижнем углу.";
    if (puzzle) return after && clue ? direct(clue.card) : puzzle.guide;
    if (after && split) {
      if (follow) {
        const label = (card: Card) => card === "place" ? "X" : name(card);
        const pair = label(table.played[0]) + " → " + label(follow.card);
        return pair + (en ? " · up to " + follow.gain + " damage on action 2." : " · до " + follow.gain + " урона вторым действием.");
      }
      if (table.played.includes("place")) return en ? "You can play one more card." : "Можно сыграть ещё карту.";
      return usable.size ? en ? "Choose a card or place X." : "Выберите карту или поставьте X." : direct("place");
    }
    if (after) return !left && free ? "Можно бесплатно сыграть «Бриз»." : "Можно сыграть ещё карту.";
    if (frozen) return en ? name(frozen) + " is frozen this turn." : "«" + name(frozen) + "» во льду до конца хода.";
    if (mine.loan) return "«" + name(mine.loan) + "» останется у вас до розыгрыша.";
    if (mine.echo && !table.game.board[mine.echo.at] && !table.game.frozen[mine.echo.at]) return en ? "Play an Echo card to restore X on the trace." : "Карта Эха вернёт X на свободный след.";
    if (allowance(table) < turnLimit(table)) return "Иней уменьшил лимит на одну карту.";
    if (split) {
      if (finish) return en ? "Complete the line with X to win the round." : "Поставьте X в ряд, чтобы выиграть раунд.";
      if (threats) return threats.length === 1
        ? en ? "O needs one more mark. Block the line in the circle." : "Боту не хватает одного O. Можно перекрыть ряд в кружке."
        : en ? "O can score in several places. Block one line." : "Бот может собрать несколько рядов. Можно перекрыть один.";
      if (!usable.size) return en ? "No card targets. Place X in an empty cell." : "У карт нет цели. Поставьте X на свободную клетку.";
      if (bonus && advice?.decisive) return en ? name(bonus) + " gives +1 for the line. Enough to win the round."
        : "«" + name(bonus) + "» даст +1 за ряд. Этого хватит для победы в раунде.";
      if (bonus) return en ? "Finish the line with " + name(bonus) + " for 1 extra damage."
        : "Замкните ряд картой «" + name(bonus) + "». Бонус за сбор +1.";
      if (guided && table.turnNumber <= 2) {
        if (table.round === 1) return en ? "Line up 3 X marks for 3 damage. Tap a cell or a card." : "3 X в ряд наносят 3 урона. Нажмите на поле или карту.";
        if (table.round === 2) return en ? "Tier II only. Tap a card to see its targets." : "Сейчас только карты II. Нажмите на карту, чтобы увидеть цели.";
        return en ? "Two actions. Play two cards, or one card and an X." : "Два действия. Сыграйте две карты или карту и X.";
      }
      if (guided && table.round === 1 && table.turnNumber <= 4) return en ? "A fresh hand each turn. Hold a card to read it."
        : "Каждый ход новая тройка. Зажмите карту, чтобы прочесть её.";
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
    if (example && hint) showHint(true);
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

  const title = example ? <strong>{example.solution.map(m => name(m.card)).join(" → ")}</strong> : puzzle ? <button className="lab-quiet" onClick={() => menu("lessons")}>
    {puzzle.title} <small>{(index ?? 0) - range.start + 1} / {range.end - range.start}</small>
  </button> : <span>{deckName(opponent.deck)}{opponent.hot ? en ? " · Fuse" : " · Запал" : ""}{clock}</span>;

  return <>
    <main {...motionWindow("battle")} data-looks={previewLooks.join(" ")} data-resting={!running || undefined} inert={!running || (done && !collecting)}
      data-trial={example ? "" : undefined} className={"unity-game-shell lab-game" + (waiting ? " opponent-turn" : "")}>
      <section className="unity-game-stage">
        <button className="lab-undo" aria-label={en ? "Undo" : "Отменить"} disabled={!round.canUndo && !selecting} onClick={undo}><BackIcon /></button>
        {example ? <button className="lab-quiet trial-back" onClick={swapMode}>{en ? "Back" : "Назад"}</button>
          : <button className="unity-pause-button" aria-label={league ? en ? "Match menu" : "Меню матча" : en ? "Pause and menu" : "Пауза и меню"} onClick={() => menu("pause")} />}
        <Board viewing={viewing} table={table} targets={targets} gains={preview ?? finish} threats={threats} source={from} hover={input.drag?.hoverIndex} card={active} move={move} cue={cue}
          collecting={collecting} hits={round.hits} growing={growing} disabled={locked} onCell={tap} heading={title} text={mark(message())} />
        <section className="unity-controls">
          <div className="lab-round">
            {example ? <strong>{en ? "Practice · Round 3" : "Проба · Раунд 3"}</strong> : puzzle ? <strong>{deckName(mine.deck)}</strong> : <>
              <strong>{en ? "Round" : "Раунд"} {table.round}</strong>
              {!table.game.singleRound && <span className="lab-score" aria-label={"X " + wins(1) + ", O " + wins(2)}>
                <Figure small player={1} />{wins(1)} – {wins(2)}<Figure small player={2} />
              </span>}
              {split && !session && !league ? <button className="lab-quiet" onClick={() => menu("options")}>{deckName(mine.deck)}</button>
                : <span>{local && (viewing === 1 ? "X · " : "O · ")}{deckName(mine.deck)}</span>}
            </>}
          </div>
          {stuck ? <button className="unity-end-turn" onClick={undo}>{en ? "Undo move" : "Вернуть ход"}</button> : practice
            ? <button className="unity-end-turn" disabled={locked} aria-pressed={hint}
              onClick={() => { clear(); showHint(!hint); }}>{hint ? en ? "Hide hint" : "Скрыть подсказку" : en ? "Hint" : "Подсказка"}</button>
            : optional ? <button className="unity-end-turn" onClick={end}>{en ? "End turn" : "Конец хода"}</button>
              : <span className="lab-action">{done || passing ? "" : waiting ? session?.peer || league ? en ? "Their turn" : "Ход соперника" : en ? "Bot turn" : "Ход бота"
                : left === 0 ? "" : en ? left + (left === 1 ? " action" : " actions") : split ? left + (left === 1 ? " действие" : " действия")
                  : left === 1 ? "Одна карта" : "До " + left + " карт"}</span>}
        </section>
        <Hand key={viewing} viewing={viewing} hint={askCard ?? follow?.card ?? bonus} discarding={!waiting && passing && !collecting && !growing} opening={table.turnNumber === 1}
          deal={league ? cards.join("-") : mine.draw?.choice} spent={split && table.game.turn === viewing ? table.played : []}
          deck={split ? mine.deck : undefined} cards={cards} hot={mine.hot} input={input} picked={active} describe={(card) => mark(describe(card))} frozen={frozen}
          allowed={(card) => usable.has(card)} locked={locked} />
      </section>
    </main>
    {!league && done && !collecting && !paused && (example ? <TrialResult example={example} table={table} success={success}
      close={swapMode} retry={() => { clear(); showHint(true); round.reset(); }} />
      : <Finish table={table} progress={progress} next={next} index={index} success={success} advance={() => advance(next)}
      rematch={rematch} swapMode={swapMode} retry={() => { clear(); round.reset(); }}
      choose={() => menu(puzzle ? "lessons" : "options")} />)}
  </>;
}

function TrialResult({ example, table, success, close, retry }: {
  example: Combo; table: Table; success: boolean; close: () => void; retry: () => void;
}) {
  const { en, name } = useDuelUI();
  const won = table.game.gameWinner === 1;
  const total = example.health + table.game.scores[1] - table.game.scoreToWin;
  const last = table.game.lastGain;
  const title = success ? en ? "Well played!" : "Получилось!" : won ? en ? "Another solution!" : "Другое решение!" : en ? "Try again" : "Ещё попытка";
  return <Sheet result title={title}>
    <strong>{table.played.map(name).join(" → ")}</strong>
    <p>{!won ? total + " / " + example.health + (en ? " damage" : " урона")
      : last < total ? [total - last, last].join(" + ") + " = " + total + (en ? " damage" : " урона")
      : damageText(table, en, true)}</p>
    <button className={won ? "primary-button" : "secondary-button"} onClick={close}>{en ? "Back to cards" : "К картам"}</button>
    <button className={won ? "secondary-button" : "primary-button"} onClick={retry}>{en ? "Retry" : "Ещё раз"}</button>
  </Sheet>;
}
