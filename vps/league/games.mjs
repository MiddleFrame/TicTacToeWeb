import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { awardExperience, roundExperience } from "../../app/game/element-progression.ts";
import { ABSENT_MS, giveOrder, runClock, startMatch, viewMatch } from "../../app/game/league/match.ts";
import { RequestError, writeProgress } from "../player.mjs";
import { settleRating, startStanding } from "./ranking.mjs";

const entropy = () => randomBytes(16).toString("hex");
const JOIN_MS = 15_000;

function journal(db, id, step, now, action) {
  db.prepare("INSERT INTO rank_events VALUES (?,?,?)").run(id, step, JSON.stringify({ v: 1, now, ...action }));
}

export function startGame(db, season, a, b, now) {
  if (a.rules !== b.rules) throw new RequestError("update-required", 409);
  const [x,o] = randomInt(2) ? [a,b] : [b,a];
  const seats = { 1: JSON.parse(x.deck), 2: JSON.parse(o.deck) };
  const seed = entropy();
  const match = startMatch(randomUUID(), seats, seed, now, x.rules);
  db.prepare(`INSERT INTO rank_matches (id,season,week,rules,opened,due,state) VALUES (?,?,?,?,?,?,?)`)
    .run(match.id, season.id, season.week, match.rules, now, now + JOIN_MS, JSON.stringify(match));
  for (const [i, ticket] of [x,o].entries()) {
    startStanding(db, season, ticket.player, now);
    db.prepare(`INSERT INTO rank_seats (match,player,side,seen,before) VALUES (?,?,?,?,?)`)
      .run(match.id, ticket.player, i + 1, ticket.seen, ticket.rating);
    db.prepare("DELETE FROM rank_queue WHERE ticket=?").run(ticket.ticket);
    db.prepare("UPDATE rank_receipts SET match=? WHERE player=? AND operation=?").run(match.id, ticket.player, ticket.ticket);
  }
  journal(db, match.id, 0, now, { start: seats, seed, rules: match.rules });
  return match.id;
}

function readSeats(db, match) {
  return db.prepare(`SELECT s.*,p.public_code AS code,u.status FROM rank_seats s
    JOIN profiles p ON p.user_id=s.player JOIN users u ON u.id=s.player WHERE s.match=? ORDER BY s.side`).all(match);
}

const latest = "SELECT match FROM rank_seats WHERE player=? AND finished IS NOT NULL ORDER BY finished DESC,match LIMIT 50";

function discardPastHistory(db, match) {
  const seats = db.prepare("SELECT player FROM rank_seats WHERE match=?").all(match);
  const kept = db.prepare("SELECT 1 FROM (" + latest + ") WHERE match=?");
  if (!seats.some(({ player }) => kept.get(player, match))) {
    db.prepare("DELETE FROM rank_matches WHERE id=? AND archived=1").run(match);
  }
}

export function archivePlayed(db) {
  const rows = db.prepare(`SELECT m.id,m.state FROM rank_seasons s JOIN rank_matches m ON m.season=s.id
    WHERE s.phase='paid' AND m.archived=0 AND m.finished IS NOT NULL LIMIT 24`).all();
  for (const row of rows) {
    const { seats, rounds } = JSON.parse(row.state);
    db.prepare("UPDATE rank_matches SET state=?,archived=1 WHERE id=?").run(JSON.stringify({ seats, rounds }), row.id);
    db.prepare("DELETE FROM rank_events WHERE match=?").run(row.id);
    discardPastHistory(db, row.id);
  }
}

function credit(db, match, seats, now) {
  const winner = match.rounds.at(-1);
  const operation = "server/league/v1/round/" + match.id + "/" + match.rounds.length;
  for (const seat of seats) {
    const { player, side } = seat;
    const outcome = winner ? side === winner ? "win" : "loss" : "draw";
    const xp = roundExperience(match.seats[side].build.flat(), outcome);
    const { awards } = writeProgress(db, player, operation, now, state => ({ awards: awardExperience(state.passes, xp) }));
    const history = JSON.parse(seat.awards);
    db.prepare("UPDATE rank_seats SET awards=? WHERE match=? AND side=?")
      .run(JSON.stringify([...history, awards]), match.id, side);
  }
}

function persist(db, meta, seats, previous, match, now, action) {
  if (match === previous) return;
  journal(db, match.id, match.step, now, action);
  const finished = match.finish ? now : null;
  const checkAt = finished || seats.every(s => s.joined) ? match.due : Math.min(match.due, match.opened + JOIN_MS);
  const flagged = match.finish && (now - match.opened < 45_000 || match.step < 12);
  const updated = db.prepare(`UPDATE rank_matches SET state=?,due=?,finished=?,reason=?,winner=?,review=?
    WHERE id=? AND finished IS NULL`).run(JSON.stringify(match), checkAt, finished, match.finish,
      match.table.game.gameWinner, flagged ? 1 : 0, match.id);
  if (!updated.changes) throw new RequestError("stale-order", 409);
  if (match.rounds.length > previous.rounds.length) credit(db, match, seats, now);
  if (!match.finish) return;
  if (match.finish !== "aborted") settleRating(db, match, meta, seats, now);
  db.prepare("UPDATE rank_seats SET finished=?,after=COALESCE(after,before) WHERE match=?").run(now, match.id);
  for (const seat of seats) {
    const past = db.prepare(`SELECT match FROM rank_seats WHERE player=? AND finished IS NOT NULL
      ORDER BY finished DESC,match LIMIT 1 OFFSET 50`).get(seat.player);
    if (past) discardPastHistory(db, past.match);
  }
}

