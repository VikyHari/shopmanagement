-- 0014: food safety records. Temperature readings, checklist ticks and the licence register. All append-only: a wrong entry is
-- corrected by a new entry, never edited, so an inspector (or an owner) can trust the history.
CREATE TABLE temp_log (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('chiller','freezer','hot_hold')),
  place TEXT NOT NULL CHECK (length(trim(place)) > 0),          -- e.g. "Chiller 1"
  reading_c10 INTEGER NOT NULL CHECK (reading_c10 BETWEEN -600 AND 1500),   -- tenths of a degree C (35 = 3.5 C)
  in_range INTEGER NOT NULL CHECK (in_range IN (0,1)),
  action_taken TEXT,                                             -- required when out of range
  business_day TEXT NOT NULL,
  logged_by TEXT NOT NULL REFERENCES user(id),
  logged_at TEXT NOT NULL,
  CHECK (in_range = 1 OR length(trim(COALESCE(action_taken,''))) > 0)
) STRICT;
CREATE INDEX temp_log_day ON temp_log(business_day);

CREATE TABLE checklist_done (
  id TEXT PRIMARY KEY,
  item_key TEXT NOT NULL,
  business_day TEXT NOT NULL,
  reading_c10 INTEGER,
  note TEXT,
  done_by TEXT NOT NULL REFERENCES user(id),
  done_at TEXT NOT NULL
) STRICT;
CREATE INDEX checklist_done_day ON checklist_done(business_day, item_key);

CREATE TABLE licence (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),            -- e.g. "FSSAI licence", "Trade licence"
  number TEXT NOT NULL CHECK (length(trim(number)) > 0),
  authority TEXT,
  valid_from TEXT,
  expires_on TEXT NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES user(id),
  recorded_at TEXT NOT NULL
) STRICT;
CREATE INDEX licence_name ON licence(name);

CREATE TRIGGER temp_log_no_update BEFORE UPDATE ON temp_log BEGIN SELECT RAISE(ABORT, 'temp_log is append-only'); END;
CREATE TRIGGER temp_log_no_delete BEFORE DELETE ON temp_log BEGIN SELECT RAISE(ABORT, 'temp_log is append-only'); END;
CREATE TRIGGER checklist_done_no_update BEFORE UPDATE ON checklist_done BEGIN SELECT RAISE(ABORT, 'checklist_done is append-only'); END;
CREATE TRIGGER checklist_done_no_delete BEFORE DELETE ON checklist_done BEGIN SELECT RAISE(ABORT, 'checklist_done is append-only'); END;
CREATE TRIGGER licence_no_update BEFORE UPDATE ON licence BEGIN SELECT RAISE(ABORT, 'licence is append-only'); END;
CREATE TRIGGER licence_no_delete BEFORE DELETE ON licence BEGIN SELECT RAISE(ABORT, 'licence is append-only'); END;
