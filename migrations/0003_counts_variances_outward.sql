-- 0003: physical stock counts, variances, adjustments and outward documents (free issues, wastage, returns).
-- Nothing leaves stock without a referenced document; shortages are never silently erased (FR-INV-06, FR-FRE-01..04).

CREATE TABLE outward_doc (
  id TEXT PRIMARY KEY,
  doc_no TEXT NOT NULL UNIQUE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('staff_meal','complimentary','sample','wastage','damage','expiry','supplier_return')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  reason_code TEXT,
  recipient TEXT,
  approval_id TEXT UNIQUE REFERENCES approval_request(id),  -- set when the policy requires approval
  requested_by TEXT NOT NULL REFERENCES user(id),
  requested_at TEXT NOT NULL,
  CHECK (doc_type NOT IN ('wastage','damage','expiry') OR reason_code IS NOT NULL),
  CHECK (doc_type NOT IN ('complimentary','sample') OR length(trim(COALESCE(recipient, ''))) > 0)
) STRICT;
CREATE TABLE outward_line (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES outward_doc(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  UNIQUE (doc_id, product_id)
) STRICT;
-- a document is "issued" (stock actually left) iff it has exactly one outward_issue row
CREATE TABLE outward_issue (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL UNIQUE REFERENCES outward_doc(id),
  issued_by TEXT NOT NULL REFERENCES user(id),
  issued_at TEXT NOT NULL,
  total_cost_paise INTEGER NOT NULL CHECK (total_cost_paise >= 0)
) STRICT;

CREATE TABLE count_session (
  id TEXT PRIMARY KEY,
  session_no TEXT NOT NULL UNIQUE,
  note TEXT,
  started_by TEXT NOT NULL REFERENCES user(id),
  started_at TEXT NOT NULL
) STRICT;
CREATE TABLE count_line (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES count_session(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  counted_qty_milli INTEGER NOT NULL CHECK (counted_qty_milli >= 0),
  system_qty_milli INTEGER NOT NULL,          -- balance when counted
  system_seq INTEGER NOT NULL,                -- last stock_ledger seq for the product when counted (0 = none)
  counted_by TEXT NOT NULL REFERENCES user(id),
  counted_at TEXT NOT NULL,
  UNIQUE (session_id, product_id)
) STRICT;
CREATE TABLE variance (
  id TEXT PRIMARY KEY,
  count_line_id TEXT NOT NULL UNIQUE REFERENCES count_line(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  variance_milli INTEGER NOT NULL CHECK (variance_milli <> 0),   -- counted minus system; negative = shortage
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE variance_event (
  id TEXT PRIMARY KEY,
  variance_id TEXT NOT NULL REFERENCES variance(id),
  status TEXT NOT NULL CHECK (status IN ('open','investigating','explained','adjustment_requested','adjusted')),
  reason TEXT,
  approval_id TEXT REFERENCES approval_request(id),
  by_user TEXT NOT NULL REFERENCES user(id),
  at TEXT NOT NULL,
  CHECK (status NOT IN ('explained','adjustment_requested') OR length(trim(COALESCE(reason, ''))) > 0),
  CHECK (status <> 'adjustment_requested' OR approval_id IS NOT NULL)
) STRICT;
CREATE INDEX variance_event_v ON variance_event(variance_id);
CREATE UNIQUE INDEX variance_adjusted_once ON variance_event(variance_id) WHERE status = 'adjusted';

-- surplus batches must point at a real variance
CREATE TRIGGER batch_variance_exists BEFORE INSERT ON batch
WHEN NEW.variance_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM variance WHERE id = NEW.variance_id)
BEGIN SELECT RAISE(ABORT, 'batch variance_id does not exist'); END;

-- every ledger reference must point at a real document of the right kind (FR-FRE-03)
CREATE TRIGGER stock_ledger_ref_exists BEFORE INSERT ON stock_ledger
BEGIN
  SELECT RAISE(ABORT, 'ledger reference does not exist')
  WHERE (NEW.ref_type = 'grn_line' AND NOT EXISTS (SELECT 1 FROM grn_line WHERE id = NEW.ref_id))
     OR (NEW.ref_type = 'outward_doc' AND NOT EXISTS (SELECT 1 FROM outward_doc WHERE id = NEW.ref_id))
     OR (NEW.ref_type = 'variance' AND NOT EXISTS (SELECT 1 FROM variance WHERE id = NEW.ref_id));
END;

-- an outward document that needs approval cannot move stock until approved (and never if rejected)
CREATE TRIGGER stock_ledger_outward_approved BEFORE INSERT ON stock_ledger
WHEN NEW.ref_type = 'outward_doc'
BEGIN
  SELECT RAISE(ABORT, 'outward document is not approved')
  WHERE EXISTS (
    SELECT 1 FROM outward_doc d WHERE d.id = NEW.ref_id AND d.approval_id IS NOT NULL AND (
      (SELECT COUNT(*) FROM approval_decision x WHERE x.request_id = d.approval_id AND x.decision = 'approved')
        < (SELECT required_approvals FROM approval_request r WHERE r.id = d.approval_id)
      OR EXISTS (SELECT 1 FROM approval_decision y WHERE y.request_id = d.approval_id AND y.decision = 'rejected')));
END;

-- a stock adjustment needs an approved adjustment request for that variance
CREATE TRIGGER stock_ledger_adjustment_approved BEFORE INSERT ON stock_ledger
WHEN NEW.ref_type = 'variance'
BEGIN
  SELECT RAISE(ABORT, 'stock adjustment is not approved')
  WHERE NOT EXISTS (
    SELECT 1 FROM variance_event e WHERE e.variance_id = NEW.ref_id AND e.status = 'adjustment_requested' AND e.approval_id IS NOT NULL
      AND (SELECT COUNT(*) FROM approval_decision x WHERE x.request_id = e.approval_id AND x.decision = 'approved')
          >= (SELECT required_approvals FROM approval_request r WHERE r.id = e.approval_id)
      AND NOT EXISTS (SELECT 1 FROM approval_decision y WHERE y.request_id = e.approval_id AND y.decision = 'rejected'));
END;

-- reporting view: every variance with its latest status
CREATE VIEW v_variance_report AS
  SELECT v.id AS variance_id, v.product_id, p.name AS product_name, v.variance_milli, v.created_at,
         cl.system_qty_milli, cl.counted_qty_milli, cs.session_no,
         (SELECT status FROM variance_event e WHERE e.variance_id = v.id ORDER BY e.rowid DESC LIMIT 1) AS status
  FROM variance v
  JOIN count_line cl ON cl.id = v.count_line_id
  JOIN count_session cs ON cs.id = cl.session_id
  JOIN product p ON p.id = v.product_id;

-- immutability
CREATE TRIGGER outward_doc_no_update BEFORE UPDATE ON outward_doc BEGIN SELECT RAISE(ABORT, 'outward_doc is append-only'); END;
CREATE TRIGGER outward_doc_no_delete BEFORE DELETE ON outward_doc BEGIN SELECT RAISE(ABORT, 'outward_doc is append-only'); END;
CREATE TRIGGER outward_line_no_update BEFORE UPDATE ON outward_line BEGIN SELECT RAISE(ABORT, 'outward_line is append-only'); END;
CREATE TRIGGER outward_line_no_delete BEFORE DELETE ON outward_line BEGIN SELECT RAISE(ABORT, 'outward_line is append-only'); END;
CREATE TRIGGER outward_issue_no_update BEFORE UPDATE ON outward_issue BEGIN SELECT RAISE(ABORT, 'outward_issue is append-only'); END;
CREATE TRIGGER outward_issue_no_delete BEFORE DELETE ON outward_issue BEGIN SELECT RAISE(ABORT, 'outward_issue is append-only'); END;
CREATE TRIGGER count_session_no_update BEFORE UPDATE ON count_session BEGIN SELECT RAISE(ABORT, 'count_session is append-only'); END;
CREATE TRIGGER count_session_no_delete BEFORE DELETE ON count_session BEGIN SELECT RAISE(ABORT, 'count_session is append-only'); END;
CREATE TRIGGER count_line_no_update BEFORE UPDATE ON count_line BEGIN SELECT RAISE(ABORT, 'count_line is append-only'); END;
CREATE TRIGGER count_line_no_delete BEFORE DELETE ON count_line BEGIN SELECT RAISE(ABORT, 'count_line is append-only'); END;
CREATE TRIGGER variance_no_update BEFORE UPDATE ON variance BEGIN SELECT RAISE(ABORT, 'variance is append-only'); END;
CREATE TRIGGER variance_no_delete BEFORE DELETE ON variance BEGIN SELECT RAISE(ABORT, 'variance is append-only'); END;
CREATE TRIGGER variance_event_no_update BEFORE UPDATE ON variance_event BEGIN SELECT RAISE(ABORT, 'variance_event is append-only'); END;
CREATE TRIGGER variance_event_no_delete BEFORE DELETE ON variance_event BEGIN SELECT RAISE(ABORT, 'variance_event is append-only'); END;
