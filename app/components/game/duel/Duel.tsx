import { useState, type ComponentType } from "react";
import { duel } from "../../../game/duel/battle";
import type { Deck, Table } from "../../../game/duel/cards";
import { matchSetup, type Options } from "../../../game/duel/presets";
import { exercises as standard } from "../../../game/duel/puzzles";
import type { Page } from "./dialogs";
import { Play } from "./play";
import { useDuelUI } from "./presentation";
import "./style.css";
import "./ink.css";
import "./mobile.css";
import "./deck-editor.css";

export type LobbyProps = {
  home: boolean;
  training?: { enabled: boolean; toggle: () => void };
  saveDraft: (options: Options) => void;
  deck: Deck;
  preview: Deck[];
  apply: (next: Deck[]) => void;
  initial: Page;
  lesson: boolean;
  index: number;
  options: Options;
  start: (next: Options) => void;
  choose: (index: number) => void;
  swapMode: () => void;
  restart: () => void;
  close: () => void;
};

function deal(options: Options, id: number, seed: string = crypto.randomUUID()) {
  return { options, seed, id, firstTable: duel({ ...matchSetup(options), deal: { seed } }) };
}

export const defaults: Options = {
  x: "echo", o: "ice", size: 3, match: true, first: 1, bonus: true, growth: "se", budget: "stages",
  order: "loser", strategy: "defend", chill: "card", find: true, unlock: 2,
};

export const splitDefaults: Options = { ...defaults, x: "stone", o: "echo", unlock: "split" };

type DuelProps = {
  Lobby: ComponentType<LobbyProps>;
  options: Options;
  seed?: string;
  configure?: boolean;
  onBack?: () => void;
  onChange?: (options: Options) => void;
  initialLesson?: number;
};

export function Duel({ Lobby, options, seed, configure, onBack, onChange = () => undefined, initialLesson }: DuelProps) {
  const { session, exercises = standard } = useDuelUI();
  const { firstCombo, lessonRange, puzzles, startPuzzle } = exercises;
  const [lesson, setLesson] = useState(initialLesson !== undefined);
  const [index, setIndex] = useState(initialLesson ?? (options.unlock === "split" ? firstCombo : 0));
  const [lessonId, resetLesson] = useState(0);
  const [match, setMatch] = useState(() => onBack && (configure || initialLesson !== undefined) ? null : deal(options, 0, seed));
  const [page, show] = useState<Page | null>(configure ? "options" : null);
  const [preview, apply] = useState<Deck[]>([]);
  const [simple, train] = useState(false);
  const training = session?.mode === "bot" ? { enabled: simple, toggle: () => train(value => !value) } : undefined;
  const current = match?.options ?? options;

  function choose(n: number) {
    setIndex(n);
    resetLesson(lessonId + 1);
    setLesson(true);
    show(null);
  }

  function start(next: Options) {
    if (next.unlock !== current.unlock) setIndex(next.unlock === "split" ? firstCombo : 0);
    onChange(next);
    setMatch(deal(next, (match?.id ?? 0) + 1));
    setLesson(false);
    show(null);
  }

  function rematch() {
    if (!match) return;
    const first = current.first === 1 ? 2 : 1;
    if (session) return start({ ...options, first });
    setMatch(deal({ ...current, first }, match.id + 1, match.seed));
  }

  function advance(firstTable?: Table) {
    if (!firstTable || !match) return start(options);
    setMatch({ ...match, firstTable, id: match.id + 1 });
  }

  function restart() {
    if (lesson) resetLesson(lessonId + 1);
    else if (match) setMatch({ ...match, id: match.id + 1 });
    show(null);
  }

  function swapMode() {
    if (lesson && !match && onBack) return onBack();
    setLesson(!lesson);
    show(lesson && !match ? "options" : null);
  }

  const home = !match && !lesson;
  return <>
    {lesson && <Play key={"trial-" + index + "-" + lessonId} visible index={index} previewLooks={preview} paused={!!page} strategy="combo"
      start={() => startPuzzle(index)} open={show} swapMode={swapMode}
      advance={() => index + 1 === lessonRange(index).end ? swapMode() : choose(index + 1)} />}
    {match && <Play key={"duel-" + match.id} visible={!lesson} previewLooks={preview} paused={!!page}
      strategy={training?.enabled ? "direct" : current.strategy} seed={match.seed}
      start={() => match.firstTable} open={show} swapMode={swapMode}
      prepare={(table) => duel({ ...matchSetup(current), deal: { seed: match.seed } }, table.game)} advance={advance} rematch={rematch} />}
    {page && <Lobby initial={page} training={training} saveDraft={onChange} home={home} lesson={lesson} index={index} options={options} choose={choose} start={start}
      deck={lesson ? puzzles[index].deck : current.x} preview={preview} apply={(next) => { apply(next); show(null); }}
      restart={restart} swapMode={swapMode} close={() => home ? onBack?.() : show(null)} />}
  </>;
}
