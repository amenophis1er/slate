-- Where each write of a sheet took its rows and columns, and the cells it changed, to make an edit numbered on an earlier
-- revision to the row it was meant for. Kept apart from the revisions, which leave out the steps of a run.
CREATE TABLE sheet_changes (
  seq INTEGER PRIMARY KEY,    -- in the order made
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,  -- the one it made, or the one there was when it changed nothing
  made INTEGER NOT NULL,      -- 0 when it changed nothing: kept for its op_ids
  author TEXT NOT NULL,
  moves TEXT NOT NULL,        -- JSON { rows?, columns?, cells?, whole?, lost? }: what stayed, and where; without rows or columns, all stayed in place
  op_ids TEXT NOT NULL        -- JSON: the ids of the edits it made, given by who sent them; one sent again is not made twice
);
CREATE INDEX sheet_changes_artifact ON sheet_changes(artifact_id, revision);
