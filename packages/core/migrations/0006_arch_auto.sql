-- Opt-in architecture views: the server regenerates <project>/docs/architecture (facts.json, views, flows) when HEAD moves.
-- arch_head is the HEAD the last run was for (generated or not), arch_at when it ended, arch_state what came of it
-- ('generated'; 'skipped' when TypeScript 7 is missing; 'failed'), arch_error why it was skipped or failed.
ALTER TABLE projects ADD COLUMN arch_auto INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN arch_head TEXT;
ALTER TABLE projects ADD COLUMN arch_at TEXT;
ALTER TABLE projects ADD COLUMN arch_state TEXT;
ALTER TABLE projects ADD COLUMN arch_error TEXT;
