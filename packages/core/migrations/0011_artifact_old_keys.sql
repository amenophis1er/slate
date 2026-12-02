-- An artifact moved to another project takes that project's next number; its old key (project and number) is kept
-- here so links and agents that knew it still open it. Numbers are never reused, so an old key names no other artifact.
CREATE TABLE artifact_old_keys (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, number)
);
CREATE INDEX artifact_old_keys_artifact ON artifact_old_keys(artifact_id);
