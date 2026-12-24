CREATE TABLE profile_transfers (
  source_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  batch_id TEXT,
  google_pending INTEGER NOT NULL CHECK(google_pending IN (0,1))
);
CREATE TRIGGER clear_transfer_metadata AFTER UPDATE OF user_id ON profile_transfers
WHEN NEW.user_id IS NULL
BEGIN
  UPDATE profile_transfers SET batch_id=NULL, google_pending=0 WHERE source_hash=NEW.source_hash;
END;
CREATE UNIQUE INDEX idx_one_google_per_user ON identities (user_id) WHERE provider='google';

CREATE TABLE migration_login_guests (
  source_hash TEXT PRIMARY KEY NOT NULL
);
