-- 0010: POS sign-in. Taking orders at the counter needs a personal POS sign-in (password re-entered) and ends with a POS sign-out,
-- so every bill is tied to the person who was at the POS. This is NOT a shift or a timesheet: the cash register is still one per day.
CREATE TABLE pos_session (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id),
  app_session_id TEXT NOT NULL REFERENCES session(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  ended_by TEXT REFERENCES user(id),
  end_reason TEXT CHECK (end_reason IS NULL OR end_reason IN ('signed_out','app_logout','expired','forced')),
  force_note TEXT,
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
) STRICT;
CREATE UNIQUE INDEX pos_session_one_open_per_user ON pos_session(user_id) WHERE ended_at IS NULL;
CREATE INDEX pos_session_started ON pos_session(started_at);

-- history is permanent: no deletes; an open row can only be closed, once
CREATE TRIGGER pos_session_no_delete BEFORE DELETE ON pos_session BEGIN SELECT RAISE(ABORT, 'pos_session rows are permanent'); END;
CREATE TRIGGER pos_session_close_once BEFORE UPDATE ON pos_session
WHEN OLD.ended_at IS NOT NULL OR NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.started_at <> OLD.started_at OR NEW.app_session_id <> OLD.app_session_id
BEGIN SELECT RAISE(ABORT, 'a POS sign-in can only be closed, once'); END;

ALTER TABLE sale ADD COLUMN pos_session_id TEXT REFERENCES pos_session(id);
CREATE INDEX sale_pos_session ON sale(pos_session_id);
