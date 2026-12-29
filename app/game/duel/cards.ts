import { starter, validateBuild, type Build } from "./builds.ts";
import type { GameState, Player } from "../engine.ts";
import type { Growth } from "./expansion.ts";
import { draw, shuffle, type Draw } from "./draw.ts";

export const CARDS = {
  place: { name: "Фигура", rank: 1, text: "Поставьте свою фигуру на свободную клетку." },
  step: { name: "Шаг", rank: 1, text: "Сдвиньте свою фигуру на одну клетку по прямой. Если попадёте в угол, на старом месте останется копия. Перемещение гасит огонь." },
  reply: { name: "Ответ", rank: 1, text: "Поставьте фигуру рядом с чужой по прямой." },
  spark: { name: "Искра", rank: 1, text: "Выберите чужую фигуру и займите свободный угол рядом с ней по прямой. В конце хода соперника горящая фигура станет вашей. Сдвиг, сбор, опора или лёд гасят огонь." },
  fuse: { name: "Запал", rank: 2, text: "Следующая «Фигура» может заменить чужой знак или лёд рядом с вашей фигурой по прямой. Другая карта погасит запал." },
  frost: { name: "Иней", rank: 1, text: "Займите пустую клетку льдом. В начале вашего следующего хода он станет вашей фигурой." },
  thaw: { name: "Перепад", rank: 2, text: "Растопите свой лёд или заморозьте соседнюю с вами чужую фигуру на ход. Свою горящую фигуру можно спасти льдом до вашего следующего хода." },
  arc: { name: "Дуга", rank: 1, text: "Перепрыгните своей фигурой через чужой знак или лёд по прямой. Препятствие исчезнет. Через опору прыгать нельзя. При сборе этой картой ещё один урон." },
  chain: { name: "Цепь", rank: 2, text: "Соберите группу от трёх клеток, соединённых сторонами. Нужны хотя бы две свои фигуры. Лёд проводит ток и разрушается без урона. Ещё один урон за сбор." },
  breeze: { name: "Бриз", rank: 1, text: "Бесплатно сдвиньте свою фигуру на соседнюю свободную клетку, даже по диагонали. Остальные карты можно сыграть до или после." },
  wind: { name: "Вихрь", rank: 2, text: "Сдвиньте ряд или столбец своей фигуры на шаг по кругу. Если сдвинули соперника и ваша клетка опустела, на ней останется ваш знак. Лёд и опоры мешают сдвигу. При сборе +1 урон." },
  push: { name: "Порыв", rank: 2, text: "Толкните соседнюю чужую фигуру от своей по прямой или диагонали и займите её место. Через край она вернётся с другой стороны. Нужна свободная клетка." },
  anchor: { name: "Опора", rank: 1, text: "Укрепите свой знак или займите угол без своих соседей по стороне. Единственная опора гасит огонь, защищает от льда, сдвига и подмены. Переживёт один сбор без своего урона. «Блок» даёт полный урон." },
  wall: { name: "Кладка", rank: 2, text: "Поставьте фигуру по прямой рядом с опорой. Укрепление перейдёт к новой фигуре." },
  corner: { name: "Углы", rank: 1, text: "Займите свободный угол. Если угол напротив свободен, там тоже появится ваша фигура. За сбор ещё один урон." },
  swap: { name: "Обмен", rank: 2, text: "Поменяйте местами соседние по стороне свою и чужую фигуры. На свободной клетке за чужой появится ещё одна ваша фигура. За сбор +1 урон." },
  leap: { name: "Скачок", rank: 2, text: "Перенесите свою фигуру в любую свободную клетку. При ходе в угол на старом месте останется копия." },
  trace: { name: "След", rank: 1, text: "Поставьте фигуру на краю поля. Оставляет один повтор." },
  ring: { name: "Звон", rank: 1, text: "Сдвиньте свою фигуру на клетку по прямой. Оставляет два повтора." },
  chord: { name: "Аккорд", rank: 2, text: "Сдвиньте свою фигуру на клетку по диагонали. Оставляет три повтора." },
  brand: { name: "Клеймо", rank: 1, text: "Подожгите чужую фигуру. В конце хода соперника она станет вашей, если соперник не сдвинет, не соберёт, не укрепит или не заморозит её." },
  ember: { name: "Очаг", rank: 2, text: "Поставьте фигуру рядом с чужой по прямой. Следующая «Фигура» сможет заменить чужой знак или лёд возле вашей фигуры. Другая карта погасит огонь." },
  flash: { name: "Вспышка", rank: 2, text: "Сразу обратите в свою фигуру чужой знак, который горит или касается по стороне хотя бы двух ваших фигур." },
  slide: { name: "Разбег", rank: 2, text: "Отправьте свою фигуру или лёд по прямой до упора. На финише появится ваша фигура. На старте останется ваш лёд до следующего хода." },
  fall: { name: "Лавина", rank: 2, text: "Опустите фигуру сверху. Она остановится перед первым знаком, льдом или нижней границей. При сборе ещё один урон." },
  bolt: { name: "Пробой", rank: 1, text: "От своей фигуры пробейте чужой знак или лёд по диагонали. Препятствие исчезнет, за ним появится ещё одна ваша фигура." },
  bridge: { name: "Провод", rank: 2, text: "Выберите чужой знак по соседству с вашим. Поставьте свой на свободную клетку рядом с ним по прямой. Соберите свои знаки, связанные через него и лёд. Чужой останется, лёд растает." },
  crossing: { name: "Перелёт", rank: 1, text: "Перенесите свою фигуру с края поля на противоположный край. Если там чужая фигура, поменяйтесь местами." },
  sail: { name: "Парус", rank: 1, text: "Отправьте чужую фигуру с края поля на противоположный край по прямой. Займите её место." },
  slab: { name: "Плита", rank: 2, text: "Поставьте опору в углу пустого квадрата 2 × 2. Если опора уже есть, перенесите её туда и займите второй угол по диагонали. Оба знака останутся без защиты." },
  block: { name: "Блок", rank: 2, text: "Выберите свои знаки по диагонали 2 × 2. Достройте и соберите квадрат за полный урон. Для второго действия нужна опора внутри. Если один угол занят соперником, а другой пуст, диагональ с опорой даёт 2 урона." },
  flank: { name: "Фланг", rank: 1, text: "Перенесите свою фигуру в любой свободный угол. При сборе этой картой ещё один урон." },
  mirror: { name: "Зеркало", rank: 2, text: "Отразите свою фигуру по горизонтали или вертикали. Если там чужой знак, поменяйтесь местами. Свободный след вернёт фигуру." },
  twins: { name: "Дуэт", rank: 2, text: "Выберите чужую фигуру и займите две свободные клетки по обе стороны от неё, даже по диагонали. Если есть свободный след, он тоже сработает." },
  bonfire: { name: "Костёр", rank: 1, text: "Займите клетку, которая граничит хотя бы с двумя чужими знаками без опоры. Они загорятся и в конце хода соперника станут вашими, если он их не спасёт." },
  wisp: { name: "Огонёк", rank: 1, text: "Шагните по прямой к чужому знаку. Подожгите все соседние по стороне чужие знаки без опоры. Через ход уцелевший огонь обратит их в ваши." },
  burnout: { name: "Прожиг", rank: 2, text: "Переместите свою фигуру на соседний по стороне чужой знак без опоры. Он исчезнет." },
  sleet: { name: "Наст", rank: 1, text: "Заморозьте две соседние пустые клетки на одной стороне поля. Через два ваших хода там появятся ваши фигуры." },
  hail: { name: "Град", rank: 1, text: "Заморозьте чужую фигуру в углу на один ход и поставьте свою рядом с ней по прямой." },
  drift: { name: "Снос", rank: 2, text: "Отправьте чужую фигуру по прямой до упора. На месте остановки она замёрзнет на ход." },
  ram: { name: "Таран", rank: 2, text: "Скользите по прямой до первой чужой фигуры или льда, разбейте препятствие и займите его место. Свои фигуры и опоры преграждают путь." },
  surge: { name: "Импульс", rank: 1, text: "Перепрыгните через свою фигуру по прямой или диагонали. Если за ней чужой знак без опоры, замените его." },
  skip: { name: "Петля", rank: 1, text: "Перепрыгните через любую фигуру или лёд на свободную клетку по прямой или диагонали. За сбор ещё один урон." },
  socket: { name: "Узел", rank: 2, text: "Добавьте фигуру в клетку рядом хотя бы с двумя своими по сторонам. Соберите всю связанную группу. Лёд проводит ток и исчезает без урона." },
  short: { name: "Разрыв", rank: 2, text: "Соберите ровно две свои соседние по стороне фигуры. Это два урона без полной линии." },
  span: { name: "Размах", rank: 1, text: "Займите оба края полностью пустого ряда или столбца." },
  draft: { name: "Взлёт", rank: 1, text: "Перенесите чужую фигуру из внутренней части поля на свободный край по прямой. Займите её место." },
  pull: { name: "Тяга", rank: 2, text: "Подтяните чужую фигуру к своей через одну свободную клетку по прямой. Поставьте свой знак на её старое место." },
  gale: { name: "Шквал", rank: 2, text: "Выберите чужую фигуру. Сдвиньте весь её ряд или столбец на одну клетку по кругу. Лёд и опоры не пропускают сдвиг." },
  truss: { name: "Балка", rank: 1, text: "Пристройте свой знак к другому по стороне. Первый станет опорой. При сборе линии он останется на поле без своего урона." },
  pillar: { name: "Утёс", rank: 1, text: "Сдвиньте свой знак на шаг по диагонали. Он станет опорой. При сборе линии он останется на поле без своего урона." },
  lintel: { name: "Арка", rank: 2, text: "Если рядом с чужой фигурой два ваших знака образуют угол, замкните квадрат 2 × 2. Соберите свои три фигуры, чужая останется." },
  brace: { name: "Уголок", rank: 2, text: "Выберите свой знак без опоры и пустой угол напротив в квадрате 2 × 2. Снимите свой знак и займите оба боковых угла. Они должны быть пустыми." },
  note: { name: "Нота", rank: 1, text: "Поставьте фигуру рядом с чужой по стороне. Оставляет один повтор." },
  copy: { name: "Блик", rank: 2, text: "Выберите чужую фигуру и отразите её через центр поля. Появится ваш знак, даже поверх чужого. Лёд и опора защищены." },
  axis: { name: "Ось", rank: 2, text: "Выберите свою фигуру. Добавьте её копию на свободную клетку напротив через центр поля. За сбор ещё один урон." },
  cut: { name: "Косая", rank: 1, text: "Сдвиньте свою фигуру на одну клетку по диагонали. За сбор ещё один урон." },
  rim: { name: "Край", rank: 1, text: "Поставьте фигуру на свободный край поля, кроме углов. За сбор ещё один урон." },
  aid: { name: "Подмога", rank: 2, text: "Поставьте фигуру рядом со своей по прямой. За сбор ещё один урон." },
  center: { name: "Фигура", rank: 1, text: "Поставьте фигуру в любую свободную клетку. Если она внутри поля, за сбор получите +1 урон." },
  follow: { name: "Прижим", rank: 2, text: "Поставьте фигуру рядом с чужой по прямой. Зажатые между вашими фигурами одиночные знаки соперника без опоры станут вашими. За сбор ещё один урон." },
  exchange: { name: "Смена", rank: 2, text: "Поменяйте местами соседние по диагонали свою и чужую фигуры. На свободной клетке за чужой появится ещё одна ваша фигура. За сбор +1 урон." },
  pivot: { name: "Разворот", rank: 2, text: "Поменяйте местами свою и чужую фигуры по прямой. Между ними не должно быть фигур или льда. На свободной клетке за чужой появится ещё одна ваша фигура." },
} as const;

