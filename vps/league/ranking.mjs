import { DAY, INITIAL, PLACEMENTS, REVIEW_MS, SEASON_REWARDS, TOP_GAMES, division, resetRating, seasonCoins, updateRating, weeklyCoins } from "../../app/game/league/season.ts";
import { RULESET, supportedRules } from "../../app/game/league/match.ts";
import { digest, writeProgress } from "../player.mjs";

export function standing(db, season, id) {
  const row = db.prepare("SELECT * FROM rank_standings WHERE season=? AND player=?").get(season.id, id);
  if (row) return row;
  const previous = db.prepare(`SELECT a.*,s.number FROM rank_standings a JOIN rank_seasons s ON a.season=s.id
    WHERE a.player=? AND s.number<? ORDER BY s.number DESC LIMIT 1`).get(id, season.number);
  const rating = previous ? resetRating(previous, season.number - previous.number) : INITIAL;
  return { ...rating, games: 0, wins: 0, losses: 0, complete: 0, best: -1, excluded: 0 };
}

export function startStanding(db, season, player, now) {
  const { rating, deviation, volatility } = standing(db, season, player);
  db.prepare(`INSERT INTO rank_standings (season,player,rating,deviation,volatility,touched)
    VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(season.id, player, rating, deviation, volatility, now);
}

function snapshot(db, id, now) {
  db.prepare("DELETE FROM rank_ladder WHERE season=?").run(id);
  db.prepare(`INSERT INTO rank_ladder (season,player,place,rating,games)
    SELECT season,player,ROW_NUMBER() OVER (ORDER BY rating DESC,wins DESC,touched,player),rating,games
    FROM rank_standings s JOIN users u ON u.id=s.player
    WHERE season=? AND games>=? AND complete>0 AND excluded=0 AND u.status='active' AND
    (ROUND(rating)<2050 OR (SELECT COUNT(*) FROM rank_seats h JOIN rank_matches m ON m.id=h.match
      WHERE h.player=s.player AND h.finished>=? AND m.season=s.season AND m.reason='score')>=5)`)
    .run(id, PLACEMENTS, now - 14 * DAY);
  db.prepare("UPDATE rank_seasons SET refreshed=? WHERE id=?").run(now, id);
}

function issueMedals(db, season, now) {
  const rows = db.prepare(`SELECT s.player,s.best,s.complete,l.place FROM rank_standings s
    JOIN users u ON u.id=s.player LEFT JOIN rank_ladder l ON l.player=s.player AND l.season=s.season
    LEFT JOIN rank_medals a ON a.player=s.player AND a.season=s.season
    WHERE s.season=? AND s.excluded=0 AND u.status='active' AND s.best>=0 AND a.player IS NULL
    ORDER BY s.player LIMIT 32`).all(season.id);
  for (const { player, best, place, complete } of rows) {
    const coins = seasonCoins(best, complete >= TOP_GAMES ? place : null);
    writeProgress(db, player, "server/league/v1/season/" + season.id + "/" + digest(player), now, () => ({ coins, reason: "rank-season" }));
    db.prepare("INSERT INTO rank_medals VALUES (?,?,?,?,?,?)").run(season.id, player, best, place, coins, now);
  }
  if (rows.length < 32) db.prepare("UPDATE rank_seasons SET phase='paid' WHERE id=?").run(season.id);
}

export function openSeason(db, season) {
  db.prepare(`INSERT INTO rank_seasons (id,number,opens,closes,rules,rewards) VALUES (?,?,?,?,?,?)
    ON CONFLICT(id) DO NOTHING`).run(season.id, season.number, season.start, season.end, RULESET, SEASON_REWARDS);
  const stored = db.prepare("SELECT * FROM rank_seasons WHERE id=?").get(season.id);
  return supportedRules(stored.rules) && stored.rewards === SEASON_REWARDS && stored.number === season.number &&
    stored.opens === season.start && stored.closes === season.end && stored.phase === "open";
}

export function rollover(db, now) {
  const rows = db.prepare("SELECT * FROM rank_seasons WHERE phase!='paid' AND closes<=? AND rewards=? ORDER BY closes LIMIT 2").all(now, SEASON_REWARDS);
  for (const season of rows) {
    if (db.prepare("SELECT 1 FROM rank_matches WHERE season=? AND finished IS NULL").get(season.id)) continue;
    if (season.phase === "open") {
      snapshot(db, season.id, season.closes);
      db.prepare("UPDATE rank_seasons SET phase='review' WHERE id=?").run(season.id);
    }
    if (now < season.closes + REVIEW_MS) continue;
    if (!db.prepare("SELECT 1 FROM rank_medals WHERE season=?").get(season.id)) snapshot(db, season.id, season.closes);
    issueMedals(db, season, now);
  }
}

export function ladder(db, season, player, now) {
  const { refreshed } = db.prepare("SELECT refreshed FROM rank_seasons WHERE id=?").get(season.id);
  if (now - refreshed > 60_000) snapshot(db, season.id, now);
  const place = db.prepare("SELECT place FROM rank_ladder WHERE season=? AND player=?").get(season.id, player)?.place ?? null;
  const places = db.prepare(`SELECT place,p.public_code AS code,ROUND(rating) AS rating,games
    FROM rank_ladder l JOIN profiles p ON l.player=p.user_id WHERE l.season=?
    AND (place<=100 OR ABS(place-?)<=2) ORDER BY place`).all(season.id, place);
  return { place, places };
}

export function weekly(db, season, player) {
  return db.prepare("SELECT played,wins,coins FROM rank_weekly WHERE season=? AND player=? AND week=?")
    .get(season.id, player, season.week) ?? { played: 0, wins: 0, coins: 0 };
}

function weekReward(db, meta, player, win, now) {
  const result = weekly(db, { id: meta.season, week: meta.week }, player);
  const played = result.played + 1;
  const wins = result.wins + Number(win);
  const coins = weeklyCoins(played, wins);
  db.prepare(`INSERT INTO rank_weekly VALUES (?,?,?,?,?,?) ON CONFLICT(season,player,week)
    DO UPDATE SET played=excluded.played,wins=excluded.wins,coins=excluded.coins`)
    .run(meta.season, player, meta.week, played, wins, coins);
  if (coins <= result.coins) return 0;
  const operation = "server/league/v1/week/" + meta.season + "/" + meta.week + "/" + coins + "/" + digest(player);
  return writeProgress(db, player, operation, now, () => ({ coins: coins - result.coins, reason: "rank-week" })).coins;
}

export function cooldown(db, player) {
  return db.prepare("SELECT * FROM rank_cooldown WHERE player=?").get(player);
}

function discipline(db, player, now) {
  const prior = cooldown(db, player);
  const strikes = 1 + (prior && prior.touched + DAY > now ? prior.strikes : 0);
  const delay = [0, 5, 30, 120, 1440][Math.min(4, strikes - 1)];
  db.prepare("INSERT OR REPLACE INTO rank_cooldown VALUES (?,?,?,?)").run(player, strikes, now, now + delay * 60_000);
}

export function settleRating(db, match, meta, seats, now) {
  const season = { id: meta.season };
  const lookup = (seat) => standing(db, season, seat.player);
  const scores = seats.map(lookup);
  const { gameWinner } = match.table.game;
  const complete = match.finish === "score";
  const update = db.prepare(`UPDATE rank_standings SET rating=?,deviation=?,volatility=?,games=games+1,
    wins=wins+?,losses=losses+?,complete=complete+?,best=MAX(best,?),touched=? WHERE player=? AND season=?`);
  for (const [i, seat] of seats.entries()) {
    const { player, side } = seat;
    const score = gameWinner === null ? 0.5 : Number(gameWinner === side);
    const current = scores[i];
    const { rating, deviation, volatility } = updateRating(current, [{ opponent: scores[1-i], score }]);
    const best = current.games + 1 >= PLACEMENTS && (complete || current.complete) ? division(rating).tier : -1;
    if (best >= 0) db.prepare("INSERT INTO rank_achievements VALUES (?,?,?,?) ON CONFLICT DO NOTHING")
      .run(meta.season, player, best, now);
    update.run(rating, deviation, volatility, Number(score === 1), Number(score === 0), Number(complete),
      best, now, player, meta.season);
    const coins = complete ? weekReward(db, meta, player, score === 1, now) : 0;
    db.prepare("UPDATE rank_seats SET after=?,coins=? WHERE match=? AND side=?").run(rating, coins, meta.id, side);
    if (complete) db.prepare("DELETE FROM rank_cooldown WHERE player=?").run(player);
    else if (!score && (match.finish === "timeout" || now - match.opened < 60_000)) discipline(db, player, now);
  }
  db.prepare("UPDATE rank_seasons SET refreshed=0 WHERE id=?").run(meta.season);
}
