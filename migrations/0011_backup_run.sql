-- 0011: record of every automatic backup attempt, so the Analysis page can warn when backups stop or fail.
CREATE TABLE backup_run (
  id TEXT PRIMARY KEY,
  ran_at TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0,1)),
  file TEXT,
  copied_to TEXT,
  detail TEXT
) STRICT;
CREATE INDEX backup_run_at ON backup_run(ran_at);
CREATE TRIGGER backup_run_no_update BEFORE UPDATE ON backup_run BEGIN SELECT RAISE(ABORT, 'backup_run is append-only'); END;
CREATE TRIGGER backup_run_no_delete BEFORE DELETE ON backup_run BEGIN SELECT RAISE(ABORT, 'backup_run is append-only'); END;
