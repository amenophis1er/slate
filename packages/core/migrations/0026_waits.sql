-- Agents waiting for word on an item (services/waits.ts). How many more times it may wake one: null while the user has
-- not turned it on, 0 when they are used up.
ALTER TABLE items ADD COLUMN wakes_left INTEGER;
-- What arrived that an agent may wait for, in order: who waits says the last one it saw, so none is missed in between.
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
INSERT INTO arrivals (item_id, kind, message_id, review_id, name)
  SELECT item_id, kind, message_id, review_id, name FROM (
    SELECT item_id, kind, id AS message_id, NULL AS review_id, name, created_at AS at FROM messages WHERE kind = 'handoff' OR (kind = 'question' AND for_user = 0)
    UNION ALL SELECT item_id, 'answer', id, NULL, answer_name, resolved_at FROM messages WHERE resolved_at IS NOT NULL
    UNION ALL SELECT item_id, 'review', NULL, id, name, filed_at FROM reviews r WHERE filed_at IS NOT NULL
      -- Held back while another of its round is being written: slate tells of it once it is not (services/arrivals.ts).
      AND NOT EXISTS (SELECT 1 FROM reviews o WHERE o.item_id = r.item_id AND o.round = r.round AND o.filed_at IS NULL
        AND o.created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 hours'))
  ) ORDER BY at;
