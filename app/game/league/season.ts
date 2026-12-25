export const DAY = 86_400_000;
export const SEASON_LENGTH = 56 * DAY;
export const SEASON_START = 1_798_156_800_000;
export const REVIEW_MS = 3 * DAY;
export const PLACEMENTS = 10;
export const TOP_GAMES = 30;
export const SEASON_REWARDS = 1;
export const WEEKLY_GOALS = { played: 5, wins: 3, coins: 50 } as const;
export const RATING_SCALE = 173.7178;
export const LEAGUES = ["bronze", "silver", "gold", "platinum", "diamond", "master"] as const;
export type Rating = { rating: number; deviation: number; volatility: number };
export type Result = { opponent: Rating; score: 0 | 0.5 | 1 };
export type Season = { number: number; id: string; start: number; end: number; week: number };
export const INITIAL: Rating = { rating: 1500, deviation: 350, volatility: 0.06 };

export function seasonAt(now: number): Season {
  const offset = Math.max(0, Math.floor((now - SEASON_START) / SEASON_LENGTH));
  const start = SEASON_START + offset * SEASON_LENGTH;
  const week = 1 + Math.max(0, Math.floor((now - start) / (7 * DAY)));
  return { number: offset + 1, id: "ink-" + (offset + 1), start, end: start + SEASON_LENGTH, week };
}

export function resetRating(old: Rating, elapsed = 1): Rating {
  return {
    rating: INITIAL.rating + (old.rating - INITIAL.rating) * (0.65 ** elapsed),
    deviation: Math.min(INITIAL.deviation, Math.sqrt(old.deviation ** 2 + elapsed * 170 ** 2)),
    volatility: old.volatility,
  };
}

function volatility(sigma: number, phi: number, variance: number, delta: number) {
  const tau = 0.5;
  const a = Math.log(sigma ** 2);
  const sum = phi ** 2 + variance;
  const gap = delta ** 2 - sum;
  const f = (x: number) => {
    const e = Math.exp(x);
    return e * (gap - e) / (2 * (sum + e) ** 2) - (x - a) / (tau ** 2);
  };
  let left = a;
  let right = gap > 0 ? Math.log(gap) : a - tau;
  while (gap <= 0 && f(right) < 0) right -= tau;
  let low = f(left);
  let high = f(right);
  for (let i = 0; i < 80 && Math.abs(right - left) > 1e-6; i++) {
    const next = left + (left - right) * low / (high - low);
    const value = f(next);
    if (value * high <= 0) {
      left = right;
      low = high;
    } else {
      low /= 2;
    }
    right = next;
    high = value;
  }
  return Math.exp(left / 2);
}

export function updateRating(current: Rating, results: Result[]): Rating {
  const phi = current.deviation / RATING_SCALE;
  let weight = 0;
  let gain = 0;
  for (const { opponent, score } of results) {
    const g = 1 / Math.sqrt(1 + 3 * (opponent.deviation / RATING_SCALE / Math.PI) ** 2);
    const expected = 1 / (1 + Math.exp(g * (opponent.rating - current.rating) / RATING_SCALE));
    weight += g ** 2 * expected * (1 - expected);
    gain += g * (score - expected);
  }
  const sigma = weight ? volatility(current.volatility, phi, 1 / weight, gain / weight) : current.volatility;
  const squared = 1 / (1 / (phi ** 2 + sigma ** 2) + weight);
  return {
    rating: current.rating + RATING_SCALE * squared * gain,
    deviation: Math.min(INITIAL.deviation, RATING_SCALE * Math.sqrt(squared)),
    volatility: sigma,
  };
}

export function division(rating: number) {
  const band = Math.max(0, Math.floor((Math.round(rating) - 1050) / 50));
  const tier = Math.min(5, Math.floor(band / 4));
  return { tier, league: LEAGUES[tier], division: tier === 5 ? null : 4 - band % 4 };
}

export function seasonCoins(best: number, position: number | null) {
  const medal = best < 0 ? 0 : (best + 1) * 50;
  if (!position || position > 100) return medal;
  return medal + (position === 1 ? 500 : position <= 10 ? 250 : 100);
}

export function weeklyCoins(played: number, wins: number) {
  const goals = WEEKLY_GOALS;
  return goals.coins * (Number(played >= goals.played) + Number(wins >= goals.wins));
}

export type Ticket = { rating: number; joined: number; region: string; ping: number };

export function distance(a: Ticket, b: Ticket, now: number, repeat: boolean) {
  const wait = now - Math.min(a.joined, b.joined);
  const spread = Math.abs(a.rating - b.rating);
  if (spread > Math.min(650, 90 + 60 * Math.floor(wait / 10_000)) || (repeat && wait < 30_000)) return Infinity;
  return spread + (repeat ? 1000 : 0) + (a.region === b.region ? 0 : 35)
    + Math.min(150, Math.abs(a.ping - b.ping) / 3) - Math.min(60, (now - b.joined) / 1000);
}
