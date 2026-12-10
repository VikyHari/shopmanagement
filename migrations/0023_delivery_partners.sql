-- Food delivery partners (Swiggy, Zomato ...). Their orders arrive on the same Orders board with the partner's short code as the label.
-- Nothing here stores a partner password or API key: secrets live in the server's environment, never in the database.
CREATE TABLE delivery_partner (
  code TEXT PRIMARY KEY CHECK (code GLOB '[A-Z][A-Z0-9]*' AND length(code) BETWEEN 2 AND 5),   -- the short form shown on the board, e.g. SWG
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  store_ref TEXT,                                  -- the restaurant id the partner gave the owners
  updated_by TEXT REFERENCES user(id),
  updated_at TEXT
) STRICT;
INSERT INTO delivery_partner (code, name) VALUES ('SWG', 'Swiggy'), ('ZMT', 'Zomato');

-- Which of our items a partner's menu item is. Until an item is mapped the order cannot be accepted or billed.
CREATE TABLE delivery_item_map (
  partner_code TEXT NOT NULL REFERENCES delivery_partner(code),
  partner_item_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES product(id),
  mapped_by TEXT NOT NULL REFERENCES user(id),
  mapped_at TEXT NOT NULL,
  PRIMARY KEY (partner_code, partner_item_id)
) STRICT;

