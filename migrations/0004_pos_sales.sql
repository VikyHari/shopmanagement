-- 0004: point of sale. A sale is one atomic event: bill + lines + payments + stock deduction (FR-SAL-*).
-- Sales are never edited or deleted; a cancellation is a separate approved sale_void row.

CREATE TABLE sale (
  id TEXT PRIMARY KEY,
  bill_no TEXT NOT NULL UNIQUE,
  business_day TEXT NOT NULL,                 -- IST business day (cut-off 04:00)
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
  discount_approval_id TEXT UNIQUE REFERENCES approval_request(id),   -- one approval, one sale
  sold_by TEXT NOT NULL REFERENCES user(id),
  sold_at TEXT NOT NULL,
  CHECK (total_paise = subtotal_paise - discount_paise),
  CHECK (discount_paise = 0 OR discount_approval_id IS NOT NULL)
) STRICT;
CREATE INDEX sale_day ON sale(business_day);

CREATE TABLE sale_line (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sale(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),   -- price in force at the moment of sale (snapshot)
  line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0),
  tax_rate_bp INTEGER NOT NULL DEFAULT 0,                            -- recorded only; tax maths waits for Q-06
  recipe_version_id TEXT REFERENCES recipe_version(id),              -- recipe used for deduction (prepared items)
  UNIQUE (sale_id, product_id)
) STRICT;

CREATE TABLE sale_payment (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sale(id),
  method TEXT NOT NULL CHECK (method IN ('cash','upi','card')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reference TEXT,                                                    -- UPI / card transaction reference
  CHECK (method = 'cash' OR length(trim(COALESCE(reference, ''))) > 0)
) STRICT;

CREATE TABLE sale_void (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL UNIQUE REFERENCES sale(id),
  approval_id TEXT NOT NULL UNIQUE REFERENCES approval_request(id),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  voided_by TEXT NOT NULL REFERENCES user(id),
  voided_at TEXT NOT NULL
) STRICT;

-- a sale ledger row must point at a real sale line
CREATE TRIGGER stock_ledger_sale_line_exists BEFORE INSERT ON stock_ledger
WHEN NEW.ref_type = 'sale_line'
BEGIN
  SELECT RAISE(ABORT, 'ledger reference does not exist')
  WHERE NOT EXISTS (SELECT 1 FROM sale_line WHERE id = NEW.ref_id);
END;

-- a void needs an approved sale_cancel request for exactly this sale, approved by someone other than the requester
CREATE TRIGGER sale_void_approved BEFORE INSERT ON sale_void
BEGIN
  SELECT RAISE(ABORT, 'sale void is not approved')
  WHERE NOT EXISTS (
    SELECT 1 FROM approval_request r WHERE r.id = NEW.approval_id AND r.action_type IN ('sale_cancel','refund') AND r.subject_ref = NEW.sale_id
      AND (SELECT COUNT(*) FROM approval_decision x WHERE x.request_id = r.id AND x.decision = 'approved') >= r.required_approvals
      AND NOT EXISTS (SELECT 1 FROM approval_decision y WHERE y.request_id = r.id AND y.decision = 'rejected'));
END;

-- sales whose payments do not add up to the bill (must always be empty)
CREATE VIEW v_sale_unbalanced AS
  SELECT s.id AS sale_id, s.bill_no, s.total_paise, COALESCE(SUM(p.amount_paise), 0) AS paid_paise
  FROM sale s LEFT JOIN sale_payment p ON p.sale_id = s.id
  GROUP BY s.id HAVING COALESCE(SUM(p.amount_paise), 0) <> s.total_paise;

-- cost of goods sold is read from the stock ledger (single source of truth), never stored twice
CREATE VIEW v_sale_cogs AS
  SELECT l.sale_id, -SUM(g.cost_delta_paise) AS cogs_paise
  FROM stock_ledger g JOIN sale_line l ON g.ref_type = 'sale_line' AND g.ref_id = l.id
  GROUP BY l.sale_id;

CREATE VIEW v_sale_status AS
  SELECT s.*, CASE WHEN v.id IS NULL THEN 'completed' ELSE 'voided' END AS status
  FROM sale s LEFT JOIN sale_void v ON v.sale_id = s.id;

-- immutability
CREATE TRIGGER sale_no_update BEFORE UPDATE ON sale BEGIN SELECT RAISE(ABORT, 'sale is append-only'); END;
CREATE TRIGGER sale_no_delete BEFORE DELETE ON sale BEGIN SELECT RAISE(ABORT, 'sale is append-only'); END;
CREATE TRIGGER sale_line_no_update BEFORE UPDATE ON sale_line BEGIN SELECT RAISE(ABORT, 'sale_line is append-only'); END;
CREATE TRIGGER sale_line_no_delete BEFORE DELETE ON sale_line BEGIN SELECT RAISE(ABORT, 'sale_line is append-only'); END;
CREATE TRIGGER sale_payment_no_update BEFORE UPDATE ON sale_payment BEGIN SELECT RAISE(ABORT, 'sale_payment is append-only'); END;
CREATE TRIGGER sale_payment_no_delete BEFORE DELETE ON sale_payment BEGIN SELECT RAISE(ABORT, 'sale_payment is append-only'); END;
CREATE TRIGGER sale_void_no_update BEFORE UPDATE ON sale_void BEGIN SELECT RAISE(ABORT, 'sale_void is append-only'); END;
CREATE TRIGGER sale_void_no_delete BEFORE DELETE ON sale_void BEGIN SELECT RAISE(ABORT, 'sale_void is append-only'); END;
