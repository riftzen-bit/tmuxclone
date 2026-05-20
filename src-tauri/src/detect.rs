//! Tool / shell / terminal-emulator detection.
//!
//! For each entry in `KNOWN_TOOLS` we run `which::which()` in parallel via a
//! scoped thread pool (no extra crate dep). Tools that resolve are returned to
//! the frontend with category metadata so the New Terminal menu can group them
//! and either spawn them in-app (PTY) or detached (external emulator).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedTool {
    pub id: String,
    pub display_name: String,
    pub category: String,
    pub command: String,
    pub default_args: Vec<String>,
    pub icon: Option<String>,
    pub launch_mode: String,
    pub external_args_template: Vec<String>,
}

struct ToolSpec {
    id: &'static str,
    binary: &'static str,
    display_name: &'static str,
    category: &'static str,
    default_args: &'static [&'static str],
    icon: Option<&'static str>,
    launch_mode: &'static str,
    external_args_template: &'static [&'static str],
}

const KNOWN_TOOLS: &[ToolSpec] = &[
    // -------- AI agents (in-app PTY) --------
    spec("claude", "claude", "Claude Code", "ai", "claude"),
    spec("codex", "codex", "Codex CLI", "ai", "openai"),
    spec("opencode", "opencode", "OpenCode", "ai", "opencode"),
    spec("aider", "aider", "Aider", "ai", "generic"),
    spec("gemini", "gemini", "Gemini CLI", "ai", "generic"),
    spec("ollama", "ollama", "Ollama", "ai", "generic"),
    spec(
        "cursor-agent",
        "cursor-agent",
        "Cursor Agent",
        "ai",
        "generic",
    ),
    spec("grok", "grok", "Grok CLI", "ai", "generic"),
    // -------- Dev CLIs (in-app PTY) --------
    spec("node", "node", "Node.js REPL", "dev", "generic"),
    spec("deno", "deno", "Deno REPL", "dev", "generic"),
    spec("bun", "bun", "Bun REPL", "dev", "generic"),
    spec("python", "python", "Python", "dev", "generic"),
    spec("python3", "python3", "Python 3", "dev", "generic"),
    spec("ruby", "ruby", "Ruby", "dev", "generic"),
    spec("go", "go", "Go", "dev", "generic"),
    spec("cargo", "cargo", "Cargo", "dev", "generic"),
    spec("docker", "docker", "Docker", "dev", "generic"),
    spec("kubectl", "kubectl", "kubectl", "dev", "generic"),
    spec("gh", "gh", "GitHub CLI", "dev", "generic"),
    spec("lazygit", "lazygit", "lazygit", "dev", "generic"),
    spec("btop", "btop", "btop", "dev", "generic"),
    spec("htop", "htop", "htop", "dev", "generic"),
    spec("k9s", "k9s", "k9s", "dev", "generic"),
    spec("nvim", "nvim", "Neovim", "dev", "generic"),
    spec("vim", "vim", "Vim", "dev", "generic"),
    spec("helix", "hx", "Helix", "dev", "generic"),
    // -------- Shells (in-app PTY) --------
    spec("bash", "bash", "Bash", "shell", "generic"),
    spec("zsh", "zsh", "Zsh", "shell", "generic"),
    spec("fish", "fish", "Fish", "shell", "generic"),
    spec("nu", "nu", "Nushell", "shell", "generic"),
    spec("pwsh", "pwsh", "PowerShell Core", "shell", "generic"),
    spec(
        "powershell",
        "powershell",
        "Windows PowerShell",
        "shell",
        "generic",
    ),
    // -------- Terminal emulators (external detach) --------
    ext(
        "ghostty",
        "ghostty",
        "Ghostty",
        &["--working-directory={cwd}"],
    ),
    ext(
        "alacritty",
        "alacritty",
        "Alacritty",
        &["--working-directory", "{cwd}"],
    ),
    ext("kitty", "kitty", "Kitty", &["--directory", "{cwd}"]),
    ext(
        "wezterm",
        "wezterm",
        "WezTerm",
        &["start", "--cwd", "{cwd}"],
    ),
    ext("foot", "foot", "Foot", &["--working-directory={cwd}"]),
    ext(
        "terminator",
        "terminator",
        "Terminator",
        &["--working-directory={cwd}"],
    ),
    ext(
        "gnome-terminal",
        "gnome-terminal",
        "GNOME Terminal",
        &["--working-directory={cwd}"],
    ),
    ext("konsole", "konsole", "Konsole", &["--workdir", "{cwd}"]),
];

const fn spec(
    id: &'static str,
    binary: &'static str,
    display_name: &'static str,
    category: &'static str,
    icon: &'static str,
) -> ToolSpec {
    ToolSpec {
        id,
        binary,
        display_name,
        category,
        default_args: &[],
        icon: Some(icon),
        launch_mode: "in_app",
        external_args_template: &[],
    }
}

const fn ext(
    id: &'static str,
    binary: &'static str,
    display_name: &'static str,
    args: &'static [&'static str],
) -> ToolSpec {
    ToolSpec {
        id,
        binary,
        display_name,
        category: "emulator",
        default_args: &[],
        icon: None,
        launch_mode: "external",
        external_args_template: args,
    }
}

pub fn detect_all() -> Vec<DetectedTool> {
    let mut results: Vec<Option<DetectedTool>> = (0..KNOWN_TOOLS.len()).map(|_| None).collect();

    std::thread::scope(|s| {
        let chunks: Vec<_> = results.iter_mut().enumerate().collect();
        for (idx, slot) in chunks {
            let tool = &KNOWN_TOOLS[idx];
            s.spawn(move || {
                if let Ok(path) = which::which(tool.binary) {
                    *slot = Some(DetectedTool {
                        id: tool.id.into(),
                        display_name: tool.display_name.into(),
                        category: tool.category.into(),
                        command: path.to_string_lossy().into_owned(),
                        default_args: tool.default_args.iter().map(|s| (*s).into()).collect(),
                        icon: tool.icon.map(|s| s.into()),
                        launch_mode: tool.launch_mode.into(),
                        external_args_template: tool
                            .external_args_template
                            .iter()
                            .map(|s| (*s).into())
                            .collect(),
                    });
                }
            });
        }
    });

    let mut out: Vec<DetectedTool> = results.into_iter().flatten().collect();
    out.sort_by(|a, b| {
        a.category.cmp(&b.category).then_with(|| {
            a.display_name
                .to_lowercase()
                .cmp(&b.display_name.to_lowercase())
        })
    });
    out
}

fn lookup(tool_id: &str) -> Option<&'static ToolSpec> {
    KNOWN_TOOLS.iter().find(|t| t.id == tool_id)
}

pub fn external_command_for(tool_id: &str, cwd: &str) -> Option<(String, Vec<String>)> {
    let spec = lookup(tool_id)?;
    if spec.launch_mode != "external" {
        return None;
    }
    let path = which::which(spec.binary).ok()?;
    let args: Vec<String> = spec
        .external_args_template
        .iter()
        .map(|a| a.replace("{cwd}", cwd))
        .collect();
    Some((path.to_string_lossy().into_owned(), args))
}
