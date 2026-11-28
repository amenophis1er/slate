-- Readable item keys: a project key (SLT) and a per-project item number, shown as SLT-42.
-- Project keys are suggested and filled in by the store after this migration (see keys.ts);
-- project_keys keeps every key a project has had, so old keys keep resolving after a rename.

ALTER TABLE projects ADD COLUMN key TEXT;
ALTER TABLE projects ADD COLUMN next_number INTEGER NOT NULL DEFAULT 1;
ALTER TABLE items ADD COLUMN number INTEGER;

UPDATE items SET number = (
  SELECT n FROM (
    SELECT id, row_number() OVER (PARTITION BY project_id ORDER BY created_at, rowid) AS n FROM items
  ) AS numbered
  WHERE numbered.id = items.id
);
UPDATE projects SET next_number = 1 + coalesce((SELECT max(number) FROM items WHERE items.project_id = projects.id), 0);

CREATE UNIQUE INDEX items_project_number ON items (project_id, number);
CREATE UNIQUE INDEX projects_key ON projects (key);

CREATE TABLE project_keys (
  key         TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE
);
