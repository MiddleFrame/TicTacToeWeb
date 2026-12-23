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
  solution: Move[];
  lesson: string;
};

export const puzzles: Puzzle[] = [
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
    rows: [".O.", "XX.", "O.."], health: 3, trick: "anchor", keep: 4,
    guide: "Одну фигуру можно оставить на поле после сбора. Сначала укрепите её.",
    tip: "Закрепите центральный X картой «Опора», затем поставьте X справа от него.",
    solution: [{ card: "anchor", at: 4 }, { card: "place", at: 5 }],
    lesson: "Вы нанесли полный урон. Опора израсходована, а фигура начинает следующую линию.",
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

export function startPuzzle(index: number): Table {
  const { deck, rows, health, trick, ice, expand, echo, one } = puzzles[index];
  const table = duel({
    x: deck, o: "basic", size: rows.length === 4 ? 4 : 3, growth: expand ? "se" : "fixed",
    budget: one ? "single" : "double", unlock: 1, find: false,
  });
  const first = table.kits[1];
  const alternate = trick === "swap" ? "corner" : trick === "chain" ? "arc" : "reply";
  first.pile = [trick, alternate, ...first.pile.filter((card) => card !== trick && card !== alternate)];
  if (echo !== undefined) first.echo = { at: echo, left: 1 };
  table.game.board = [...rows.join("")].map((cell) => cell === "X" ? 1 : cell === "O" ? 2 : null);
  table.game.scores[1] = table.game.scoreToWin - health;
  if (ice !== undefined) table.game.frozen[ice] = { owner: 1, turns: 1 };
  return table;
}

export function solved(index: number, table: Table) {
  const puzzle = puzzles[index];
  return table.played.includes(puzzle.trick) && table.game.lastGain >= puzzle.health && (puzzle.keep === undefined ||
    (table.lastCells.includes(puzzle.keep) && table.game.board[puzzle.keep] === 1));
}

export function nextClue(index: number, table: Table): Move | null {
  if (table.game.phase !== "playing") return null;
  const puzzle = puzzles[index];
  if (!table.played.length) return puzzle.solution[0];
  return outcomes(table).find(({ next }) => solved(index, next))?.move ?? null;
}
