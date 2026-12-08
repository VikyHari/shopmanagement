-- 0001 foundation: identity, sessions, approvals, audit chain, idempotency.
-- Conventions: ids are time-sortable text; timestamps UTC ISO-8601; money INTEGER paise.
-- Immutable tables reject UPDATE and DELETE via triggers (FR-AUD-01/03).

CREATE TABLE role (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

INSERT INTO role (code, name) VALUES
  ('owner', 'Business Owner / Partner'),
  ('managing_partner', 'Managing Partner'),
  ('cashier', 'Cashier / Employee'),
  ('purchase_manager', 'Purchase Manager'),
  ('inventory_manager', 'Inventory Manager'),
  ('accountant', 'Accountant'),
  ('auditor', 'Auditor / Read-only'),
  ('sysadmin', 'System Administrator');

CREATE TABLE user (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  created_by TEXT REFERENCES user(id)
) STRICT;

-- users with history are never deleted (deactivate instead)
CREATE TRIGGER user_no_delete BEFORE DELETE ON user
BEGIN SELECT RAISE(ABORT, 'users cannot be deleted; deactivate instead'); END;

CREATE TABLE user_role (
  user_id TEXT NOT NULL REFERENCES user(id),
  role_code TEXT NOT NULL REFERENCES role(code),
  PRIMARY KEY (user_id, role_code)
) STRICT;

-- session id = sha256(token); the raw token is never stored
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip TEXT,
  user_agent TEXT
) STRICT;
CREATE INDEX session_user ON session(user_id);

CREATE TABLE login_attempt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  username TEXT NOT NULL,
  user_id TEXT REFERENCES user(id),
  success INTEGER NOT NULL CHECK (success IN (0,1)),
  ip TEXT
) STRICT;
CREATE INDEX login_attempt_user_ts ON login_attempt(username, ts);

CREATE TABLE approval_request (
  id TEXT PRIMARY KEY,
  action_type TEXT NOT NULL,
  subject_ref TEXT NOT NULL,
  amount_paise INTEGER,
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  payload TEXT,
  required_approvals INTEGER NOT NULL DEFAULT 1 CHECK (required_approvals BETWEEN 1 AND 3),
  requested_by TEXT NOT NULL REFERENCES user(id),
  requested_at TEXT NOT NULL
) STRICT;

CREATE TABLE approval_decision (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES approval_request(id),
  decided_by TEXT NOT NULL REFERENCES user(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  reason TEXT,
  decided_at TEXT NOT NULL,
  UNIQUE (request_id, decided_by)
) STRICT;

-- nobody approves their own request, enforced in the database as well as the service
CREATE TRIGGER approval_decision_no_self BEFORE INSERT ON approval_decision
WHEN NEW.decided_by = (SELECT requested_by FROM approval_request WHERE id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'self-approval is not allowed'); END;

CREATE TABLE audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  ts TEXT NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  reason TEXT,
  approval_id TEXT,
  related_txn_id TEXT,
  session_info TEXT,
  prev_hash TEXT NOT NULL,
  row_hash TEXT NOT NULL
) STRICT;

CREATE TABLE idempotency_key (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (scope, key)
) STRICT;

-- immutability triggers
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER login_attempt_no_update BEFORE UPDATE ON login_attempt BEGIN SELECT RAISE(ABORT, 'login_attempt is append-only'); END;
CREATE TRIGGER login_attempt_no_delete BEFORE DELETE ON login_attempt BEGIN SELECT RAISE(ABORT, 'login_attempt is append-only'); END;
CREATE TRIGGER approval_request_no_update BEFORE UPDATE ON approval_request BEGIN SELECT RAISE(ABORT, 'approval_request is append-only'); END;
CREATE TRIGGER approval_request_no_delete BEFORE DELETE ON approval_request BEGIN SELECT RAISE(ABORT, 'approval_request is append-only'); END;
CREATE TRIGGER approval_decision_no_update BEFORE UPDATE ON approval_decision BEGIN SELECT RAISE(ABORT, 'approval_decision is append-only'); END;
CREATE TRIGGER approval_decision_no_delete BEFORE DELETE ON approval_decision BEGIN SELECT RAISE(ABORT, 'approval_decision is append-only'); END;
CREATE TRIGGER idempotency_key_no_update BEFORE UPDATE ON idempotency_key BEGIN SELECT RAISE(ABORT, 'idempotency_key is append-only'); END;
CREATE TRIGGER idempotency_key_no_delete BEFORE DELETE ON idempotency_key BEGIN SELECT RAISE(ABORT, 'idempotency_key is append-only'); END;
