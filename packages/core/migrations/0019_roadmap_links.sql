-- The links the roadmap file listed when slate last wrote it or took it in, to tell one a person took out of the file
-- from one made on the board since. JSON: "<kind> <item that lists it> <the other>" to when that link was made, "" for
-- one the file may have listed; and "item <id>" for an item that an import of the file made. NULL when nothing is known.
-- It takes the place of a flag on the link, which was only for relations inside a project, and which a link made again
-- lost.
ALTER TABLE projects ADD COLUMN roadmap_links TEXT;
ALTER TABLE item_links DROP COLUMN in_roadmap;
