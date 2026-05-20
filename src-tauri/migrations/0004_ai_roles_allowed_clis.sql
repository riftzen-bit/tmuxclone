-- Expand the `allowed_clis` set on builtin roles so unsupported AI CLIs
-- (aider, gemini, opencode, ollama, cursor-agent) appear in the role picker.
-- The frontend routes supported CLIs (claude, codex) through the auto-inject
-- launcher and unsupported CLIs through the CopyPromptModal fallback so the
-- user can paste the role prompt manually.
--
-- Only `is_builtin = 1` rows are touched — user-created roles keep their
-- original `allowed_clis` set.
UPDATE ai_roles
SET allowed_clis = '["claude","codex","aider","gemini","opencode","ollama","cursor-agent"]',
    updated_at   = '2026-05-19T00:00:00Z'
WHERE is_builtin = 1;