export type Card = keyof typeof CARDS;
export type Trick = Exclude<Card, "place">;

export function description(card: Card, split: boolean, chill: Table["chill"] = "card") {
  const text = CARDS[card].text;
  if (card === "frost") {
    if (chill === "card") return text + " Первая особая карта соперника замёрзнет на ход.";
    return chill === "limit" ? text + " Соперник сыграет на одну карту меньше, минимум одну." : text;
  }
  if (card === "trace" || card === "ring" || card === "chord" || card === "note") {
    return text + " Карта Эха вернёт знак на свободный след. Занятый след сохраняется.";
  }
  if (card === "copy" || card === "axis") return text + " Свободный след вернёт фигуру.";
  if (!split) return text;
  if (card === "fuse") return "Следующим действием выберите «Захват» и замените O или лёд рядом с X по прямой. Другая карта погасит запал.";
  if (card === "ember") return "Поставьте X рядом с O по прямой. Следующим действием «Захват» можно занять O или лёд рядом с X по прямой. Другая карта погасит огонь.";
  if (card === "wall") return "Поставьте знак у опоры и перенесите на него защиту. Без опоры начните рядом со своим знаком, не завершая линию. При сборе линии опора уцелеет без своего урона.";
  return text;
}

export const DECKS = {
  fire: { name: "Огонь", cards: ["spark", "fuse"] },
  ice: { name: "Лёд", cards: ["frost", "thaw"] },
  storm: { name: "Ток", cards: ["arc", "chain"] },
  air: { name: "Воздух", cards: ["breeze", "wind", "push"] },
  stone: { name: "Камень", cards: ["anchor", "wall"] },
  basic: { name: "Основа", cards: ["corner", "swap", "leap"] },
  echo: { name: "Эхо", cards: ["trace", "ring", "chord"] },
} as const satisfies Record<string, { name: string; cards: readonly Trick[] }>;

