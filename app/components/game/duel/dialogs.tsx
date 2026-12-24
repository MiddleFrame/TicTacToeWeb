import { useEffect, type CSSProperties, type ReactNode } from "react";
import { RESULT_PRESENTATION_MS } from "../../../game/round-transition";
import { ResultAnimation, RoundProgress } from "../GameOverlays";
import { BackIcon, Figure } from "../Primitives";
import { motionWindow } from "../window-motion";
import { presetsFor, type Options, type Seat } from "../../../game/duel/presets";
import { DECKS, dealt, deckList, type Deck, type Table } from "../../../game/duel/cards";
import { useDuelUI } from "./presentation";
import { duelText } from "./text";
import { Sample, Sign } from "./ink";
import { lessonRange } from "../../../game/duel/puzzles";

export type Page = "pause" | "options" | "lessons" | "rules" | "variants" | "looks";

export function damageText(table: Table, en: boolean, total = false) {
  const { name } = duelText(en);
  const cells = table.lastCells.length;
  const card = table.bonusSource;
  const gain = table.game.lastGain;
  const extra = gain - cells - Number(card !== null);
  if (total) {
    const parts = [cells, extra, Number(card !== null)].filter(Boolean);
    return gain + (en ? " damage" : " урона") + (parts.length > 1 ? " (" + parts.join(" + ") + ")" : "");
  }
  if (en) return cells + (extra ? " + " + extra + " for the group" : " damage") + (card ? " + 1 for " + name(card) : "");
  return cells + (extra ? " + " + extra + " за сбор" : " урона") + (card ? " + 1 за «" + name(card) + "»" : "");
}

