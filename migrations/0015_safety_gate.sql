-- 0015: versioned checklist definitions, pass/fail results with corrective action and corrections, and licences that can be marked required.
-- All still append-only: a changed rule is a new version, a wrong record is fixed by a linked correction record.
CREATE TABLE checklist_def (
  id TEXT PRIMARY KEY,
  item_key TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  section TEXT NOT NULL CHECK (section IN ('opening','during','closing','weekly','monthly')),
  label TEXT NOT NULL CHECK (length(trim(label)) > 0),
  responsible_role TEXT NOT NULL DEFAULT 'any staff',
  frequency TEXT NOT NULL CHECK (frequency IN ('daily','weekly','monthly')),
  evidence TEXT NOT NULL CHECK (evidence IN ('tick','reading')),
  reading_kind TEXT CHECK (reading_kind IN ('chiller','freezer','hot_hold')),
  critical INTEGER NOT NULL DEFAULT 0 CHECK (critical IN (0,1)),    -- an unresolved failure stops food sales
  pass_rule TEXT NOT NULL,
  corrective_action TEXT NOT NULL,
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0,1)),
  created_by TEXT REFERENCES user(id),                              -- NULL = shipped default
  created_at TEXT NOT NULL,
  reason TEXT,
  UNIQUE (item_key, version),
  CHECK ((evidence = 'reading') = (reading_kind IS NOT NULL))
) STRICT;
CREATE TRIGGER checklist_def_no_update BEFORE UPDATE ON checklist_def BEGIN SELECT RAISE(ABORT, 'checklist_def is append-only'); END;
CREATE TRIGGER checklist_def_no_delete BEFORE DELETE ON checklist_def BEGIN SELECT RAISE(ABORT, 'checklist_def is append-only'); END;

ALTER TABLE checklist_done ADD COLUMN result TEXT NOT NULL DEFAULT 'pass' CHECK (result IN ('pass','fail'));
ALTER TABLE checklist_done ADD COLUMN corrective_action TEXT;
ALTER TABLE checklist_done ADD COLUMN def_version INTEGER;
ALTER TABLE checklist_done ADD COLUMN corrects_id TEXT REFERENCES checklist_done(id);

ALTER TABLE licence ADD COLUMN required INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0,1));  -- an expired required licence stops food sales
