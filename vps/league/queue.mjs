import { validLoadout, storedBattle } from "../../app/game/duel/catalog.ts";
import { LEGACY_RULESET, MATCH_LIMIT_MS, RULESET, supportedRules } from "../../app/game/league/match.ts";
import { distance, DAY } from "../../app/game/league/season.ts";
import { RequestError, requireSession } from "../player.mjs";
import { cooldown, standing } from "./ranking.mjs";
import { active, startGame } from "./games.mjs";
import { completePairing } from "./pairing.mjs";

const TICKET_LIFE = 18_000;
const LIMIT = 96;
const MAX_WAITING = 160;
const MAX_GROUP_WAIT_MS = 30_000;
export const LEAGUE_TICK_MS = 1000;

export function available(season, now) {
  return now >= season.start && now < season.end - MATCH_LIMIT_MS;
}

function permitted(db, player, deck) {
  const items = db.prepare("SELECT item_id FROM inventory WHERE user_id=? AND quantity>0").all(player);
  return validLoadout(deck, storedBattle(items.map(r => r.item_id)).owned);
}

function recent(db, player, now) {
  const rows = db.prepare(`SELECT b.player FROM rank_seats a JOIN rank_seats b
    ON a.match=b.match AND a.side!=b.side WHERE a.player=? AND a.finished>?
    ORDER BY a.finished DESC,a.match`).all(player, now - DAY);
  const met = new Map();
  for (const [index, row] of rows.entries()) {
    const entry = met.get(row.player) ?? { count: 0, recent: index < 2 };
    entry.count++;
    met.set(row.player, entry);
  }
  return met;
}

function candidate(a, others, now, opponents) {
  const met = opponents(a.player);
  let nearest = Infinity;
  let found = null;
  for (const b of others) {
    if (b.player === a.player) continue;
    const past = met.get(b.player);
    if (past?.count >= 3) continue;
    const repeat = past && (past.recent || opponents(b.player).get(a.player)?.recent);
    const gap = distance(a, b, now, repeat);
    if (gap >= nearest) continue;
    nearest = gap;
    found = b;
  }
  return found;
}

function validTicket(db, ticket, now) {
  try {
    const { player, login } = ticket;
    return requireSession(db, { user: player, hash: login }, now).binding &&
      permitted(db, player, JSON.parse(ticket.deck)) && !active(db, player);
  } catch (error) {
    if (error instanceof RequestError) return false;
    throw error;
  }
}

export function prune(db, season, now) {
  db.prepare("DELETE FROM rank_queue WHERE season!=? OR rules NOT IN (?,?) OR seen<=? OR ?=0")
    .run(season.id, RULESET, LEGACY_RULESET, now - TICKET_LIFE, Number(available(season, now)));
}

function sameWave(queue) {
  const first = queue[0];
  return queue.at(-1).joined - first.joined <= LEAGUE_TICK_MS &&
    queue.every(ticket => ticket.region === first.region);
}

function freshPairs(sorted, eligible) {
  const edges = sorted.map(() => []);
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (!eligible(sorted[i], sorted[j])) continue;
      edges[i].push(j);
      edges[j].push(i);
    }
    if (!edges[i].length) return null;
  }
  for (const [i, edge] of edges.entries()) {
    const gap = j => Math.abs(sorted[i].rating - sorted[j].rating);
    edge.sort((a, b) => gap(a) - gap(b));
  }
  const mate = completePairing(edges);
  return mate && mate.flatMap((j, i) => i < j ? [[sorted[i], sorted[j]]] : []);
}

function neighborPlan(queue, season, now, opponents) {
  const deadline = Math.min(queue.at(-1).joined + MAX_GROUP_WAIT_MS, season.end - MATCH_LIMIT_MS - LEAGUE_TICK_MS - 1);
  const sorted = [...queue].sort((a, b) => a.rating - b.rating || a.ping - b.ping);
  const fits = (a, b, time) => Number.isFinite(distance(a, b, time, false));
  const hasMeetings = queue.some(a => {
    const history = opponents(a.player);
    return history.size && queue.some(b => history.has(b.player));
  });
  if (hasMeetings) {
    const planAt = time => freshPairs(sorted, (a, b) => !opponents(a.player).has(b.player) && fits(a, b, time));
    const ready = planAt(now);
    if (ready || deadline <= now) return ready;
    return planAt(deadline)?.filter(([a,b]) => fits(a, b, now)) ?? null;
  }
  if (fits(sorted[0], sorted.at(-1), now)) return null;
  const ready = [];
  for (let i = 0; i < sorted.length; i += 2) {
    const a = sorted[i], b = sorted[i + 1];
    if (!fits(a, b, deadline)) return null;
    if (fits(a, b, now)) ready.push([a,b]);
  }
  return ready;
}

