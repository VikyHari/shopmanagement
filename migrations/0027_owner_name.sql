-- Names of the owners, for the "who is signing in?" list on the shared super admin login. A name only, never a login. Switched off, never deleted.
CREATE TABLE owner_name (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 80),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER owner_name_no_delete BEFORE DELETE ON owner_name BEGIN SELECT RAISE(ABORT, 'owner_name is never deleted; switch it off'); END;
