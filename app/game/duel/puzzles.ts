import { duel, outcomes } from "./battle.ts";
import { type Deck, type Move, type Table, type Trick } from "./cards.ts";

export const replyDemo = {
  seed: "51",
  options: { x: "storm", o: "fire", first: 2, match: true, budget: "first-reply", strategy: "defend" },
} as const;

type Puzzle = {
  deck: Deck;
  title: string;
  goal: string;
  guide: string;
  tip: string;
  rows: string[];
  health: number;
  trick: Trick;
  expand?: boolean;
  echo?: number;
  one?: boolean;
  ice?: number;
  keep?: number;
  offset?: number;
  solution: Move[];
  lesson: string;
};

const lessons: Puzzle[] = [
  {
    deck: "basic", title: "Поле растёт", goal: "Продолжите диагональ на новом поле.",
    rows: ["OXO", "XXO", "OO."], health: 3, trick: "corner", expand: true,
    guide: "Поставьте X в последнюю клетку. Поле вырастет, и ход продолжится.",
    tip: "Займите C3, затем сыграйте «Угол» в новой клетке D4.",
    solution: [{ card: "place", at: 8 }, { card: "corner", at: 15 }],
    lesson: "Рост сохранил второе действие. «Угол» даёт ещё один урон, только если этой картой завершить сбор.",
  },
  {
    deck: "fire", title: "Крест за 7", goal: "Соберите пять фигур одним ходом.",
    rows: ["OXO", "XOX", ".X."], health: 7, trick: "fuse",
    guide: "Разыграйте «Запал», затем поставьте X поверх центрального O.",
    tip: "Центр стоит между двумя X сразу в двух направлениях. «Запал» разрешает занять его.",
    solution: [{ card: "fuse", at: -1 }, { card: "place", at: 4 }],
    lesson: "Пять фигур и ещё два урона за размер сбора. Центр посчитан один раз.",
  },
  {
    deck: "ice", title: "Раньше срока", goal: "Замкните ряд из четырёх X.",
    rows: ["X..X", ".O..", "O.X.", "...O"], ice: 1, health: 5, trick: "thaw",
    guide: "Ваша льдина растает только на следующем ходу. Соберите линию уже сейчас.",
    tip: "Растопите льдину в верхнем ряду, затем поставьте X справа от неё.",
    solution: [{ card: "thaw", at: 1 }, { card: "place", at: 2 }],
    lesson: "«Перепад» ускоряет появление вашего X. Если выбрать соседний O, он пропустит один ход во льду.",
  },
  {
    deck: "air", title: "Сдвиг ряда", goal: "Соберите крест с помощью вихря.",
    rows: ["OXO", "X.X", "..X"], health: 7, trick: "wind",
    guide: "Сдвиньте ряд целиком. Крайняя фигура вернётся с другой стороны.",
    tip: "Выберите «Вихрь». Сдвиньте нижний X на одну клетку влево и займите центр.",
    solution: [{ card: "wind", at: 8, to: 7 }, { card: "place", at: 4 }],
    lesson: "«Вихрь» двигает весь ряд. Если собрать линию самим сдвигом, он добавит ещё один урон.",
  },
  {
    deck: "stone", title: "Точка опоры", goal: "Соберите ряд и сохраните X в центре.",
    rows: [".O.", "XX.", "O.."], health: 2, trick: "anchor", keep: 4,
    guide: "Одну фигуру можно оставить на поле после сбора. Сначала укрепите её.",
    tip: "Закрепите центральный X картой «Опора», затем поставьте X справа от него.",
    solution: [{ card: "anchor", at: 4 }, { card: "place", at: 5 }],
    lesson: "Урон нанесли две собранные фигуры. Третья осталась на поле без укрепления. Блок сохраняет полный урон.",
  },
  {
    deck: "storm", title: "На повороте", goal: "Соберите четыре X без прямой линии.",
    rows: ["X.OX", "XX..", ".O..", "...."], health: 6, trick: "chain",
    guide: "«Дуга» поможет сложить квадрат. Соберите его «Цепью».",
    tip: "Прыгните из D1 через O в B1. Затем сыграйте «Цепь» на любом X в квадрате.",
    solution: [{ card: "arc", at: 3, to: 1 }, { card: "chain", at: 5 }],
    lesson: "Четыре X принесли пять урона, ещё один добавила «Цепь». Диагонали ток не проводят.",
  },
  {
    deck: "basic", title: "Сначала угол", goal: "Нанесите шесть урона одним сбором.",
    rows: ["XOX.", ".X.O", "..O.", "...."], health: 6, trick: "swap",
    guide: "Если начать с обмена, три фигуры исчезнут раньше, чем вы поставите четвёртую.",
    tip: "Сначала займите правый верхний угол. Затем поменяйте местами X второго ряда и O над ним.",
    solution: [{ card: "corner", at: 3 }, { card: "swap", at: 5, to: 1 }],
    lesson: "Четыре X принесли пять урона. «Обмен» завершил ряд и добавил ещё один.",
  },
  {
    deck: "echo", title: "Невидимая пара", goal: "Соберите четыре X одной картой.",
    rows: ["X..X", ".O..", "O.X.", "...O"], echo: 1, health: 5, trick: "trace", one: true,
    guide: "В верхнем ряду остался след. Одной картой можно занять две клетки.",
    tip: "Сыграйте «След» в C1. В соседнюю B1 вернётся прошлый X.",
    solution: [{ card: "trace", at: 2 }],
    lesson: "Одна карта вернула прошлый X и поставила новый. Если бы соперник занял след, повтор бы не сработал.",
  },
  {
    deck: "air", title: "Свободный шаг", goal: "Соберите пять X при лимите в одну карту.",
    rows: [".XO", "X..", "OXX"], health: 7, trick: "breeze", one: true,
    guide: "«Бриз» не тратит ход. Сдвиньте X и завершите крест «Фигурой».",
    tip: "Сыграйте «Бриз». Сдвиньте нижний правый X вверх и займите центр.",
    solution: [{ card: "breeze", at: 8, to: 5 }, { card: "place", at: 4 }],
    lesson: "«Бриз» можно сыграть один раз сверх лимита, до или после обычной карты.",
  },
  {
    deck: "fire", title: "Огонь в углу", goal: "Подожгите O и достройте диагональ.",
    rows: [".O.", ".X.", "..."], health: 3, trick: "spark",
    guide: "Выберите картой «Искра» чужой O. Затем займите соседний угол.",
    tip: "Подожгите O в B1, поставьте X в A1 и завершите диагональ в C3.",
    solution: [{ card: "spark", at: 1, to: 0 }, { card: "place", at: 8 }],
    lesson: "Вы заняли угол и подожгли O одной картой. Если соперник не погасит огонь за свой ход, O станет вашим X.",
  },
];

