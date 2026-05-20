CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    path        TEXT NOT NULL,
    color       TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tabs (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    cwd         TEXT NOT NULL,
    command     TEXT,
    args_json   TEXT NOT NULL DEFAULT '[]',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tabs_project ON tabs(project_id, sort_order);

CREATE TABLE IF NOT EXISTS preset_commands (
    id          TEXT PRIMARY KEY,
    project_id  TEXT REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    command     TEXT NOT NULL,
    args_json   TEXT NOT NULL DEFAULT '[]',
    icon        TEXT,
    builtin     INTEGER NOT NULL DEFAULT 0,
    sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS app_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

INSERT OR IGNORE INTO preset_commands
  (id, project_id, name, command, args_json, icon, builtin, sort_order)
VALUES
  ('00000000-0000-0000-0000-000000000001', NULL, 'Claude Code', 'claude',   '[]', 'sparkles', 1, 1),
  ('00000000-0000-0000-0000-000000000002', NULL, 'Codex CLI',   'codex',    '[]', 'cpu',      1, 2),
  ('00000000-0000-0000-0000-000000000003', NULL, 'OpenCode',    'opencode', '[]', 'terminal', 1, 3);