export type Deck = keyof typeof DECKS;
export const deckList = Object.keys(DECKS) as Deck[];
export const secondStarts = ["diagonal", "adjacent", "empty"] as const;
export type SecondStart = typeof secondStarts[number];
export type Unlock = 1 | 2 | 3 | "split";
export type Budget = "stages" | "rising" | "single" | "double" | "answer" | "first-reply" | "triple";
export type Move = { card: Card; at: number; to?: number };
export type Kit = {
  deck: Deck;
  pile: Trick[];
  draw: Draw | null;
  hot: boolean;
  anchor: number | null;
  echo: { at: number; left: number } | null;
  chilled: boolean;
  find: "swap" | "leap" | null;
  loan: Trick | null;
};

export type Table = {
  rules?: 1 | 2;
  game: GameState;
  unlock: Unlock;
  secondStart: SecondStart;
  budget: Budget;
  round: number;
  growth: Growth;
  startingHealth: Record<Player, number>;
  bonus: boolean;
  chill: "card" | "limit" | "off";
  kits: Record<Player, Kit>;
  burning: number[];
  played: (Card | "reserve")[];
  turnNumber: number;
  lastScoreTurn: number;
  lastCells: number[];
  repeated: number | null;
  bonusSource: Card | null;
};

export function other(side: Player): Player {
  return side === 1 ? 2 : 1;
}

