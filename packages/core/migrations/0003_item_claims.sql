-- Item claims: who is working on an item (a worktree path or a session id) and until when.
-- An expired claim is ignored; get_next skips items others hold.
ALTER TABLE items ADD COLUMN claimed_by TEXT;
ALTER TABLE items ADD COLUMN claimed_until TEXT;
