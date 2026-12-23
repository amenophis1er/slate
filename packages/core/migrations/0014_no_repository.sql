-- A project without a repository: created with no path, in a folder slate makes and owns ($SLATE_HOME/projects/<id>), so
-- `path` keeps a value. The mark goes when a repository's folder is set on it.
ALTER TABLE projects ADD COLUMN no_repository INTEGER NOT NULL DEFAULT 0;
