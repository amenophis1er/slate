-- Every change of an item's column, from the day this exists: items made before have no record until they next move, and
-- none is made up for them. The first record of an item made since has no `from`: it says where the item started.
-- A column's label and kind are kept as they were then, since the column may be renamed or removed later.
CREATE TABLE item_moves (
  id          INTEGER PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_key    TEXT,
  from_label  TEXT,
  from_kind   TEXT,
  to_key      TEXT NOT NULL,
  to_label    TEXT NOT NULL,
  to_kind     TEXT NOT NULL,
  moved_by    TEXT,
  client      TEXT,
  at          TEXT NOT NULL
);
CREATE INDEX item_moves_item ON item_moves(item_id);
CREATE INDEX item_moves_project ON item_moves(project_id, at);
