-- One row per profile. state_blob is the PIN-encrypted JSON the app produces
-- (the server never sees plaintext). pin_hash is a per-profile PBKDF2 hash of
-- the PIN; writes must carry the matching hash. NULL pin_hash rows (none are
-- expected on a fresh install) accept the next write's hash as a backfill.
CREATE TABLE IF NOT EXISTS app_data (
  profile    TEXT PRIMARY KEY,
  state_blob TEXT NOT NULL,
  pin_hash   TEXT,
  updated_at TEXT NOT NULL
);
