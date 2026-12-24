-- Issues: reports that agents and local programs file into a project's inbox, kept apart from its items until someone
-- accepts one, which makes it an item. The rows of a project are bounded in number and size (services/issues.ts).
ALTER TABLE projects ADD COLUMN next_issue_number INTEGER NOT NULL DEFAULT 1;
CREATE TABLE issues (
  id              TEXT PRIMARY KEY,
  -- Per project, never reused: its key is <project key>-I<number>, SLT-I3.
  number          INTEGER NOT NULL,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  details         TEXT,
  reporter        TEXT NOT NULL,
  from_cwd        TEXT,
  from_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  fingerprint     TEXT,
  -- What makes two reports the same one: the fingerprint, or without one the reporter and the title.
  same            TEXT NOT NULL,
  count           INTEGER NOT NULL DEFAULT 1,
  state           TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','accepted','duplicate','dismissed')),
  -- The item it became or repeats. Kept when the issue opens again because that item is done.
  item_id         TEXT REFERENCES items(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL,
  opened_at       TEXT NOT NULL,
  last_seen_at    TEXT NOT NULL,
  closed_at       TEXT,
  UNIQUE (project_id, number),
  UNIQUE (project_id, same)
);
CREATE INDEX issues_item ON issues(item_id);
CREATE INDEX issues_from ON issues(from_project_id);
