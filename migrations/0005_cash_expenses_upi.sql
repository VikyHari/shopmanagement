-- 0005: cash register shifts, cash movements, expenses and UPI settlement reconciliation (FR-POS-08, FR-CSH-*).
-- A shift is open until a shift_close row exists. Nothing here is edited or deleted.

CREATE TABLE shift (
  id TEXT PRIMARY KEY,
  shift_no TEXT NOT NULL UNIQUE,
  opened_by TEXT NOT NULL REFERENCES user(id),
  opened_at TEXT NOT NULL,
  opening_float_paise INTEGER NOT NULL CHECK (opening_float_paise >= 0)
) STRICT;
CREATE TABLE shift_close (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL UNIQUE REFERENCES shift(id),
  closed_by TEXT NOT NULL REFERENCES user(id),
  closed_at TEXT NOT NULL,
  expected_cash_paise INTEGER NOT NULL,          -- frozen at close; later events never rewrite it
  counted_cash_paise INTEGER NOT NULL CHECK (counted_cash_paise >= 0),
  variance_paise INTEGER NOT NULL,               -- counted minus expected; negative = short
  reason TEXT,
  handover_note TEXT,
  CHECK (variance_paise = counted_cash_paise - expected_cash_paise),
  CHECK (variance_paise = 0 OR length(trim(COALESCE(reason, ''))) > 0)
) STRICT;
-- a different person confirms the counted cash (accountant / partner)
CREATE TABLE shift_verification (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL UNIQUE REFERENCES shift(id),
  verified_by TEXT NOT NULL REFERENCES user(id),
  verified_at TEXT NOT NULL,
  note TEXT
) STRICT;

CREATE TABLE cash_movement (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL REFERENCES shift(id),
  kind TEXT NOT NULL CHECK (kind IN ('bank_deposit','float_topup')),   -- out of / into the drawer
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reference TEXT,                                                       -- deposit slip no.
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  by_user TEXT NOT NULL REFERENCES user(id),
  at TEXT NOT NULL
) STRICT;

CREATE TABLE expense (
  id TEXT PRIMARY KEY,
  exp_no TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (length(trim(category)) > 0),
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  paid_via TEXT NOT NULL CHECK (paid_via IN ('cash','upi','bank')),
  shift_id TEXT REFERENCES shift(id),                                   -- required for cash expenses (it leaves the drawer)
  receipt_ref TEXT,
  approval_id TEXT UNIQUE REFERENCES approval_request(id),
  created_by TEXT NOT NULL REFERENCES user(id),
  created_at TEXT NOT NULL,
  CHECK (paid_via <> 'cash' OR shift_id IS NOT NULL)
) STRICT;

CREATE TABLE upi_settlement (
  id TEXT PRIMARY KEY,
  settlement_ref TEXT NOT NULL UNIQUE,
  settlement_date TEXT NOT NULL,
  imported_by TEXT NOT NULL REFERENCES user(id),
  imported_at TEXT NOT NULL
) STRICT;
CREATE TABLE upi_settlement_line (
  id TEXT PRIMARY KEY,
  settlement_id TEXT NOT NULL REFERENCES upi_settlement(id),
  reference TEXT NOT NULL UNIQUE CHECK (length(trim(reference)) > 0),   -- a payment can be settled only once
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0)
) STRICT;

ALTER TABLE sale ADD COLUMN shift_id TEXT REFERENCES shift(id);

-- one till: only one shift may be open at a time
CREATE TRIGGER shift_single_open BEFORE INSERT ON shift
BEGIN
  SELECT RAISE(ABORT, 'another shift is still open')
  WHERE EXISTS (SELECT 1 FROM shift s WHERE NOT EXISTS (SELECT 1 FROM shift_close c WHERE c.shift_id = s.id));
