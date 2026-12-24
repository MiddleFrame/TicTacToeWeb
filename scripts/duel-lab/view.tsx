import { useState } from "react";
import { createRoot } from "react-dom/client";
import { duel } from "./battle";
import type { Deck, Table } from "./cards";
import { Lobby, type Page } from "./dialogs";
import { matchSetup, type Options } from "./presets";
import { Play } from "./play";
import { firstCombo, lessonRange, puzzles, replyDemo, startPuzzle } from "./puzzles";
import "../../app/globals.css";
import "../../app/viewport.css";
import "../../app/window-motion.css";
import "./style.css";
import "./ink.css";
import "./mobile.css";
import "./deck-editor.css";

function deal(options: Options, id: number, seed = String(Math.random())) {
  return { options, seed, id, firstTable: duel({ ...matchSetup(options), deal: { seed } }) };
}

const defaults: Options = {
  x: "echo", o: "ice", size: 3, match: true, first: 1, bonus: true, growth: "se", budget: "stages",
  order: "loser", strategy: "defend", chill: "card", find: true, unlock: 2,
};
const reply = location.pathname.endsWith("/reply.html");
const editor = location.pathname.endsWith("/deck.html");
const combos = location.pathname.endsWith("/combos.html");
const split = editor || combos || location.pathname.endsWith("/rounds.html");
const splitDefaults: Options = { ...defaults, x: "stone", o: "echo", unlock: "split" };
const initial = reply ? deal({ ...defaults, ...replyDemo.options }, 0, replyDemo.seed)
  : deal(split ? splitDefaults : defaults, 0);
const first = split ? firstCombo : 0;
const part = lessonRange(first);

function App() {
  const [lesson, setLesson] = useState(combos || (!reply && !split && location.hash !== "#match" && !location.pathname.endsWith("/match.html")));
  const [index, setIndex] = useState(Math.max(first, puzzles.findIndex((p, i) => i >= first && i < part.end && "#" + p.trick === location.hash)));
  const [lessonId, resetLesson] = useState(0);
  const [match, setMatch] = useState(initial);
  const [page, show] = useState<Page | null>(editor ? "options" : null);
  const [preview, apply] = useState<Deck[]>([]);
  const { options } = match;

  function choose(n: number) {
    setIndex(n);
    resetLesson(lessonId + 1);
    setLesson(true);
    show(null);
  }

  function start(next: Options) {
    if (next.unlock !== options.unlock) setIndex(next.unlock === "split" ? firstCombo : 0);
    setMatch(deal(next, match.id + 1));
    setLesson(false);
    show(null);
  }

  function rematch() {
    const first: 1 | 2 = options.first === 1 ? 2 : 1;
    setMatch(deal({ ...options, first }, match.id + 1, match.seed));
  }

  function prepare(table: Table) {
    return duel({ ...matchSetup(options), deal: { seed: match.seed } }, table.game);
  }

  function advance(firstTable?: Table) {
    if (!firstTable) return start(options);
    setMatch({ ...match, firstTable, id: match.id + 1 });
  }

  function restart() {
    if (lesson) resetLesson(lessonId + 1);
    else setMatch({ ...match, id: match.id + 1 });
    show(null);
  }

  function swapMode() {
    setLesson(!lesson);
    show(null);
  }

  return <div className="game-viewport">
    <Play key={"trial-" + index + "-" + lessonId} visible={lesson} index={index} previewLooks={preview} paused={!!page} strategy="combo"
      start={() => startPuzzle(index)} open={show} swapMode={swapMode}
      advance={() => index + 1 === lessonRange(index).end ? swapMode() : choose(index + 1)} />
    <Play key={"duel-" + match.id} visible={!lesson} previewLooks={preview} paused={!!page} strategy={options.strategy} seed={match.seed}
      start={() => match.firstTable} open={show} swapMode={swapMode}
      prepare={prepare} advance={advance} rematch={rematch} />
    {page && <Lobby initial={page} lesson={lesson} index={index} options={options} choose={choose} start={start}
      deck={lesson ? puzzles[index].deck : options.x} preview={preview} apply={(next) => { apply(next); show(null); }}
      restart={restart} swapMode={swapMode} close={() => show(null)} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
