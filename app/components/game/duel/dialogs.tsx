import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { showTime } from "./show-time";
import { extraDamage } from "../../../game/duel/battle";
import { RESULT_PRESENTATION_MS, ONLINE_ROUND_PAUSE_MS } from "../../../game/round-transition";
import type { RoundProgressResult } from "../hooks/useRoundProgression";
import { ResultAnimation } from "../GameOverlays";
import { BackIcon, Figure } from "../Primitives";
import { motionWindow } from "../window-motion";
import { presetsFor, type Options, type Seat } from "../../../game/duel/presets";
import { DECKS, dealt, deckList, type Deck, type Table } from "../../../game/duel/cards";
import { useDuelUI, type ResultStage } from "./presentation";
import { duelText } from "./text";
import { Sample, Sign } from "./ink";

export type Page = "pause" | "options" | "lessons" | "rules" | "variants" | "looks";

export function damageText(table: Table, en: boolean, total = false) {
  const { name } = duelText(en, undefined, table.rules ?? 1);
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

export function Sheet({ title, children, back, wide = false, result = false, onClick, intro, covered, stage, brief, panel }: {
  title: string; children: ReactNode; back?: () => void; wide?: boolean; result?: boolean; onClick?: () => void; intro?: ReactNode;
  covered?: boolean; stage?: ResultStage; brief?: boolean; panel?: RefObject<HTMLElement | null>;
}) {
  const { en, active } = useDuelUI();
  useEffect(() => {
    if (!back || covered) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") back?.();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [back, covered]);

  return <div {...motionWindow(result ? "result" : "pause")} className="modal-backdrop lab-cover" inert={covered}
    data-outcome={stage} data-brief={brief || undefined} data-resting={!active || undefined}
    style={intro ? { "--result-duration": (brief ? 720 : RESULT_PRESENTATION_MS) + "ms" } as CSSProperties : undefined}>
    <section ref={panel} className={"pause-modal lab-sheet" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label={title}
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
  const title = local ? (en ? "First hand · " : "Первая рука · ") + first : en ? "Opening hand" : "Первая рука";
  const firstMove = local ? (en ? "First move " : "Ходит ") + first : next.game.turn === viewer
    ? en ? "You start" : "Ходите вы" : session?.peer ? en ? "They start" : "Начнёт соперник" : en ? "Bot starts" : "Начнёт бот";
  return <>
    <p>{firstMove} · {next.round === 2 ? en ? "Tier II" : "Карты II уровня" : en ? "Two actions" : "Два действия"}</p>
    <div className="lab-upcoming" role="group" aria-label={title}>
      {dealt(next.kits[viewer]).map((card, i) => <span key={card} data-motion-anchor={"duel-card-" + i}><Sample viewing={viewer} card={card} />{name(card)}</span>)}
    </div>
  </>;
}

type OutcomeProps = {
  title: string;
  nextTitle: string;
  intro: ReactNode;
  game: Table["game"];
  pending?: boolean;
  onAdvance?: () => void;
  onPresented?: () => void;
  receipt?: (stage: ResultStage) => ReactNode;
  children: ReactNode;
};

export function Outcome({ title, nextTitle, intro, game, pending, onAdvance, onPresented, receipt, children }: OutcomeProps) {
  const { active, playSfx } = useDuelUI();
  const [stage, setStage] = useState<ResultStage>("show");
  const panel = useRef<HTMLElement>(null);
  const elapsed = useRef({ stage, elapsed: 0 });
  const callbacks = useRef({ onAdvance, onPresented });
  useEffect(() => { callbacks.current = { onAdvance, onPresented }; }, [onAdvance, onPresented]);
  const hasReceipt = !!receipt;
  const auto = !!onAdvance;
  const more = game.phase === "round-over";
  const actions = stage === "actions";

  useEffect(() => {
    if (!active || (actions && !auto)) return;
    if (elapsed.current.stage !== stage) elapsed.current = { stage, elapsed: 0 };
    const seen = elapsed.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (actions) {
      let open = true;
      const timer = window.setTimeout(() => {
        if (open) callbacks.current.onAdvance?.();
        open = false;
      }, ONLINE_ROUND_PAUSE_MS);
      return () => {
        open = false;
        window.clearTimeout(timer);
      };
    }
    const ms = pending ? 4000 : stage === "show" ? reduced ? 0 : more ? 1000 : 1160
      : stage === "fly" ? 1210 : reduced ? 1600 : 820;
    const names = stage === "show" ? /^(result-|ink-line|lift-sticker)/ : stage === "fly" ? /^prize-(in|flight)$/ : /^prize-bank$/;
    return showTime(panel.current, seen, ms, names, () => {
      if (pending || stage === "land") {
        callbacks.current.onPresented?.();
        setStage("actions");
      } else setStage(stage === "show" && !reduced && hasReceipt ? "fly" : "land");
    });
  }, [actions, active, auto, more, pending, stage, hasReceipt]);

  const score = !game.singleRound && <div className="outcome-score" aria-label={"X " + game.roundWins[1] + ", O " + game.roundWins[2]}>
    <Figure player={1} small /> {game.roundWins[1]} – {game.roundWins[2]} <Figure player={2} small />
  </div>;
  if (actions) return <Sheet key="actions" title={nextTitle} result stage={stage} onClick={() => playSfx?.("click", .38)}>
    {!more && score}
    {children}
  </Sheet>;
  return <Sheet key="result" panel={panel} title={title} result intro={intro} stage={stage} brief={more}>
    {score}
    {receipt?.(stage)}
  </Sheet>;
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
  const { lastGain, gameWinner, phase, roundWinner } = table.game;
  const more = phase === "round-over";
  const closed = session?.peer?.closed;
  const canAdvance = !progress?.pending && !progress?.failed;
  const last = index !== undefined && index + 1 === exercises.lessonRange(index).end;
  const leaveLesson = onMenu ? en ? "All combos" : "Все связки" : en ? "Back" : "Назад";
  const winner = more ? roundWinner : gameWinner;
  if (puzzle) return <Sheet title={success ? en ? "Well played!" : "Получилось!" : en ? "Try again" : "Ещё попытка"}
    result onClick={() => playSfx?.("click", .38)}>
    {winner && <Figure player={winner} className="lab-solved" />}
    {lastGain > 0 && <strong>{success && lastGain < puzzle.health
      ? puzzle.health + (en ? " damage this turn" : " урона за ход") : damageText(table, en, true)}</strong>}
    <p>{success ? puzzle.lesson : puzzle.tip}</p>
    <button className="primary-button" onClick={success ? advance : retry}>
      {success ? last ? leaveLesson : en ? "Next" : "Дальше" : en ? "Retry" : "Повторить"}
    </button>
    {(!success || !last) && <button className="secondary-button" onClick={swapMode}>{leaveLesson}</button>}
    {!onMenu && <button className="lab-quiet" onClick={choose}>{en ? "Choose combo" : "Выбрать приём"}</button>}
    {onMenu && <button className="lab-quiet" onClick={onMenu}>{en ? "Main menu" : "Главное меню"}</button>}
  </Sheet>;
  const title = !winner ? en ? "Draw" : "Ничья"
    : local ? (winner === 1 ? "X" : "O") + (more ? en ? " wins the round" : " берёт раунд" : en ? " wins!" : " побеждает!")
    : winner === viewer ? more ? en ? "Round won!" : "Раунд за вами!" : en ? "Victory!" : "Победа!"
    : online ? more ? en ? "Round lost" : "Раунд за соперником" : en ? "Defeat" : "Поражение"
    : more ? en ? "Round lost" : "Раунд за ботом" : en ? "Bot wins" : "Бот победил";
  const heading = more && closed ? closedTitle(closed, en) : more ? (en ? "Round " : "Раунд ") + (table.round + 1) : title;
  const experience = (stage: ResultStage) => progress && session?.experience(progress, roundWinner === null, online && more, !more, stage);
  return <Outcome title={title} nextTitle={heading} game={table.game}
    intro={<ResultAnimation tone={!winner ? "draw" : local || winner === viewer ? "victory" : "defeat"} winner={winner} />}
    pending={progress?.pending} onAdvance={online && more && !closed && canAdvance ? advance : undefined}
    receipt={session && !progress?.failed && !progress?.unverified ? experience : undefined}>
    {more && !closed && next?.unlock === "split" && <NextHand next={next} />}
    {more && !closed ? <>
      {progress?.failed ? <button className="secondary-button" onClick={advance}>{en ? "Continue without XP" : "Продолжить без опыта"}</button>
        : online ? canAdvance && <small>{en ? "Starts automatically" : "Начнётся автоматически"}</small>
        : <button className="primary-button" disabled={!canAdvance} onClick={advance}>{en ? "Start round" : "Начать раунд"}</button>}
      {!session && <button className="lab-quiet" onClick={choose}>{en ? "New match" : "Новый матч"}</button>}
    </> : !more && !online && <>
      <button className="primary-button" onClick={rematch}>{en ? "Rematch" : "Реванш"}</button>
      <button className="secondary-button" onClick={advance}>{en ? "Play again" : "Сыграть ещё"}</button>
      {!session && <>
        <button className="secondary-button" onClick={choose}>{en ? "New match" : "Новый матч"}</button>
        <button className="lab-quiet" onClick={swapMode}>{en ? "Combos" : "Связки"}</button>
      </>}
    </>}
    {experience("actions")}
    {onMenu && <button className="lab-quiet" onClick={onMenu}>{en ? "Main menu" : "Главное меню"}</button>}
  </Outcome>;
}
