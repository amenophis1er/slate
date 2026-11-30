-- Artifacts: documents agents (and the user) make in a project, optionally attached to an item. `kind` says how it is
-- rendered (markdown first; validated in code, so adding one needs no table rebuild). `content` is the current text;
-- every change of title or content is also kept in artifact_revisions, with who made it.
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX artifacts_project ON artifacts(project_id, updated_at);
CREATE INDEX artifacts_item ON artifacts(item_id);

CREATE TABLE artifact_revisions (
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  author TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (artifact_id, revision)
);
