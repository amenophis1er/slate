-- Opt-in roadmap file: the server keeps <project>/<roadmap_file> in the board-file format.
-- roadmap_hash is the sha-256 of what it last wrote, so a hand edit since then is detected.
ALTER TABLE projects ADD COLUMN roadmap_file TEXT;
ALTER TABLE projects ADD COLUMN roadmap_hash TEXT;
