import { useState } from "react";
import { deckList } from "../../../game/duel/cards";
import { battlePresets, type BattleCollection } from "../../../game/duel/catalog";
import { combos, inBuild } from "../../../game/duel/combos";
import { featuredCombo } from "../../../game/duel/starter-ideas";
import { firstCombo, puzzles } from "../../../game/duel/puzzles";
import { ComboTrial, type Trial } from "./ComboTrial";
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
      <p>{en ? "Choose a card, then its target. You can also drag a card onto the board. Hold a card to read it. Hold a cell to inspect the space and its mark."
        : "Выберите карту, затем цель. Можно перетащить карту на поле. Зажмите карту, чтобы прочитать её описание, или клетку, чтобы узнать об эффектах клетки и фигуры."}</p>
      <p>{en ? "Discard your hand after each turn. The next three cards come from your deck. If nothing can be played, tap Random to place your mark in a random empty cell."
        : "В конце хода рука сбрасывается целиком. Следующие три карты приходят из вашей колоды. Если ходов нет, нажмите «Наугад». Четвёртая карта поставит фигуру на случайную свободную клетку."}</p>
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

function Library({ battle, back }: { battle: BattleCollection; back: () => void }) {
  const { en, deckName, name, playSfx } = useDuelUI();
  const [deck, pick] = useState(battle.lineup.x);
  const [trial, practice] = useState<Trial | null>(null);
  const { index, choices } = battlePresets(battle, "x", deck);
  const build = choices[index];
  const featured = featuredCombo(deck, build);
  const pairs = combos.filter(combo => combo.deck === deck || (combo === featured && inBuild(combo, build)))
    .map(combo => ({ combo, ready: inBuild(combo, build) }));
  pairs.sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.combo === featured) - Number(a.combo === featured));
  const change = (step: number) => pick(deckList[(deckList.indexOf(deck) + deckList.length + step) % deckList.length]);
  return <>
    <Sheet title={en ? "Combos" : "Связки"} back={back} wide covered={!!trial} onClick={() => playSfx?.("click", .38)}>
      <div className="combo-select">
        <button aria-label={en ? "Previous deck" : "Предыдущая колода"} onClick={() => change(-1)}>‹</button>
        <strong aria-live="polite">{deckName(deck)} · {pairs.length}</strong>
        <button aria-label={en ? "Next deck" : "Следующая колода"} onClick={() => change(1)}>›</button>
      </div>
      <div className="combo-list" key={deck}>
        {pairs.map(({ combo, ready }, i) => <button key={i} className="combo-pair" style={{ animationDelay: 48 * Math.min(i, 4) + "ms" }}
          onClick={() => practice({ deck, build, combo })}>
          <span>{combo.solution.map(({ card }) => <Sample key={card} card={card} />)}</span>
          <strong>{combo.solution.map(move => name(move.card)).join(" → ")}</strong>
          <small>{ready ? (en ? "In build " : "В сборке ") + (index + 1) : en ? "Example" : "Пример"}
            {combo.deck !== deck && " · " + deckName(combo.deck)} · {en ? "Damage " : "Урон "}{combo.health}</small>
        </button>)}
      </div>
      <small>{en ? "Try locked cards here. No XP." : "Здесь можно пробовать закрытые карты. Без опыта."}</small>
    </Sheet>
    {trial && <ComboTrial trial={trial} en={en} close={() => practice(null)} />}
  </>;
}

function Combos({ choose, back, browse }: { choose: (index: number) => void; back: () => void; browse?: () => void }) {
  const { en, deckName, lesson } = useDuelUI();
  return <Sheet title={en ? "Combos" : "Связки"} wide back={back}>
    {browse && <button className="secondary-button" onClick={browse}>{(en ? "All combos · " : "Все связки · ") + combos.length}</button>}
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

export function Guide({ back, battle }: { back: () => void; battle: BattleCollection }) {
  const [page, show] = useState<"guide" | "combos" | "library" | number>("guide");
  if (page === "guide") return <Rules back={back} practice={() => show("combos")} />;
  if (page === "combos") return <Combos choose={show} back={() => show("guide")} browse={() => show("library")} />;
  if (page === "library") return <Library battle={battle} back={() => show("combos")} />;
  return <Duel Lobby={MatchMenu} options={splitDefaults} initialLesson={page} onBack={() => show("combos")} />;
}
