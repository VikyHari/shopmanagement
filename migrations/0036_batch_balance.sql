-- What is left in each batch, kept up to date as the ledger is written. Before this, every "how many can we sell" added up the
-- whole stock history once per ingredient, which used up the free database allowance in a few dozen menu views.
-- The ledger stays the source of truth: it is append-only, so a running total per batch cannot drift.
CREATE TABLE batch_balance (
  batch_id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  expiry_date TEXT,
  remaining_milli INTEGER NOT NULL
) STRICT;
-- only batches that still hold something are looked at, so used-up batches cost nothing however many pile up
CREATE INDEX batch_balance_live ON batch_balance(product_id, expiry_date) WHERE remaining_milli > 0;

INSERT INTO batch_balance (batch_id, product_id, expiry_date, remaining_milli)
  SELECT b.id, b.product_id, b.expiry_date, SUM(l.qty_delta_milli) FROM stock_ledger l JOIN batch b ON b.id = l.batch_id GROUP BY b.id;

CREATE TRIGGER stock_ledger_batch_balance AFTER INSERT ON stock_ledger WHEN NEW.batch_id IS NOT NULL
BEGIN
  INSERT INTO batch_balance (batch_id, product_id, expiry_date, remaining_milli)
    SELECT b.id, b.product_id, b.expiry_date, NEW.qty_delta_milli FROM batch b WHERE b.id = NEW.batch_id
    ON CONFLICT(batch_id) DO UPDATE SET remaining_milli = remaining_milli + excluded.remaining_milli;
END;

DROP VIEW v_batch_balance;
CREATE VIEW v_batch_balance AS
  SELECT b.id AS batch_id, b.rowid AS seq, b.product_id, b.batch_no, b.expiry_date, b.received_at,
         b.received_qty_milli, b.received_cost_paise,
         COALESCE((SELECT remaining_milli FROM batch_balance t WHERE t.batch_id = b.id), 0) AS remaining_milli
  FROM batch b;

CREATE INDEX table_order_created ON table_order(created_at);

-- the purchasing screen looks up each ordered line in turn; without these it read the whole table every time
CREATE INDEX po_line_po ON po_line(po_id);
CREATE INDEX grn_line_po_line ON grn_line(po_line_id);
CREATE INDEX grn_line_grn ON grn_line(grn_id);
