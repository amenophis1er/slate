-- Reviews of an item's work: each reads one commit and has findings, that whoever fixes settles one by one. Bounded in
-- number and size (services/reviews.ts).
ALTER TABLE projects ADD COLUMN next_review_number INTEGER NOT NULL DEFAULT 1;
CREATE TABLE reviews (
  id          TEXT PRIMARY KEY,
  -- Per project, never reused: its key is <project key>-R<number>, SLT-R12.
  number      INTEGER NOT NULL,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  -- The commit it reads, and the reviews of the same one that go with it: the item's first commit reviewed is round 1.
  commit_sha  TEXT NOT NULL,
  round       INTEGER NOT NULL,
  branch      TEXT,
  -- Null while it is being written.
  verdict     TEXT CHECK (verdict IN ('clear','changes')),
  summary     TEXT,
  -- Who writes it, as slate was told; see messages.
  written_by  TEXT,
  name        TEXT NOT NULL,
  client      TEXT,
  created_at  TEXT NOT NULL,
  filed_at    TEXT,
  UNIQUE (project_id, number)
);
CREATE INDEX reviews_item ON reviews(item_id, number);
CREATE TABLE findings (
  review_id    TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  -- Within its review: SLT-R12.3.
  number       INTEGER NOT NULL,
  severity     TEXT NOT NULL CHECK (severity IN ('high','medium','low')),
  file         TEXT,
  line         INTEGER,
  text         TEXT NOT NULL,
  state        TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','fixed','declined','duplicate')),
  -- How it was settled: the commit that fixes it, why it was declined, or the finding it repeats.
  commit_sha   TEXT,
  reason       TEXT,
  same_review  TEXT,
  same_number  INTEGER,
  settled_by   TEXT,
  settled_name TEXT,
  settled_client TEXT,
  settled_at   TEXT,
  PRIMARY KEY (review_id, number),
  -- Its original is gone: it says so again itself (services/reviews.ts opens it).
  FOREIGN KEY (same_review, same_number) REFERENCES findings(review_id, number)
) WITHOUT ROWID;
CREATE INDEX findings_same ON findings(same_review, same_number) WHERE same_review IS NOT NULL;
