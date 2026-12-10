-- 0018: offline sales. The till makes a unique id for each sale it rings while it cannot reach the server, keeps it in durable local storage,
-- and sends it later. The unique id makes the send safe to repeat: the same sale can never become two bills.
ALTER TABLE sale ADD COLUMN client_sale_id TEXT;
ALTER TABLE sale ADD COLUMN offline INTEGER NOT NULL DEFAULT 0 CHECK (offline IN (0,1));
ALTER TABLE sale ADD COLUMN client_at TEXT;                       -- when the till says the sale was rung
CREATE UNIQUE INDEX sale_client_sale_id ON sale(client_sale_id) WHERE client_sale_id IS NOT NULL;

-- A sale the server could not accept (price changed, stock gone, safety stop, day already closed...). The customer already has the goods, so it is never
-- dropped: the full request is kept here until an owner decides what to do and writes it down.
CREATE TABLE offline_conflict (
  id TEXT PRIMARY KEY,
  client_sale_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES user(id),
  client_at TEXT,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL
) STRICT;
CREATE TABLE offline_conflict_resolution (
  id TEXT PRIMARY KEY,
  conflict_id TEXT NOT NULL UNIQUE REFERENCES offline_conflict(id),
  decision TEXT NOT NULL CHECK (decision IN ('entered_manually','not_honoured','duplicate_of_paper')),
  note TEXT NOT NULL CHECK (length(trim(note)) > 0),
  resolved_by TEXT NOT NULL REFERENCES user(id),
  resolved_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER offline_conflict_no_update BEFORE UPDATE ON offline_conflict BEGIN SELECT RAISE(ABORT, 'offline_conflict is append-only'); END;
CREATE TRIGGER offline_conflict_no_delete BEFORE DELETE ON offline_conflict BEGIN SELECT RAISE(ABORT, 'offline_conflict is append-only'); END;
CREATE TRIGGER offline_conflict_resolution_no_update BEFORE UPDATE ON offline_conflict_resolution BEGIN SELECT RAISE(ABORT, 'offline_conflict_resolution is append-only'); END;
CREATE TRIGGER offline_conflict_resolution_no_delete BEFORE DELETE ON offline_conflict_resolution BEGIN SELECT RAISE(ABORT, 'offline_conflict_resolution is append-only'); END;
