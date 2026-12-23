-- Removes one Session row; its Segments stay for the owning deletion walk.
-- Binds: session_id.
DELETE FROM sessions WHERE session_id = ?;