function roundPile(deck: Deck, round: number, build = starter(deck)): Trick[] {
  validateBuild(deck, build);
  return round === 3 ? build.flat() : [...build[round - 1]];
}

type Deal = { round: number; offset?: number; unlock: Unlock; find?: boolean; build?: Build };

export function kit(deck: Deck, { round, offset = 0, unlock, find = true, build }: Deal): Kit {
  const rank = unlock !== "split" && round >= unlock ? 2 : 1;
  const pile = unlock === "split" ? roundPile(deck, round, build)
    : shuffle([...DECKS[deck].cards.filter((card) => CARDS[card].rank <= rank), "step", "reply"], Math.floor(offset / 2));
  const gift = unlock !== "split" && find && deck === "basic" && round === 1 && rank === 1;
  return {
    deck, pile, draw: unlock === "split" ? draw(pile, offset) : null,
    hot: false, anchor: null, echo: null, chilled: false, loan: null,
    find: gift ? offset % 2 ? "leap" : "swap" : null,
  };
}

export function current(table: Table) {
  return table.kits[table.game.turn];
}

export function dealt(kit: Kit): Trick[] {
  if (kit.draw) return [...kit.draw.cards];
  return kit.loan ? [kit.loan, kit.pile[0]] : kit.pile.slice(0, 2);
}

export function hand(table: Table): Trick[] {
  return dealt(current(table)).filter((card) => !table.played.includes(card));
}

export function lockedCard(table: Table, side: Player): Trick | null {
  const kit = table.kits[side];
  return kit.chilled && table.chill === "card" ? dealt(kit)[0] : null;
}

export function turnLimit(table: Table) {
  const byRound = table.round === 3 ? 2 : 1;
  switch (table.budget) {
    case "stages": return byRound;
    case "first-reply": return table.round === 1 && table.turnNumber === 2 ? 2 : byRound;
    case "rising": return table.round;
    case "single": return 1;
    case "answer": return table.turnNumber === 2 ? 2 : 1;
    case "double": return 2;
    case "triple": return 3;
  }
}

export function allowance(table: Table) {
  const total = turnLimit(table);
  return current(table).chilled && table.chill === "limit" ? Math.max(1, total - 1) : total;
}

export function remaining(table: Table) {
  return allowance(table) - table.played.length + Number(table.played.includes("breeze"));
}

export function availableCards(table: Table): Card[] {
  if (table.game.phase !== "playing") return [];
  const locked = lockedCard(table, table.game.turn);
  const cards: Card[] = hand(table).filter((card) => card !== locked);
  if (!table.played.includes("place") && (table.rules !== 2 || current(table).hot)) cards.unshift("place");
  return remaining(table) > 0 ? cards : cards.filter((card) => card === "breeze");
}