export function Sheet({ title, children, back, wide = false, result = false, onClick, intro }: {
  title: string; children: ReactNode; back?: () => void; wide?: boolean; result?: boolean; onClick?: () => void; intro?: ReactNode;
}) {
  const { en } = useDuelUI();
  useEffect(() => {
    if (!back) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") back?.();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [back]);

  return <div {...motionWindow(result ? "result" : "pause")} className="modal-backdrop lab-cover"
    style={intro ? { "--result-duration": RESULT_PRESENTATION_MS + "ms" } as CSSProperties : undefined}>
    <section className={"pause-modal lab-sheet" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label={title} onClickCapture={onClick}>
      {intro}
      <h2>{back && <button className="lab-back" onClick={back} aria-label={en ? "Back" : "Назад"}><BackIcon /></button>}{title}</h2>
      {children}
    </section>
  </div>;
}

export function DeckChoice({ seat, options, select, edit, emblem }: {
  seat: Seat; emblem?: boolean; options: Options; select: (deck: Deck) => void; edit: () => void;
}) {
  const { en, deckName, group } = useDuelUI();
  const side = seat === "x" ? en ? "You" : "Вы" : en ? "Bot" : "Бот";
  const value = options[seat];
  const split = options.unlock === "split";
  const { choices, index } = presetsFor(options, seat);
  const sample = split ? choices[index][0][0] : DECKS[value].cards[0];
  const change = (step: number) => select(deckList[(deckList.indexOf(value) + deckList.length + step) % deckList.length]);
  return <div className="lab-picker">
    <b>{side}</b>
    <div>
      <button aria-label={side + (en ? " · Previous deck" : " · Предыдущая колода")} onClick={() => change(-1)}>‹</button>
      <button key={value} className="lab-pack" onClick={() => change(1)} aria-label={side + " · " + deckName(value)}>
        {emblem ? <Sign side={seat === "x" ? 1 : 2} ink={value === "basic" ? "" : value} /> : <Sample card={sample} />}
        {deckName(value)}
      </button>
      <button aria-label={side + (en ? " · Next deck" : " · Следующая колода")} onClick={() => change(1)}>›</button>
    </div>
    {emblem && <p><span>I · {group(value, 1)}</span><span>II · {group(value, 2)}</span></p>}
    {split && <button className="lab-deck-edit secondary-button" aria-label={side + (en ? " · Build deck" : " · Собрать колоду")}
      onClick={edit}>{en ? "Build" : "Сборка"} {index + 1}</button>}
  </div>;
}

function NextHand({ next }: { next: Table }) {
  const { en, name } = useDuelUI();
  const opening = next.secondStart === "empty"
    ? en ? "Start on an empty board." : "Начнёте с пустого поля."
    : en ? "One mark each in the center." : "В центре уже будет по одной фигуре.";
  const title = en ? "Your opening hand" : "Ваша первая рука";
  return <>
    <p>{next.round === 2 ? (en ? "Tier II only. " : "Дальше только II уровень. ") + opening
      : en ? "Both tiers in hand. Two actions in any order." : "В руке оба уровня. Два действия в любом порядке."}</p>
    <div className="lab-upcoming" role="group" aria-label={title}>
      {dealt(next.kits[1]).map((card, i) => <span key={card} data-motion-anchor={"duel-card-" + i}><Sample card={card} />{name(card)}</span>)}
    </div>
    <small>{title} · {next.game.turn === 1 ? en ? "You go first" : "Ходите вы" : en ? "Bot goes first" : "Ходит бот"}</small>
  </>;
}

export function Finish({ table, next, index, success, advance, rematch, swapMode, retry, choose }: {
  table: Table; next?: Table; index?: number; success: boolean; advance: () => void; rematch?: () => void; swapMode: () => void;
  retry: () => void; choose: () => void;
}) {
  const { en, lesson, onMenu, playSfx } = useDuelUI();
  const puzzle = index === undefined ? null : lesson(index);
  const { lastGain, gameWinner, phase, roundWinner, roundWins, singleRound } = table.game;
  const more = phase === "round-over";
  const last = index !== undefined && index + 1 === lessonRange(index).end;
  const winner = more ? roundWinner : gameWinner;
  const title = puzzle
    ? success ? en ? "Well played!" : "Получилось!" : en ? "Try again" : "Ещё попытка"
    : !winner ? en ? "Draw" : "Ничья"
    : winner === 1 ? more ? en ? "Round won!" : "Раунд за вами!" : en ? "Victory!" : "Победа!"
    : more ? en ? "Round lost" : "Раунд за ботом" : en ? "Bot wins" : "Бот победил";
  const intro = puzzle ? null : <ResultAnimation tone={!winner ? "draw" : winner === 1 ? "victory" : "defeat"} winner={winner} />;
  return <Sheet title={title} result intro={intro} onClick={() => playSfx?.("click", .38)}>
    {puzzle && winner && <Figure player={winner} />}
    {!singleRound && (onMenu ? <RoundProgress game={table.game} /> : <strong>Счёт матча {roundWins[1]} — {roundWins[2]}</strong>)}
    {lastGain > 0 && <strong>{puzzle && success && lastGain < puzzle.health
      ? puzzle.health + (en ? " damage this turn" : " урона за ход") : damageText(table, en, true)}</strong>}
    {puzzle ? <p>{success ? puzzle.lesson : puzzle.tip}</p> : !lastGain && <p>{en
      ? "The board is full. Remaining health decides the outcome." : "Поле заполнено. Исход определило оставшееся здоровье."}</p>}
    {puzzle ? <>
      <button className="primary-button" onClick={success ? advance : retry}>
        {success ? last ? en ? "Back to duel" : "К дуэли" : en ? "Next" : "Дальше" : en ? "Retry" : "Повторить"}
      </button>
      {(!success || !last) && <button className="secondary-button" onClick={swapMode}>{en ? "Back to duel" : "К дуэли"}</button>}
      <button className="lab-quiet" onClick={choose}>{en ? "Choose combo" : "Выбрать приём"}</button>
    </> : more ? <>
      {next?.unlock === "split" && <NextHand next={next} />}
      <button className="primary-button" onClick={advance}>{en ? "Round" : "Раунд"} {table.round + 1}</button>
      <button className="lab-quiet" onClick={choose}>{en ? "New duel" : "Новая дуэль"}</button>
    </> : <>
      <button className="primary-button" onClick={rematch}>{en ? "Rematch" : "Реванш"}</button>
      <small>{en ? "Same deals, other player goes first" : "Те же раздачи, первым начинает другой игрок"}</small>
      <button className="secondary-button" onClick={advance}>{en ? "Play again" : "Сыграть ещё"}</button>
      <button className="secondary-button" onClick={choose}>{en ? "New duel" : "Новая дуэль"}</button>
      <button className="lab-quiet" onClick={swapMode}>{en ? "Combos" : "Связки"}</button>
    </>}
    {onMenu && <button className="lab-quiet" onClick={onMenu}>{en ? "Main menu" : "Главное меню"}</button>}
  </Sheet>;
}
