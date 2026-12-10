-- 0013: Business advisor. Owner-set targets (with history) and the owners' classification of expense categories.
-- Targets start from industry rules of thumb in code; a row here overrides them and is never edited (a change is a new row).
CREATE TABLE business_target (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value >= 0),      -- basis points for percentages, paise for money, days/count otherwise (see key)
  set_by TEXT NOT NULL REFERENCES user(id),
  set_at TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0)
) STRICT;
CREATE INDEX business_target_key ON business_target(key);
CREATE TRIGGER business_target_no_update BEFORE UPDATE ON business_target BEGIN SELECT RAISE(ABORT, 'business_target is append-only'); END;
CREATE TRIGGER business_target_no_delete BEFORE DELETE ON business_target BEGIN SELECT RAISE(ABORT, 'business_target is append-only'); END;

-- Which kind of cost each expense category is (labour, rent, ...). Never guessed: unclassified categories are shown as such.
CREATE TABLE expense_class (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL COLLATE NOCASE,
  class TEXT NOT NULL CHECK (class IN ('labour','rent','utilities','marketing','packaging','maintenance','admin_licences','other')),
  set_by TEXT NOT NULL REFERENCES user(id),
  set_at TEXT NOT NULL
) STRICT;
CREATE INDEX expense_class_cat ON expense_class(category);
CREATE TRIGGER expense_class_no_update BEFORE UPDATE ON expense_class BEGIN SELECT RAISE(ABORT, 'expense_class is append-only'); END;
CREATE TRIGGER expense_class_no_delete BEFORE DELETE ON expense_class BEGIN SELECT RAISE(ABORT, 'expense_class is append-only'); END;