export const firstCombo = lessons.length;
export const puzzles: Puzzle[] = [...lessons,
  {
    deck: "fire", title: "Вспышка в центре", goal: "Пять X по диагонали", trick: "flash", offset: 1,
    rows: ["X...O", ".X...", "..O..", "...X.", "O...X"], health: 7,
    guide: "Заберите центральный O, пока соперник не успел его спасти.",
    tip: "Сыграйте «Клеймо» на центральный O. Затем ударьте «Вспышкой» по той же клетке.",
    solution: [{ card: "brand", at: 12 }, { card: "flash", at: 12 }],
    lesson: "Обычно у соперника есть ход на спасение фигуры. «Вспышка» обращает горящий O сразу.",
  },
  {
    deck: "stone", title: "Уцелевший угол", goal: "Квадрат с опорой", trick: "block", offset: 6,
    rows: ["...O.", ".X...", "....O", "..O..", "....."], health: 5, keep: 0,
    guide: "Соберите квадрат и оставьте свой X в левом верхнем углу.",
    tip: "Поставьте «Опору» в A1. Для «Блока» выберите её и X по диагонали справа внизу.",
    solution: [{ card: "anchor", at: 0 }, { card: "block", at: 0, to: 6 }],
    lesson: "«Опора» позволила собрать «Блок» вторым действием. Квадрат нанёс полный урон, а укреплённый X остался.",
  },
  {
    deck: "air", title: "Поворот ветра", goal: "Четыре X из двух", trick: "wind", offset: 48,
    rows: [".....", ".....", "O.XX.", ".....", "....."], health: 6,
    guide: "Отправьте O на другой край и сдвиньте ряд, чтобы оставить ещё один X.",
    tip: "«Парусом» отправьте O из A3 в E3. «Вихрем» сдвиньте X из C3 в D3.",
    solution: [{ card: "sail", at: 10, to: 14 }, { card: "wind", at: 12, to: 13 }],
    lesson: "«Вихрь» сдвинул O через край и оставил X в C3. Четыре знака дали 5 урона, ещё 1 добавил «Вихрь».",
  },
  {
    deck: "ice", title: "С горы", goal: "Линия за 8", trick: "fall", offset: 45,
    rows: [".O...", "....O", "X..XX", "..O..", "..X.."], health: 8, ice: 11,
    guide: "Соберите пять X в среднем ряду. Нужен ещё и бонус за карту.",
    tip: "Растопите свой лёд «Перепадом». Затем опустите «Лавину» в центр.",
    solution: [{ card: "thaw", at: 11 }, { card: "fall", at: 12 }],
    lesson: "O удержал падающий X на нужной высоте. Без оттепели раньше времени собралась бы короткая линия справа.",
  },
  {
    deck: "storm", title: "Через соперника", goal: "Пять знаков в цепи", trick: "bridge", offset: 31,
    rows: [".X...", "X..X.", "O.OO.", "....X", "..O.."], health: 7,
    guide: "Уберите один O, а второй используйте, чтобы собрать пять X.",
    tip: "«Пробоем» прыгните из E4 в C2. «Проводом» выберите O в центре и поставьте X справа от него.",
    solution: [{ card: "bolt", at: 19, to: 7 }, { card: "bridge", at: 12, to: 13 }],
    lesson: "Пробой освободил клетку. Ток пошёл через центральный O и собрал пять ваших знаков. Сам O остался на месте.",
  },
  {
    deck: "basic", title: "В один ряд", goal: "Размен за 6", trick: "swap", offset: 5,
    rows: [".....", ".....", ".X.OO", "XOX.X", "....."], health: 6,
    guide: "Четыре X уже на поле. Соберите их за два перемещения.",
    tip: "«Шагом» сдвиньте крайний правый X влево. Затем поменяйте верхний X с O под ним.",
    solution: [{ card: "step", at: 19, to: 18 }, { card: "swap", at: 11, to: 16 }],
    lesson: "Второй уровень закрыл разрыв в ряду. Обе карты можно добавить в колоду любой стихии.",
  },
  {
    deck: "echo", title: "Дважды за ход", goal: "Три линии за ход", trick: "twins", offset: 6,
    rows: ["X....", ".O.XX", ".XX..", "....O", ".O..."], health: 11,
    guide: "Соберите три линии за ход. Один X должен попасть в два сбора.",
    tip: "«Следом» закройте средний ряд слева. Затем окружите верхний O «Дуэтом» слева и справа.",
    solution: [{ card: "trace", at: 10 }, { card: "twins", at: 6, to: 5 }],
    lesson: "Сначала три урона. «Дуэт» вернул исчезнувший X, и ещё две линии собрались вместе на восемь. Итого одиннадцать.",
  },
];

