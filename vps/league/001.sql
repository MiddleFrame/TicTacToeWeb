CREATE TABLE rank_seasons (
  id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, opens INTEGER NOT NULL, closes INTEGER NOT NULL,
  rules TEXT NOT NULL, rewards INTEGER NOT NULL, phase TEXT NOT NULL DEFAULT 'open' CHECK (phase IN ('open','review','paid')),
  refreshed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE rank_standings (
  season TEXT NOT NULL REFERENCES rank_seasons(id),
  player TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating REAL NOT NULL, deviation REAL NOT NULL, volatility REAL NOT NULL,
  games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT -1,
  touched INTEGER NOT NULL, excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0,1)),
  PRIMARY KEY (season,player)
);
CREATE INDEX rank_standings_player ON rank_standings (player, touched DESC);
CREATE TABLE rank_achievements (
  season TEXT NOT NULL, player TEXT NOT NULL, tier INTEGER NOT NULL, earned INTEGER NOT NULL,
  PRIMARY KEY (season,player,tier),
  FOREIGN KEY (season,player) REFERENCES rank_standings(season,player) ON DELETE CASCADE
);
CREATE INDEX rank_earned ON rank_achievements(player,tier,earned);
CREATE TABLE rank_ladder (
  season TEXT NOT NULL, player TEXT NOT NULL, place INTEGER NOT NULL, rating REAL NOT NULL, games INTEGER NOT NULL,
  PRIMARY KEY (season,player), UNIQUE (season,place),
  FOREIGN KEY (season,player) REFERENCES rank_standings(season,player) ON DELETE CASCADE
);
CREATE TABLE rank_medals (
  season TEXT NOT NULL, player TEXT NOT NULL, best INTEGER NOT NULL, place INTEGER,
  coins INTEGER NOT NULL, awarded INTEGER NOT NULL,
  PRIMARY KEY (season,player),
  FOREIGN KEY (season,player) REFERENCES rank_standings(season,player) ON DELETE CASCADE
);
CREATE TABLE rank_weekly (
  season TEXT NOT NULL, player TEXT NOT NULL, week INTEGER NOT NULL, played INTEGER NOT NULL,
  wins INTEGER NOT NULL, coins INTEGER NOT NULL, PRIMARY KEY (season,player,week),
  FOREIGN KEY (season,player) REFERENCES rank_standings(season,player) ON DELETE CASCADE
);
CREATE TABLE rank_cooldown (
  player TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  strikes INTEGER NOT NULL, touched INTEGER NOT NULL, until INTEGER NOT NULL
);
CREATE TABLE rank_queue (
  player TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, ticket TEXT NOT NULL UNIQUE,
  login TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  season TEXT NOT NULL REFERENCES rank_seasons(id), rules TEXT NOT NULL, deck TEXT NOT NULL,
  region TEXT NOT NULL, ping INTEGER NOT NULL, rating REAL NOT NULL, joined INTEGER NOT NULL, seen INTEGER NOT NULL
);
CREATE TABLE rank_matches (
  id TEXT PRIMARY KEY, season TEXT NOT NULL REFERENCES rank_seasons(id), week INTEGER NOT NULL,
  rules TEXT NOT NULL, opened INTEGER NOT NULL, due INTEGER NOT NULL, state TEXT NOT NULL,
  finished INTEGER, reason TEXT, winner INTEGER, review INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX rank_due ON rank_matches (due) WHERE finished IS NULL;
CREATE INDEX rank_archive ON rank_matches (season,finished) WHERE archived=0;
CREATE TABLE rank_seats (
  match TEXT NOT NULL REFERENCES rank_matches(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  side INTEGER NOT NULL CHECK (side IN (1,2)), seen INTEGER NOT NULL, finished INTEGER,
  joined INTEGER NOT NULL DEFAULT 0 CHECK (joined IN (0,1)),
  before REAL NOT NULL, after REAL, awards TEXT NOT NULL DEFAULT '[]', coins INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match,side), UNIQUE (match,player)
);
CREATE UNIQUE INDEX rank_active ON rank_seats (player) WHERE finished IS NULL;
CREATE INDEX rank_history ON rank_seats (player,finished DESC);
CREATE TABLE rank_events (
  match TEXT NOT NULL REFERENCES rank_matches(id) ON DELETE CASCADE, step INTEGER NOT NULL,
  event TEXT NOT NULL, PRIMARY KEY (match,step)
);
CREATE TABLE rank_receipts (
  player TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, operation TEXT NOT NULL,
  digest TEXT NOT NULL, created INTEGER NOT NULL, match TEXT,
  PRIMARY KEY (player,operation)
);
CREATE TRIGGER rank_forget BEFORE DELETE ON users BEGIN
  DELETE FROM rank_matches WHERE id IN (SELECT match FROM rank_seats WHERE player=OLD.id)
    AND (finished IS NULL OR NOT EXISTS (
      SELECT 1 FROM rank_seats other WHERE other.match=rank_matches.id AND other.player!=OLD.id AND
      (rank_matches.archived=0 OR rank_matches.id IN (
        SELECT match FROM rank_seats WHERE player=other.player AND finished IS NOT NULL ORDER BY finished DESC,match LIMIT 50
      ))
    ));
  DELETE FROM rank_events WHERE match IN (SELECT match FROM rank_seats WHERE player=OLD.id);
  UPDATE rank_matches SET state=json_object(
    'seats',json_remove(json_extract(state,'$.seats'),'$.' || (SELECT side FROM rank_seats WHERE match=rank_matches.id AND player=OLD.id)),
    'rounds',json_extract(state,'$.rounds')
  ) WHERE id IN (SELECT match FROM rank_seats WHERE player=OLD.id);
  UPDATE rank_seasons SET refreshed=0 WHERE phase='open';
END;
