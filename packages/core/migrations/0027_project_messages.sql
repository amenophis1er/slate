-- A message may be left on a project alone: item_id is null then. SQLite cannot drop a NOT NULL, so the table is rebuilt.
-- What points to it, arrivals, is set aside meanwhile: dropping messages would delete those with it. A handoff is of an item.
CREATE TABLE arrivals_kept AS SELECT * FROM arrivals;
-- Its numbers are never reused, also after the newest were deleted: the counter is kept as well.
CREATE TABLE arrivals_counter AS SELECT seq FROM sqlite_sequence WHERE name = 'arrivals';
DROP TABLE arrivals;
CREATE TABLE messages_new (
  id          TEXT PRIMARY KEY,
  number      INTEGER NOT NULL,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id     TEXT REFERENCES items(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('note','handoff','question')),
  text        TEXT NOT NULL,
  todo        TEXT,
  watch_out   TEXT,
  branch      TEXT,
  commit_sha  TEXT,
  written_by  TEXT,
  name        TEXT,
  client      TEXT,
  for_user    INTEGER,
  answer      TEXT,
  answered_by TEXT,
  answer_name TEXT,
  answer_client TEXT,
  resolved_at TEXT,
  created_at  TEXT NOT NULL,
  UNIQUE (project_id, number),
  CHECK (item_id IS NOT NULL OR kind <> 'handoff')
);
INSERT INTO messages_new (id, number, project_id, item_id, kind, text, todo, watch_out, branch, commit_sha, written_by, name, client, for_user, answer, answered_by, answer_name, answer_client, resolved_at, created_at)
  SELECT id, number, project_id, item_id, kind, text, todo, watch_out, branch, commit_sha, written_by, name, client, for_user, answer, answered_by, answer_name, answer_client, resolved_at, created_at FROM messages ORDER BY rowid;
DROP TABLE messages;
ALTER TABLE messages_new RENAME TO messages;
CREATE INDEX messages_item ON messages(item_id, number);
CREATE INDEX messages_open ON messages(project_id) WHERE kind = 'question' AND resolved_at IS NULL;
CREATE INDEX messages_project ON messages(project_id, number) WHERE item_id IS NULL;
CREATE TABLE arrivals (
  -- Never reused, across items: it is what who waits goes on from.
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('handoff','question','answer','review')),
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  review_id  TEXT REFERENCES reviews(id) ON DELETE CASCADE,
  -- Who wrote it, as they call themselves.
  name       TEXT,
  UNIQUE (message_id, kind),
  UNIQUE (review_id)
);
CREATE INDEX arrivals_item ON arrivals(item_id, seq);
INSERT INTO arrivals (seq, item_id, kind, message_id, review_id, name) SELECT seq, item_id, kind, message_id, review_id, name FROM arrivals_kept ORDER BY seq;
DELETE FROM sqlite_sequence WHERE name = 'arrivals';
INSERT INTO sqlite_sequence (name, seq) SELECT 'arrivals', seq FROM arrivals_counter;
DROP TABLE arrivals_kept;
DROP TABLE arrivals_counter;
