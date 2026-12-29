import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { seededDecision } from "../../app/game/duel/bot.ts";
import { battleCollection, loadout } from "../../app/game/duel/catalog.ts";
import { giveOrder, runClock, startMatch, RULESET, TURN_MS } from "../../app/game/league/match.ts";
import { DAY, SEASON_START, REVIEW_MS, seasonAt, distance } from "../../app/game/league/season.ts";
import { gameStore, addPlayer } from "../helpers/season-store.mjs";
import { openLeague } from "../../vps/league/service.mjs";

const schema = readFileSync(new URL("../../vps/league/001.sql", import.meta.url), "utf8");
const plain = loadout(battleCollection([]), "x");

function basicOpening(match) {
  const { kits } = match.recent.at(-1).table;
  const card = kits[1].draw.cards.find(c => ["corner", "center", "rim"].includes(c));
  assert.ok(card);
  return { move: { card, at: card === "rim" ? 1 : 0 } };
}

function game(t, file) {
  let db;
  let league;
  let now = SEASON_START + DAY;
  function restart() {
    league?.close();
    if (file) db?.close();
    if (!db || file) db = gameStore(t, file);
    league = openLeague(db, schema, { clock: () => now, schedule: false });
  }
  restart();
  t.after(() => league.close());
  const a = addPlayer(db, "one");
  const b = addPlayer(db, "two");
  const c = addPlayer(db, "third");
  function request({ session }, body, query = {}) {
    const url = new URL("https://example.invalid/api/league");
    for (const [k,v] of Object.entries(query)) url.searchParams.set(k, v);
    return JSON.parse(JSON.stringify(league.request({ session, url, body })));
  }
  const input = (p, action, fields) => ({ v: 1, id: crypto.randomUUID(), owner: p.id, action, ...fields });
  const search = (p, deck = plain) => input(p, "search", { season: seasonAt(now).id, rules: RULESET, deck, region: "eu", ping: 47 });
  const order = (p, match, command) => input(p, "play", { order: { v: 1, step: match.step, match: match.id, command } });
  function pair() {
    const ticket = search(a);
    assert.equal(request(a, ticket).queue.ticket, ticket.id);
    const second = search(b);
    request(b, second);
    for (let i = 0; i < 10 && request(a, null, { ticket: ticket.id }).queue; i++) {
      request(b, null, { ticket: second.id });
      advance(10_000);
    }
    const { match } = request(a);
    const x = match.side === 1 ? a : b;
    return { match, ticket, x, o: x === a ? b : a };
  }
  function advance(delta, tick = true) {
    now += delta;
    if (tick) league.tick();
  }
  return { a,b,c, request, input, get db() { return db; }, get now() { return now; }, order, search, pair, restart, advance };
}

function arrivals(context, ratings, prepare, stagger = 0, tickBefore) {
  const { db, now, request, search, advance } = context;
  const season = seasonAt(now).id;
  const players = ratings.map((rating, i) => {
    const player = addPlayer(db, "rank-" + i);
    db.prepare(`INSERT INTO rank_standings (season,player,rating,deviation,volatility,touched)
      VALUES (?,?,?,70,0.06,?)`).run(season, player.id, rating, now);
    return player;
  });
  prepare?.(players);
  return players.map((player, i) => {
    if (i && stagger) advance(stagger, i === tickBefore);
    const body = search(player);
    request(player, body);
    return { player, body };
  });
}

test("a burst of searches leaves both ends of a rating range a compatible opponent", t => {
  const context = game(t);
  const { advance, request, db } = context;
  const players = arrivals(context, [1100, 1210, 1230, 1310, 1390, 1470, 1550, 1630, 1710, 1820]);
  advance(1000);
  const active = () => db.prepare("SELECT COUNT(*) AS n FROM rank_matches WHERE finished IS NULL").get().n;
  const firstWave = active();
  advance(8999);
  const beforeWidening = active();
  advance(1);
  assert.equal(active(), 5);
  assert.deepEqual([firstWave, beforeWidening], [3, 3]);
  for (const [i, { player, body }] of players.entries()) {
    const { match } = request(player, null, { ticket: body.id });
    assert.equal(match.opponent, players[i ^ 1].player.code);
    assert.equal(request(player, body).match.id, match.id);
  }
  assert.equal(active(), 5);
});

test("a whole group can wait for the first widening without stranding either end", t => {
  const context = game(t);
  const { advance, request, db } = context;
  const players = arrivals(context, [1100, 1210, 1230, 1325, 1390, 1485, 1550, 1645, 1710, 1820], undefined, 20);
  for (let i = 0; i < 10; i++) advance(1000);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_matches").get().n, 5);
  for (const [i, { player }] of players.entries()) assert.equal(request(player).match.opponent, players[i ^ 1].player.code);
});

test("a group that cannot wait for widening before cutoff still gets the compatible match", t => {
  const context = game(t);
  const { advance, request } = context;
  advance(seasonAt(context.now).end - context.now - 45 * 60_000 - 5000);
  const [,b,c] = arrivals(context, [1100, 1210, 1230, 1340]);
  advance(1000);
  assert.equal(request(b.player).match.opponent, c.player.code);
});

