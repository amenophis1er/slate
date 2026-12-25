-- The thread of an item: notes, handoffs and questions that agents and the user leave on it. Bounded in number and size
-- (services/messages.ts). A message is not edited: what others have read stays as they read it.
ALTER TABLE projects ADD COLUMN next_message_number INTEGER NOT NULL DEFAULT 1;
CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  -- Per project, never reused: its key is <project key>-M<number>, SLT-M3.
  number      INTEGER NOT NULL,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('note','handoff','question')),
  -- A note's or a question's words; what is done, for a handoff.
  text        TEXT NOT NULL,
  -- A handoff's.
  todo        TEXT,
  watch_out   TEXT,
  branch      TEXT,
  commit_sha  TEXT,
  -- Who wrote it, as slate was told: 'user' (the page), 'agent' (MCP) or null; the name given; the program over MCP.
  written_by  TEXT,
  name        TEXT,
  client      TEXT,
  -- A question's: who it is for, and how it was settled. It is open while resolved_at is null.
  for_user    INTEGER,
  answer      TEXT,
  answered_by TEXT,
  answer_name TEXT,
  answer_client TEXT,
  resolved_at TEXT,
  created_at  TEXT NOT NULL,
  UNIQUE (project_id, number)
);
CREATE INDEX messages_item ON messages(item_id, number);
CREATE INDEX messages_open ON messages(project_id) WHERE kind = 'question' AND resolved_at IS NULL;
