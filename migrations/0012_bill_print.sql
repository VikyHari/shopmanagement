-- 0012: every time a bill is printed is recorded. The first print is the original; later ones are duplicates and say so on the paper.
CREATE TABLE bill_print (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sale(id),
  copy_no INTEGER NOT NULL CHECK (copy_no >= 0),     -- 0 = original, 1.. = duplicate copies
  printed_by TEXT NOT NULL REFERENCES user(id),
  printed_at TEXT NOT NULL,
  UNIQUE (sale_id, copy_no)
) STRICT;
CREATE INDEX bill_print_sale ON bill_print(sale_id);
CREATE TRIGGER bill_print_no_update BEFORE UPDATE ON bill_print BEGIN SELECT RAISE(ABORT, 'bill_print is append-only'); END;
CREATE TRIGGER bill_print_no_delete BEFORE DELETE ON bill_print BEGIN SELECT RAISE(ABORT, 'bill_print is append-only'); END;