test("the scheduler recomputes an incomplete group on cancellation and rejects expired ownership", t => {
  for (const removed of ["cancel", "lost"]) {
    const context = game(t);
    const { advance, request, input, db } = context;
    const [a,b,c,d] = arrivals(context, [1100, 1210, 1230, 1340]);
    advance(1000);
    assert.equal(request(b.player).match, null);
    if (removed === "cancel") request(a.player, input(a.player, "leave", { ticket: a.body.id }));
    else db.prepare("DELETE FROM identities WHERE user_id=?").run(a.player.id);
    advance(1000);
    assert.equal(request(b.player).match.opponent, c.player.code);
    assert.equal(request(d.player).match, null);
    assert.equal(request(a.player).queue, null);
  }
});

test("the scheduler forms the remaining valid group before deciding whom to match", t => {
  for (const removed of [1,2]) {
    const context = game(t);
    const { db, advance, request } = context;
    const candidates = arrivals(context, [680, 790, 900, 1170, 1190, 1460, 1480, 1750].slice(2 - removed), undefined, 20);
    if (removed === 2) advance(1000);
    for (const { player } of candidates.splice(0, removed)) {
      db.prepare("DELETE FROM identities WHERE user_id=?").run(player.id);
    }
    for (let i = 1; i <= 30; i++) {
      advance(1000);
      if (i % 5 === 0) {
        for (const { player, body } of candidates) request(player, null, { ticket: body.id });
      }
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_matches").get().n, 3);
    for (const [i, { player }] of candidates.entries()) {
      assert.equal(request(player).match.opponent, candidates[i ^ 1].player.code);
    }
  }
});

test("the last compatible pair before the season cutoff does not wait past it", t => {
  const context = game(t);
  const { advance, request } = context;
  advance(seasonAt(context.now).end - context.now - 45 * 60_000 - 100);
  const [a,b] = arrivals(context, [1500, 1530]);
  assert.equal(request(a.player).match?.opponent, b.player.code);
});

test("a later arrival does not restart the window of the first pending ticket", t => {
  const context = game(t);
  const { advance, request } = context;
  const [a,b] = arrivals(context, [1500, 1530], undefined, 600);
  advance(399);
  assert.equal(request(a.player).match, null);
  advance(1);
  assert.equal(request(a.player).match?.opponent, b.player.code);
});

test("a queued search can be cancelled or lose its owner before the first matching tick", t => {
  const context = game(t);
  const { advance, request, db, input } = context;
  const [a,b,c,d] = arrivals(context, [1400, 1450, 1510, 1570]);
  request(a.player, input(a.player, "leave", { ticket: a.body.id }));
  db.prepare("DELETE FROM identities WHERE user_id=?").run(d.player.id);
  advance(1000);
  advance(1000);
  assert.equal(request(a.player, a.body).match, null);
  assert.equal(request(b.player).match.opponent, c.player.code);
  assert.equal(request(c.player).match.opponent, b.player.code);
  assert.equal(request(d.player).match, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_seats").get().n, 2);
});

test("the menu can offer resume without keeping a disconnected match alive or leaking either seat", t => {
  const { a, b, request, order, pair, db, advance } = game(t);
  const summary = () => request(a, null, { view: "summary" });
  assert.deepEqual(summary(), { v: 1, games: 0, rating: 1500, playing: false });
  const { match } = pair();
  assert.equal(summary().pending, true);
  request(a, null, { match: match.id });
  const seen = () => db.prepare("SELECT seen FROM rank_seats WHERE player=?").get(a.id).seen;
  const start = seen();
  advance(9500);
  assert.deepEqual(summary(), { v: 1, games: 0, rating: 1500, playing: true });
  assert.equal(seen(), start);
  request(b, order(b, match, { resign: true }));
  assert.equal(summary().playing, false);
  assert.ok(summary().rating > 1500);
});

test("a leave arriving before its search cannot start a phantom match, even on replay", t => {
  const { a, b, request, input, search } = game(t);
  const searchA = search(a);
  const cancel = input(a, "leave", { ticket: searchA.id });
  assert.throws(() => request(a, { ...cancel, id: cancel.ticket }), /invalid-operation/);
  request(a, cancel);
  request(a, cancel);
  request(b, search(b));
  assert.equal(request(a, searchA).match, null);
  assert.equal(request(a, searchA).queue, null);
  assert.ok(request(b).queue);
  assert.ok(request(a, search(a)).match);
  assert.ok(request(a, cancel).match);
});

test("ranked uses owned cards, current rules, one live session and an idempotent expiring search", t => {
  const { db,a,b,request,input,search,advance } = game(t);
  const draft = structuredClone(plain);
  draft.build[0][0] = "cut";
  assert.throws(() => request(a, search(a, draft)), /invalid-build/);
  assert.throws(() => request(a, { ...search(a), rules: "old" }), /update-required/);
  assert.throws(() => request(a, { ...search(a), season: "ink-2" }), /season-closed/);
  assert.throws(() => request(a, { ...search(a), result: "win" }), /invalid-operation/);
  assert.throws(() => request(a, search(b)), /invalid-operation/);
  const first = search(a);
  request(a, first);
  assert.throws(() => request(a, search(a)), /already-playing/);
  assert.throws(() => request(a, { ...first, ping: 99 }), /operation-conflict/);
  request(a, input(a, "leave", { ticket: first.id }));
  assert.equal(request(a, first).queue, null);
  const newTicket = request(a, search(a)).queue.ticket;
  request(a, input(a, "leave", { ticket: first.id }));
  advance(15_000);
  assert.equal(request(a, null, { ticket: newTicket }).queue.ticket, newTicket);
  advance(17_000);
  assert.ok(request(a).queue);
  advance(1200);
  assert.equal(request(a).queue, null);
  request(a, search(a));
  db.prepare("DELETE FROM identities WHERE user_id=?").run(a.id);
  assert.ok(request(b, search(b)).queue);
  assert.equal(request(a).queue, null);
  assert.throws(() => request(a, search(a)), /link-required/);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(b.id);
  assert.throws(() => request(b), /unauthorized/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_queue").get().n, 0);
});

test("seats are private and server checks turn, deck, command and receipt across a real SQLite restart", t => {
  const dir = mkdtempSync(join(tmpdir(), "rank-"));
  const file = join(dir, "league.sqlite");
  const context = game(t, file);
  const { a,b,c,pair,request,restart,order,search } = context;
  const { match, x, o, ticket } = pair();
  const query = { view: "tick", match: match.id, since: 0 };
  assert.equal(request(a, ticket).match.id, match.id);
  assert.equal(request(c, null, query).match, null);
  assert.throws(() => request(b, search(b)), /already-playing/);
  const move = basicOpening(request(x).match);
  for (const outsider of [o,c]) assert.throws(() => request(outsider, order(outsider, match, move)), /stale-order/);
  assert.throws(() => request(x, order(x, match, { move: { card: "spark", at: 0 } })), /stale-order/);
  const first = order(x, match, move);
  const view = request(x, first, query).match;
  assert.equal(view.step, 2);
  assert.equal(view.recent.length, 2);
  assert.equal(view.recent[0].table.kits[2].draw, null);
  assert.equal(view.recent[0].table.kits[1].draw.seed, 0);
  assert.deepEqual(view.recent[0].table.kits[1].pile, []);
  restart();
  assert.equal(request(x, first, query).match.step, 2);
  assert.equal(request(o, null, query).match.recent[1].table.game.board[move.move.at], 1);
  assert.throws(() => request(o, order(o, match, move)), /stale-order/);
  assert.throws(() => request(x, { ...order(x, match, { resign: true }), id: first.id }), /operation-conflict/);
  const resign = order(o, view, { resign: true });
  const finish = request(o, resign, query);
  assert.equal(finish.match.result.winner, 1);
  assert.ok(finish.match.result.after < 1500);
  assert.equal(finish.match.result.before, 1500);
  assert.equal(finish.profile.weekly.played, 0);
  restart();
  assert.equal(request(o, resign, query).profile.rank.games, 1);
  assert.equal(request(x, null, query).match.result.after, 3000 - finish.match.result.after);
  assert.equal(request(o, null, { view: "history" }).history[0].opponent, x.code);
  assert.equal(context.db.prepare("SELECT COUNT(*) AS n FROM progression_operations").get().n, 0);
  context.db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("server clock has no client dependency, repeated exits, expiry and empty matches are separate outcomes", t => {
  const { db, request,pair,advance,search } = game(t);
  const { match, x, o } = pair();
  for (const player of [x, o]) request(player, null, { view: "tick", match: match.id });
  advance(TURN_MS - 100);
  request(o);
  advance(100);
  const timed = request(o, null, { match: match.id }).match;
  assert.equal(timed.result.winner, 2);
  assert.equal(timed.result.reason, "timeout");
  assert.deepEqual(timed.awards, []);
  assert.equal(request(x).profile.rank.games, 1);
  assert.equal(request(x).profile.rank.losses, 1);
  assert.ok(request(x, search(x)).queue);
  assert.ok(request(o, search(o)).queue);
  advance(20_000);
  assert.equal(request(x).queue, null);
  advance(DAY + 1);
  const second = pair();
  advance(TURN_MS);
  assert.equal(request(o, null, { match: second.match.id }).match.finish, "aborted");
  assert.equal(request(x).profile.rank.games, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_seats WHERE finished IS NULL").get().n, 0);
});

function completeGame(context, crashAtEnd = false) {
  const { request, pair, order, advance, db } = context;
  const { x, o, match } = pair();
  const members = { 1: x, 2: o };
  let round = 0;
  let crash = false;
  for (let n = 0; n <= 482; n++) {
    const row = db.prepare("SELECT * FROM rank_matches WHERE id=?").get(match.id);
    const game = JSON.parse(row.state);
    const { table } = game;
    if (game.finish) {
      assert.equal(game.finish, "score");
      assert.ok(crash === crashAtEnd);
      return game;
    }
    const actor = members[table.game.turn];
    if (table.game.phase === "round-over") {
      advance(game.due - context.now);
      round++;
      assert.ok(round <= 2);
      continue;
    }
    advance(1250);
    const decision = seededDecision(table, "direct", n, false);
    const message = order(actor, game, decision);
    if (crashAtEnd && !crash && giveOrder(game, table.game.turn, message.order, context.now, 123)?.finish) {
      const ledger = db.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n;
      db.exec("CREATE TRIGGER stop BEFORE UPDATE OF finished ON rank_seats BEGIN SELECT RAISE(ABORT,'late-crash'); END;");
      assert.throws(() => request(actor, message), /late-crash/);
      assert.equal(db.prepare("SELECT state FROM rank_matches WHERE id=?").get(match.id).state, row.state);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, ledger);
      assert.equal(db.prepare("SELECT 1 FROM rank_receipts WHERE operation=?").get(message.id), undefined);
      db.exec("DROP TRIGGER stop");
      crash = true;
    }
    const query = { view: "tick", match: game.id, since: game.step };
    const accepted = request(actor, message, query);
    assert.ok(accepted.match.step > game.step);
    assert.equal(request(actor, message, query).match.step, accepted.match.step);
  }
  assert.fail("match did not end");
}

test("weekly awards, XP, a lost reply and Glicko settlement commit together, with an exact journal replay", t => {
  const context = game(t);
  const { db, request, restart, a, b } = context;
  const season = seasonAt(context.now);
  for (const id of [a.id,b.id]) {
    db.prepare(`INSERT INTO rank_standings (season,player,rating,deviation,volatility,touched,games,wins,complete)
       VALUES (?,?,1500,250,0.06,?,9,4,9)`).run(season.id, id, context.now);
    db.prepare("INSERT INTO rank_weekly VALUES (?,?,1,4,2,0)").run(season.id, id);
  }
  const gameOver = completeGame(context, true);
  restart();
  const logs = db.prepare("SELECT event FROM rank_events WHERE match=? ORDER BY step").all(gameOver.id).map(r => JSON.parse(r.event));
  const first = logs.shift();
  let replay = startMatch(gameOver.id, first.start, first.seed, first.now, first.rules);
  for (const evt of logs) {
    replay = evt.clock ? runClock(replay, evt.now, evt.seed, evt.abandoned, evt.seen) :
      giveOrder(replay, evt.side, evt.order, evt.now, evt.roll);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(replay)), gameOver);
  for (const actor of [a,b]) {
    const { match, profile, ladder } = request(actor, null, { view: "ladder", match: gameOver.id });
    assert.equal(profile.rank.games, 10);
    assert.equal(profile.rank.complete, 10);
    assert.equal(ladder.places.length, 2);
    assert.ok(profile.rank.best >= 0);
    const win = match.side === gameOver.table.game.gameWinner;
    const coins = win ? 100 : 50;
    assert.equal(match.awards.length, gameOver.rounds.length);
    assert.equal(match.result.coins, coins);
    assert.equal(match.result.wallet, 100 + coins);
    assert.equal(profile.weekly.coins, coins);
    const total = gameOver.rounds.reduce((sum,winner) => sum + (winner === match.side ? 30 : winner ? 10 : 0), 0);
    const state = JSON.parse(db.prepare("SELECT state FROM element_progress WHERE user_id=?").get(actor.id).state);
    assert.equal(state.passes.regular.xp, total);
    assert.equal(db.prepare("SELECT coins FROM wallets WHERE user_id=?").get(actor.id).coins, 100 + coins);
    assert.deepEqual(db.prepare("SELECT balance_after FROM reward_ledger WHERE user_id=?").get(actor.id).balance_after, 100 + coins);
    db.prepare("UPDATE wallets SET coins=coins-25 WHERE user_id=?").run(actor.id);
    assert.equal(request(actor, null, { match: gameOver.id }).match.result.wallet, 100 + coins,
      "a late reply shows this grant's balance even after spending on another device");
  }
});

test("rollover freezes the season, applies reset, excludes ineligible results and issues exactly one medal after review", t => {
  const { db, request, restart, a, b, c, advance, now, search } = game(t);
  const season = seasonAt(now);
  for (const [id,rating,count] of [[a.id,1900,30],[b.id,1950,30],[c.id,1890,29]]) {
    db.prepare(`INSERT INTO rank_standings (season,player,rating,deviation,volatility,touched,games,best,wins,complete)
       VALUES (?,?,?,70,0.06,?,40,4,20,?)`).run(season.id, id, rating, now, count);
  }
  advance(season.end - now - 60_000);
  assert.throws(() => request(c, search(c)), /season-closed/);
  advance(60_000);
  assert.equal(request(a).profile.review.id, season.id);
  assert.equal(request(a).profile.rank.rating, 1760);
  assert.equal(request(b).profile.rank.games, 0);
  assert.equal(request(a).profile.medals.length, 0);
  db.prepare("UPDATE rank_standings SET excluded=1 WHERE player=? AND season=?").run(b.id, season.id);
  advance(REVIEW_MS - 1);
  assert.equal(request(a).profile.medals.length, 0);
  advance(6000);
  restart();
  advance(DAY);
  assert.deepEqual(request(b).profile.medals, []);
  const top = request(a).profile.medals;
  assert.equal(top.length, 1);
  assert.equal(top[0].place, 1);
  assert.equal(top[0].coins, 750);
  assert.equal(request(c).profile.medals[0].coins, 250);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 2);
  assert.equal(db.prepare("SELECT coins FROM wallets WHERE user_id=?").get(a.id).coins, 850);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 7);
});

test("account deletion frees the other seat and removes private hands and the match journal", t => {
  const { db, request,pair, a,b } = game(t);
  const { match } = pair();
  db.prepare("DELETE FROM users WHERE id=?").run(a.id);
  assert.equal(request(b, null, { match: match.id }).match, null);
  assert.equal(request(b).profile.rank.games, 0);
  assert.equal(db.prepare("SELECT 1 FROM rank_events").get(), undefined);
  assert.equal(db.prepare("SELECT 1 FROM rank_matches").get(), undefined);
  assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
});

function priorMeetings({ db, now }, a, rivals) {
  const season = seasonAt(now).id;
  for (const [n, rival] of rivals.entries()) {
    const id = crypto.randomUUID();
    const at = now - (rivals.length + 1 - n) * 10_000;
    db.prepare(`INSERT INTO rank_matches (id,season,week,rules,opened,due,state,finished,reason)
      VALUES (?,?,1,?,?,?,'{}',?,'score')`).run(id, season, RULESET, at - 2000, at, at);
    for (const [i,p] of [a, rival].entries()) {
      db.prepare(`INSERT INTO rank_seats (match,player,side,seen,finished,before,after)
        VALUES (?,?,?,?,?,1500,1500)`).run(id, p.id, i+1, at, at);
    }
  }
}

test("the nearest entrants cannot bypass a repeat limit in a burst of searches", t => {
  const context = game(t);
  const { advance, request } = context;
  const [a,b,c,d] = arrivals(context, [1100, 1150, 1630, 1700],
    ([one,two]) => priorMeetings(context, one, [two, two, two])).map(row => row.player);
  advance(1000);
  assert.equal(request(c).match.opponent, d.code);
  assert.equal(request(a).match, null);
  assert.equal(request(b).match, null);
});

test("a recent pair makes the whole group prefer fresh opponents", t => {
  for (const count of [1,3]) {
    const context = game(t);
    const { advance, request } = context;
    const [a,b,c,d] = arrivals(context, [1100, 1140, 1120, 1210],
      ([one,,three]) => priorMeetings(context, one, Array(count).fill(three)), 20);
    advance(1000);
    assert.equal(request(a.player).match?.opponent, b.player.code);
    assert.equal(request(c.player).match?.opponent, d.player.code);
  }
});

function expectFreshGroup(t, ratings, meetings, timeout, tickBefore) {
  const context = game(t);
  const { advance, request, db } = context;
  const start = context.now;
  const stagger = 20;
  const entrants = arrivals(context, ratings, players => {
    for (const [a,b,count] of meetings) priorMeetings(context, players[a], Array(count).fill(players[b]));
  }, stagger, tickBefore);
  for (let second = 1; second <= timeout; second++) {
    advance(1000);
    if (second % 5 === 0) {
      for (const { player, body } of entrants) {
        const { match } = request(player, null, { ticket: body.id });
        if (match) request(player, null, { match: match.id });
      }
    }
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_matches WHERE finished IS NULL").get().n, ratings.length / 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_queue").get().n, 0);
  const ticket = i => ({ rating: ratings[i], joined: start + i * stagger, region: "eu", ping: 47 });
  for (const [i, { player }] of entrants.entries()) {
    const match = request(player).match;
    const j = entrants.findIndex(row => row.player.code === match.opponent);
    assert.ok(j >= 0 && i !== j);
    for (const [a,b] of meetings) if (a === i) assert.notEqual(j, b);
    const { opened } = db.prepare("SELECT opened FROM rank_matches WHERE id=?").get(match.id);
    assert.ok(Number.isFinite(distance(ticket(i), ticket(j), opened, false)));
  }
}

test("recent meetings at the ends of the queue do not strand a distant pair", t => {
  const ratings = [1100, 1210, 1230, 1310, 1390, 1470, 1550, 1630, 1710, 1820];
  for (const meetings of [[[8,9,1]], [[8,9,3],[6,8,3]], [[0,1,1],[8,9,1]]]) {
    expectFreshGroup(t, ratings, meetings, 30);
  }
});

test("finding fresh opponents can require changing three pairs together", t => {
  expectFreshGroup(t, [1100, 1330, 1350, 1560, 1580, 1810], [[0,1,1], [4,5,1]], 30);
});

test("a timer tick during arrivals leaves the whole search window for fresh opponents", t => {
  expectFreshGroup(t, [1100, 1330, 1350, 1560, 1580, 1810], [[0,1,1], [4,5,1]], 30, 3);
});

test("a timer tick just before the third search cannot strand a forbidden rematch", t => {
  expectFreshGroup(t, [1100, 1120, 1130, 1150], [[2,3,3]], 1, 2);
});

test("widening does not lose a viable assignment for the remaining players", t => {
  expectFreshGroup(t, [1100, 1110, 1230, 1240, 1580, 1600], [[2,3,3]], 10);
});

test("close ratings still require fresh opponents when a rematch is forbidden", t => {
  expectFreshGroup(t, [1100, 1120, 1130, 1150], [[2,3,3]], 1);
});

test("an equal-rated waiting group can switch opponents before a forbidden rematch", t => {
  expectFreshGroup(t, [1500, 1500, 1500, 1500], [[0,1,1], [1,3,3]], 1);
});

test("a complete group ready now takes priority over a plan that needs widening", t => {
  expectFreshGroup(t, [1100, 1120, 1140, 1160, 1190, 1220], [[0,1,1], [4,5,1]], 1);
});

test("a rematch cap applies to the whole day even with more than 128 other results in the history", t => {
  const context = game(t);
  const { a,b,c, request, search } = context;
  priorMeetings(context, a, [b, b, b, ...Array(128).fill(c)]);
  assert.ok(request(a, search(a)).queue);
  assert.ok(request(b, search(b)).queue);
  assert.equal(request(a).match, null);
});

test("archiving strips the private board and journal only after settlement, retaining history, badges and receipts", t => {
  const context = game(t);
  const { db, now, a, b, request, advance, restart } = context;
  const season = seasonAt(now);
  for (const player of [a,b]) {
    db.prepare(`INSERT INTO rank_standings (season,player,rating,deviation,volatility,touched,games,wins,complete)
      VALUES (?,?,1500,250,0.06,?,9,4,9)`).run(season.id, player.id, now);
  }
  completeGame(context);
  const all = () => request(a, null, { view: "history" }).history;
  const before = all();
  const badges = request(a).profile.badges;
  assert.equal(badges.length, 1);
  assert.equal(badges[0].season, season.id);
  const count = name => db.prepare("SELECT COUNT(*) AS n FROM " + name).get().n;
  const receipts = count("rank_receipts");
  advance(season.end - context.now);
  assert.ok(count("rank_events") > 0);
  assert.deepEqual(request(a).profile.badges, badges);
  advance(REVIEW_MS + 1);
  assert.equal(count("rank_events"), 0);
  const saved = db.prepare("SELECT * FROM rank_matches").get();
  assert.equal(saved.archived, 1);
  assert.deepEqual(Object.keys(JSON.parse(saved.state)).sort(), ["rounds", "seats"]);
  assert.equal(request(a, null, { match: before[0].id }).match, null);
  restart();
  assert.deepEqual(all(), before);
  assert.deepEqual(request(a).profile.badges, badges);
  assert.equal(count("rank_receipts"), receipts);
  assert.equal(count("rank_medals"), 2);
});

test("a reward-table mismatch does not take players or issue an unversioned payout", t => {
  const { db, now, a, request, search, advance } = game(t);
  const season = seasonAt(now);
  db.prepare("UPDATE rank_seasons SET rewards=9").run();
  assert.equal(request(a).profile.active, false);
  assert.throws(() => request(a, search(a)), /update-required/);
  advance(season.end - now + REVIEW_MS);
  assert.equal(db.prepare("SELECT phase FROM rank_seasons WHERE id=?").get(season.id).phase, "open");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_medals").get().n, 0);
});

test("calibration through technical wins alone pays no medal, weekly coins or completed-match trophies", t => {
  const { db, now, a,b, request, pair, order, advance } = game(t);
  const season = seasonAt(now);
  for (const p of [a,b]) {
    db.prepare(`INSERT INTO rank_standings (season,player,rating,deviation,volatility,touched,games,wins,complete)
       VALUES (?,?,1500,250,0.06,?,9,4,0)`).run(season.id, p.id, now);
  }
  const { match } = pair();
  request(b, order(b, match, { resign: true }));
  assert.equal(request(a).profile.rank.games, 10);
  assert.equal(request(a).profile.weekly.played, 0);
  assert.deepEqual(request(a).profile.badges, []);
  assert.equal(request(a, null, { view: "ladder" }).ladder.place, null);
  advance(season.end - now + REVIEW_MS + 1);
  assert.equal(request(a).profile.medals.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 0);
});

test("a late first outage grants one recovery window based on server contact, including when a poll arrives before the scheduler", t => {
  const { db, now, request, pair, restart, advance } = game(t);
  const { match, x, o } = pair();
  const question = { match: match.id, view: "tick" };
  for (const player of [x, o]) request(player, null, question);
  advance(40_000);
  request(x, null, question);
  advance(18_000);
  request(o, null, question);
  advance(2200, false);
  const resume = request(x, null, question).match;
  assert.equal(resume.finish, null);
  assert.equal(resume.due, now + 100_000);
  assert.equal(resume.reconnecting, 1);
  assert.equal(resume.side, 1);
  assert.equal(resume.recent.at(-1).table.turnNumber, 1);
  restart();
  advance(25_000);
  request(x, null, question);
  advance(11_000);
  request(o, null, question);
  advance(3900);
  const finish = request(o, null, question).match;
  assert.equal(finish.result.reason, "timeout");
  assert.equal(finish.result.winner, 2);
  assert.equal(request(x).profile.rank.games, 1);
  const log = db.prepare("SELECT event FROM rank_events WHERE match=? ORDER BY step").all(match.id).map(r => JSON.parse(r.event));
  const first = log.shift();
  let replay = startMatch(match.id, first.start, first.seed, first.now, first.rules);
  for (const event of log) replay = runClock(replay, event.now, event.seed, event.abandoned, event.seen);
  assert.equal(replay.finish, "timeout");
  assert.equal(replay.step, finish.step);
});

test("a match over before the first poll is recovered by the owner's ticket, including cancellation", t => {
  const { a, b, c, search, request, order, advance, input } = game(t);
  const ticket = search(a);
  request(a, ticket);
  const { match } = request(b, search(b));
  advance(1300);
  request(b, order(b, match, { resign: true }));
  advance(800);
  const query = { view: "tick", ticket: ticket.id, since: 1 };
  const cancel = input(a, "leave", { ticket: ticket.id });
  for (const result of [request(a, null, query), request(a, cancel), request(a, cancel, query)]) {
    assert.equal(result.match?.id, match.id);
    assert.equal(result.match.result.winner, result.match.side);
    assert.equal(result.match.recent.at(-1).step, result.match.step);
    assert.ok(result.profile.rank.rating > 1500);
  }
  assert.equal(request(c, null, query).match, null);
  assert.equal(request(c, input(c, "leave", { ticket: ticket.id })).match, null);
  const second = search(a);
  assert.ok(request(a, second).queue);
  for (const replay of [request(a, cancel), request(a, null, query), request(a, ticket)]) {
    assert.equal(replay.match, null);
    assert.equal(replay.queue.ticket, second.id);
  }
});

test("erasure preserves the other player's five recent results, rank and award, without the opponent's data", t => {
  const context = game(t);
  const { db, now, advance, a, b, c, request, restart } = context;
  const season = seasonAt(now);
  advance(season.end - now - 2*DAY);
  const actual = completeGame(context);
  const history = () => request(a, null, { view: "history" }).history;
  const [before] = history();
  const seats = { 1: plain, 2: plain };
  for (let i=0; i<4; i++) {
    const id = crypto.randomUUID();
    const at = context.now - 200000 - i*10000;
    const state = JSON.stringify({ seats, rounds: [1,2,1], seed: "remove", hands: ["private"] });
    db.prepare(`INSERT INTO rank_matches (id,season,week,rules,opened,due,state,finished,reason)
      VALUES (?,?,8,?,?,?,?,?,'score')`).run(id, season.id, RULESET, at - 2000, at, state, at);
    for (const [j,p] of [a, i ? c : b].entries()) {
      db.prepare(`INSERT INTO rank_seats (match,player,side,seen,finished,before,after)
        VALUES (?,?,?,?,?,1500,1500)`).run(id, p.id, j+1, at, at);
    }
  }
  db.prepare("UPDATE rank_standings SET rating=2100,games=35,wins=23,complete=30,best=5 WHERE player=?").run(a.id);
  const place = () => request(a, null, { view: "ladder" }).ladder.place;
  assert.equal(place(), 1);
  db.prepare("DELETE FROM users WHERE id=?").run(b.id);
  restart();
  assert.equal(place(), 1);
  assert.equal(history().length, 5);
  const retained = { [before.side]: plain };
  assert.deepEqual(history()[0], { ...before, opponent: null, builds: retained });
  const clean = db.prepare("SELECT state FROM rank_matches WHERE id=?").get(actual.id);
  assert.deepEqual(JSON.parse(clean.state), { seats: retained, rounds: before.rounds });
  assert.equal(db.prepare("SELECT 1 FROM rank_events").get(), undefined);
  assert.equal(db.prepare("SELECT 1 FROM rank_receipts WHERE player=?").get(b.id), undefined);
  advance(season.end - context.now);
  advance(REVIEW_MS + 1);
  const [medal] = request(a).profile.medals;
  assert.equal(medal.place, 1);
  assert.equal(medal.coins, 800);
  assert.equal(history().length, 5);
  db.prepare("DELETE FROM users WHERE id=?").run(c.id);
  assert.ok(history().every(row => !row.opponent && Object.keys(row.builds).length === 1));
  db.prepare("DELETE FROM users WHERE id=?").run(a.id);
  assert.equal(db.prepare("SELECT 1 FROM rank_matches").get(), undefined);
  assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
});

test("an unacknowledged seat left after a lost cancellation never creates a ranked timeout", t => {
  const { db, a, b, search, request, restart, advance, order } = game(t);
  const ticket = search(a);
  request(a, ticket);
  advance(1000);
  assert.equal(request(a, null, { view: "summary" }).pending, true);
  advance(4000);
  const { match } = request(b, search(b));
  const query = { view: "tick", match: match.id };
  request(b, null, query);
  if (match.side === 1) request(b, order(b, match, basicOpening(match)));
  advance(10_000);
  request(a, null, { view: "summary" });
  request(a, null, { ticket: ticket.id, view: "tick" });
  restart();
  advance(5000, false);
  const state = request(b, null, query);
  assert.equal(state.match.finish, "aborted");
  assert.equal(state.match.result.winner, null);
  assert.equal(state.profile.rank.games, 0);
  advance(TURN_MS);
  for (const player of [a,b]) {
    const { profile } = request(player);
    assert.equal(profile.rank.rating, 1500);
    assert.equal(profile.until, 0);
    assert.equal(profile.weekly.played, 0);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 0);
});

test("acknowledged games keep the full turn and complete by the server clock across a restart", t => {
  const { db, request, pair, restart, advance } = game(t);
  const { match, x, o } = pair();
  const question = { match: match.id, view: "tick" };
  advance(1400);
  request(x, null, question);
  request(o, null, question);
  restart();
  advance(14_000);
  assert.equal(request(o, null, question).match.due, match.due);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_events").get().n, 1);
  advance(43_600);
  request(o, null, question);
  advance(1000);
  assert.equal(request(o, null, question).match.reconnecting, 1);
  advance(1400);
  assert.equal(request(o, null, question).match.finish, "timeout");
});

test("deletion drops archives retained only for an erased player, keeping the survivor's latest fifty", t => {
  const { db, now, a,b,c, request } = game(t);
  const season = seasonAt(now).id;
  for (let n = 0; n < 51; n++) {
    const id = crypto.randomUUID();
    const at = now - (52-n)*10_000;
    const state = JSON.stringify({ seats: { 1: plain, 2: plain }, rounds: [1,1] });
    db.prepare(`INSERT INTO rank_matches (id,season,week,rules,opened,due,state,finished,reason,archived)
      VALUES (?,?,1,?,?,?,?,?,'score',1)`).run(id, season, RULESET, at - 2000, at, state, at);
    for (const [j,p] of [a, n ? c : b].entries()) {
      db.prepare(`INSERT INTO rank_seats (match,player,side,seen,finished,before,after)
        VALUES (?,?,?,?,?,1500,1500)`).run(id, p.id, j+1, at, at);
    }
  }
  const history = () => request(a, null, { view: "history" }).history;
  const before = history();
  assert.equal(before.length, 50);
  db.prepare("DELETE FROM users WHERE id=?").run(b.id);
  assert.deepEqual(history(), before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rank_matches").get().n, 50);
  assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
});

test("live split-1 seasons pair each generation separately and keep the original rules across reconnection", t => {
  const ctx = game(t);
  const { db, request, search, a, b, c, order } = ctx;
  const d = addPlayer(db, "four");
  const legacy = "split-1";
  const updated = "split-2";
  const current = { rules: updated };
  request(a);
  db.prepare("UPDATE rank_seasons SET rules=?").run(legacy);
  assert.equal(request(a).profile.rules, legacy);
  assert.equal(request(b, null, current).profile.rules, updated);
  const ticket = { ...search(a), rules: legacy };
  assert.ok(request(a, ticket).queue);
  assert.ok(request(b, search(b), current).queue);
  ctx.advance(3000);
  assert.equal(request(a).match, null);
  assert.equal(request(b, null, current).match, null);
  request(c, { ...search(c), rules: legacy });
  request(d, search(d), current);
  ctx.advance(2000);
  const old = request(a).match;
  const next = request(b, null, current).match;
  assert.equal(old.id, request(c).match.id);
  assert.equal(next.id, request(d, null, current).match.id);
  assert.notEqual(old.id, next.id);
  assert.equal(old.rules, legacy);
  assert.equal(next.rules, updated);
  const row = db.prepare("SELECT state FROM rank_matches WHERE id=?").get(old.id);
  const state = JSON.parse(row.state);
  delete state.table.rules;
  for (const frame of state.recent) delete frame.table.rules;
  db.prepare("UPDATE rank_matches SET state=? WHERE id=?").run(JSON.stringify(state), old.id);
  ctx.restart();
  const free = { move: { card: "place", at: 4 } };
  const first = old.side === 1 ? a : c;
  const revised = next.side === 1 ? b : d;
  assert.equal(request(first, order(first, old, free)).match.step, 2);
  assert.throws(() => request(revised, order(revised, next, free), current), /stale-order/);
  const fresh = request(revised, null, current).match;
  assert.equal(fresh.step, next.step);
  assert.equal(fresh.recent[0].table.rules, 2);
  assert.equal(request(revised, order(revised, fresh, basicOpening(fresh)), current).match.step, 2);
  assert.equal(request(a, ticket).match.id, old.id);
});
