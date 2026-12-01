-- Web pages and designs of a project may load libraries, styles and fonts from a few public CDNs (cdnjs, jsDelivr,
-- unpkg, Google Fonts). Off by default: a page loads nothing from the network unless its project allows it.
ALTER TABLE projects ADD COLUMN artifact_cdns INTEGER NOT NULL DEFAULT 0;
