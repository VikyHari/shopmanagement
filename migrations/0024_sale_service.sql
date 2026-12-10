-- How each POS bill was served: dine-in (with the table) or takeaway. Append-only, one row per sale.
CREATE TABLE sale_service (
  sale_id TEXT PRIMARY KEY REFERENCES sale(id),
  service TEXT NOT NULL CHECK (service IN ('dine_in','takeaway')),
  table_label TEXT CHECK (table_label IS NULL OR length(table_label) BETWEEN 1 AND 20),
  CHECK ((service = 'dine_in') = (table_label IS NOT NULL))
) STRICT;
CREATE TRIGGER sale_service_no_update BEFORE UPDATE ON sale_service BEGIN SELECT RAISE(ABORT, 'sale_service is append-only'); END;
CREATE TRIGGER sale_service_no_delete BEFORE DELETE ON sale_service BEGIN SELECT RAISE(ABORT, 'sale_service is append-only'); END;
