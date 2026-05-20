-- Adds layout_json to tabs for split-pane support.
ALTER TABLE tabs ADD COLUMN layout_json TEXT NOT NULL DEFAULT '';

-- Existing rows: layout_json stays empty; backend treats empty as "single-leaf
-- built from (cwd, command, args)" so old tabs render unchanged.
