-- Removes every event row of one exclusively owned Segment during Session deletion.
-- Binds: segment_id.
DELETE FROM events WHERE segment_id = ?;
