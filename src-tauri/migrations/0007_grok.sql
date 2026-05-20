-- Register Grok CLI across the app.
--
-- 1. Add it as a builtin preset so it appears in the New-terminal and split
--    menus even before tool detection runs.
-- 2. Allow it as an AI-role launcher target. Grok CLI has no system-prompt
--    flag, so the frontend routes it through the CopyPromptModal fallback
--    (same as aider / gemini / opencode / ollama / cursor-agent).
--
-- Only `is_builtin = 1` roles are touched — user-created roles keep their set.
INSERT OR IGNORE INTO preset_commands
  (id, project_id, name, command, args_json, icon, builtin, sort_order)
VALUES
  ('00000000-0000-0000-0000-000000000004', NULL, 'Grok CLI', 'grok', '[]', 'sparkles', 1, 4);

UPDATE ai_roles
SET allowed_clis = '["claude","codex","aider","gemini","opencode","ollama","cursor-agent","grok"]',
    updated_at   = '2026-05-20T00:00:00Z'
WHERE is_builtin = 1;
