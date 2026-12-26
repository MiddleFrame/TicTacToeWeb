import { useState } from "react";
import { firstCombo, puzzles } from "../../../game/duel/puzzles";
import { Duel, splitDefaults, type LobbyProps } from "./Duel";
import { Sheet } from "./dialogs";
import { Sample } from "./ink";
import { useDuelUI } from "./presentation";

function Rules({ back, practice }: { back: () => void; practice?: () => void }) {
  const { en } = useDuelUI();
  return <Sheet title={en ? "How to play" : "Как играть"} back={back} wide>
    {practice && <button className="primary-button" onClick={practice}>{en ? "Practice combos" : "Попробовать связки"}</button>}
    <div className="lab-manual">
      <p>{en ? "Line up at least three marks to damage your opponent. Three deal 3 damage, four deal 5, five deal 7. Win two rounds to win the match."
        : "Соберите линию из трёх или больше фигур. Три фигуры наносят 3 урона, четыре — 5, пять — 7. Для победы нужны два раунда."}</p>
      <p>{en ? "Tap an empty cell to place a mark or choose a card and its target. Drag to play, hold to read the effect. A normal placement costs one action and works once per turn."
        : "Нажмите свободную клетку или выберите карту и укажите цель. Карту можно перетащить на поле. Удерживайте её, чтобы прочитать эффект. Постановка без карты тратит одно действие и доступна раз за ход."}</p>
      <p>{en ? "Discard your hand after each turn. The next three cards come from your deck. No duplicates within a hand."
        : "В конце хода рука сбрасывается целиком. Следующие три карты приходят из вашей колоды. В одной тройке дублей нет."}</p>
      <p>{en ? "Choose five cards per tier. Round 1 uses tier I, round 2 uses tier II and starts with two marks in the center. One action per turn in both."
        : "В колоде по пять карт каждого уровня. В первом раунде приходит I уровень, во втором — II. Оба дают по одному действию за ход. Второй начинается с двух фигур в центре."}</p>
      <p>{en ? "Round 3 mixes both tiers. Take two actions in any order or end your turn after one. A full board gains one row and one column. The loser starts the next round."
        : "В третьем раунде в руке оба уровня. Можно сделать два действия в любом порядке или завершить ход после первого. Заполненное поле вырастает на строку и столбец. Проигравший начинает следующий раунд."}</p>
      <p>{en ? "Each card in your ten-card deck earns its collection 3 XP for a round win or 1 for a loss. In a local game the profile plays X. Practice does not grant XP."
        : "Каждая из десяти карт даёт своей коллекции 3 опыта за выигранный раунд или 1 за проигранный. В игре с другом на одном устройстве профиль играет за X. За тренировку опыт не начисляется."}</p>
    </div>
    <button className="secondary-button" onClick={back}>{en ? "Back" : "Назад"}</button>
  </Sheet>;
}

function Combos({ choose, back }: { choose: (index: number) => void; back: () => void }) {
  const { en, deckName, lesson } = useDuelUI();
  return <Sheet title={en ? "Combos" : "Связки"} wide back={back}>
    <p>{en ? "Two actions. Win the round." : "Выиграйте раунд за два действия."}</p>
    <div className="lab-lessons">{puzzles.slice(firstCombo).map(({ deck, trick }, i) => <button key={trick}
      className="lab-pack" onClick={() => choose(firstCombo + i)}>
      <Sample card={trick} /><strong>{deckName(deck)}</strong><small>{lesson(firstCombo + i).goal}</small>
    </button>)}</div>
  </Sheet>;
}

export function MatchMenu(props: LobbyProps) {
  const { en, onMenu, playSfx, session } = useDuelUI();
  const { training } = props;
  const status = (enabled: boolean) => enabled ? en ? "on" : "вкл." : en ? "off" : "выкл.";
  const [page, show] = useState(props.initial);
  const back = () => props.initial === "pause" ? show("pause") : props.close();
  if (page === "rules") return <Rules back={back} />;
  if (page === "lessons") return <Combos choose={props.choose} back={back} />;
  return <Sheet title={en ? "Paused" : "Пауза"} back={props.close} onClick={() => playSfx?.("click", .38)}>
    <button className="primary-button" onClick={props.close}>{en ? "Continue" : "Продолжить"}</button>
    {session?.tips && <button className="secondary-button" aria-pressed={session.tips.enabled} onClick={session.tips.toggle}>
      {en ? "Board hints" : "Подсказки на поле"} · {status(session.tips.enabled)}
    </button>}
    {training && <button className="secondary-button" aria-pressed={training.enabled} onClick={training.toggle}>
      {en ? "Practice bot" : "Учебный бот"} · {status(training.enabled)}
    </button>}
    {training && <small>{en ? "The practice bot plans one action at a time. You earn the same XP."
      : "Учебный бот планирует по одному действию. Опыт за игру тот же."}</small>}
    {props.lesson && <>
      <button className="secondary-button" onClick={props.restart}>{en ? "Retry" : "Начать заново"}</button>
      <button className="secondary-button" onClick={props.swapMode}>{en ? "Combos" : "Связки"}</button>
    </>}
    <button className="secondary-button" onClick={() => show("rules")}>{en ? "How to play" : "Как играть"}</button>
    <button className="lab-quiet" onClick={onMenu}>{en ? "Main menu" : "Главное меню"}</button>
  </Sheet>;
}

export function Guide({ back }: { back: () => void }) {
  const [page, show] = useState<"guide" | "combos" | number>("guide");
  if (page === "guide") return <Rules back={back} practice={() => show("combos")} />;
  if (page === "combos") return <Combos choose={show} back={() => show("guide")} />;
  return <Duel Lobby={MatchMenu} options={splitDefaults} initialLesson={page} onBack={() => show("combos")} />;
}
