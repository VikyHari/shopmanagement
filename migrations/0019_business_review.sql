-- Owner reviews at fixed checkpoints after trading starts (30/45/60/75/100 days). Append-only: a later review is a new row.
CREATE TABLE business_review (
  id TEXT PRIMARY KEY,
  checkpoint_day INTEGER NOT NULL CHECK (checkpoint_day > 0),
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,      -- the scorecard exactly as it was when the owners reviewed it
  findings TEXT NOT NULL CHECK (length(trim(findings)) > 0),
  decisions TEXT NOT NULL CHECK (length(trim(decisions)) > 0),
  reviewed_by TEXT NOT NULL REFERENCES user(id),
  reviewed_at TEXT NOT NULL
) STRICT;
CREATE INDEX business_review_cp ON business_review(checkpoint_day);
CREATE TRIGGER business_review_no_update BEFORE UPDATE ON business_review BEGIN SELECT RAISE(ABORT, 'business_review is append-only'); END;
CREATE TRIGGER business_review_no_delete BEFORE DELETE ON business_review BEGIN SELECT RAISE(ABORT, 'business_review is append-only'); END;