export function pairQueue(db, season, now) {
  prune(db, season, now);
  const incoming = db.prepare("SELECT * FROM rank_queue ORDER BY joined,ticket").all();
  for (const rules of new Set(incoming.map(ticket => ticket.rules))) {
    pairVersion(db, season, now, incoming.filter(ticket => ticket.rules === rules));
  }
}

function pairVersion(db, season, now, incoming) {
  if (incoming.length < 2) return;
  const equalPair = incoming.length === 2 && incoming[0].rating === incoming[1].rating;
  if (!equalPair && incoming.length < MAX_WAITING && now - incoming[0].joined < LEAGUE_TICK_MS &&
      available(season, now + LEAGUE_TICK_MS) && sameWave(incoming)) return;
  let room = LIMIT - db.prepare("SELECT COUNT(*) AS n FROM rank_matches WHERE finished IS NULL").get().n;
  if (room <= 0) return;
  const queue = incoming.filter(ticket => {
    if (validTicket(db, ticket, now)) return true;
    db.prepare("DELETE FROM rank_queue WHERE player=?").run(ticket.player);
    return false;
  });
  if (queue.length < 2) return;
  const waiting = new Map(queue.map(ticket => [ticket.player, ticket]));
  const cache = new Map();
  function opponents(id) {
    if (!cache.has(id)) cache.set(id, recent(db, id, now));
    return cache.get(id);
  }
  if (queue.length >= 4 && queue.length % 2 === 0 && room >= queue.length / 2 && sameWave(queue)) {
    const plan = neighborPlan(queue, season, now, opponents);
    if (plan) {
      for (const [a,b] of plan) startGame(db, season, a, b, now);
      return;
    }
  }
  for (const a of queue) {
    if (room <= 0 || waiting.size < 2) return;
    if (!waiting.has(a.player)) continue;
    const b = candidate(a, waiting.values(), now, opponents);
    if (!b) continue;
    startGame(db, season, a, b, now);
    waiting.delete(a.player);
    waiting.delete(b.player);
    room--;
  }
}

export function queueStatus(db, season, player, ticket, now) {
  const row = db.prepare("SELECT ticket,joined,deck,seen,season,rules FROM rank_queue WHERE player=?").get(player);
  if (!row || row.seen <= now - TICKET_LIFE || row.season !== season.id || !supportedRules(row.rules) || !available(season, now)) return null;
  if (ticket === row.ticket && row.seen <= now - 3_000) {
    db.prepare("UPDATE rank_queue SET seen=? WHERE player=? AND ticket=?").run(now, player, ticket);
  }
  return { ticket: row.ticket, joined: row.joined, deck: JSON.parse(row.deck) };
}

export function enqueue(db, season, session, body, now) {
  if (body.season !== season.id || !available(season, now)) throw new RequestError("season-closed", 409);
  if (!supportedRules(body.rules)) throw new RequestError("update-required", 409);
  if (typeof body.region !== "string" || !/^[a-z]{2,6}$/.test(body.region) ||
    !Number.isInteger(body.ping) || body.ping < 0 || body.ping > 10_000 ||
    !permitted(db, session.user, body.deck)) throw new RequestError("invalid-build");
  const { user, hash } = session;
  const rank = standing(db, season, user);
  if (rank.excluded || cooldown(db, user)?.until > now) throw new RequestError("rank-suspended", 409);
  prune(db, season, now);
  if (active(db, user) || queueStatus(db, season, user, null, now)) throw new RequestError("already-playing", 409);
  if (db.prepare("SELECT COUNT(*) AS n FROM rank_queue").get().n >= MAX_WAITING) throw new RequestError("queue-full", 503);
  db.prepare("INSERT INTO rank_queue VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .run(user, body.id, hash, season.id, body.rules, JSON.stringify(body.deck), body.region, body.ping, rank.rating, now, now);
}
