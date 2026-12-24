import { useState } from "react";
import type { LobbyProps } from "../../app/components/game/duel/Duel";
import { Sheet, DeckChoice } from "../../app/components/game/duel/dialogs";
import { presetsFor, withPresets, type Seat } from "../../app/game/duel/presets";
import { DeckEditor } from "../../app/components/game/duel/deck-editor";
import { CARDS, DECKS, secondStarts } from "../../app/game/duel/cards";
import { Sample } from "../../app/components/game/duel/ink";
import { Looks } from "./looks";
import { firstCombo, lessonRange, puzzles } from "../../app/game/duel/puzzles";

function Choices<T extends string | number>({ title, values, names, current, onPick }: {
  title: string; values: T[]; names: string[]; current: T; onPick: (value: T) => void;
}) {
  return <div className="lab-choices" role="group" aria-label={title}>
    <strong>{title}</strong>
    <div>{values.map((key, i) => <button key={key} aria-pressed={key === current}
      onClick={() => onPick(key)}>{names[i]}</button>)}</div>
  </div>;
}

export function Lobby(props: LobbyProps) {
  const [page, show] = useState(props.initial);
  const [draft, set] = useState(props.options);
  const [editing, edit] = useState<Seat | null>(null);
  const split = draft.unlock === "split";
  const combos = props.index >= firstCombo;
  const splitRules = props.lesson ? combos : props.options.unlock === "split";
  const { start, end } = lessonRange(props.index);
  const back = () => page === "variants" ? show("options") : props.initial === "pause" && page !== "pause" ? show("pause") : props.close();

  if (editing) return <Sheet key={editing} title={DECKS[draft[editing]].name} wide back={() => edit(null)}>
    <DeckEditor deck={draft[editing]} chill={draft.chill} initial={presetsFor(draft, editing)}
      save={(next) => {
        const updated = withPresets(draft, editing, next);
        set(updated);
        props.saveDraft({ ...props.options, presets: updated.presets });
        edit(null);
      }} />
  </Sheet>;

  if (page === "looks") return <Sheet key={page} title="Облики" wide back={back}>
    <Looks initial={props.deck} preview={props.preview} apply={props.apply} />
  </Sheet>;

  if (page === "lessons") return <Sheet key={page} title={combos ? "Связки" : "Приёмы"} wide back={back}>
    <div className="lab-lessons">{puzzles.slice(start, end).map(({ deck, trick, expand, title, goal }, i) => <button key={title} title={goal}
      className={expand ? "secondary-button lab-growth-lesson" : "lab-pack"} onClick={() => props.choose(start + i)}>
      {expand ? title + " · 3 × 3 → 4 × 4" : <>
        <Sample card={trick} /><strong>{DECKS[deck].name}</strong><small>{combos ? goal : CARDS[trick].name}</small>
      </>}
    </button>)}</div>
    <button className="primary-button" onClick={() => props.lesson ? props.swapMode() : props.close()}>К дуэли</button>
    <button className="lab-quiet" onClick={() => props.choose(combos ? 0 : firstCombo)}>
      {combos ? "Другие приёмы" : "Связки третьего раунда"}
    </button>
  </Sheet>;

  if (page === "rules") return <Sheet key={page} title="Как играть" back={back} wide>
    <div className="lab-manual">
      <p>Вы играете за X. Нажмите клетку, чтобы поставить фигуру. Для особого действия выберите карту или перетащите её на поле. Удерживайте карту, чтобы прочитать описание.</p>
      {splitRules ? <>
        <p>Каждый ход вы получаете три случайные карты из своей колоды без повторов. В конце хода рука обновляется. Одна или две карты могут выпасть снова.</p>
        <p>Чтобы снять выбор карты, нажмите на неё ещё раз. Без выбранной карты нажатие на поле ставит X. Постановка тратит одно действие и доступна один раз за ход. Место в руке она не занимает.</p>
        <p>В колоде по пять карт на каждый уровень. В I раунде приходит только I уровень, во II только II. По умолчанию в каждом из них одно действие за ход. В III в руке карты обоих уровней. Сыграйте любые две, поставьте X и сыграйте карту в любом порядке или остановитесь после одного действия.</p>
        {props.options.secondStart !== "empty" && <p>Во II раунде у каждого уже стоит одна фигура в центре. Её можно передвинуть или использовать для подготовки сбора.</p>}
        <p>Поменять карты можно перед новой дуэлью. Нажмите на номер сборки, выберите карту в колоде и посмотрите варианты замены. Сборки действуют до перезагрузки.</p>
      </> : <p>В руке всегда есть «Фигура» и два приёма. В конце хода приёмы сменятся. В стандартной дуэли в первом раунде одна простая карта за ход. Первый «Угол» Основы приносит сложную карту на следующий ход. Со второго раунда сложные карты доступны всем. В третьем можно сыграть две карты. «Бриз» можно сыграть сверх лимита.</p>}
      <p>Если доступных действий больше нет, ход переходит сам. После первого действия можно закончить ход вручную.</p>
      <p>Три фигуры подряд наносят 3 урона, четыре — 5, пять — 7. Бонус за размер сбора ограничен двумя очками. Пересечение линий считается один раз. У некоторых карт есть свой бонус.</p>
      <p>На полном поле добавляются ряд снизу и столбец справа. Раунд продолжается. Побеждает тот, кто первым обнулит здоровье соперника. Матч идёт до двух побед. По умолчанию новый раунд начинает проигравший.</p>
      <p>У заданий своя рука. В условиях дуэли можно менять правила. Без расширения на полном поле побеждает игрок с большим запасом здоровья, при равенстве будет ничья. После третьего раунда сравнивается число побед.</p>
    </div>
    <button className="primary-button" onClick={props.close}>К игре</button>
  </Sheet>;

  if (page === "options") return <Sheet key={page} title="Дуэль" wide back={back}>
    <div className="lab-pickers">
      <DeckChoice seat="x" options={draft} edit={() => edit("x")} select={(x) => set({ ...draft, x })} />
      <DeckChoice seat="o" options={draft} edit={() => edit("o")} select={(o) => set({ ...draft, o })} />
    </div>
    {split && <small>Колода готова. В руку придут 3 случайные карты.</small>}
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
    <Choices title={split ? "Действий за ход по раундам" : "Карт за ход по раундам"} values={["stages", "rising", "single", "double", "answer", "first-reply"] as const}
      names={["1 / 1 / 2", "1 / 2 / 3", "Всегда одна", "До двух", "Две в ответ", "1 / 1 / 2 + ответ"]} current={draft.budget ?? "stages"}
      onPick={(budget) => set({ ...draft, budget })} />
    {draft.budget === "answer" && <small>Обычно по одной. Только второй игрок на первом ходу раунда может сыграть две карты.</small>}
    {draft.budget === "first-reply" && <small>Второй игрок может сыграть две карты на первом ходу I раунда. Дальше действует лимит 1 / 1 / 2.</small>}
    {draft.match && <Choices title="Кто начинает раунды" values={["loser", "alternate", "same"] as const}
      names={["Проигравший", "По очереди", "Тот же"]}
      current={draft.order ?? "loser"} onPick={(order) => set({ ...draft, order })} />}
    <Choices title="Раздача" values={["split", "classic"] as const} names={["Два уровня", "По рангам"]}
      current={split ? "split" : "classic"} onPick={(mode) => set({ ...draft, unlock: mode === "split" ? "split" : 2 })} />
    {split ? <small>Каждый ход приходят три случайные карты. В I и II раундах свой уровень, в III оба вместе.</small>
      : <Choices title="Когда приходят сложные" values={[2, 3, 1] as const} names={["Со II", "В III", "Сразу"]}
        current={draft.unlock ?? 2} onPick={(unlock) => set({ ...draft, unlock })} />}
    {split && <Choices title="Старт II раунда" values={[...secondStarts]} names={["По диагонали", "Рядом", "Пустое поле"]}
      current={draft.secondStart ?? "diagonal"} onPick={(secondStart) => set({ ...draft, secondStart })} />}
    <Choices title="«Иней» на ход соперника" values={["card", "limit", "off"] as const} names={["Блок карты", "Лимит −1", "Только поле"]}
      current={draft.chill ?? "card"} onPick={(chill) => set({ ...draft, chill })} />
    {!split && draft.unlock !== 1 && <Choices title="Подарок за «Угол» в I раунде" values={[1, 0]} names={["Есть", "Нет"]} current={draft.find ? 1 : 0}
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
    {split && !props.lesson && <button className="secondary-button" onClick={() => show("options")}>Собрать колоду</button>}
    <button className="secondary-button" onClick={props.restart}>{props.lesson ? "Заново" : "Раунд заново"}</button>
    <button className="secondary-button" onClick={props.swapMode}>{props.lesson ? "Дуэль с ботом" : combos ? "Связки" : "К приёмам"}</button>
    {(props.lesson || !split) && <button className="secondary-button" onClick={() => show(props.lesson ? "lessons" : "options")}>
      {props.lesson ? "Выбрать приём" : "Новая дуэль"}
    </button>}
    <button className="secondary-button" onClick={() => show("looks")}>Облики</button>
    <button className="secondary-button" onClick={() => show("rules")}>Как играть</button>
  </Sheet>;
}