export function advanceGame(db, meta, now) {
  const seats = readSeats(db, meta.id);
  const previous = JSON.parse(meta.state);
  const missing = seats.length !== 2 || seats.some(seat => seat.status !== "active" || !seat.joined);
  if (!missing && now < previous.due) {
    db.prepare("UPDATE rank_matches SET due=? WHERE id=?").run(previous.due, meta.id);
    return;
  }
  const abandoned = missing || seats.every(seat => seat.seen < now - 20_000) || now > previous.due + 10_000;
  const seed = entropy();
  const seen = seats.find(seat => seat.side === previous.table.game.turn)?.seen;
  const match = runClock(previous, now, seed, abandoned, seen);
  persist(db, meta, seats, previous, match, now, { clock: true, seed, abandoned, seen });
}

function join(db, seat, now) {
  db.prepare("UPDATE rank_seats SET joined=1,seen=? WHERE player=? AND match=?").run(now, seat.player, seat.match);
  seat.joined = 1;
  seat.seen = now;
}

export function handleOrder(db, player, order, now) {
  const meta = db.prepare("SELECT * FROM rank_matches WHERE id=? AND finished IS NULL").get(order.match);
  if (!meta) throw new RequestError("stale-order", 409);
  const seats = readSeats(db, meta.id);
  const seat = seats.find(s => s.player === player);
  if (!seat || seats.some(s => s.status !== "active")) throw new RequestError("stale-order", 409);
  const { side } = seat;
  if (now >= meta.opened + JOIN_MS && seats.some(s => !s.joined)) {
    advanceGame(db, meta, now);
    return meta.id;
  }
  const previous = JSON.parse(meta.state);
  const roll = randomInt(0x100000000);
  const match = giveOrder(previous, side, order, now, roll);
  if (!match) throw new RequestError("stale-order", 409);
  if (!seat.joined) join(db, seat, now);
  persist(db, meta, seats, previous, match, now, { order, side, roll });
  return match.id;
}

export function active(db, player) {
  return db.prepare("SELECT match FROM rank_seats WHERE player=? AND finished IS NULL").get(player)?.match;
}

function entry(row, seat, opponent) {
  const game = JSON.parse(row.state);
  return {
    id: row.id, season: row.season, rules: row.rules, opened: row.opened, ended: row.finished, reason: row.reason,
    side: seat.side, winner: row.winner, rounds: game.rounds,
    before: Math.round(seat.before), after: Math.round(seat.after), coins: seat.coins,
    opponent: opponent?.code ?? null, builds: game.seats, awards: JSON.parse(seat.awards),
  };
}

export function history(db, player) {
  const games = db.prepare(`SELECT m.* FROM (${latest}) s JOIN rank_matches m ON m.id=s.match
    ORDER BY m.finished DESC,m.id`).all(player);
  return games.map(row => {
    const [a,b] = readSeats(db, row.id);
    return a.player === player ? entry(row, a, b) : entry(row, b, a);
  });
}

export function readGame(db, player, target, since, now, acknowledged) {
  const live = active(db, player);
  const id = live ?? target;
  if (!id) return null;
  if (live) {
    const due = db.prepare("SELECT * FROM rank_matches WHERE id=? AND due<=? AND finished IS NULL").get(id, now);
    if (due) advanceGame(db, due, now);
  }
  const seats = readSeats(db, id);
  const seat = seats.find(s => s.player === player);
  if (!seat || seats.length !== 2) return null;
  const opponent = seats[2 - seat.side];
  if (!seat.finished && (seat.joined ? seat.seen + 2_500 <= now : id === acknowledged)) join(db, seat, now);
  const row = db.prepare("SELECT * FROM rank_matches WHERE id=?").get(id);
  if (row.archived) return null;
  const game = JSON.parse(row.state);
  const from = id === target && since >= 0 && since <= game.step ? since : Math.max(-1, game.step - 2);
  const view = viewMatch(game, seat.side, from);
  const result = row.finished ? entry(row, seat, opponent) : null;
  if (result?.coins) {
    const reward = db.prepare(`SELECT balance_after FROM reward_ledger
      WHERE user_id=? AND created_at=? AND currency='coins' AND reason='rank-week' AND amount=?`)
      .get(player, row.finished, result.coins);
    if (reward) result.wallet = reward.balance_after;
  }
  return {
    ...view, opponent: opponent.code, online: opponent.seen + ABSENT_MS > now,
    awards: JSON.parse(seat.awards), result,
  };
}
