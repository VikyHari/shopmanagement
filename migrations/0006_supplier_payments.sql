-- 0006: supplier payments, by cash or GPay (UPI). Append-only; a mistake is corrected by a new, explained row, never an edit.
-- Cash payments leave the day's cash drawer and so need that day's register; GPay payments need the GPay transaction reference.

CREATE TABLE supplier_payment (
  id TEXT PRIMARY KEY,
  pay_no TEXT NOT NULL UNIQUE,
  supplier_id TEXT NOT NULL REFERENCES supplier(id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','gpay')),
  reference TEXT,                                                        -- GPay transaction / UTR number
  shift_id TEXT REFERENCES shift(id),                                    -- the day's register, for cash payments
  invoice_id TEXT REFERENCES supplier_invoice(id),                       -- optional: which invoice this settles
  note TEXT,
  approval_id TEXT UNIQUE REFERENCES approval_request(id),
  paid_by TEXT NOT NULL REFERENCES user(id),
  paid_at TEXT NOT NULL,
  CHECK (method <> 'gpay' OR length(trim(COALESCE(reference, ''))) > 0),
  CHECK (method <> 'cash' OR shift_id IS NOT NULL)
) STRICT;
CREATE INDEX supplier_payment_supplier ON supplier_payment(supplier_id);

CREATE TRIGGER supplier_payment_shift_open BEFORE INSERT ON supplier_payment
WHEN NEW.shift_id IS NOT NULL AND EXISTS (SELECT 1 FROM shift_close WHERE shift_id = NEW.shift_id)
BEGIN SELECT RAISE(ABORT, 'shift is closed'); END;
CREATE TRIGGER supplier_payment_approved BEFORE INSERT ON supplier_payment
WHEN NEW.approval_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'supplier payment is not approved')
  WHERE NOT EXISTS (
    SELECT 1 FROM approval_request r WHERE r.id = NEW.approval_id AND r.action_type = 'supplier_payment'
      AND (SELECT COUNT(*) FROM approval_decision x WHERE x.request_id = r.id AND x.decision = 'approved') >= r.required_approvals
      AND NOT EXISTS (SELECT 1 FROM approval_decision y WHERE y.request_id = r.id AND y.decision = 'rejected'));
END;
CREATE TRIGGER supplier_payment_no_update BEFORE UPDATE ON supplier_payment BEGIN SELECT RAISE(ABORT, 'supplier_payment is append-only'); END;
CREATE TRIGGER supplier_payment_no_delete BEFORE DELETE ON supplier_payment BEGIN SELECT RAISE(ABORT, 'supplier_payment is append-only'); END;
