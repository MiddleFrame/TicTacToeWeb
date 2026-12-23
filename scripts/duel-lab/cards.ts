import type { GameState, Player } from "../../app/game/engine.ts";
import type { Growth } from "./expansion.ts";

export const CARDS = {
  place: { name: "Фигура", rank: 1, text: "Поставьте свою фигуру на свободную клетку." },
  step: { name: "Шаг", rank: 1, text: "Передвиньте свою фигуру на соседнюю клетку по прямой. Так можно уйти от огня." },
  reply: { name: "Ответ", rank: 1, text: "Поставьте фигуру рядом с чужой по прямой." },
  spark: { name: "Искра", rank: 1, text: "Выберите чужую фигуру и займите свободный угол рядом с ней по прямой. В конце хода соперника горящая фигура станет вашей. Сдвиг, сбор, опора или лёд гасят огонь." },
  fuse: { name: "Запал", rank: 2, text: "Следующая «Фигура» может заменить чужой знак или лёд рядом с вашей фигурой по прямой. Другая карта погасит запал." },
  frost: { name: "Иней", rank: 1, text: "Займите пустую клетку льдом. В начале вашего следующего хода он станет вашей фигурой." },
  thaw: { name: "Перепад", rank: 2, text: "Растопите свой лёд или заморозьте соседнюю с вами чужую фигуру на ход. Свою горящую фигуру можно спасти льдом до вашего следующего хода." },
  arc: { name: "Дуга", rank: 1, text: "Перепрыгните своей фигурой через чужой знак или лёд по прямой. Препятствие исчезнет. Через опору прыгать нельзя. При сборе этой картой ещё один урон." },
  chain: { name: "Цепь", rank: 2, text: "Соберите группу от трёх клеток, соединённых сторонами. Нужны хотя бы две свои фигуры. Лёд проводит ток и разрушается без урона. Ещё один урон за сбор." },
  breeze: { name: "Бриз", rank: 1, text: "Бесплатно сдвиньте свою фигуру на соседнюю свободную клетку, даже по диагонали. Остальные карты можно сыграть до или после." },
  wind: { name: "Вихрь", rank: 2, text: "Выберите свою фигуру и направление. Весь ряд или столбец сдвинется по кругу на одну клетку. Лёд и опоры блокируют сдвиг. При сборе этой картой ещё один урон." },
  push: { name: "Порыв", rank: 2, text: "Толкните чужую фигуру от своей и займите её место. За краем поля фигура попадёт на противоположную сторону, если там свободно." },
  anchor: { name: "Опора", rank: 1, text: "Укрепите свою фигуру или поставьте новую в пустой угол без своих соседей по стороне. Опора гасит огонь, защищает от сдвига, подмены и заморозки. Переживёт один сбор. Новая опора заменяет старую." },
  wall: { name: "Кладка", rank: 2, text: "Поставьте фигуру по прямой рядом с опорой. Укрепление перейдёт к новой фигуре." },
  corner: { name: "Угол", rank: 1, text: "Поставьте фигуру в свободный угол. При сборе этой картой ещё один урон." },
  swap: { name: "Обмен", rank: 2, text: "Поменяйте местами свою и чужую фигуры, соседние по прямой. При сборе этой картой ещё один урон." },
  leap: { name: "Скачок", rank: 2, text: "Передвиньте свою фигуру в любую свободную клетку." },
  trace: { name: "След", rank: 1, text: "Поставьте фигуру на краю поля. Оставляет один повтор." },
  ring: { name: "Звон", rank: 1, text: "Сдвиньте свою фигуру на клетку по прямой. Оставляет два повтора." },
  chord: { name: "Аккорд", rank: 2, text: "Сдвиньте свою фигуру на клетку по диагонали. Оставляет три повтора." },
} as const;

export type Card = keyof typeof CARDS;
export type Trick = Exclude<Card, "place">;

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
export type Budget = "stages" | "rising" | "single" | "double" | "answer" | "first-reply" | "triple";
export type Move = { card: Card; at: number; to?: number };
export type Kit = {
  deck: Deck;
  pile: Trick[];
  hot: boolean;
  anchor: number | null;
  echo: { at: number; left: number } | null;
  chilled: boolean;
  find: "swap" | "leap" | null;
  loan: Trick | null;
};

export type Table = {
  game: GameState;
  budget: Budget;
  round: number;
  growth: Growth;
  startingHealth: Record<Player, number>;
  bonus: boolean;
  chill: "card" | "limit" | "off";
  kits: Record<Player, Kit>;
  burning: number[];
  played: Card[];
  turnNumber: number;
  lastScoreTurn: number;
  lastCells: number[];
  repeated: number | null;
  bonusSource: Card | null;
};

export function other(side: Player): Player {
  return side === 1 ? 2 : 1;
}

export function kit(deck: Deck, rank: number, offset = 0, find = true): Kit {
  const special = DECKS[deck].cards.filter((card) => CARDS[card].rank <= rank);
  const pile: Trick[] = [...special, "step", "reply"];
  for (let i = 0, k = Math.floor(offset / 2); i < pile.length - 1; i++) {
    const n = pile.length - i;
    const j = i + k % n;
    [pile[i], pile[j]] = [pile[j], pile[i]];
    k = Math.floor(k / n);
  }
  return {
    deck, pile, hot: false, anchor: null, echo: null, chilled: false, loan: null,
    find: find && deck === "basic" && rank === 1 ? offset % 2 ? "leap" : "swap" : null,
  };
}

export function current(table: Table) {
  return table.kits[table.game.turn];
}

export function dealt(kit: Kit): Trick[] {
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
  if (!table.played.includes("place")) cards.unshift("place");
  return remaining(table) > 0 ? cards : cards.filter((card) => card === "breeze");
}
