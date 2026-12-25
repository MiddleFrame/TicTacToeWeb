import { CARD_COLLECTION, COLLECTIONS, collectionById } from "./collections.ts";
import { cardCollection, isBattleCard, type Collectible } from "./duel/catalog.ts";
import type { Trick } from "./duel/cards.ts";
import { LEGACY_XP_PER_LEVEL, PASS_LEVELS, PROGRESSION_VERSION, levelThreshold, migrateLegacyXp, passLevel, progressionVersion, type ProgressionVersion } from "./progression-curve.ts";

export { PASS_LEVELS, PROGRESSION_VERSION, levelCost, levelProgress, levelThreshold, passLevel } from "./progression-curve.ts";

export const DUPLICATE_XP = 30;
export const LEGACY_DUPLICATE_XP = 100;
export const ROUND_XP = { win: 3, loss: 1, draw: 0 } as const;
export type RoundOutcome = keyof typeof ROUND_XP;
export type RewardTrack = "free" | "premium";
export type PathClaim = { level: number; coins: number; card?: Trick };
export type PathHistory = { v: 1; id: string; earned: PathClaim[] };
export type PassReward = { type: "currency"; currency: "coins"; amount: number };
export const SKIN_STEPS = [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;
export type SkinStep = typeof SKIN_STEPS[number];
export type PassStyle = { v: 1; steps: SkinStep[] };
export type ElementPass = {
  xp: number;
  premium: boolean;
  paidSource?: "play" | "both";
  claimed: string[];
  version?: ProgressionVersion;
  legacyXp?: number;
  practiceXp?: number;
  pendingPath?: true;
  path?: PathHistory;
  style?: PassStyle;
};
export type ElementPasses = Record<string, ElementPass>;
export type XpAward = { collectionId: string; amount: number; before: number; after: number };

export const PATH_LEVELS = Array.from({ length: PASS_LEVELS }, (_, i) => i + 1);

export function emptyPass(): ElementPass {
  return { xp: 0, premium: false, claimed: [], version: PROGRESSION_VERSION };
}

export const PREMIUM_MILESTONES = {
  40: "cardOpening",
  60: "cardAppearance",
  80: "placementAnimation",
  100: "boardAnimation",
} as const;

export function isSkinStep(step: unknown): step is SkinStep {
  return SKIN_STEPS.some(value => value === step);
}

export function styleChoice(value: unknown): PassStyle {
  const data = value as PassStyle;
  if (!data || data.v !== 1 || !Array.isArray(data.steps) || data.steps.length > 5 ||
      data.steps.filter(step => !(step in PREMIUM_MILESTONES)).length > 1 ||
      !data.steps.every(isSkinStep) || new Set(data.steps).size !== data.steps.length) {
    throw new Error("invalid-path");
  }
  return { v: 1, steps: [...data.steps] };
}

export function hasPremium(pass: ElementPass | undefined) {
  return !!pass && (pass.premium || pass.paidSource === "play");
}

export function equipped(pass: ElementPass | undefined, id: string): SkinStep[] {
  if (!pass || !hasPremium(pass)) return [];
  const level = passLevel(pathXp(pass), id);
  return pass.style ? pass.style.steps.filter(step => level >= step) : [0];
}

export function starterXp(id: string) {
  return id === "regular" ? 1 : DUPLICATE_XP;
}

export function hasRewards(pass: ElementPass, id: string) {
  const xp = pathXp(pass);
  const unlocked = passLevel(xp, id) + Number(xp >= starterXp(id));
  return (!pass.pendingPath && unlocked > (pass.path?.earned.length ?? 0)) || availableClaims(pass).length > 0;
}

function boundedXp(value: unknown, maximum: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(maximum, Math.floor(value))) : 0;
}

export function pathId(id: string) {
  return "ink." + collectionById(id).id;
}

function history(value: unknown, id: string): PathHistory {
  const data = value as PathHistory;
  if (!data || data.v !== 1 || data.id !== pathId(id) || !Array.isArray(data.earned) ||
      data.earned.length > PASS_LEVELS + 1 || new Set(data.earned.map(row => row?.level)).size !== data.earned.length ||
      !data.earned.every(row => row && Number.isInteger(row.level) && row.level >= 0 && row.level <= PASS_LEVELS &&
        Number.isSafeInteger(row.coins) && row.coins >= 0 && (!row.card || (isBattleCard(row.card) && cardCollection(row.card) === id)))) {
    throw new Error("invalid-path-history");
  }
  return { v: 1, id: data.id, earned: data.earned.map(row => ({ ...row })) };
}

