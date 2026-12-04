-- A card can point to artifacts: refs gain the type 'artifact', whose target is the artifact's id (its key changes when
-- it moves; its id does not). SQLite cannot change a CHECK, so the table is rebuilt.
CREATE TABLE refs_new (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('file','url','commit','pr','artifact')),
  target      TEXT NOT NULL,
  label       TEXT,
  created_at  TEXT NOT NULL
);
INSERT INTO refs_new (id, item_id, type, target, label, created_at) SELECT id, item_id, type, target, label, created_at FROM refs;
DROP TABLE refs;
ALTER TABLE refs_new RENAME TO refs;
CREATE INDEX refs_item ON refs(item_id);
-- An artifact's page lists the cards that point to it.
CREATE INDEX refs_artifact ON refs(target) WHERE type = 'artifact';
