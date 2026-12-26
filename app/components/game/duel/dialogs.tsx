import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { extraDamage } from "../../../game/duel/battle";
import { RESULT_PRESENTATION_MS, ONLINE_ROUND_ADVANCE_MS } from "../../../game/round-transition";
import type { Player } from "../../../game/engine";
import type { RoundProgressResult } from "../hooks/useRoundProgression";
import { ResultAnimation, RoundProgress } from "../GameOverlays";
import { BackIcon, Figure } from "../Primitives";
import { motionWindow } from "../window-motion";
import { presetsFor, type Options, type Seat } from "../../../game/duel/presets";
import { DECKS, dealt, deckList, type Deck, type Table } from "../../../game/duel/cards";
import { useDuelUI } from "./presentation";
import { duelText } from "./text";
import { Sample, Sign } from "./ink";

export type Page = "pause" | "options" | "lessons" | "rules" | "variants" | "looks";

export function damageText(table: Table, en: boolean, total = false) {
  const { name } = duelText(en);
  const card = table.bonusSource;
  const gain = table.game.lastGain;
  const extra = table.bonus ? extraDamage(table.lastCells.length) : 0;
  const cells = gain - extra - Number(card !== null);
  const survived = cells < table.lastCells.length ? en ? " · Anchor held" : " · Опора уцелела" : "";
  if (total) {
    const parts = [cells, extra, Number(card !== null)].filter(Boolean);
    return gain + (en ? " damage" : " урона") + (parts.length > 1 ? " (" + parts.join(" + ") + ")" : "") + survived;
  }
  if (en) return cells + (extra ? " + " + extra + " for the group" : " damage") + (card ? " + 1 for " + name(card) : "") + survived;
  return cells + (extra ? " + " + extra + " за сбор" : " урона") + (card ? " + 1 за «" + name(card) + "»" : "") + survived;
}

