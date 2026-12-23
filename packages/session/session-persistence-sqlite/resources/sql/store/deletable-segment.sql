-- Reports whether one Segment may be removed now: no Session heads it and no Segment descends from it.
-- Binds: segment_id.
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM sessions WHERE head_segment_id = ?)
  AND NOT EXISTS (SELECT 1 FROM segments WHERE parent_id = ?) THEN 1 ELSE 0 END AS deletable;
