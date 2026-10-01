CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE workspaces (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  root_path   TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE projects (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  path          TEXT NOT NULL UNIQUE,
  description   TEXT,
  milestones    TEXT NOT NULL DEFAULT '[]',
  archived      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (workspace_id, name)
);

CREATE TABLE statuses (
  id          TEXT PRIMARY KEY,
  scope_type  TEXT NOT NULL CHECK (scope_type IN ('workspace','project')),
  scope_id    TEXT NOT NULL,
  key         TEXT NOT NULL,
  label       TEXT NOT NULL,
  position    INTEGER NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('backlog','active','review','done')),
  is_default  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (scope_type, scope_id, key),
  UNIQUE (scope_type, scope_id, position)
);

CREATE TABLE items (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  details      TEXT,
  status       TEXT NOT NULL,
  sort_key     TEXT NOT NULL,
  milestone    TEXT,
  priority     INTEGER NOT NULL DEFAULT 0,
  tags         TEXT NOT NULL DEFAULT '[]',
  revision     INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (project_id, status, sort_key)
);

CREATE TABLE refs (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('file','url','commit','pr')),
  target      TEXT NOT NULL,
  label       TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX refs_item ON refs(item_id);

CREATE TABLE item_links (
  from_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  to_id       TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('blocks','relates')),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, kind),
  CHECK (from_id <> to_id)
);
CREATE INDEX item_links_to ON item_links(to_id, kind);
