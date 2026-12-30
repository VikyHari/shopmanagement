-- The customer's home screen after scanning the table QR: stamp card, links and a suggestion box.
CREATE TABLE guest_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  review_url TEXT NOT NULL DEFAULT '',
  instagram_url TEXT NOT NULL DEFAULT '',
  rewards_on INTEGER NOT NULL DEFAULT 1,
  stamps_needed INTEGER NOT NULL DEFAULT 9 CHECK (stamps_needed BETWEEN 1 AND 30),
  reward TEXT NOT NULL DEFAULT 'Tea'             -- owner's choice: 9 stamps, one free tea
) STRICT;
INSERT INTO guest_config (id) VALUES (1);

CREATE TABLE loyalty_member (
  phone TEXT PRIMARY KEY CHECK (length(phone) = 10),
  name TEXT,
  joined_at TEXT NOT NULL
) STRICT;

-- stamps a staff member gives by hand (a bill paid at the counter without a phone order), and free items handed over
CREATE TABLE loyalty_entry (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL REFERENCES loyalty_member(phone),
  stamps INTEGER NOT NULL CHECK (stamps <> 0),     -- +1 given by hand, or minus the number used for a free item
  by_user TEXT NOT NULL REFERENCES user(id),
  at TEXT NOT NULL
) STRICT;
CREATE TRIGGER loyalty_entry_no_update BEFORE UPDATE ON loyalty_entry BEGIN SELECT RAISE(ABORT, 'loyalty_entry is append-only'); END;
CREATE TRIGGER loyalty_entry_no_delete BEFORE DELETE ON loyalty_entry BEGIN SELECT RAISE(ABORT, 'loyalty_entry is append-only'); END;

-- suggestion box: anonymous on purpose, no phone and no address is kept
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL CHECK (length(trim(message)) > 0),
  at TEXT NOT NULL
) STRICT;
