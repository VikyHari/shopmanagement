-- 0002: product catalog, price versions, recipes, suppliers, purchasing (PO/GRN/invoice) and the stock ledger.
-- Quantities: INTEGER milli-units of the base unit (g, ml, pcs). Money: INTEGER paise.
-- Stock changes ONLY through stock_ledger rows; goods enter ONLY via a grn_line (FR-PUR-02, FR-INV-01).

CREATE TABLE uom (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dimension TEXT NOT NULL CHECK (dimension IN ('mass','volume','count')),
  factor_to_base INTEGER NOT NULL CHECK (factor_to_base > 0)  -- base units per 1 of this unit
) STRICT;
INSERT INTO uom (code, name, dimension, factor_to_base) VALUES
  ('g','gram','mass',1), ('kg','kilogram','mass',1000),
  ('ml','millilitre','volume',1), ('l','litre','volume',1000),
  ('pcs','piece','count',1), ('dozen','dozen','count',12);

CREATE TABLE product_category (code TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
INSERT INTO product_category (code, name) VALUES
  ('raw_material','Raw materials'), ('frozen','Frozen food'), ('vegetables','Vegetables'),
  ('chicken','Chicken'), ('dairy','Dairy'), ('bakery','Bakery products'),
  ('beverages','Beverages'), ('packaging','Packaging'), ('finished','Finished products'),
  ('cleaning','Cleaning supplies'), ('snacks_packaged','Packaged snacks');

-- product_line: prepared = made here from a recipe; packaged = sealed, sold as received; input = stocked ingredient/packaging/consumable, not sold
CREATE TABLE product (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT UNIQUE,
  name TEXT NOT NULL,
  category_code TEXT NOT NULL REFERENCES product_category(code),
  product_line TEXT NOT NULL CHECK (product_line IN ('prepared','packaged','input')),
  base_uom TEXT NOT NULL REFERENCES uom(code) CHECK (base_uom IN ('g','ml','pcs')),
  purchase_uom TEXT NOT NULL REFERENCES uom(code),
  mrp_paise INTEGER CHECK (mrp_paise IS NULL OR mrp_paise > 0),
  tax_rate_bp INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
  min_stock_milli INTEGER NOT NULL DEFAULT 0 CHECK (min_stock_milli >= 0),
  max_stock_milli INTEGER CHECK (max_stock_milli IS NULL OR max_stock_milli >= min_stock_milli),
  perishable INTEGER NOT NULL DEFAULT 0 CHECK (perishable IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES user(id)
) STRICT;
CREATE TRIGGER product_no_delete BEFORE DELETE ON product BEGIN SELECT RAISE(ABORT, 'products cannot be deleted; deactivate instead'); END;

-- effective-dated selling prices; history is never edited (FR-PRD-03)
CREATE TABLE product_price (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES product(id),
  price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
  effective_from TEXT NOT NULL,
  approval_id TEXT UNIQUE REFERENCES approval_request(id),  -- each approval can authorise one change only
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES user(id)
) STRICT;
CREATE INDEX product_price_lookup ON product_price(product_id, effective_from);

CREATE TABLE recipe (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL UNIQUE REFERENCES product(id),
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE recipe_version (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipe(id),
  version INTEGER NOT NULL CHECK (version >= 1),
  yield_qty_milli INTEGER NOT NULL CHECK (yield_qty_milli > 0),  -- output units the lines below produce
  expected_wastage_bp INTEGER NOT NULL DEFAULT 0 CHECK (expected_wastage_bp BETWEEN 0 AND 10000),
  note TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES user(id),
  UNIQUE (recipe_id, version)
) STRICT;
CREATE TABLE recipe_line (
  version_id TEXT NOT NULL REFERENCES recipe_version(id),
  input_product_id TEXT NOT NULL REFERENCES product(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  PRIMARY KEY (version_id, input_product_id)
) STRICT;

CREATE TABLE supplier (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  credit_days INTEGER NOT NULL DEFAULT 0 CHECK (credit_days >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES user(id)
) STRICT;
CREATE TRIGGER supplier_no_delete BEFORE DELETE ON supplier BEGIN SELECT RAISE(ABORT, 'suppliers cannot be deleted; deactivate instead'); END;

CREATE TABLE purchase_order (
  id TEXT PRIMARY KEY,
  po_no TEXT NOT NULL UNIQUE,
  supplier_id TEXT NOT NULL REFERENCES supplier(id),
  note TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES user(id)
) STRICT;
CREATE TABLE po_line (
  id TEXT PRIMARY KEY,
  po_id TEXT NOT NULL REFERENCES purchase_order(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  qty_ordered_milli INTEGER NOT NULL CHECK (qty_ordered_milli > 0),
  expected_cost_paise INTEGER NOT NULL CHECK (expected_cost_paise >= 0),
  UNIQUE (po_id, product_id)
) STRICT;
CREATE TABLE po_status_event (
  id TEXT PRIMARY KEY,
  po_id TEXT NOT NULL REFERENCES purchase_order(id),
  status TEXT NOT NULL CHECK (status IN ('draft','approved','cancelled')),
  reason TEXT,
  at TEXT NOT NULL,
  by_user TEXT NOT NULL REFERENCES user(id)
) STRICT;

CREATE TABLE grn (
  id TEXT PRIMARY KEY,
  grn_no TEXT NOT NULL UNIQUE,
  po_id TEXT NOT NULL REFERENCES purchase_order(id),
  supplier_id TEXT NOT NULL REFERENCES supplier(id),
  delivery_ref TEXT NOT NULL CHECK (length(trim(delivery_ref)) > 0),  -- supplier challan / invoice no. on the delivery
  received_by TEXT NOT NULL REFERENCES user(id),
  received_at TEXT NOT NULL,
  UNIQUE (supplier_id, delivery_ref)
) STRICT;
CREATE TABLE grn_line (
  id TEXT PRIMARY KEY,
  grn_id TEXT NOT NULL REFERENCES grn(id),
  po_line_id TEXT NOT NULL REFERENCES po_line(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  qty_received_milli INTEGER NOT NULL CHECK (qty_received_milli > 0),
  qty_rejected_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_rejected_milli >= 0),
  accepted_cost_paise INTEGER NOT NULL CHECK (accepted_cost_paise >= 0),
  batch_no TEXT,
  mfg_date TEXT,
  expiry_date TEXT,
  qc_note TEXT,
  CHECK (qty_rejected_milli <= qty_received_milli)
) STRICT;

CREATE TABLE batch (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES product(id),
  grn_line_id TEXT UNIQUE REFERENCES grn_line(id),
  variance_id TEXT UNIQUE,                       -- surplus found at a stock count (FK enforced in 0003 by trigger)
  batch_no TEXT,
  mfg_date TEXT,
  expiry_date TEXT,
  received_qty_milli INTEGER NOT NULL CHECK (received_qty_milli > 0),
  received_cost_paise INTEGER NOT NULL CHECK (received_cost_paise >= 0),
  received_at TEXT NOT NULL,
  CHECK ((grn_line_id IS NULL) <> (variance_id IS NULL))
) STRICT;
CREATE INDEX batch_product ON batch(product_id);

CREATE TABLE supplier_invoice (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES supplier(id),
  invoice_no TEXT NOT NULL CHECK (length(trim(invoice_no)) > 0),
  invoice_date TEXT NOT NULL,
  total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
  grn_id TEXT REFERENCES grn(id),
  attachment_ref TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES user(id),
  UNIQUE (supplier_id, invoice_no)
) STRICT;

CREATE TABLE stock_ledger (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  ts TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES product(id),
  batch_id TEXT REFERENCES batch(id),
  qty_delta_milli INTEGER NOT NULL CHECK (qty_delta_milli <> 0),
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'grn_in','production_in','adjustment_in',
    'sale_out','recipe_consumption','wastage','damage','expiry','supplier_return',
    'staff_meal','complimentary','sample','transfer','adjustment_out')),
  ref_type TEXT NOT NULL,
  ref_id TEXT NOT NULL CHECK (length(ref_id) > 0),          -- zero unrecorded movements: every row has a reference
  cost_delta_paise INTEGER NOT NULL DEFAULT 0,
  balance_before_milli INTEGER NOT NULL,
  balance_after_milli INTEGER NOT NULL CHECK (balance_after_milli >= 0),  -- no negative stock (A-05)
  user_id TEXT NOT NULL REFERENCES user(id),
  approval_id TEXT REFERENCES approval_request(id),
  reason TEXT,
  -- direction and reference rules per movement type
  CHECK (movement_type NOT IN ('grn_in','production_in','adjustment_in') OR qty_delta_milli > 0),
  CHECK (movement_type IN ('grn_in','production_in','adjustment_in') OR qty_delta_milli < 0),
  CHECK (movement_type <> 'grn_in' OR ref_type = 'grn_line'),
  CHECK (movement_type NOT IN ('sale_out','recipe_consumption') OR ref_type = 'sale_line'),
  CHECK (movement_type NOT IN ('wastage','damage','expiry','supplier_return','staff_meal','complimentary','sample','transfer') OR ref_type = 'outward_doc'),
  CHECK (movement_type NOT IN ('adjustment_in','adjustment_out') OR ref_type = 'variance'),
  CHECK (movement_type <> 'production_in' OR ref_type = 'production_batch')
) STRICT;
CREATE INDEX stock_ledger_product ON stock_ledger(product_id, seq);
CREATE INDEX stock_ledger_batch ON stock_ledger(batch_id);

-- running balance must chain exactly, and a batch can never go negative
CREATE TRIGGER stock_ledger_balance BEFORE INSERT ON stock_ledger
BEGIN
  SELECT RAISE(ABORT, 'balance_before does not match the current balance')
  WHERE NEW.balance_before_milli <> COALESCE((SELECT balance_after_milli FROM stock_ledger WHERE product_id = NEW.product_id ORDER BY seq DESC LIMIT 1), 0);
  SELECT RAISE(ABORT, 'balance_after must equal balance_before + qty_delta')
  WHERE NEW.balance_after_milli <> NEW.balance_before_milli + NEW.qty_delta_milli;
  SELECT RAISE(ABORT, 'batch balance would go negative')
  WHERE NEW.batch_id IS NOT NULL AND COALESCE((SELECT SUM(qty_delta_milli) FROM stock_ledger WHERE batch_id = NEW.batch_id), 0) + NEW.qty_delta_milli < 0;
END;

CREATE VIEW v_stock_balance AS
  SELECT p.id AS product_id, p.sku, p.name, p.product_line, p.base_uom, p.min_stock_milli,
         COALESCE((SELECT balance_after_milli FROM stock_ledger WHERE product_id = p.id ORDER BY seq DESC LIMIT 1), 0) AS balance_milli
  FROM product p;

CREATE VIEW v_batch_balance AS
  SELECT b.id AS batch_id, b.rowid AS seq, b.product_id, b.batch_no, b.expiry_date, b.received_at,
         b.received_qty_milli, b.received_cost_paise,
         COALESCE(SUM(l.qty_delta_milli), 0) AS remaining_milli
  FROM batch b LEFT JOIN stock_ledger l ON l.batch_id = b.id
  GROUP BY b.id;

-- immutability
CREATE TRIGGER product_price_no_update BEFORE UPDATE ON product_price BEGIN SELECT RAISE(ABORT, 'product_price is append-only'); END;
CREATE TRIGGER product_price_no_delete BEFORE DELETE ON product_price BEGIN SELECT RAISE(ABORT, 'product_price is append-only'); END;
CREATE TRIGGER recipe_version_no_update BEFORE UPDATE ON recipe_version BEGIN SELECT RAISE(ABORT, 'recipe_version is append-only; create a new version'); END;
CREATE TRIGGER recipe_version_no_delete BEFORE DELETE ON recipe_version BEGIN SELECT RAISE(ABORT, 'recipe_version is append-only'); END;
CREATE TRIGGER recipe_line_no_update BEFORE UPDATE ON recipe_line BEGIN SELECT RAISE(ABORT, 'recipe_line is append-only'); END;
CREATE TRIGGER recipe_line_no_delete BEFORE DELETE ON recipe_line BEGIN SELECT RAISE(ABORT, 'recipe_line is append-only'); END;
CREATE TRIGGER purchase_order_no_update BEFORE UPDATE ON purchase_order BEGIN SELECT RAISE(ABORT, 'purchase_order is append-only; use status events'); END;
CREATE TRIGGER purchase_order_no_delete BEFORE DELETE ON purchase_order BEGIN SELECT RAISE(ABORT, 'purchase_order is append-only'); END;
CREATE TRIGGER po_line_no_update BEFORE UPDATE ON po_line BEGIN SELECT RAISE(ABORT, 'po_line is append-only'); END;
CREATE TRIGGER po_line_no_delete BEFORE DELETE ON po_line BEGIN SELECT RAISE(ABORT, 'po_line is append-only'); END;
CREATE TRIGGER po_status_event_no_update BEFORE UPDATE ON po_status_event BEGIN SELECT RAISE(ABORT, 'po_status_event is append-only'); END;
CREATE TRIGGER po_status_event_no_delete BEFORE DELETE ON po_status_event BEGIN SELECT RAISE(ABORT, 'po_status_event is append-only'); END;
CREATE TRIGGER grn_no_update BEFORE UPDATE ON grn BEGIN SELECT RAISE(ABORT, 'grn is append-only'); END;
CREATE TRIGGER grn_no_delete BEFORE DELETE ON grn BEGIN SELECT RAISE(ABORT, 'grn is append-only'); END;
CREATE TRIGGER grn_line_no_update BEFORE UPDATE ON grn_line BEGIN SELECT RAISE(ABORT, 'grn_line is append-only'); END;
CREATE TRIGGER grn_line_no_delete BEFORE DELETE ON grn_line BEGIN SELECT RAISE(ABORT, 'grn_line is append-only'); END;
CREATE TRIGGER batch_no_update BEFORE UPDATE ON batch BEGIN SELECT RAISE(ABORT, 'batch is append-only'); END;
CREATE TRIGGER batch_no_delete BEFORE DELETE ON batch BEGIN SELECT RAISE(ABORT, 'batch is append-only'); END;
CREATE TRIGGER supplier_invoice_no_update BEFORE UPDATE ON supplier_invoice BEGIN SELECT RAISE(ABORT, 'supplier_invoice is append-only'); END;
CREATE TRIGGER supplier_invoice_no_delete BEFORE DELETE ON supplier_invoice BEGIN SELECT RAISE(ABORT, 'supplier_invoice is append-only'); END;
CREATE TRIGGER stock_ledger_no_update BEFORE UPDATE ON stock_ledger BEGIN SELECT RAISE(ABORT, 'stock_ledger is append-only; post a reversal or adjustment'); END;
CREATE TRIGGER stock_ledger_no_delete BEFORE DELETE ON stock_ledger BEGIN SELECT RAISE(ABORT, 'stock_ledger is append-only; post a reversal or adjustment'); END;