export function normalizePass(value: unknown, collectionId: string): ElementPass {
  if (!value || typeof value !== "object") return emptyPass();
  const source = value as Record<string, unknown>;
  const legacy = progressionVersion(source.version) === 1;
  const legacyXp = boundedXp(legacy ? source.xp : source.legacyXp, PASS_LEVELS * LEGACY_XP_PER_LEVEL);
  const xp = legacy ? migrateLegacyXp(legacyXp, collectionId) : boundedXp(source.xp, levelThreshold(collectionId, PASS_LEVELS));
  const practiceXp = boundedXp(source.practiceXp, xp);
  return {
    xp,
    ...(source.path !== undefined ? { path: history(source.path, collectionId) } : {}),
    ...(source.style !== undefined ? { style: styleChoice(source.style) } : {}),
    ...(practiceXp ? { practiceXp } : {}),
    ...(source.pendingPath === true ? { pendingPath: true } : {}),
    premium: source.premium === true && source.paidSource !== "play",
    ...(source.paidSource === "play" || source.paidSource === "both" ? { paidSource: source.paidSource } : {}),
    claimed: Array.isArray(source.claimed) ? [...new Set(source.claimed.filter((key): key is string => typeof key === "string" && /^\d{1,3}:(free|premium)$/.test(key)))] : [],
    version: PROGRESSION_VERSION,
    ...(legacy || source.legacyXp !== undefined ? { legacyXp } : {}),
  };
}

export function normalizePasses(value: unknown): ElementPasses {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(COLLECTIONS.map(({ id }) => [id, normalizePass(source[id], id)]));
}

export function initialPasses(): ElementPasses {
  return Object.fromEntries(COLLECTIONS.map(({ id }) => [id, emptyPass()]));
}

export function claimKey(level: number, track: RewardTrack): string {
  return `${level}:${track}`;
}

const trackAccess: Record<RewardTrack, (pass: ElementPass) => boolean> = {
  free: () => true,
  premium: (pass) => pass.premium,
};

export function canClaim(pass: ElementPass, level: number, track: RewardTrack): boolean {
  return rewardsFor(pass, level, track).length > 0
    && Boolean(trackAccess[track]?.(pass)) && !pass.claimed.includes(claimKey(level, track));
}

export function rewardsFor(pass: ElementPass, level: number, track: RewardTrack): PassReward[] {
  if (!Number.isInteger(level) || level < 1 || level > PASS_LEVELS || !Object.hasOwn(trackAccess, track)) return [];
  const legacyXp = pass.version === PROGRESSION_VERSION ? pass.legacyXp ?? 0 : pass.xp;
  if (level > Math.floor(legacyXp / LEGACY_XP_PER_LEVEL)) return [];
  return [{ type: "currency", currency: "coins", amount: track === "free" ? 10 : 25 }];
}

export function availableClaims(pass: ElementPass): { level: number; track: RewardTrack }[] {
  return PATH_LEVELS.slice(0, Math.floor((pass.legacyXp ?? (pass.version === PROGRESSION_VERSION ? 0 : pass.xp)) / LEGACY_XP_PER_LEVEL)).flatMap(level => (["free", "premium"] as RewardTrack[])
    .filter((track) => canClaim(pass, level, track)).map((track) => ({ level, track })));
}

export function claimableRewards(pass: ElementPass): { keys: string[]; coins: number } {
  const claims = availableClaims(pass);
  return {
    keys: claims.map(({ level, track }) => claimKey(level, track)),
    coins: claims.reduce((total, { level, track }) => total + rewardsFor(pass, level, track)
      .reduce((rewardTotal, reward) => rewardTotal + (reward.currency === "coins" ? reward.amount : 0), 0), 0),
  };
}

export function pathXp(pass: ElementPass) {
  return Math.max(0, pass.xp - (pass.practiceXp ?? 0));
}

export function awardExperience(passes: ElementPasses, amounts: Record<string, number>, version: ProgressionVersion = PROGRESSION_VERSION, practice = false): XpAward[] {
  return Object.entries(amounts).filter(([, amount]) => amount > 0).map(([collectionId, amount]) => {
    const pass = normalizePass(passes[collectionId], collectionId);
    passes[collectionId] = pass;
    const before = practice ? pass.xp : pathXp(pass);
    let awarded = amount;
    if (version === 1) {
      const legacyBefore = pass.legacyXp ?? 0;
      pass.legacyXp = Math.min(PASS_LEVELS * LEGACY_XP_PER_LEVEL, legacyBefore + amount);
      awarded = migrateLegacyXp(pass.legacyXp, collectionId) - migrateLegacyXp(legacyBefore, collectionId);
    }
    const maximum = levelThreshold(collectionId, PASS_LEVELS);
    const after = Math.min(maximum, before + awarded);
    const eligible = practice ? pathXp(pass) : after;
    pass.xp = Math.min(maximum, pass.xp + awarded);
    if (pass.xp > eligible) pass.practiceXp = pass.xp - eligible;
    else delete pass.practiceXp;
    return { collectionId, amount: after - before, before, after };
  });
}

export function roundExperience(cards: readonly Collectible[], outcome: RoundOutcome): Record<string, number> {
  return cards.reduce<Record<string, number>>((totals, kind) => {
    const id = isBattleCard(kind) ? cardCollection(kind) : CARD_COLLECTION[kind];
    totals[id] = (totals[id] ?? 0) + ROUND_XP[outcome];
    return totals;
  }, {});
}
