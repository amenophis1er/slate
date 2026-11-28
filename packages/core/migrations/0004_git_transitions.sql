-- Per project, off by default: move items from git activity (items.syncFromGit).
ALTER TABLE projects ADD COLUMN git_transitions INTEGER NOT NULL DEFAULT 0;
