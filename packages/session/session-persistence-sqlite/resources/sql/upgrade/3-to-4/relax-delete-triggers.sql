-- Lets Session deletion retire an exclusively owned Segment: its events and
-- path rows may be removed once no Session heads the Segment and no Segment
-- descends from it. The append-only refusal keeps every reachable Segment.
DROP TRIGGER IF EXISTS paths_no_delete;

CREATE TRIGGER paths_no_delete BEFORE DELETE ON segment_paths
WHEN EXISTS (SELECT 1 FROM sessions WHERE head_segment_id = OLD.segment_id)
  OR EXISTS (SELECT 1 FROM segments WHERE parent_id = OLD.segment_id)
  BEGIN SELECT RAISE(ABORT, 'segment ancestry is immutable'); END;

DROP TRIGGER IF EXISTS events_no_delete;

CREATE TRIGGER events_no_delete BEFORE DELETE ON events
WHEN EXISTS (SELECT 1 FROM sessions WHERE head_segment_id = OLD.segment_id)
  OR EXISTS (SELECT 1 FROM segments WHERE parent_id = OLD.segment_id)
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
