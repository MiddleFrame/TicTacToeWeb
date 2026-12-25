CREATE TABLE play_receipts (
  digest TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  binding TEXT NOT NULL,
  product TEXT NOT NULL,
  encrypted BLOB,
  status TEXT NOT NULL CHECK(status IN ('active','revoked')),
  acknowledged INTEGER NOT NULL CHECK(acknowledged IN (0,1)),
  test INTEGER NOT NULL CHECK(test IN (0,1)),
  created INTEGER NOT NULL,
  checked INTEGER NOT NULL,
  next_check INTEGER,
  errors INTEGER NOT NULL DEFAULT 0,
  CHECK((status='active' AND encrypted IS NOT NULL AND next_check IS NOT NULL) OR
    (status='revoked' AND encrypted IS NULL AND next_check IS NULL))
);
CREATE INDEX play_due ON play_receipts(next_check) WHERE next_check IS NOT NULL;
CREATE INDEX play_owner ON play_receipts(user_id, product, status);
CREATE TABLE play_denials (
  method TEXT PRIMARY KEY CHECK(method IN ('purchase','acknowledge'))
);
