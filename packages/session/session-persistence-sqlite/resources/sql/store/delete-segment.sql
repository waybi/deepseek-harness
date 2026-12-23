-- Removes one exclusively owned Segment during Session deletion.
-- Binds: segment_id.
DELETE FROM segments WHERE segment_id = ?;