END;
-- nothing is booked against a closed shift
CREATE TRIGGER sale_shift_open BEFORE INSERT ON sale
WHEN NEW.shift_id IS NOT NULL AND EXISTS (SELECT 1 FROM shift_close WHERE shift_id = NEW.shift_id)
BEGIN SELECT RAISE(ABORT, 'shift is closed'); END;
CREATE TRIGGER cash_movement_shift_open BEFORE INSERT ON cash_movement
WHEN EXISTS (SELECT 1 FROM shift_close WHERE shift_id = NEW.shift_id)
BEGIN SELECT RAISE(ABORT, 'shift is closed'); END;
CREATE TRIGGER expense_shift_open BEFORE INSERT ON expense
WHEN NEW.shift_id IS NOT NULL AND EXISTS (SELECT 1 FROM shift_close WHERE shift_id = NEW.shift_id)
BEGIN SELECT RAISE(ABORT, 'shift is closed'); END;
-- the person who closed the till cannot be the one who verifies it
CREATE TRIGGER shift_verify_other BEFORE INSERT ON shift_verification
BEGIN
  SELECT RAISE(ABORT, 'shift must be closed and verified by someone else')
  WHERE NOT EXISTS (SELECT 1 FROM shift_close c WHERE c.shift_id = NEW.shift_id AND c.closed_by <> NEW.verified_by);
END;
-- an expense that cites an approval needs it fully approved
CREATE TRIGGER expense_approved BEFORE INSERT ON expense
WHEN NEW.approval_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'expense is not approved')
  WHERE NOT EXISTS (
    SELECT 1 FROM approval_request r WHERE r.id = NEW.approval_id AND r.action_type = 'expense'
      AND (SELECT COUNT(*) FROM approval_decision x WHERE x.request_id = r.id AND x.decision = 'approved') >= r.required_approvals
      AND NOT EXISTS (SELECT 1 FROM approval_decision y WHERE y.request_id = r.id AND y.decision = 'rejected'));
END;

CREATE VIEW v_shift_status AS
  SELECT s.*, CASE WHEN c.id IS NULL THEN 'open' WHEN v.id IS NULL THEN 'closed' ELSE 'verified' END AS status
  FROM shift s LEFT JOIN shift_close c ON c.shift_id = s.id LEFT JOIN shift_verification v ON v.shift_id = s.id;

-- immutability
CREATE TRIGGER shift_no_update BEFORE UPDATE ON shift BEGIN SELECT RAISE(ABORT, 'shift is append-only'); END;
CREATE TRIGGER shift_no_delete BEFORE DELETE ON shift BEGIN SELECT RAISE(ABORT, 'shift is append-only'); END;
CREATE TRIGGER shift_close_no_update BEFORE UPDATE ON shift_close BEGIN SELECT RAISE(ABORT, 'shift_close is append-only'); END;
CREATE TRIGGER shift_close_no_delete BEFORE DELETE ON shift_close BEGIN SELECT RAISE(ABORT, 'shift_close is append-only'); END;
CREATE TRIGGER shift_verification_no_update BEFORE UPDATE ON shift_verification BEGIN SELECT RAISE(ABORT, 'shift_verification is append-only'); END;
CREATE TRIGGER shift_verification_no_delete BEFORE DELETE ON shift_verification BEGIN SELECT RAISE(ABORT, 'shift_verification is append-only'); END;
CREATE TRIGGER cash_movement_no_update BEFORE UPDATE ON cash_movement BEGIN SELECT RAISE(ABORT, 'cash_movement is append-only'); END;
CREATE TRIGGER cash_movement_no_delete BEFORE DELETE ON cash_movement BEGIN SELECT RAISE(ABORT, 'cash_movement is append-only'); END;
CREATE TRIGGER expense_no_update BEFORE UPDATE ON expense BEGIN SELECT RAISE(ABORT, 'expense is append-only'); END;
CREATE TRIGGER expense_no_delete BEFORE DELETE ON expense BEGIN SELECT RAISE(ABORT, 'expense is append-only'); END;
CREATE TRIGGER upi_settlement_no_update BEFORE UPDATE ON upi_settlement BEGIN SELECT RAISE(ABORT, 'upi_settlement is append-only'); END;
CREATE TRIGGER upi_settlement_no_delete BEFORE DELETE ON upi_settlement BEGIN SELECT RAISE(ABORT, 'upi_settlement is append-only'); END;
CREATE TRIGGER upi_settlement_line_no_update BEFORE UPDATE ON upi_settlement_line BEGIN SELECT RAISE(ABORT, 'upi_settlement_line is append-only'); END;
CREATE TRIGGER upi_settlement_line_no_delete BEFORE DELETE ON upi_settlement_line BEGIN SELECT RAISE(ABORT, 'upi_settlement_line is append-only'); END;
