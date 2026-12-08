-- 0007: menu editor support, bill-level GST, count-based sale units (e.g. 4 nuggets for one price) and packet-counted inward.

-- A product is priced per "sale unit". Default 1 base unit (1000 milli). For "4 nuggets for Rs 50" the sale unit is 4 pcs (4000 milli):
-- the bill counts orders, stock falls by orders x unit. The unit is fixed once the product has been sold, so old bills stay true.
ALTER TABLE product ADD COLUMN sale_unit_milli INTEGER NOT NULL DEFAULT 1000 CHECK (sale_unit_milli > 0);
ALTER TABLE product ADD COLUMN sale_unit_label TEXT;
-- Packaged inward: pieces normally in one purchase packet (informational default; the real count is entered at every delivery).
-- When set, every delivery line MUST state how many packets and how many pieces per packet.
ALTER TABLE product ADD COLUMN pack_size_milli INTEGER CHECK (pack_size_milli IS NULL OR pack_size_milli > 0);
ALTER TABLE product ADD COLUMN pack_label TEXT;

-- what the delivery note said, so the stock count can be traced back to packets
ALTER TABLE grn_line ADD COLUMN packs_received INTEGER;
ALTER TABLE grn_line ADD COLUMN packs_rejected INTEGER;
ALTER TABLE grn_line ADD COLUMN units_per_pack_milli INTEGER;

-- sale line keeps the unit it was sold in
ALTER TABLE sale_line ADD COLUMN unit_milli INTEGER NOT NULL DEFAULT 1000;

-- Bill-level GST. History is kept; the latest row is in force. mode: none | inclusive (prices already contain GST) | exclusive (added on top).
CREATE TABLE billing_config (
  id TEXT PRIMARY KEY,
  gst_mode TEXT NOT NULL CHECK (gst_mode IN ('none','inclusive','exclusive')),
  gst_rate_bp INTEGER NOT NULL CHECK (gst_rate_bp BETWEEN 0 AND 10000),   -- basis points: 5% = 500
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  set_by TEXT NOT NULL REFERENCES user(id),
  set_at TEXT NOT NULL,
  CHECK ((gst_mode = 'none' AND gst_rate_bp = 0) OR (gst_mode <> 'none' AND gst_rate_bp > 0))
) STRICT;
CREATE TRIGGER billing_config_no_update BEFORE UPDATE ON billing_config BEGIN SELECT RAISE(ABORT, 'billing_config is append-only'); END;
CREATE TRIGGER billing_config_no_delete BEFORE DELETE ON billing_config BEGIN SELECT RAISE(ABORT, 'billing_config is append-only'); END;

-- the GST in force when the bill was made is stored on the bill. total_paise stays "bill amount before added GST";
-- with exclusive GST the customer pays total + tax.
ALTER TABLE sale ADD COLUMN tax_mode TEXT NOT NULL DEFAULT 'none' CHECK (tax_mode IN ('none','inclusive','exclusive'));
ALTER TABLE sale ADD COLUMN tax_rate_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sale ADD COLUMN tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0);

DROP VIEW v_sale_unbalanced;
CREATE VIEW v_sale_unbalanced AS
  SELECT s.id AS sale_id, s.bill_no, s.total_paise + CASE WHEN s.tax_mode = 'exclusive' THEN s.tax_paise ELSE 0 END AS total_paise,
         COALESCE(SUM(p.amount_paise), 0) AS paid_paise
  FROM sale s LEFT JOIN sale_payment p ON p.sale_id = s.id
  GROUP BY s.id HAVING COALESCE(SUM(p.amount_paise), 0) <> s.total_paise + CASE WHEN s.tax_mode = 'exclusive' THEN s.tax_paise ELSE 0 END;
