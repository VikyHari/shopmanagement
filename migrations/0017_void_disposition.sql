-- 0017: what happened to the goods of a cancelled bill. A cancellation never restores stock by itself (food cannot be un-cooked and may have been unsafe).
-- Each cancelled line is later recorded as 'discard' (confirmed not reusable) or 'return_to_shelf' (inspected packaged goods that are to be put back
-- through a counted, approved stock adjustment). Append-only.
CREATE TABLE void_disposition (
  id TEXT PRIMARY KEY,
  sale_line_id TEXT NOT NULL REFERENCES sale_line(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  disposition TEXT NOT NULL CHECK (disposition IN ('discard','return_to_shelf')),
  note TEXT NOT NULL CHECK (length(trim(note)) > 0),
  by_user TEXT NOT NULL REFERENCES user(id),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX void_disposition_line ON void_disposition(sale_line_id);
CREATE TRIGGER void_disposition_only_voided BEFORE INSERT ON void_disposition
WHEN NOT EXISTS (SELECT 1 FROM sale_line l JOIN sale_void v ON v.sale_id = l.sale_id WHERE l.id = NEW.sale_line_id)
BEGIN SELECT RAISE(ABORT, 'a disposition needs a cancelled bill'); END;
CREATE TRIGGER void_disposition_no_update BEFORE UPDATE ON void_disposition BEGIN SELECT RAISE(ABORT, 'void_disposition is append-only'); END;
CREATE TRIGGER void_disposition_no_delete BEFORE DELETE ON void_disposition BEGIN SELECT RAISE(ABORT, 'void_disposition is append-only'); END;
