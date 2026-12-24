import "../../app/globals.css";
import "../../app/viewport.css";
import "../../app/window-motion.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { defaults, Duel, splitDefaults } from "../../app/components/game/duel/Duel";
import { firstCombo, lessonRange, puzzles, replyDemo } from "../../app/game/duel/puzzles";
import { Lobby } from "./dialogs";

const entry = document.body.dataset.entry;
const reply = entry === "reply";
const editor = entry === "deck";
const combos = entry === "combos";
const split = editor || combos || entry === "rounds";
const options = reply ? { ...defaults, ...replyDemo.options } : split ? splitDefaults : defaults;
const first = split ? firstCombo : 0;
const part = lessonRange(first);
const exercise = combos || (!reply && !split && location.hash !== "#match" && entry !== "match");
const lesson = exercise ? Math.max(first, puzzles.findIndex((p, i) => i >= first && i < part.end && "#" + p.trick === location.hash)) : undefined;

function Preview() {
  const [draft, change] = useState(options);
  return <div className="game-viewport">
    <Duel Lobby={Lobby} options={draft} onChange={change} seed={reply ? replyDemo.seed : undefined} configure={editor} initialLesson={lesson} />
  </div>;
}

createRoot(document.getElementById("root")!).render(<Preview />);
