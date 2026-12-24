-- D-044 (owner decision): for stock write-offs, free issues and count adjustments, a person who holds the approving
-- permission may approve their own request. Every other kind of approval still needs a second person.
-- The permission itself is checked by the application.
DROP TRIGGER approval_decision_no_self;
CREATE TRIGGER approval_decision_no_self BEFORE INSERT ON approval_decision
WHEN NEW.decided_by = (SELECT requested_by FROM approval_request WHERE id = NEW.request_id)
  AND (SELECT action_type FROM approval_request WHERE id = NEW.request_id) NOT IN ('stock_adjust', 'free_issue')
BEGIN SELECT RAISE(ABORT, 'self-approval is not allowed'); END;
