-- 0016: receiving checks, batch quarantine / release / recall holds, and the named list of storage places.
ALTER TABLE grn_line ADD COLUMN receipt_temp_c10 INTEGER;                                        -- temperature when it arrived, tenths of a degree C
ALTER TABLE grn_line ADD COLUMN condition_ok INTEGER CHECK (condition_ok IS NULL OR condition_ok IN (0,1));  -- packaging/condition check, 0 = failed

-- A batch is held while its newest hold record is 'quarantine'. Only a later 'release' (an inspection by a different person) frees it.
CREATE TABLE batch_hold (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batch(id),
  action TEXT NOT NULL CHECK (action IN ('quarantine','release')),
  source TEXT NOT NULL CHECK (source IN ('receiving','manual','recall','release')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  by_user TEXT NOT NULL REFERENCES user(id),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX batch_hold_batch ON batch_hold(batch_id);
CREATE TRIGGER batch_hold_no_update BEFORE UPDATE ON batch_hold BEGIN SELECT RAISE(ABORT, 'batch_hold is append-only'); END;
CREATE TRIGGER batch_hold_no_delete BEFORE DELETE ON batch_hold BEGIN SELECT RAISE(ABORT, 'batch_hold is append-only'); END;

-- Named chillers, freezers and hot-holding places. The newest row per name wins, so retiring a place is a new row.
CREATE TABLE storage_place (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('chiller','freezer','hot_hold')),
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0,1)),
  by_user TEXT NOT NULL REFERENCES user(id),
  at TEXT NOT NULL
) STRICT;
CREATE TRIGGER storage_place_no_update BEFORE UPDATE ON storage_place BEGIN SELECT RAISE(ABORT, 'storage_place is append-only'); END;
CREATE TRIGGER storage_place_no_delete BEFORE DELETE ON storage_place BEGIN SELECT RAISE(ABORT, 'storage_place is append-only'); END;