-- Everything we tell a partner (accepted, rejected, food ready) is written here first and sent from here, so nothing is told twice or forgotten.
CREATE TABLE delivery_outbox (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  partner_code TEXT NOT NULL REFERENCES delivery_partner(code),
  kind TEXT NOT NULL CHECK (kind IN ('accepted','rejected','ready')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (order_id, kind)
) STRICT;
CREATE TABLE delivery_outbox_attempt (
  id TEXT PRIMARY KEY,
  outbox_id TEXT NOT NULL REFERENCES delivery_outbox(id),
  ok INTEGER NOT NULL CHECK (ok IN (0,1)),
  detail TEXT NOT NULL,
  at TEXT NOT NULL
) STRICT;
CREATE TRIGGER delivery_outbox_no_update BEFORE UPDATE ON delivery_outbox BEGIN SELECT RAISE(ABORT, 'delivery_outbox is append-only'); END;
CREATE TRIGGER delivery_outbox_no_delete BEFORE DELETE ON delivery_outbox BEGIN SELECT RAISE(ABORT, 'delivery_outbox is append-only'); END;
CREATE TRIGGER delivery_outbox_attempt_no_update BEFORE UPDATE ON delivery_outbox_attempt BEGIN SELECT RAISE(ABORT, 'delivery_outbox_attempt is append-only'); END;
CREATE TRIGGER delivery_outbox_attempt_no_delete BEFORE DELETE ON delivery_outbox_attempt BEGIN SELECT RAISE(ABORT, 'delivery_outbox_attempt is append-only'); END;

-- A partner order is paid to us by the partner, not by the customer at our till: payment method 'partner' (reference = the partner's order id).
PRAGMA legacy_alter_table = ON;
CREATE TABLE sale_payment_new (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sale(id),
  method TEXT NOT NULL CHECK (method IN ('cash','upi','card','partner')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reference TEXT,
  CHECK (method = 'cash' OR length(trim(COALESCE(reference, ''))) > 0)
) STRICT;
INSERT INTO sale_payment_new SELECT id, sale_id, method, amount_paise, reference FROM sale_payment;
DROP TABLE sale_payment;
ALTER TABLE sale_payment_new RENAME TO sale_payment;
CREATE TRIGGER sale_payment_no_update BEFORE UPDATE ON sale_payment BEGIN SELECT RAISE(ABORT, 'sale_payment is append-only'); END;
CREATE TRIGGER sale_payment_no_delete BEFORE DELETE ON sale_payment BEGIN SELECT RAISE(ABORT, 'sale_payment is append-only'); END;

-- Orders board: partner orders. Rebuilt again so a line may be not yet mapped to one of our items and a partner can be the source.
CREATE TABLE oh2 (
  id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'qr' CHECK (source IN ('qr','staff','partner')),
  order_type TEXT NOT NULL DEFAULT 'dine_in' CHECK (order_type IN ('dine_in','takeaway','counter','delivery')),
  table_id TEXT REFERENCES dining_table(id),
  phone TEXT CHECK (phone IS NULL OR length(phone) = 10),
  customer_name TEXT,
  note TEXT,
  client_key TEXT NOT NULL UNIQUE,
  placed_by TEXT REFERENCES user(id),
  partner_code TEXT REFERENCES delivery_partner(code),
  partner_order_id TEXT,
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  payable_paise INTEGER NOT NULL CHECK (payable_paise >= 0),
  created_at TEXT NOT NULL,
  CHECK (order_type != 'dine_in' OR table_id IS NOT NULL),
  CHECK (source != 'qr' OR (phone IS NOT NULL AND table_id IS NOT NULL)),
  CHECK (source != 'staff' OR placed_by IS NOT NULL),
  CHECK ((source = 'partner') = (partner_code IS NOT NULL AND partner_order_id IS NOT NULL AND order_type = 'delivery')),
  UNIQUE (partner_code, partner_order_id)
) STRICT;
CREATE TABLE ol2 (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES oh2(id),
  product_id TEXT REFERENCES product(id),          -- null while a partner item is not mapped to one of ours
  partner_item_id TEXT,
  name TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0),
  CHECK (product_id IS NOT NULL OR partner_item_id IS NOT NULL)
) STRICT;
CREATE TABLE oe2 (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES oh2(id),
  status TEXT NOT NULL CHECK (status IN ('placed','accepted','ready','served','billed','rejected','cancelled')),
  by_user TEXT REFERENCES user(id),
  note TEXT,
  sale_id TEXT UNIQUE REFERENCES sale(id),
  at TEXT NOT NULL,
  CHECK (status NOT IN ('rejected') OR length(trim(coalesce(note, ''))) > 0),
  CHECK (status != 'billed' OR sale_id IS NOT NULL)
) STRICT;
INSERT INTO oh2 (id, order_no, source, order_type, table_id, phone, customer_name, note, client_key, placed_by, partner_code, partner_order_id, subtotal_paise, payable_paise, created_at)
  SELECT id, order_no, source, order_type, table_id, phone, customer_name, note, client_key, placed_by, NULL, NULL, subtotal_paise, payable_paise, created_at FROM table_order;
INSERT INTO ol2 (id, order_id, product_id, partner_item_id, name, qty_milli, unit_price_paise, line_total_paise) SELECT id, order_id, product_id, NULL, name, qty_milli, unit_price_paise, line_total_paise FROM table_order_line;
INSERT INTO oe2 SELECT id, order_id, status, by_user, note, sale_id, at FROM table_order_event;
DROP TABLE table_order_event;
DROP TABLE table_order_line;
DROP TABLE table_order;
ALTER TABLE oh2 RENAME TO table_order;
ALTER TABLE ol2 RENAME TO table_order_line;
ALTER TABLE oe2 RENAME TO table_order_event;
PRAGMA legacy_alter_table = OFF;
CREATE INDEX table_order_phone ON table_order(phone);
CREATE INDEX table_order_event_order ON table_order_event(order_id);
CREATE TRIGGER table_order_no_update BEFORE UPDATE ON table_order BEGIN SELECT RAISE(ABORT, 'table_order is append-only'); END;
CREATE TRIGGER table_order_no_delete BEFORE DELETE ON table_order BEGIN SELECT RAISE(ABORT, 'table_order is append-only'); END;
CREATE TRIGGER table_order_line_no_update BEFORE UPDATE ON table_order_line BEGIN SELECT RAISE(ABORT, 'table_order_line is append-only'); END;
CREATE TRIGGER table_order_line_no_delete BEFORE DELETE ON table_order_line BEGIN SELECT RAISE(ABORT, 'table_order_line is append-only'); END;
CREATE TRIGGER table_order_event_no_update BEFORE UPDATE ON table_order_event BEGIN SELECT RAISE(ABORT, 'table_order_event is append-only'); END;
CREATE TRIGGER table_order_event_no_delete BEFORE DELETE ON table_order_event BEGIN SELECT RAISE(ABORT, 'table_order_event is append-only'); END;
