import { CARD_PRICE, cardPackCost, STORE_PACK_SIZES } from "./card-purchase.ts";
import { cardsInCollection, isBattleCard, isStartingCard } from "./duel/catalog.ts";
import type { Trick } from "./duel/cards.ts";
import {
  awardExperience, DUPLICATE_XP, PASS_LEVELS, passLevel, pathId, pathXp, levelThreshold, PATH_LEVELS, starterXp,
  PREMIUM_MILESTONES, equipped, styleChoice, type SkinStep,
  type ElementPasses, type ElementPass, type PathClaim, type XpAward,
} from "./element-progression.ts";

export const REWARD_VERSION = 1;
const levels = [0, ...PATH_LEVELS];
export type PathReward = { level: number; choice: boolean; coins: number; claimed?: PathClaim; reached: boolean };
export type PathResult = { coins: number; earned: PathClaim[]; awards: XpAward[] };

export function fullCollection(id: string, owned: readonly Trick[]) {
  return cardsInCollection(id).every(card => owned.includes(card));
}

export function remainingStudy(pass: ElementPass, id: string) {
  if (pass.pendingPath) return 0;
  return Math.max(0, Math.ceil((levelThreshold(id, PASS_LEVELS) - pathXp(pass)) / DUPLICATE_XP));
}

function choiceLevel(id: string, level: number) {
  return level <= 1 || (id !== "regular" && (level === 3 || level === 6));
}

export function freeTrack(pass: ElementPass, id: string, owned: readonly Trick[]): PathReward[] {
  const xp = pathXp(pass);
  const current = passLevel(xp, id);
  const saved = new Map(pass.path?.earned.map(entry => [entry.level, entry]));
  const full = fullCollection(id, owned);
  return levels.map(level => {
    const claimed = saved.get(level);
    const card = choiceLevel(id, level);
    const coins = card ? (full ? CARD_PRICE : 0) : level % 10 === 0 ? 50 : level % 5 === 0 ? 25 : 10;
    return {
      level, claimed, choice: card && !full && !claimed, coins: claimed?.coins ?? coins,
      reached: !pass.pendingPath && (level === 0 ? xp >= starterXp(id) : current >= level),
    };
  });
}

export function readyRewards(pass: ElementPass, id: string, owned: readonly Trick[]) {
  return freeTrack(pass, id, owned).filter(row => row.reached && !row.claimed);
}

export function pathCommand(id: string, levels: number[], card?: Trick) {
  return { type: "take-path", collectionId: id, pathId: pathId(id), table: REWARD_VERSION, levels, ...(card ? { card } : {}) };
}

export function studyCommand(id: string, count: number) {
  return { type: "study", collectionId: id, pathId: pathId(id), table: REWARD_VERSION, count };
}

export function styleCommand(id: string, pass: ElementPass, step: SkinStep) {
  const selected = equipped(pass, id);
  const steps = selected.includes(step) ? selected.filter(value => value !== step)
    : [...selected.filter(value => step in PREMIUM_MILESTONES || value in PREMIUM_MILESTONES), step];
  return { type: "equip", collectionId: id, pathId: pathId(id), table: REWARD_VERSION, style: { v: 1, steps } };
}

function study(passes: ElementPasses, owned: readonly Trick[], id: string, count: unknown, reconcile: boolean): PathResult {
  if (typeof count !== "number" || !STORE_PACK_SIZES.some(size => size === count) ||
      !fullCollection(id, owned) || passes[id].pendingPath) throw new Error("study-unavailable");
  const units = Math.min(count, remainingStudy(passes[id], id));
  if (!reconcile && units !== count) throw new Error("study-unavailable");
  const awards = units ? awardExperience(passes, { [id]: units * DUPLICATE_XP }) : [];
  return { coins: units ? -cardPackCost(units) : 0, awards, earned: [] };
}

function rewards(pass: ElementPass, id: string, owned: readonly Trick[], levels: unknown[], card: unknown, reconcile: boolean) {
  const rows = freeTrack(pass, id, owned).filter(row => levels.includes(row.level));
  if (rows.length !== levels.length || rows.some(row => !row.reached || !reconcile && row.claimed)) {
    throw new Error("reward-unavailable");
  }
  if (card !== undefined) {
    if (rows.length !== 1 || !choiceLevel(id, rows[0].level) || !isBattleCard(card) ||
        isStartingCard(card) || !cardsInCollection(id).includes(card)) throw new Error("reward-unavailable");
    if (reconcile && owned.includes(card)) return [];
    if (!rows[0].choice || owned.includes(card)) throw new Error("reward-unavailable");
    return [{ level: rows[0].level, coins: 0, card }];
  }
  if (rows.some(row => row.choice || row.claimed?.card)) throw new Error("reward-unavailable");
  return rows.filter(row => !row.claimed).map(row => ({ level: row.level, coins: row.coins }));
}

export function applyPath(passes: ElementPasses, owned: readonly Trick[], input: Record<string, unknown>, reconcile = false): PathResult {
  const { collectionId: id, levels, card, count } = input;
  if (typeof id !== "string" || !Object.hasOwn(passes, id) || input.pathId !== pathId(id) ||
      input.table !== REWARD_VERSION) throw new Error("invalid-path");
  const pass = passes[id];
  if (input.type === "equip") {
    pass.style = styleChoice(input.style);
    return { coins: 0, awards: [], earned: [] };
  }
  if (input.type === "study") return study(passes, owned, id, count, reconcile);
  if (input.type !== "take-path" || !Array.isArray(levels) || levels.length === 0 ||
      levels.length > PASS_LEVELS + 1 || new Set(levels).size !== levels.length) throw new Error("invalid-path");
  const earned: PathClaim[] = rewards(pass, id, owned, levels, card, reconcile);
  if (earned.length) {
    const path = pass.path ?? { v: REWARD_VERSION, id: pathId(id), earned: [] };
    pass.path = { ...path, earned: [...path.earned, ...earned] };
  }
  return { earned, coins: earned.reduce((sum, row) => sum + row.coins, 0), awards: [] };
}
