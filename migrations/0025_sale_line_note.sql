-- A change asked for on one line of a POS bill (for example "no onion"). Free text typed by the cashier. Append-only.
CREATE TABLE sale_line_note (
  sale_line_id TEXT PRIMARY KEY REFERENCES sale_line(id),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 80)
) STRICT;
CREATE TRIGGER sale_line_note_no_update BEFORE UPDATE ON sale_line_note BEGIN SELECT RAISE(ABORT, 'sale_line_note is append-only'); END;
CREATE TRIGGER sale_line_note_no_delete BEFORE DELETE ON sale_line_note BEGIN SELECT RAISE(ABORT, 'sale_line_note is append-only'); END;
