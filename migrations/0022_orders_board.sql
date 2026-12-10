-- One Orders board for every order: customer QR orders and orders the staff take themselves (table, takeaway, counter).
-- The three order tables are rebuilt so that a table and a phone are optional for staff orders. Existing rows are copied unchanged.
CREATE TABLE order_hdr (
  id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'qr' CHECK (source IN ('qr','staff')),
  order_type TEXT NOT NULL DEFAULT 'dine_in' CHECK (order_type IN ('dine_in','takeaway','counter')),
  table_id TEXT REFERENCES dining_table(id),
  phone TEXT CHECK (phone IS NULL OR length(phone) = 10),
  customer_name TEXT,
  note TEXT,
  client_key TEXT NOT NULL UNIQUE,
  placed_by TEXT REFERENCES user(id),          -- the staff member who took it; null for a customer's own QR order
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  payable_paise INTEGER NOT NULL CHECK (payable_paise >= 0),
  created_at TEXT NOT NULL,
  CHECK (order_type != 'dine_in' OR table_id IS NOT NULL),
  CHECK (source != 'qr' OR (phone IS NOT NULL AND table_id IS NOT NULL)),
  CHECK (source != 'staff' OR placed_by IS NOT NULL)
) STRICT;
CREATE TABLE order_line_hdr (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES order_hdr(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  name TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0)
) STRICT;
CREATE TABLE order_event_hdr (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES order_hdr(id),
  status TEXT NOT NULL CHECK (status IN ('placed','accepted','ready','served','billed','rejected','cancelled')),
  by_user TEXT REFERENCES user(id),
  note TEXT,
  sale_id TEXT UNIQUE REFERENCES sale(id),
  at TEXT NOT NULL,
  CHECK (status NOT IN ('rejected') OR length(trim(coalesce(note, ''))) > 0),
  CHECK (status != 'billed' OR sale_id IS NOT NULL)
) STRICT;

INSERT INTO order_hdr (id, order_no, source, order_type, table_id, phone, customer_name, note, client_key, placed_by, subtotal_paise, payable_paise, created_at)
  SELECT id, order_no, 'qr', 'dine_in', table_id, phone, customer_name, note, client_key, NULL, subtotal_paise, payable_paise, created_at FROM table_order;
INSERT INTO order_line_hdr SELECT id, order_id, product_id, name, qty_milli, unit_price_paise, line_total_paise FROM table_order_line;
INSERT INTO order_event_hdr SELECT id, order_id, status, by_user, note, sale_id, at FROM table_order_event;

DROP TABLE table_order_event;
DROP TABLE table_order_line;
DROP TABLE table_order;
ALTER TABLE order_hdr RENAME TO table_order;
ALTER TABLE order_line_hdr RENAME TO table_order_line;
ALTER TABLE order_event_hdr RENAME TO table_order_event;

CREATE INDEX table_order_phone ON table_order(phone);
CREATE INDEX table_order_event_order ON table_order_event(order_id);
CREATE TRIGGER table_order_no_update BEFORE UPDATE ON table_order BEGIN SELECT RAISE(ABORT, 'table_order is append-only'); END;
CREATE TRIGGER table_order_no_delete BEFORE DELETE ON table_order BEGIN SELECT RAISE(ABORT, 'table_order is append-only'); END;
CREATE TRIGGER table_order_line_no_update BEFORE UPDATE ON table_order_line BEGIN SELECT RAISE(ABORT, 'table_order_line is append-only'); END;
CREATE TRIGGER table_order_line_no_delete BEFORE DELETE ON table_order_line BEGIN SELECT RAISE(ABORT, 'table_order_line is append-only'); END;
CREATE TRIGGER table_order_event_no_update BEFORE UPDATE ON table_order_event BEGIN SELECT RAISE(ABORT, 'table_order_event is append-only'); END;
CREATE TRIGGER table_order_event_no_delete BEFORE DELETE ON table_order_event BEGIN SELECT RAISE(ABORT, 'table_order_event is append-only'); END;
