-- What slate's roadmap file has held, to tell what a person took out of it from what is newer than it.
-- The project's next item number when slate last wrote the file: an item from that number on was never in it.
ALTER TABLE projects ADD COLUMN roadmap_number INTEGER;
-- 1 once the file has listed the relation at both its ends.
ALTER TABLE item_links ADD COLUMN in_roadmap INTEGER NOT NULL DEFAULT 0;
