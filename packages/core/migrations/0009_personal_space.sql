-- The personal space: a workspace and a project slate keeps for artifacts that belong to no repository. It lives in
-- $SLATE_HOME/personal, is made the first time it is asked for, and is marked so the UI shows it as a space of
-- artifacts rather than a board.
ALTER TABLE workspaces ADD COLUMN personal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN personal INTEGER NOT NULL DEFAULT 0;
