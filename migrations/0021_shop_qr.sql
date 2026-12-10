-- One QR for the whole shop. The customer scans it and chooses their table on the page.
-- A single row: rotating the token makes the old printed QR stop working. Every change is in the audit log.
CREATE TABLE shop_qr (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
) STRICT;
INSERT INTO shop_qr (id, token, active) VALUES (1, lower(hex(randomblob(16))), 1);
