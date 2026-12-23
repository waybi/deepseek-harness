-- Reads one Segment's parent Segment for ownership-aware deletion.
-- Binds: segment_id.
SELECT parent_id FROM segments WHERE segment_id = ?;
