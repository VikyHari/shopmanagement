-- Table QR ordering. A customer scans the QR on a table, picks items and sends an order with a phone number. Staff accept it, serve it and bill it at the POS.
-- Nothing here takes money: payment is made at the counter or table and recorded as a normal POS sale.
CREATE TABLE dining_table (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL UNIQUE CHECK (length(trim(label)) BETWEEN 1 AND 12),
  token TEXT NOT NULL UNIQUE,           -- secret in the QR link; rotating it makes an old printed QR stop working
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by TEXT NOT NULL REFERENCES user(id),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE table_order (
  id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  table_id TEXT NOT NULL REFERENCES dining_table(id),
  phone TEXT NOT NULL CHECK (length(phone) = 10),
  customer_name TEXT,
  note TEXT,
  client_key TEXT NOT NULL UNIQUE,      -- the customer's phone makes one key per tap, so a double tap or retry is one order
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  payable_paise INTEGER NOT NULL CHECK (payable_paise >= 0),   -- what the customer was shown, after GST under the billing mode in force
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX table_order_phone ON table_order(phone);

CREATE TABLE table_order_line (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES table_order(id),
  product_id TEXT NOT NULL REFERENCES product(id),
  name TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0)
) STRICT;

-- status is the newest event: placed -> accepted -> ready -> served -> billed (or rejected / cancelled with a reason)
CREATE TABLE table_order_event (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES table_order(id),
  status TEXT NOT NULL CHECK (status IN ('placed','accepted','ready','served','billed','rejected','cancelled')),
  by_user TEXT REFERENCES user(id),     -- null when the customer did it
  note TEXT,
  sale_id TEXT UNIQUE REFERENCES sale(id),   -- one order can become only one bill
  at TEXT NOT NULL,
  CHECK (status NOT IN ('rejected') OR length(trim(coalesce(note, ''))) > 0),
  CHECK (status != 'billed' OR sale_id IS NOT NULL)
) STRICT;
CREATE INDEX table_order_event_order ON table_order_event(order_id);

CREATE TRIGGER table_order_no_update BEFORE UPDATE ON table_order BEGIN SELECT RAISE(ABORT, 'table_order is append-only'); END;
CREATE TRIGGER table_order_no_delete BEFORE DELETE ON table_order BEGIN SELECT RAISE(ABORT, 'table_order is append-only'); END;
CREATE TRIGGER table_order_line_no_update BEFORE UPDATE ON table_order_line BEGIN SELECT RAISE(ABORT, 'table_order_line is append-only'); END;
CREATE TRIGGER table_order_line_no_delete BEFORE DELETE ON table_order_line BEGIN SELECT RAISE(ABORT, 'table_order_line is append-only'); END;
CREATE TRIGGER table_order_event_no_update BEFORE UPDATE ON table_order_event BEGIN SELECT RAISE(ABORT, 'table_order_event is append-only'); END;
CREATE TRIGGER table_order_event_no_delete BEFORE DELETE ON table_order_event BEGIN SELECT RAISE(ABORT, 'table_order_event is append-only'); END;
