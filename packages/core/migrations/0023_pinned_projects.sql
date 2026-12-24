-- The projects the user pins, in one list across workspaces: a project's place in it from 1, null when it is not pinned.
-- Archived ones keep a place after every shown one, so they come back at the end (services/pins.ts keeps the numbers).
ALTER TABLE projects ADD COLUMN pinned INTEGER;
