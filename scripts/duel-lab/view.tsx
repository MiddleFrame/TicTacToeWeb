import { useState } from "react";
import { createRoot } from "react-dom/client";
import { duel } from "./battle";
import type { Deck, Table } from "./cards";
import { Lobby, type Options, type Page } from "./dialogs";
import { Play } from "./play";
import { puzzles, replyDemo, startPuzzle } from "./puzzles";
import "../../app/globals.css";
import "../../app/viewport.css";
import "../../app/window-motion.css";
import "./style.css";
import "./ink.css";
import "./mobile.css";

function deal(options: Options, id: number, seed = String(Math.random())) {
  return { options, seed, id, firstTable: duel({ ...options, deal: { seed } }) };
}

const defaults: Options = {
  x: "echo", o: "ice", size: 3, match: true, first: 1, bonus: true, growth: "se", budget: "stages",
  order: "loser", strategy: "defend", chill: "card", find: true, unlock: 2,
};
const reply = location.pathname.endsWith("/reply.html");
const initial = reply ? deal({ ...defaults, ...replyDemo.options }, 0, replyDemo.seed) : deal(defaults, 0);

function App() {
  const [lesson, setLesson] = useState(!reply && location.hash !== "#match" && !location.pathname.endsWith("/match.html"));
  const [index, setIndex] = useState(Math.max(0, puzzles.findIndex((p) => "#" + p.trick === location.hash)));
  const [lessonId, resetLesson] = useState(0);
  const [match, setMatch] = useState(initial);
  const [page, show] = useState<Page | null>(null);
  const [preview, apply] = useState<Deck[]>([]);
  const { options } = match;

  function choose(n: number) {
    setIndex(n);
    resetLesson(lessonId + 1);
    setLesson(true);
    show(null);
  }

  function start(next: Options) {
    setMatch(deal(next, match.id + 1));
    setLesson(false);
    show(null);
  }

  function rematch() {
    const first: 1 | 2 = options.first === 1 ? 2 : 1;
    setMatch(deal({ ...options, first }, match.id + 1, match.seed));
  }

  function advance(table: Table) {
    if (table.game.phase !== "round-over") return start(options);
    const firstTable = duel({ ...options, deal: { seed: match.seed } }, table.game);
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
    <Play key={"trial-" + lessonId} visible={lesson} index={index} previewLooks={preview} paused={!!page} strategy="combo"
      start={() => startPuzzle(index)} open={show} swapMode={swapMode}
      advance={() => index === puzzles.length - 1 ? swapMode() : choose(index + 1)} />
    <Play key={"duel-" + match.id} visible={!lesson} previewLooks={preview} paused={!!page} strategy={options.strategy} seed={match.seed}
      start={() => match.firstTable} open={show} swapMode={swapMode}
      advance={advance} rematch={rematch} />
    {page && <Lobby initial={page} lesson={lesson} options={options} choose={choose} start={start}
      deck={lesson ? puzzles[index].deck : options.x} preview={preview} apply={(next) => { apply(next); show(null); }}
      restart={restart} swapMode={swapMode} close={() => show(null)} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
