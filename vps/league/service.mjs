import { LEGACY_RULESET, RULESET, validOrder } from "../../app/game/league/match.ts";
import { seasonAt } from "../../app/game/league/season.ts";
import { extendSchema, transaction } from "../sqlite.mjs";
import { digest, requireSession, RequestError } from "../player.mjs";
import { available, enqueue, LEAGUE_TICK_MS, pairQueue, queueStatus } from "./queue.mjs";
import { active, advanceGame, archivePlayed, handleOrder, history, readGame } from "./games.mjs";
import { cooldown, ladder, openSeason, rollover, standing, weekly } from "./ranking.mjs";

const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

function checkCommand(body, owner) {
  const size = Object.keys(body).length;
  if (body.v !== 1 || body.owner !== owner || !uuid(body.id)) throw new RequestError("invalid-operation");
  if (body.action === "search" && size === 9) return;
  if (body.action === "leave" && size === 5 && uuid(body.ticket) && body.id !== body.ticket) return;
  if (body.action === "play" && size === 5 && validOrder(body.order)) return;
  throw new RequestError("invalid-operation");
}

function command(db, season, session, body, now) {
  const id = session.user;
  checkCommand(body, id);
  const hash = digest(JSON.stringify(body));
  const saved = db.prepare("SELECT * FROM rank_receipts WHERE player=? AND operation=?").get(id, body.id);
  if (saved?.digest === "cancelled" && body.action === "search") return null;
  if (saved && hash !== saved.digest) throw new RequestError("operation-conflict", 409);
  if (saved) return saved.match;
  let match = null;
  if (body.action === "search") enqueue(db, season, session, body, now);
  if (body.action === "leave") {
    db.prepare("DELETE FROM rank_queue WHERE ticket=? AND player=?").run(body.ticket, id);
    db.prepare("INSERT INTO rank_receipts VALUES (?,?,'cancelled',?,NULL) ON CONFLICT(player,operation) DO NOTHING")
      .run(id, body.ticket, now);
  }
  if (body.action === "play") match = handleOrder(db, id, body.order, now);
  db.prepare("INSERT INTO rank_receipts VALUES (?,?,?,?,?)").run(id, body.id, hash, now, match);
  if (body.action === "search") pairQueue(db, season, now);
  return match;
}

function profile(db, season, player, now, enabled, rules) {
  const { rating, games, wins, losses, best, excluded, complete } = standing(db, season, player.id);
  const medals = db.prepare(`SELECT season,best,place,coins,awarded FROM rank_medals WHERE player=?
    ORDER BY awarded DESC,season DESC LIMIT 50`).all(player.id);
  const badges = db.prepare(`SELECT tier,season,earned FROM (
    SELECT tier,season,earned,row_number() OVER (PARTITION BY tier ORDER BY earned,season) AS n
    FROM rank_achievements JOIN rank_standings USING(season,player) WHERE player=? AND excluded=0)
    WHERE n=1 ORDER BY tier`).all(player.id);
  const review = db.prepare(`SELECT s.id,s.closes,r.best FROM rank_seasons s JOIN rank_standings r ON s.id=r.season
    WHERE r.player=? AND s.phase='review' ORDER BY s.number DESC LIMIT 1`).get(player.id) ?? null;
  return {
    season, rules, linked: Boolean(player.binding), code: player.code,
    active: enabled && !excluded && available(season, now), until: cooldown(db, player.id)?.until ?? 0,
    rank: { rating: Math.round(rating), games, wins, losses, best, complete },
    weekly: weekly(db, season, player.id), badges, medals, review,
  };
}

function respond(db, { session, body, url }, now) {
  const player = requireSession(db, session, now);
  const season = seasonAt(now);
  if (!body && url.searchParams.get("view") === "summary") {
    const { games, rating } = standing(db, season, player.id);
    const playing = Boolean(active(db, player.id));
    const pending = playing ? db.prepare("SELECT 1 FROM rank_seats WHERE player=? AND finished IS NULL AND joined=0").get(player.id)
      : queueStatus(db, season, player.id, null, now);
    return { v: 1, games, rating: Math.round(rating), playing, ...(pending ? { pending: true } : {}) };
  }
  const enabled = openSeason(db, season);
  const params = url.searchParams;
  const view = params.get("view") ?? "lobby";
  if (!["lobby", "tick", "ladder", "history"].includes(view)) throw new RequestError("invalid-view");
  const target = params.get("match");
  const ticket = params.get("ticket");
  const since = Number(params.get("since") ?? -1);
  if ((target && !uuid(target)) || (ticket && !uuid(ticket)) || !Number.isSafeInteger(since)) throw new RequestError("invalid-view");
  if (body && !player.binding) throw new RequestError("link-required", 403);
  if (body && !enabled && body.action !== "leave") throw new RequestError("update-required", 409);
  const committed = body && command(db, season, session, body, now);
  const queue = queueStatus(db, season, player.id, ticket, now);
  const search = body?.action === "leave" ? body.ticket : ticket;
  const requested = queue ? null : committed ?? target ?? (search &&
    db.prepare("SELECT match FROM rank_receipts WHERE player=? AND operation=?").get(player.id, search)?.match);
  const match = readGame(db, player.id, requested, requested === target ? since : -1, now, target);
  const result = { v: 1, now, queue, match, accepted: body?.id ?? null };
  if (view !== "tick" || (!queue && !match) || match?.finish) {
    const rules = params.has("rules") ? RULESET : LEGACY_RULESET;
    result.profile = profile(db, season, player, now, enabled, rules);
  }
  if (view === "ladder") result.ladder = ladder(db, season, player.id, now);
  if (view === "history") result.history = history(db, player.id);
  return result;
}

export function openLeague(db, schema, { clock = Date.now, schedule = true } = {}) {
  extendSchema(db, "league", [schema]);
  let last = 0;
  let closed = false;
  function tick() {
    if (closed) return;
    const now = clock();
    const season = seasonAt(now);
    const due = db.prepare("SELECT id FROM rank_matches WHERE finished IS NULL AND due<=? ORDER BY due LIMIT 96").all(now);
    for (const { id } of due) {
      transaction(db, () => {
        const meta = db.prepare("SELECT * FROM rank_matches WHERE id=? AND finished IS NULL AND due<=?").get(id, now);
        if (meta) advanceGame(db, meta, now);
      });
    }
    const queued = db.prepare("SELECT 1 FROM rank_queue LIMIT 1").get();
    if (queued || now - last >= 5000) {
      transaction(db, () => {
        if (openSeason(db, season) && queued) pairQueue(db, season, now);
        if (now - last >= 5000) {
          rollover(db, now);
          archivePlayed(db);
        }
      });
      if (now - last >= 5000) last = now;
    }
  }
  tick();
  const timer = schedule && setInterval(() => {
    try {
      tick();
    } catch {
      console.error("rank-clock-unavailable");
    }
  }, LEAGUE_TICK_MS).unref();
  return {
    tick,
    request(context) {
      if (closed) throw new RequestError("service-closed", 503);
      return transaction(db, () => respond(db, context, clock()));
    },
    close() {
      closed = true;
      if (timer) clearInterval(timer);
    },
  };
}