export function lessonRange(index: number) {
  return index < firstCombo ? { start: 0, end: firstCombo } : { start: firstCombo, end: puzzles.length };
}

export function startPuzzle(index: number): Table {
  const { deck, rows, health, trick, ice, expand, echo, one, offset } = puzzles[index];
  const table = offset !== undefined
    ? duel({ x: deck, o: ice === undefined ? "basic" : "ice", size: 5, unlock: "split", offsetX: offset })
    : duel({
      x: deck, o: "basic", size: rows.length === 4 ? 4 : 3, growth: expand ? "se" : "fixed",
      budget: one ? "single" : "double", unlock: 1, find: false,
    });
  const first = table.kits[1];
  if (offset === undefined) {
    const alternate = trick === "swap" ? "corner" : trick === "chain" ? "arc" : "reply";
    first.pile = [trick, alternate, ...first.pile.filter((card) => card !== trick && card !== alternate)];
  }
  if (echo !== undefined) first.echo = { at: echo, left: 1 };
  table.game.board = [...rows.join("")].map((cell) => cell === "X" ? 1 : cell === "O" ? 2 : null);
  table.game.scores[1] = table.game.scoreToWin - health;
  if (ice !== undefined) table.game.frozen[ice] = { owner: 1, turns: 1 };
  return table;
}

export function solved(index: number, table: Table) {
  const puzzle = puzzles[index];
  const goal = puzzle.offset !== undefined ? table.game.gameWinner === 1
    : table.played.includes(puzzle.trick) && table.game.lastGain >= puzzle.health;
  return goal && (puzzle.keep === undefined ||
    (table.lastCells.includes(puzzle.keep) && table.game.board[puzzle.keep] === 1));
}

export function nextClue(index: number, table: Table): Move | null {
  if (table.game.phase !== "playing") return null;
  const puzzle = puzzles[index];
  if (!table.played.length) return puzzle.solution[0];
  return outcomes(table).find(({ next }) => solved(index, next))?.move ?? null;
}
