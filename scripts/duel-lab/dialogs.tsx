import { useEffect, useState, type ReactNode } from "react";
import { BackIcon, Figure } from "../../app/components/game/Primitives";
import { motionWindow } from "../../app/components/game/window-motion";
import type { Setup } from "./battle";
import type { Strategy } from "./bot";
import { CARDS, DECKS, deckList, type Deck, type Table } from "./cards";
import { Sample } from "./ink";
import { Looks } from "./looks";
import { puzzles } from "./puzzles";

export type Options = Setup & { strategy: Strategy };
export type Page = "pause" | "options" | "lessons" | "rules" | "variants" | "looks";

export function damageText(table: Table, total = false) {
  const cells = table.lastCells.length;
  const card = table.bonusSource;
  const gain = table.game.lastGain;
  const extra = gain - cells - Number(card !== null);
  if (total) {
    const parts = [cells, extra, Number(card !== null)].filter(Boolean);
    return gain + " урона" + (parts.length > 1 ? " (" + parts.join(" + ") + ")" : "");
  }
  return cells + (extra ? " + " + extra + " за сбор" : " урона") + (card ? " + 1 за «" + CARDS[card].name + "»" : "");
}

function Sheet({ title, children, back, wide = false, result = false }: {
  title: string; children: ReactNode; back?: () => void; wide?: boolean; result?: boolean;
}) {
  useEffect(() => {
    if (!back) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") back?.();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [back]);

  return <div {...motionWindow(result ? "result" : "pause")} className="modal-backdrop lab-cover">
    <section className={"pause-modal lab-sheet" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label={title}>
      <h2>{back && <button className="lab-back" onClick={back} aria-label="Назад"><BackIcon /></button>}{title}</h2>
      {children}
    </section>
  </div>;
}

function Choices<T extends string | number>({ title, values, names, current, onPick }: {
  title: string; values: T[]; names: string[]; current: T; onPick: (value: T) => void;
}) {
  return <div className="lab-choices" role="group" aria-label={title}>
    <strong>{title}</strong>
    <div>{values.map((key, i) => <button key={key} aria-pressed={key === current}
      onClick={() => onPick(key)}>{names[i]}</button>)}</div>
  </div>;
}

function DeckChoice({ side, value, select }: { side: string; value: Deck; select: (deck: Deck) => void }) {
  const change = (step: number) => select(deckList[(deckList.indexOf(value) + deckList.length + step) % deckList.length]);
  return <div className="lab-picker">
    <b>{side}</b>
    <div>
      <button aria-label={side + " · Предыдущая колода"} onClick={() => change(-1)}>‹</button>
      <button key={value} className="lab-pack" onClick={() => change(1)} aria-label={side + " · " + DECKS[value].name}>
        <Sample card={DECKS[value].cards[0]} />{DECKS[value].name}
      </button>
      <button aria-label={side + " · Следующая колода"} onClick={() => change(1)}>›</button>
    </div>
  </div>;
}

type LobbyProps = {
  deck: Deck;
  preview: Deck[];
  apply: (next: Deck[]) => void;
  initial: Page;
  lesson: boolean;
  options: Options;
  start: (next: Options) => void;
  choose: (index: number) => void;
  swapMode: () => void;
  restart: () => void;
  close: () => void;
};

export function Lobby(props: LobbyProps) {
  const [page, show] = useState(props.initial);
  const [draft, set] = useState(props.options);
  const back = () => page === "variants" ? show("options") : props.initial === "pause" && page !== "pause" ? show("pause") : props.close();

  if (page === "looks") return <Sheet key={page} title="Облики" wide back={back}>
    <Looks initial={props.deck} preview={props.preview} apply={props.apply} />
  </Sheet>;

  if (page === "lessons") return <Sheet key={page} title="Приёмы" wide back={back}>
    <div className="lab-lessons">{puzzles.map(({ deck, trick, expand, title, goal }, i) => <button key={title} title={goal}
      className={expand ? "secondary-button lab-growth-lesson" : "lab-pack"} onClick={() => props.choose(i)}>
      {expand ? title + " · 3 × 3 → 4 × 4" : <>
        <Sample card={trick} /><strong>{DECKS[deck].name}</strong><small>{CARDS[trick].name}</small>
      </>}
    </button>)}</div>
    <button className="primary-button" onClick={() => props.lesson ? props.swapMode() : props.close()}>К дуэли</button>
  </Sheet>;

  if (page === "rules") return <Sheet key={page} title="Как играть" back={back} wide>
    <div className="lab-manual">
      <p>Вы играете за X. Нажмите клетку, чтобы поставить фигуру. Для особого действия выберите карту или перетащите её на поле. Удерживайте карту, чтобы прочитать описание.</p>
      <p>В руке всегда есть «Фигура» и два приёма. Одну карту можно сыграть один раз за ход. В конце хода приёмы сменятся. Неиспользованные действия сгорают.</p>
      <p>В стандартной дуэли в первом раунде одна простая карта за ход. Первый «Угол» Основы приносит сложную карту на следующий ход. Со второго раунда сложные карты доступны всем. В третьем можно сыграть две карты. «Бриз» можно сыграть сверх лимита.</p>
      <p>Если доступных действий больше нет, ход переходит сам. После первой карты можно закончить ход вручную.</p>
      <p>Три фигуры подряд наносят 3 урона, четыре — 5, пять — 7. Бонус за размер сбора ограничен двумя очками. Пересечение линий считается один раз. У некоторых карт есть свой бонус.</p>
      <p>На полном поле добавляются ряд снизу и столбец справа. Раунд продолжается. Побеждает тот, кто первым обнулит здоровье соперника. Матч идёт до двух побед. По умолчанию новый раунд начинает проигравший.</p>
      <p>У заданий своя рука. В условиях дуэли можно менять правила. Без расширения на полном поле побеждает игрок с большим запасом здоровья, при равенстве будет ничья. После третьего раунда сравнивается число побед.</p>
    </div>
    <button className="primary-button" onClick={props.close}>К игре</button>
  </Sheet>;

  if (page === "options") return <Sheet key={page} title="Дуэль" wide back={back}>
    <div className="lab-pickers">
      <DeckChoice side="Вы" value={draft.x} select={(x) => set({ ...draft, x })} />
      <DeckChoice side="Бот" value={draft.o} select={(o) => set({ ...draft, o })} />
    </div>
    <Choices title="Сыграть" values={["match", "round"] as const} names={["Матч до двух побед", "Один раунд"]}
      current={draft.match ? "match" : "round"} onPick={(mode) => set({ ...draft, match: mode === "match" })} />
    {!draft.match && <Choices title="Раунд" values={[3, 4, 5] as const} names={["I · 3 × 3", "II · 4 × 4", "III · 5 × 5"]} current={draft.size ?? 3}
      onPick={(size) => set({ ...draft, size })} />}
    <Choices title="Ходит первым" values={[1, 2] as const} names={["Вы", "Бот"]} current={draft.first ?? 1}
      onPick={(first) => set({ ...draft, first })} />
    <button className="secondary-button" onClick={() => show("variants")}>Условия дуэли</button>
    <button className="primary-button" onClick={() => props.start(draft)}>Начать дуэль</button>
  </Sheet>;

  if (page === "variants") return <Sheet key={page} title="Условия" wide back={back}>
    <Choices title="Карт за ход по раундам" values={["stages", "rising", "single", "double", "answer", "first-reply"] as const}
      names={["1 / 1 / 2", "1 / 2 / 3", "Всегда одна", "До двух", "Две в ответ", "1 / 1 / 2 + ответ"]} current={draft.budget ?? "stages"}
      onPick={(budget) => set({ ...draft, budget })} />
    {draft.budget === "answer" && <small>Обычно по одной. Только второй игрок на первом ходу раунда может сыграть две карты.</small>}
    {draft.budget === "first-reply" && <small>Второй игрок может сыграть две карты на первом ходу I раунда. Дальше действует лимит 1 / 1 / 2.</small>}
    {draft.match && <Choices title="Кто начинает раунды" values={["loser", "alternate", "same"] as const}
      names={["Проигравший", "По очереди", "Тот же"]}
      current={draft.order ?? "loser"} onPick={(order) => set({ ...draft, order })} />}
    <Choices title="Когда приходят сложные" values={[2, 3, 1] as const} names={["Со II", "В III", "Сразу"]}
      current={draft.unlock ?? 2} onPick={(unlock) => set({ ...draft, unlock })} />
    <Choices title="«Иней» на ход соперника" values={["card", "limit", "off"] as const} names={["Блок карты", "Лимит −1", "Только поле"]}
      current={draft.chill ?? "card"} onPick={(chill) => set({ ...draft, chill })} />
    {draft.unlock !== 1 && <Choices title="Подарок за «Угол» в I раунде" values={[1, 0]} names={["Есть", "Нет"]} current={draft.find ? 1 : 0}
      onPick={(find) => set({ ...draft, find: Boolean(find) })} />}
    <Choices title="Здоровье первого" values={[0, 1, 2] as const} names={["Поровну", "−1", "−2"]}
      current={draft.penalty ?? 0} onPick={(penalty) => set({ ...draft, penalty })} />
    <Choices title="Если поле заполнено" values={["se", "fixed"] as const} names={["Расширить", "Завершить раунд"]}
      current={draft.growth ?? "se"} onPick={(growth) => set({ ...draft, growth })} />
    <Choices title="Бот" values={["defend", "combo", "direct"] as const} names={["Защита", "Связки", "По карте"]} current={draft.strategy}
      onPick={(strategy) => set({ ...draft, strategy })} />
    <Choices title="Бонус за большой сбор" values={[1, 0]} names={["Есть", "Нет"]} current={draft.bonus ? 1 : 0}
      onPick={(bonus) => set({ ...draft, bonus: Boolean(bonus) })} />
    <button className="primary-button" onClick={back}>Готово</button>
  </Sheet>;

  return <Sheet key={page} title="Пауза" back={props.close}>
    <button className="primary-button" onClick={props.close}>Продолжить</button>
    <button className="secondary-button" onClick={props.restart}>{props.lesson ? "Заново" : "Раунд заново"}</button>
    <button className="secondary-button" onClick={props.swapMode}>{props.lesson ? "Дуэль с ботом" : "К приёмам"}</button>
    <button className="secondary-button" onClick={() => show(props.lesson ? "lessons" : "options")}>
      {props.lesson ? "Выбрать приём" : "Новая дуэль"}
    </button>
    <button className="secondary-button" onClick={() => show("looks")}>Облики</button>
    <button className="secondary-button" onClick={() => show("rules")}>Как играть</button>
  </Sheet>;
}

export function Finish({ table, index, success, advance, rematch, swapMode, retry, choose }: {
  table: Table; index?: number; success: boolean; advance: () => void; rematch?: () => void; swapMode: () => void;
  retry: () => void; choose: () => void;
}) {
  const puzzle = index === undefined ? null : puzzles[index];
  const { lastGain, gameWinner, phase, roundWinner, roundWins, singleRound } = table.game;
  const more = phase === "round-over";
  const winner = more ? roundWinner : gameWinner;
  const title = puzzle ? success ? "Получилось!" : "Ещё попытка" : !winner ? "Ничья" : winner === 1
    ? more ? "Раунд за вами!" : "Победа!" : more ? "Раунд за ботом" : "Бот победил";
  return <Sheet title={title} result>
    {winner && <Figure player={winner} />}
    {!singleRound && <strong>Счёт матча {roundWins[1]} — {roundWins[2]}</strong>}
    {lastGain > 0 && <strong>{damageText(table, true)}</strong>}
    {puzzle ? <p>{success ? puzzle.lesson : puzzle.tip}</p> : !lastGain && <p>Поле заполнено. Исход определило оставшееся здоровье.</p>}
    {puzzle ? <>
      <button className="primary-button" onClick={success ? advance : retry}>
        {success ? index === puzzles.length - 1 ? "К дуэли" : "Дальше" : "Повторить"}
      </button>
      {(!success || index !== puzzles.length - 1) && <button className="secondary-button" onClick={swapMode}>Дуэль с ботом</button>}
      <button className="lab-quiet" onClick={choose}>Выбрать приём</button>
    </> : more ? <>
      <button className="primary-button" onClick={advance}>Раунд {table.round + 1}</button>
      <button className="lab-quiet" onClick={choose}>Новая дуэль</button>
    </> : <>
      <button className="primary-button" onClick={rematch}>Реванш</button>
      <small>Те же раздачи, первым начинает другой игрок</small>
      <button className="secondary-button" onClick={advance}>Сыграть ещё</button>
      <button className="secondary-button" onClick={choose}>Новая дуэль</button>
      <button className="lab-quiet" onClick={swapMode}>К приёмам</button>
    </>}
  </Sheet>;
}
