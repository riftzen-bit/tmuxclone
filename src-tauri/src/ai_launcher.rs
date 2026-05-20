//! AI CLI launcher — builds per-CLI launch plans that inject a role's
//! system prompt into the spawned process.
//!
//! Verified flags (probed via --help on 2026-05-19):
//! - claude: `--append-system-prompt <text>` — native support, prompt passed as argv.
//! - codex: no native system-prompt flag. v1 strategy: pass the role prompt
//!   as the positional `[PROMPT]` (codex's initial user message). This guides
//!   the session but is not a true system role; the limitation is documented
//!   in the picker UI.
//!
//! Other CLIs (aider, gemini, cursor-agent, opencode, ollama) are listed in
//! `SUPPORTED_CLIS` as `false` so the UI can grey them out with a "not yet
//! supported" tooltip.

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchPlan {
    pub command: String,
    pub args: Vec<String>,
}

pub fn is_supported(cli_id: &str) -> bool {
    matches!(cli_id, "claude" | "codex")
}

pub fn build_launch_plan(
    cli_id: &str,
    cli_command: &str,
    system_prompt: &str,
) -> AppResult<LaunchPlan> {
    match cli_id {
        "claude" => Ok(LaunchPlan {
            command: cli_command.to_string(),
            args: vec![
                "--append-system-prompt".to_string(),
                system_prompt.to_string(),
            ],
        }),
        // Codex has no system-prompt flag — pass as the initial positional
        // PROMPT. The model receives it as the first user message; treats
        // as strong steering even though it is technically not a system role.
        "codex" => Ok(LaunchPlan {
            command: cli_command.to_string(),
            args: vec![system_prompt.to_string()],
        }),
        other => Err(AppError::Internal(format!(
            "AI CLI '{other}' is not yet supported for role injection"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supported_set_matches_v1_scope() {
        assert!(is_supported("claude"));
        assert!(is_supported("codex"));
        assert!(!is_supported("aider"));
        assert!(!is_supported("gemini"));
        assert!(!is_supported("cursor-agent"));
        assert!(!is_supported("opencode"));
        assert!(!is_supported("ollama"));
    }

    #[test]
    fn claude_plan_uses_append_system_prompt() {
        let plan = build_launch_plan("claude", "/usr/bin/claude", "be helpful").unwrap();
        assert_eq!(plan.command, "/usr/bin/claude");
        assert_eq!(
            plan.args,
            vec![
                "--append-system-prompt".to_string(),
                "be helpful".to_string()
            ]
        );
    }

    #[test]
    fn codex_plan_passes_prompt_as_positional() {
        let plan = build_launch_plan("codex", "/usr/local/bin/codex", "scan security").unwrap();
        assert_eq!(plan.command, "/usr/local/bin/codex");
        assert_eq!(plan.args, vec!["scan security".to_string()]);
    }

    #[test]
    fn unsupported_cli_errors() {
        let err = build_launch_plan("aider", "/usr/bin/aider", "hi").unwrap_err();
        assert!(format!("{err:?}").contains("not yet supported"));
    }
}
