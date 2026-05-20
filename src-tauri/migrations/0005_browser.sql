-- Browser pane: bookmarks and history per project.

CREATE TABLE IF NOT EXISTS browser_bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_project
    ON browser_bookmarks(project_id, sort_order);

CREATE TABLE IF NOT EXISTS browser_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    title TEXT,
    visit_count INTEGER NOT NULL DEFAULT 1,
    last_visited_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_history_project_visited
    ON browser_history(project_id, last_visited_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_history_project_url
    ON browser_history(project_id, url);
