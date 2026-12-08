-- 0008: owners' money in and out of the business (capital, loans, drawings, profit distribution) and the reserve.
-- Append-only. Every entry needs another owner's approval; profit distribution and reserve moves need all three owners.

CREATE TABLE capital_entry (
  id TEXT PRIMARY KEY,
  entry_no TEXT NOT NULL UNIQUE,
  partner_id TEXT NOT NULL REFERENCES user(id),                       -- the owner whose money it is
  kind TEXT NOT NULL CHECK (kind IN ('capital_in','loan_in','loan_repayment','drawing','profit_distribution')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','gpay','bank')),
  reference TEXT,                                                      -- GPay / bank transaction reference
  shift_id TEXT REFERENCES shift(id),                                  -- the day's register, for cash
  note TEXT,
  approval_id TEXT NOT NULL UNIQUE REFERENCES approval_request(id),
  recorded_by TEXT NOT NULL REFERENCES user(id),
  recorded_at TEXT NOT NULL,
  CHECK (method = 'cash' OR length(trim(COALESCE(reference, ''))) > 0),
  CHECK (method <> 'cash' OR shift_id IS NOT NULL)
) STRICT;
CREATE INDEX capital_entry_partner ON capital_entry(partner_id);

-- money set aside as reserve, or released from it
CREATE TABLE reserve_movement (
  id TEXT PRIMARY KEY,
  entry_no TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('to_reserve','from_reserve')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  approval_id TEXT NOT NULL UNIQUE REFERENCES approval_request(id),
  recorded_by TEXT NOT NULL REFERENCES user(id),
  recorded_at TEXT NOT NULL
) STRICT;

CREATE TRIGGER capital_entry_shift_open BEFORE INSERT ON capital_entry
WHEN NEW.shift_id IS NOT NULL AND EXISTS (SELECT 1 FROM shift_close WHERE shift_id = NEW.shift_id)
BEGIN SELECT RAISE(ABORT, 'shift is closed'); END;
CREATE TRIGGER capital_entry_approved BEFORE INSERT ON capital_entry
BEGIN
  SELECT RAISE(ABORT, 'capital entry is not approved')
  WHERE NOT EXISTS (
    SELECT 1 FROM approval_request r WHERE r.id = NEW.approval_id AND r.action_type = 'capital'
      AND (SELECT COUNT(*) FROM approval_decision x WHERE x.request_id = r.id AND x.decision = 'approved') >= r.required_approvals
      AND NOT EXISTS (SELECT 1 FROM approval_decision y WHERE y.request_id = r.id AND y.decision = 'rejected'));
  SELECT RAISE(ABORT, 'profit distribution needs all three owners')
  WHERE NEW.kind = 'profit_distribution'
    AND (SELECT required_approvals FROM approval_request WHERE id = NEW.approval_id) < 2;
END;
CREATE TRIGGER reserve_movement_approved BEFORE INSERT ON reserve_movement
BEGIN
  SELECT RAISE(ABORT, 'reserve movement needs all three owners')
  WHERE NOT EXISTS (
    SELECT 1 FROM approval_request r WHERE r.id = NEW.approval_id AND r.action_type = 'capital' AND r.required_approvals >= 2
      AND (SELECT COUNT(*) FROM approval_decision x WHERE x.request_id = r.id AND x.decision = 'approved') >= r.required_approvals
      AND NOT EXISTS (SELECT 1 FROM approval_decision y WHERE y.request_id = r.id AND y.decision = 'rejected'));
END;

CREATE TRIGGER capital_entry_no_update BEFORE UPDATE ON capital_entry BEGIN SELECT RAISE(ABORT, 'capital_entry is append-only'); END;
CREATE TRIGGER capital_entry_no_delete BEFORE DELETE ON capital_entry BEGIN SELECT RAISE(ABORT, 'capital_entry is append-only'); END;
CREATE TRIGGER reserve_movement_no_update BEFORE UPDATE ON reserve_movement BEGIN SELECT RAISE(ABORT, 'reserve_movement is append-only'); END;
CREATE TRIGGER reserve_movement_no_delete BEFORE DELETE ON reserve_movement BEGIN SELECT RAISE(ABORT, 'reserve_movement is append-only'); END;
