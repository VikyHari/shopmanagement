-- A shared "super admin" login holds every owner right. Each time it signs in it asks which owner is using it; that name is kept here for the day. Append-only.
INSERT INTO role (code, name) VALUES ('super_admin', 'Super admin (shared owner login)');
CREATE TABLE in_charge (
  id TEXT PRIMARY KEY,
  business_day TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id),
  acting_name TEXT NOT NULL CHECK (length(acting_name) BETWEEN 1 AND 80),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX in_charge_day ON in_charge(business_day, at);
CREATE TRIGGER in_charge_no_update BEFORE UPDATE ON in_charge BEGIN SELECT RAISE(ABORT, 'in_charge is append-only'); END;
CREATE TRIGGER in_charge_no_delete BEFORE DELETE ON in_charge BEGIN SELECT RAISE(ABORT, 'in_charge is append-only'); END;
