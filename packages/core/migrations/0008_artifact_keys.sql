-- Readable artifact keys (SLT-A3): a per-project artifact number that is never reused, beside the project's key.
-- Artifacts made before this are numbered in the order they were made.
ALTER TABLE artifacts ADD COLUMN number INTEGER;
ALTER TABLE projects ADD COLUMN next_artifact_number INTEGER NOT NULL DEFAULT 1;
UPDATE artifacts SET number = (
  SELECT COUNT(*) FROM artifacts b
  WHERE b.project_id = artifacts.project_id AND (b.created_at < artifacts.created_at OR (b.created_at = artifacts.created_at AND b.id <= artifacts.id))
);
UPDATE projects SET next_artifact_number = COALESCE((SELECT MAX(number) FROM artifacts WHERE project_id = projects.id), 0) + 1;
CREATE UNIQUE INDEX artifacts_number ON artifacts(project_id, number);
