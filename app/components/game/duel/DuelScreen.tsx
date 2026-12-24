import { useState } from "react";
import { useLocalization } from "../../../game/localization";
import { firstCombo, puzzles } from "../../../game/duel/puzzles";
import { presetsFor, withPresets, type Options, type Seat } from "../../../game/duel/presets";
import type { PlaySound } from "../hooks/useGameAudio";
import { BackIcon } from "../Primitives";
import { motionWindow } from "../window-motion";
import { Duel, splitDefaults, type LobbyProps } from "./Duel";
import { DeckEditor } from "./deck-editor";
import { DeckChoice, Sheet, type Page } from "./dialogs";
import { Sample } from "./ink";
import { DuelPresentation, useDuelUI } from "./presentation";
import "./screen.css";

type Props = {
  options?: Options;
  active: boolean;
  onChange: (options: Options) => void;
  onBack: () => void;
  playSfx: PlaySound;
};

export function DuelScreen({ options, active, onChange, onBack, playSfx }: Props) {
  const { language } = useLocalization();
  return <DuelPresentation.Provider value={{ en: language === "en", active, playSfx, onMenu: onBack }}>
    <Duel options={options ?? splitDefaults} onChange={onChange} configure onBack={onBack} Lobby={DuelLobby} />
  </DuelPresentation.Provider>;
}

function Guide({ back }: { back: () => void }) {
  const { en } = useDuelUI();
  return <Sheet title={en ? "How to play" : "Как играть"} back={back} wide>
    <div className="lab-manual">
      <p>{en ? "You play X. Make a line of three or more marks to damage your opponent. A line of three deals 3 damage, four deals 5 and five deals 7. Win two rounds to win the duel."
        : "Вы играете за X. Соберите линию из трёх или больше фигур, чтобы ударить соперника. Три фигуры наносят 3 урона, четыре — 5, пять — 7. Для победы нужны два раунда."}</p>
      <p>{en ? "Tap an empty cell to place X, or tap a card and choose a target. You can also drag a card onto the board. Hold it to read the effect. Tap again to cancel."
        : "Нажмите свободную клетку, чтобы поставить X, или выберите карту и укажите цель. Карту можно перетащить на поле. Удерживайте карту для описания. Повторное нажатие снимает выбор."}</p>
      <p>{en ? "Your entire hand is discarded between turns. Each new hand has three different cards from your deck. Some can come up again. Placing X directly takes one action and works once per turn."
        : "В конце хода вся рука сбрасывается. В новой тройке нет дублей, но знакомая карта может выпасть снова. Обычная постановка X тратит одно действие и доступна раз за ход."}</p>
      <p>{en ? "Pick five cards per tier. Round 1 uses tier I. Round 2 uses tier II and starts with two marks in the center. In both rounds you have one action per turn."
        : "Выберите по пять карт каждого уровня. В первом раунде приходят карты I уровня, во втором — II. Оба раунда дают по одному действию за ход. Второй начинается с двух фигур в центре."}</p>
      <p>{en ? "Round 3 mixes the two tiers. Take up to two actions in any order. When there are no actions left, the turn ends automatically."
        : "В третьем раунде в руке оба уровня. Можно сделать два действия в любом порядке или завершить ход после первого. Когда действий не осталось, ход переходит сам."}</p>
      <p>{en ? "A full board gains one row and one column. The loser of the round goes first next. Builds stay available while you remain in Plus."
        : "Когда поле заполняется, добавляются строка и столбец. Проигравший начинает следующий раунд. Сборки остаются с вами, пока открыт мир Plus."}</p>
    </div>
    <button className="primary-button" onClick={back}>{en ? "Got it" : "Понятно"}</button>
  </Sheet>;
}

