-- D-043 (owner decision): cancelling a bill no longer needs a second person's approval.
-- A reason and the person are still required, and cancellations still cannot be edited or deleted.
-- approval_id stays for the bills cancelled under the old rule. The table is rebuilt to make it optional.
CREATE TABLE sale_void_old AS SELECT id, sale_id, approval_id, reason, voided_by, voided_at FROM sale_void;
DROP TABLE sale_void;
CREATE TABLE sale_void (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL UNIQUE REFERENCES sale(id),
  approval_id TEXT UNIQUE REFERENCES approval_request(id),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  voided_by TEXT NOT NULL REFERENCES user(id),
  voided_at TEXT NOT NULL
) STRICT;
INSERT INTO sale_void (id, sale_id, approval_id, reason, voided_by, voided_at) SELECT id, sale_id, approval_id, reason, voided_by, voided_at FROM sale_void_old;
DROP TABLE sale_void_old;
CREATE TRIGGER sale_void_no_update BEFORE UPDATE ON sale_void BEGIN SELECT RAISE(ABORT, 'sale_void is append-only'); END;
CREATE TRIGGER sale_void_no_delete BEFORE DELETE ON sale_void BEGIN SELECT RAISE(ABORT, 'sale_void is append-only'); END;
