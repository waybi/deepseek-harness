-- Removes one exclusively owned Segment's path rows during Session deletion.
-- Binds: segment_id.
DELETE FROM segment_paths WHERE segment_id = ?;