function DuelLobby(props: LobbyProps) {
  const { en, onMenu, deckName, lesson, playSfx } = useDuelUI();
  const [pages, setPages] = useState<Page[]>([props.initial]);
  const page = pages[pages.length - 1];
  const show = (next: Page) => setPages([...pages, next]);
  const { options: draft, saveDraft: update } = props;
  const [editing, edit] = useState<Seat | null>(null);
  const setup = pages.includes("options");
  const back = () => {
    if (editing) edit(null);
    else if (pages.length > 1) setPages(pages.slice(0, -1));
    else props.close();
  };
  function overlay() {
    if (editing) return <Sheet key={editing} title={deckName(draft[editing])} wide back={back}>
      <DeckEditor deck={draft[editing]} chill={draft.chill} initial={presetsFor(draft, editing)}
        save={(next) => { update(withPresets(draft, editing, next)); edit(null); }} />
    </Sheet>;
    if (page === "rules") return <Guide back={back} />;
    if (page === "lessons") return <Sheet key={page} title={en ? "Combos" : "Связки"} wide back={back}>
      <p>{en ? "Two actions. Find a combo that wins the round." : "Два действия. Найдите связку, которая выиграет раунд."}</p>
      <div className="lab-lessons">{puzzles.slice(firstCombo).map(({ deck, trick }, i) => <button key={trick}
        className="lab-pack" onClick={() => props.choose(firstCombo + i)}>
        <Sample card={trick} /><strong>{deckName(deck)}</strong><small>{lesson(firstCombo + i).goal}</small>
      </button>)}</div>
      {props.lesson && <button className="secondary-button" onClick={props.swapMode}>{en ? "Back to duel" : "К дуэли"}</button>}
    </Sheet>;
    if (page === "pause") return <Sheet key={page} title={en ? "Paused" : "Пауза"} back={props.close}>
      <button className="primary-button" onClick={props.close}>{en ? "Continue" : "Продолжить"}</button>
      <button className="secondary-button" onClick={props.restart}>{en ? "Restart round" : "Раунд заново"}</button>
      {props.lesson ? <button className="secondary-button" onClick={props.swapMode}>{en ? "Back to duel" : "К дуэли"}</button>
        : <button className="secondary-button" onClick={() => show("options")}>{en ? "New duel" : "Новая дуэль"}</button>}
      <button className="secondary-button" onClick={() => show("lessons")}>{en ? "Combos" : "Связки"}</button>
      <button className="secondary-button" onClick={() => show("rules")}>{en ? "How to play" : "Как играть"}</button>
      <button className="lab-quiet" onClick={onMenu}>{en ? "Main menu" : "Главное меню"}</button>
    </Sheet>;
    return null;
  }

  return <div onClickCapture={() => playSfx?.("click", .38)}>
    {setup && <main {...motionWindow("duel")} className="duel-home" inert={!!editing || page !== "options"}>
      <div className="duel-setup">
        <header>
          <button className="back-button" onClick={back} aria-label={en ? "Back" : "Назад"}><BackIcon /></button>
          <h1><span className="duel-wordmark" data-motion-anchor="duel-title">{en ? "Elemental Duel" : "Дуэль стихий"}</span></h1>
          <p>{props.home ? en ? "First to two rounds wins" : "Матч с ботом до двух побед"
            : en ? "Changes apply to your next duel" : "Изменения со следующей дуэли"}</p>
        </header>
        <div className="lab-pickers">
          {(["x", "o"] as const).map((seat) => <DeckChoice key={seat} seat={seat} options={draft}
            edit={() => edit(seat)} select={(deck) => update({ ...draft, [seat]: deck })} emblem />)}
        </div>
        <div className="duel-rounds">
          <strong>{en ? "Three fresh cards every turn" : "Каждый ход новая тройка карт"}</strong>
          <span>{en ? "One action in rounds 1 and 2, two in round 3." : "По одному действию в первых двух раундах, в третьем — два."}</span>
        </div>
        <footer>
          <button className="primary-button" onClick={() => props.start(draft)}>{en ? "Start duel" : "Начать дуэль"}</button>
          <div>
            <button className="lab-quiet" onClick={() => show("lessons")}>{en ? "Combos" : "Связки"}</button>
            <button className="lab-quiet" onClick={() => show("rules")}>{en ? "How to play" : "Как играть"}</button>
          </div>
          <small>{en ? "All cards available · No rewards" : "Все карты доступны · Без наград"}</small>
        </footer>
      </div>
    </main>}
    {overlay()}
  </div>;
}
