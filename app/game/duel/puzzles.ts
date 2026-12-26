import { duel, outcomes } from "./battle.ts";
import { type Deck, type Move, type Table, type Trick } from "./cards.ts";

export type Puzzle = {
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

const combos: Puzzle[] = [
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

export type Combo = Pick<Puzzle, "deck" | "rows" | "health" | "ice" | "solution">;

export function setupPosition(table: Table, { rows, health, ice }: Combo): Table {
  const game = { ...table.game, scores: { ...table.game.scores, 1: table.game.scoreToWin - health } };
  game.board = [...rows.join("")].map((cell) => cell === "X" ? 1 : cell === "O" ? 2 : null);
  if (ice !== undefined) game.frozen = { ...game.frozen, [ice]: { owner: 1, turns: 1 } };
  return { ...table, game };
}

function start(puzzle: Puzzle): Table {
  const { deck, rows, trick, ice, expand, echo, one, offset } = puzzle;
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
  return setupPosition(table, puzzle);
}

function matches(puzzle: Puzzle, table: Table) {
  const goal = puzzle.offset !== undefined ? table.game.gameWinner === 1
    : table.played.includes(puzzle.trick) && table.game.lastGain >= puzzle.health;
  return goal && (puzzle.keep === undefined ||
    (table.lastCells.includes(puzzle.keep) && table.game.board[puzzle.keep] === 1));
}

export function createExercises(lessons: readonly Puzzle[]) {
  const firstCombo = lessons.length;
  const puzzles = [...lessons, ...combos];

  function lessonRange(index: number) {
    return index < firstCombo ? { start: 0, end: firstCombo } : { start: firstCombo, end: puzzles.length };
  }

  function nextClue(index: number, table: Table): Move | null {
    if (table.game.phase !== "playing") return null;
    const puzzle = puzzles[index];
    if (!table.played.length) return puzzle.solution[0];
    return outcomes(table).find(({ next }) => matches(puzzle, next))?.move ?? null;
  }

  return {
    puzzles, firstCombo, lessonRange, nextClue,
    startPuzzle: (index: number) => start(puzzles[index]),
    solved: (index: number, table: Table) => matches(puzzles[index], table),
  };
}

export const exercises = createExercises([]);
export const { puzzles, firstCombo, lessonRange, startPuzzle, solved, nextClue } = exercises;