export function Sheet({ title, children, back, wide = false, result = false, onClick, intro, covered }: {
  title: string; children: ReactNode; back?: () => void; wide?: boolean; result?: boolean; onClick?: () => void; intro?: ReactNode;
  covered?: boolean;
}) {
  const { en } = useDuelUI();
  useEffect(() => {
    if (!back || covered) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") back?.();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [back, covered]);

  return <div {...motionWindow(result ? "result" : "pause")} className="modal-backdrop lab-cover" inert={covered}
    style={intro ? { "--result-duration": RESULT_PRESENTATION_MS + "ms" } as CSSProperties : undefined}>
    <section className={"pause-modal lab-sheet" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label={title}
      onClickCapture={event => { if (event.currentTarget.contains(event.target as Node)) onClick?.(); }}>
      {intro}
      <h2>{back && <button className="lab-back" onClick={back} aria-label={en ? "Back" : "Назад"}><BackIcon /></button>}{title}</h2>
      {children}
    </section>
  </div>;
}

export function DeckChoice({ seat, options, select, edit, emblem, label }: {
  seat: Seat; emblem?: boolean; options: Options; label?: string; select: (deck: Deck) => void; edit: () => void;
}) {
  const { en, deckName, group } = useDuelUI();
  const side = label ?? (seat === "x" ? en ? "You" : "Вы" : en ? "Bot" : "Бот");
  const value = options[seat];
  const split = options.unlock === "split";
  const { choices, index } = presetsFor(options, seat);
  const sample = split ? choices[index][0][0] : DECKS[value].cards[0];
  const [flip, turn] = useState<{ from: Deck; to: Deck; step: number } | null>(null);
  const previous = flip?.to === value && flip.from;
  const sign = (deck: Deck) => <Sign side={seat === "x" ? 1 : 2} ink={deck === "basic" ? "" : deck} />;
  const tiers = (deck: Deck) => <><span>I · {group(deck, 1)}</span><span>II · {group(deck, 2)}</span></>;
  function change(step: number) {
    const to = deckList[(deckList.indexOf(value) + deckList.length + step) % deckList.length];
    if (emblem) turn(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? null : { from: value, to, step });
    select(to);
  }
  return <div className="lab-picker" data-flip={previous ? flip.step : undefined}>
    <b>{side}</b>
    <div>
      <button aria-label={side + (en ? " · Previous deck" : " · Предыдущая колода")} onClick={() => change(-1)}>‹</button>
      {previous && <span key={"out-" + previous} className="lab-pack deck-last" aria-hidden="true">
        {sign(previous)}{deckName(previous)}
      </span>}
      <button key={value} className="lab-pack" onClick={emblem && split ? edit : () => change(1)}
        onAnimationEnd={event => {
          if (event.animationName === "take-deck") turn(current => current === flip ? null : current);
        }}
        aria-label={side + " · " + deckName(value)}>
        {emblem ? sign(value) : <Sample card={sample} />}
        {deckName(value)}
      </button>
      <button aria-label={side + (en ? " · Next deck" : " · Следующая колода")} onClick={() => change(1)}>›</button>
    </div>
    {emblem && <p key={value}>
      {previous && <span className="old-tiers" aria-hidden="true">{tiers(previous)}</span>}
      {tiers(value)}
    </p>}
    {split && <button className="lab-deck-edit secondary-button" aria-label={side + (en ? " · Build deck" : " · Собрать колоду")}
      onClick={edit}>{en ? "Build" : "Сборка"} {index + 1}</button>}
  </div>;
}

function closedTitle(reason: "opponent-left" | "error", en: boolean) {
  return reason === "opponent-left" ? en ? "Opponent left" : "Соперник вышел" : en ? "Connection lost" : "Связь прервалась";
}

export function ConnectionNotice({ reason }: { reason: "opponent-left" | "error" }) {
  const { en, onMenu } = useDuelUI();
  return <Sheet title={closedTitle(reason, en)}>
    <p>{en ? "Unfinished rounds award no XP." : "За незавершённый раунд опыт не начисляется."}</p>
    <button className="primary-button" onClick={onMenu}>{en ? "Main menu" : "Главное меню"}</button>
  </Sheet>;
}

function NextHand({ next }: { next: Table }) {
  const { en, name, session } = useDuelUI();
  const local = session?.mode === "local";
  const viewer = local ? next.game.turn : session?.viewer ?? 1;
  const first = next.game.turn === 1 ? "X" : "O";
  const opening = next.secondStart === "empty"
    ? en ? "Start on an empty board." : "Начнёте с пустого поля."
    : en ? "One mark each in the center." : "В центре уже будет по одной фигуре.";
  const title = local ? (en ? "First hand · " : "Первая рука · ") + first : en ? "Your opening hand" : "Ваша первая рука";
  return <>
    <p>{next.round === 2 ? (en ? "Tier II only. " : "Дальше только II уровень. ") + opening
      : en ? "Both tiers in hand. Two actions in any order." : "В руке оба уровня. Два действия в любом порядке."}</p>
    <div className="lab-upcoming" role="group" aria-label={title}>
      {dealt(next.kits[viewer]).map((card, i) => <span key={card} data-motion-anchor={"duel-card-" + i}><Sample viewing={viewer} card={card} />{name(card)}</span>)}
    </div>
    <small>{title}{!local && " · "}{!local && (next.game.turn === viewer ? en ? "You go first" : "Ходите вы" : session?.peer ? en ? "They go first" : "Начнёт соперник" : en ? "Bot goes first" : "Ходит бот")}</small>
  </>;
}

export function RoundMark({ winner }: { winner: Player | null }) {
  return <div className="lab-round-mark" aria-hidden="true">
    {winner !== 2 && <Figure player={1} />}
    {winner !== 1 && <Figure player={2} />}
  </div>;
}

export function Finish({ table, progress, next, index, success, advance, rematch, swapMode, retry, choose }: {
  progress?: RoundProgressResult; table: Table; next?: Table; index?: number; success: boolean; advance: () => void; rematch?: () => void; swapMode: () => void;
  retry: () => void; choose: () => void;
}) {
  const { en, lesson, onMenu, playSfx, session, exercises } = useDuelUI();
  const viewer = session?.viewer ?? 1;
  const local = session?.mode === "local";
  const online = session?.mode === "online";
  const puzzle = index === undefined ? null : lesson(index);
  const { lastGain, gameWinner, phase, roundWinner, roundWins, singleRound } = table.game;
  const more = phase === "round-over";
  const closed = session?.peer?.closed;
  const canAdvance = !progress?.pending && !progress?.failed;
  const proceed = useRef(advance);
  useEffect(() => { proceed.current = advance; }, [advance]);
  useEffect(() => {
    if (!online || !more || closed || !canAdvance) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) proceed.current();
      active = false;
    }, ONLINE_ROUND_ADVANCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [online, more, closed, canAdvance]);
  const last = index !== undefined && index + 1 === exercises.lessonRange(index).end;
  const leaveLesson = onMenu ? en ? "All combos" : "Все связки" : en ? "Back" : "Назад";
  const winner = more ? roundWinner : gameWinner;
  const title = puzzle
    ? success ? en ? "Well played!" : "Получилось!" : en ? "Try again" : "Ещё попытка"
    : !winner ? en ? "Draw" : "Ничья"
    : local ? (winner === 1 ? "X" : "O") + (more ? en ? " wins the round" : " берёт раунд" : en ? " wins!" : " побеждает!")
    : winner === viewer ? more ? en ? "Round won!" : "Раунд за вами!" : en ? "Victory!" : "Победа!"
    : online ? more ? en ? "Round lost" : "Раунд за соперником" : en ? "Defeat" : "Поражение"
    : more ? en ? "Round lost" : "Раунд за ботом" : en ? "Bot wins" : "Бот победил";
  const intro = puzzle ? null : more ? <RoundMark winner={winner} />
    : <ResultAnimation tone={!winner ? "draw" : local || winner === viewer ? "victory" : "defeat"} winner={winner} />;
  return <Sheet title={title} result intro={intro} onClick={() => playSfx?.("click", .38)}>
    {puzzle && winner && <Figure player={winner} className="lab-solved" />}
    {!singleRound && (onMenu ? <RoundProgress game={table.game} /> : <strong>Счёт матча {roundWins[1]} — {roundWins[2]}</strong>)}
    {progress && session?.experience(progress, roundWinner === null, online && more, !more)}
    {lastGain > 0 && <strong>{puzzle && success && lastGain < puzzle.health
      ? puzzle.health + (en ? " damage this turn" : " урона за ход") : damageText(table, en, true)}</strong>}
    {puzzle ? <p>{success ? puzzle.lesson : puzzle.tip}</p> : !lastGain && <p>{en
      ? "The board is full. Remaining health decides the outcome." : "Поле заполнено. Исход определило оставшееся здоровье."}</p>}
    {puzzle ? <>
      <button className="primary-button" onClick={success ? advance : retry}>
        {success ? last ? leaveLesson : en ? "Next" : "Дальше" : en ? "Retry" : "Повторить"}
      </button>
      {(!success || !last) && <button className="secondary-button" onClick={swapMode}>{leaveLesson}</button>}
      {!onMenu && <button className="lab-quiet" onClick={choose}>{en ? "Choose combo" : "Выбрать приём"}</button>}
    </> : more && closed ? <p>{closedTitle(closed, en)}</p> : more ? <>
      {next?.unlock === "split" && <NextHand next={next} />}
      {progress?.failed ? <button className="secondary-button" onClick={advance}>{en ? "Continue without XP" : "Продолжить без опыта"}</button>
        : online ? canAdvance && <small>{en ? "Next round starts automatically" : "Следующий раунд начнётся автоматически"}</small>
        : <button className="primary-button" disabled={!canAdvance} onClick={advance}>{en ? "Round" : "Раунд"} {table.round + 1}</button>}
      {!session && <button className="lab-quiet" onClick={choose}>{en ? "New match" : "Новый матч"}</button>}
    </> : !online && <>
      <button className="primary-button" onClick={rematch}>{en ? "Rematch" : "Реванш"}</button>
      <small>{session ? en ? "New deal, other player goes first" : "Новая раздача, первым ходит другой игрок"
        : en ? "Same deals, other player goes first" : "Те же раздачи, первым ходит другой игрок"}</small>
      <button className="secondary-button" onClick={advance}>{en ? "Play again" : "Сыграть ещё"}</button>
      {!session && <>
        <button className="secondary-button" onClick={choose}>{en ? "New match" : "Новый матч"}</button>
        <button className="lab-quiet" onClick={swapMode}>{en ? "Combos" : "Связки"}</button>
      </>}
    </>}
    {onMenu && <button className="lab-quiet" onClick={onMenu}>{en ? "Main menu" : "Главное меню"}</button>}
  </Sheet>;
}
