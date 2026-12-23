-- An artifact's kind can change (a note becomes a web page), so each revision says which kind its content is. Until now
-- it could not, so every revision kept is of its artifact's kind. Most are markdown already, and a rewritten row is
-- rewritten with its content, so only the others are.
ALTER TABLE artifact_revisions ADD COLUMN kind TEXT NOT NULL DEFAULT 'markdown';
UPDATE artifact_revisions SET kind = (SELECT a.kind FROM artifacts a WHERE a.id = artifact_revisions.artifact_id)
  WHERE artifact_id IN (SELECT id FROM artifacts WHERE kind <> 'markdown');
