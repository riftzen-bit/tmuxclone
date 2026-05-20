use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use crate::ai_launcher::{self, LaunchPlan};
use crate::ai_roles::{self, AIRole};
use crate::detect::{self, DetectedTool};
use crate::error::{AppError, AppResult};
use crate::git::{self, GitStatus};
use crate::pty::spawn::{spawn_pty as do_spawn, SpawnPtyRequest};
use crate::state::AppState;

// ---------- PTY ----------

#[tauri::command]
pub async fn spawn_pty(
    mut req: SpawnPtyRequest,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Uuid> {
    // Gate the cwd through the project allowlist so the renderer can't ask
    // us to spawn a shell in an arbitrary directory. `verify_read_path`
    // canonicalizes (resolving `..` and symlinks) and requires the result
    // to be within an allowed root. Mirrors `open_external_terminal`.
    let canon = crate::state::verify_read_path(&state, &req.cwd)?;
    req.cwd = canon.to_string_lossy().into_owned();
    let registry = Arc::clone(&state.ptys);
    tokio::task::spawn_blocking(move || do_spawn(req, app, registry))
        .await
        .map_err(|e| AppError::Internal(format!("join: {e}")))?
}

#[tauri::command]
pub async fn write_pty(id: Uuid, data: String, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    state.ptys.write(id, data.as_bytes())
}

#[tauri::command]
pub async fn resize_pty(
    id: Uuid,
    cols: u16,
    rows: u16,
    state: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    state.ptys.resize(id, cols, rows)
}

#[tauri::command]
pub async fn kill_pty(id: Uuid, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    state.ptys.kill(id)
}

// ---------- Projects ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    pub color: Option<String>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
pub struct NewProjectInput {
    pub name: String,
    pub path: String,
    pub color: Option<String>,
}

#[tauri::command]
pub async fn list_projects(state: State<'_, Arc<AppState>>) -> AppResult<Vec<Project>> {
    let rows = sqlx::query(
        "SELECT id, name, path, color, sort_order, created_at, updated_at
         FROM projects ORDER BY sort_order ASC, name ASC",
    )
    .fetch_all(&state.db)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| Project {
            id: r.get("id"),
            name: r.get("name"),
            path: r.get("path"),
            color: r.get("color"),
            sort_order: r.get("sort_order"),
            created_at: r.get("created_at"),
            updated_at: r.get("updated_at"),
        })
        .collect())
}

#[tauri::command]
pub async fn create_project(
    input: NewProjectInput,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Project> {
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();

    // Compute next sort_order inside the INSERT so concurrent create_project
    // calls don't both observe the same MAX and collide on sort_order.
    let row = sqlx::query(
        "INSERT INTO projects (id, name, path, color, sort_order, created_at, updated_at)
         SELECT ?, ?, ?, ?, COALESCE(MAX(sort_order), 0) + 1, ?, ? FROM projects
         RETURNING sort_order",
    )
    .bind(&id)
    .bind(&input.name)
    .bind(&input.path)
    .bind(&input.color)
    .bind(&now)
    .bind(&now)
    .fetch_one(&state.db)
    .await?;
    let next_order: i64 = row.get("sort_order");

    crate::state::refresh_allowed_roots(&state).await?;

    Ok(Project {
        id,
        name: input.name,
        path: input.path,
        color: input.color,
        sort_order: next_order,
        created_at: now.clone(),
        updated_at: now,
    })
}

#[tauri::command]
pub async fn update_project(
    project: Project,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Project> {
    let now = Utc::now().to_rfc3339();
    let res = sqlx::query(
        "UPDATE projects SET name = ?, path = ?, color = ?, sort_order = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&project.name)
    .bind(&project.path)
    .bind(&project.color)
    .bind(project.sort_order)
    .bind(&now)
    .bind(&project.id)
    .execute(&state.db)
    .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("project {}", project.id)));
    }
    crate::state::refresh_allowed_roots(&state).await?;
    Ok(Project {
        updated_at: now,
        ..project
    })
}

#[tauri::command]
pub async fn delete_project(id: String, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    sqlx::query("DELETE FROM projects WHERE id = ?")
        .bind(&id)
        .execute(&state.db)
        .await?;
    crate::state::refresh_allowed_roots(&state).await?;
    Ok(())
}

// ---------- Tabs ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TabRecord {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub cwd: String,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub sort_order: i64,
    pub created_at: String,
    #[serde(default)]
    pub layout_json: String,
}

#[tauri::command]
pub async fn list_tabs(
    project_id: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<TabRecord>> {
    let rows = sqlx::query(
        "SELECT id, project_id, title, cwd, command, args_json, sort_order, created_at, layout_json
         FROM tabs WHERE project_id = ? ORDER BY sort_order ASC",
    )
    .bind(&project_id)
    .fetch_all(&state.db)
    .await?;

    let mut tabs = Vec::with_capacity(rows.len());
    for r in rows {
        let args_json: String = r.get("args_json");
        let args: Vec<String> = serde_json::from_str(&args_json).unwrap_or_else(|e| {
            tracing::warn!(error = %e, table = "tabs", "corrupt args_json");
            Vec::new()
        });
        tabs.push(TabRecord {
            id: r.get("id"),
            project_id: r.get("project_id"),
            title: r.get("title"),
            cwd: r.get("cwd"),
            command: r.get("command"),
            args,
            sort_order: r.get("sort_order"),
            created_at: r.get("created_at"),
            layout_json: r.get("layout_json"),
        });
    }
    Ok(tabs)
}

#[tauri::command]
pub async fn save_tab(tab: TabRecord, state: State<'_, Arc<AppState>>) -> AppResult<TabRecord> {
    let args_json = serde_json::to_string(&tab.args)
        .map_err(|e| AppError::Internal(format!("serialize args: {e}")))?;

    sqlx::query(
        "INSERT INTO tabs (id, project_id, title, cwd, command, args_json, sort_order, created_at, layout_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           cwd = excluded.cwd,
           command = excluded.command,
           args_json = excluded.args_json,
           sort_order = excluded.sort_order,
           layout_json = excluded.layout_json",
    )
    .bind(&tab.id)
    .bind(&tab.project_id)
    .bind(&tab.title)
    .bind(&tab.cwd)
    .bind(&tab.command)
    .bind(&args_json)
    .bind(tab.sort_order)
    .bind(&tab.created_at)
    .bind(&tab.layout_json)
    .execute(&state.db)
    .await?;

    Ok(tab)
}

#[tauri::command]
pub async fn delete_tab(id: String, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    sqlx::query("DELETE FROM tabs WHERE id = ?")
        .bind(&id)
        .execute(&state.db)
        .await?;
    Ok(())
}

// ---------- Presets ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Preset {
    pub id: String,
    pub project_id: Option<String>,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub icon: Option<String>,
    pub builtin: bool,
    pub sort_order: i64,
}

#[tauri::command]
pub async fn list_presets(
    project_id: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<Preset>> {
    let rows = sqlx::query(
        "SELECT id, project_id, name, command, args_json, icon, builtin, sort_order
         FROM preset_commands
         WHERE project_id IS NULL OR project_id = ?
         ORDER BY builtin DESC, sort_order ASC, name ASC",
    )
    .bind(&project_id)
    .fetch_all(&state.db)
    .await?;

    let mut presets = Vec::with_capacity(rows.len());
    for r in rows {
        let args_json: String = r.get("args_json");
        let builtin_i: i64 = r.get("builtin");
        let args: Vec<String> = serde_json::from_str(&args_json).unwrap_or_else(|e| {
            tracing::warn!(error = %e, table = "preset_commands", "corrupt args_json");
            Vec::new()
        });
        presets.push(Preset {
            id: r.get("id"),
            project_id: r.get("project_id"),
            name: r.get("name"),
            command: r.get("command"),
            args,
            icon: r.get("icon"),
            builtin: builtin_i != 0,
            sort_order: r.get("sort_order"),
        });
    }
    Ok(presets)
}

// ---------- Settings ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AppSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_font_size")]
    pub font_size: u32,
    #[serde(default = "default_font_family")]
    pub font_family: String,
    #[serde(default)]
    pub default_shell: Option<String>,
    #[serde(default = "default_scrollback")]
    pub scrollback: u32,
    #[serde(default = "default_true")]
    pub cursor_blink: bool,
    #[serde(default = "default_true")]
    pub webgl_enabled: bool,
    #[serde(default = "default_editor_font_size")]
    pub editor_font_size: u32,
    #[serde(default = "default_editor_tab_size")]
    pub editor_tab_size: u32,
    #[serde(default)]
    pub editor_word_wrap: bool,
    #[serde(default = "default_true")]
    pub editor_line_numbers: bool,
    #[serde(default)]
    pub editor_auto_save: bool,
}

fn default_theme() -> String {
    "dark".into()
}
fn default_font_size() -> u32 {
    14
}
fn default_font_family() -> String {
    "JetBrains Mono, monospace".into()
}
fn default_scrollback() -> u32 {
    5000
}
fn default_true() -> bool {
    true
}
fn default_editor_font_size() -> u32 {
    13
}
fn default_editor_tab_size() -> u32 {
    2
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            font_size: default_font_size(),
            font_family: default_font_family(),
            default_shell: None,
            scrollback: default_scrollback(),
            cursor_blink: true,
            webgl_enabled: true,
            editor_font_size: default_editor_font_size(),
            editor_tab_size: default_editor_tab_size(),
            editor_word_wrap: false,
            editor_line_numbers: true,
            editor_auto_save: false,
        }
    }
}

fn settings_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Config(format!("config dir: {e}")))?;
    Ok(dir.join("settings.toml"))
}

#[tauri::command]
pub async fn load_settings(app: AppHandle) -> AppResult<AppSettings> {
    let path = settings_path(&app)?;
    let raw = tokio::task::spawn_blocking(move || {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if path.exists() {
            std::fs::read_to_string(&path).map(Some)
        } else {
            Ok(None)
        }
    })
    .await
    .map_err(|e| AppError::Internal(format!("settings join: {e}")))??;
    let Some(raw) = raw else {
        return Ok(AppSettings::default());
    };
    let s: AppSettings =
        toml::from_str(&raw).map_err(|e| AppError::Config(format!("parse settings.toml: {e}")))?;
    Ok(s)
}

#[tauri::command]
pub async fn save_settings(settings: AppSettings, app: AppHandle) -> AppResult<()> {
    let path = settings_path(&app)?;
    let raw = toml::to_string_pretty(&settings)
        .map_err(|e| AppError::Config(format!("serialize settings: {e}")))?;
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        // Use a unique tmp filename so two concurrent save_settings calls
        // can't race on the same `settings.toml.tmp` and corrupt each
        // other's intermediate file. Clean up the tmp on failure so a
        // crashed write doesn't leak stale temp files into app_config_dir.
        let parent = path.parent().unwrap_or_else(|| std::path::Path::new("."));
        std::fs::create_dir_all(parent)?;
        let tmp = parent.join(format!("settings.toml.tmp.{}", Uuid::new_v4().simple()));
        let result = (|| -> std::io::Result<()> {
            std::fs::write(&tmp, raw)?;
            std::fs::rename(&tmp, &path)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        result
    })
    .await
    .map_err(|e| AppError::Internal(format!("settings join: {e}")))??;
    Ok(())
}

// ---------- App key-value state ----------

/// Keys under the `ai.` namespace hold system-managed AI provider configs
/// and credentials. The generic app-state commands must not read or write
/// them — AI state has dedicated commands in `ai::commands`.
const AI_STATE_PREFIX: &str = "ai.";

#[tauri::command]
pub async fn get_app_state(
    key: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Option<String>> {
    if key.starts_with(AI_STATE_PREFIX) {
        return Err(AppError::Config(format!(
            "key '{key}' is in the system-managed 'ai.' namespace"
        )));
    }
    let v: Option<(String,)> = sqlx::query_as("SELECT value FROM app_state WHERE key = ?")
        .bind(&key)
        .fetch_optional(&state.db)
        .await?;
    Ok(v.map(|(s,)| s))
}

#[tauri::command]
pub async fn set_app_state(
    key: String,
    value: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    if key.starts_with(AI_STATE_PREFIX) {
        return Err(AppError::Config(format!(
            "key '{key}' is in the system-managed 'ai.' namespace"
        )));
    }
    sqlx::query(
        "INSERT INTO app_state (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(&key)
    .bind(&value)
    .execute(&state.db)
    .await?;
    Ok(())
}

// ---------- AI roles ----------

#[tauri::command]
pub async fn list_ai_roles(state: State<'_, Arc<AppState>>) -> AppResult<Vec<AIRole>> {
    ai_roles::list(&state.db).await
}

#[tauri::command]
pub async fn resolve_ai_role_launch(
    role_id: String,
    cli_id: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<LaunchPlan> {
    let role = ai_roles::get_by_id(&state.db, &role_id).await?;
    if !role.allowed_clis.iter().any(|c| c == &cli_id) {
        return Err(AppError::Internal(format!(
            "role '{role_id}' does not allow CLI '{cli_id}'"
        )));
    }
    if !ai_launcher::is_supported(&cli_id) {
        return Err(AppError::Internal(format!(
            "AI CLI '{cli_id}' is not yet supported for role injection"
        )));
    }
    // Resolve the CLI's absolute path from detect(). We deliberately do not
    // trust a frontend-supplied path — the renderer could otherwise ask us
    // to launch an arbitrary binary under the guise of "claude".
    let tools = tokio::task::spawn_blocking(detect::detect_all)
        .await
        .map_err(|e| AppError::Internal(format!("detect join: {e}")))?;
    let tool = tools
        .iter()
        .find(|t| t.id == cli_id)
        .ok_or_else(|| AppError::NotFound(format!("CLI '{cli_id}' is not installed")))?;

    ai_launcher::build_launch_plan(&cli_id, &tool.command, &role.system_prompt)
}

// ---------- Tool detection ----------

#[tauri::command]
pub async fn detect_tools() -> AppResult<Vec<DetectedTool>> {
    let tools = tokio::task::spawn_blocking(detect::detect_all)
        .await
        .map_err(|e| AppError::Internal(format!("detect join: {e}")))?;
    Ok(tools)
}

#[tauri::command]
pub async fn open_external_terminal(
    tool_id: String,
    cwd: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    // Gate the cwd through the project allowlist so the renderer can't ask
    // us to launch a detached terminal session in an arbitrary directory.
    // `verify_read_path` canonicalizes (resolving `..` and symlinks) and
    // requires the result to be within an allowed root.
    let canon = crate::state::verify_read_path(&state, &cwd)?;
    if !canon.is_dir() {
        return Err(AppError::NotFound(format!("not a directory: {cwd}")));
    }
    let canon_str = canon.to_string_lossy().into_owned();
    // The `{cwd}` placeholder is substituted directly into emulator argv
    // strings (e.g. `["start", "--cwd", "{cwd}"]`); a cwd starting with `-`
    // would be parsed by the emulator as an option flag rather than a path.
    if canon_str.starts_with('-') {
        return Err(AppError::Internal(format!(
            "cwd cannot start with '-': {canon_str}"
        )));
    }
    let (program, args) = detect::external_command_for(&tool_id, &canon_str)
        .ok_or_else(|| AppError::Internal(format!("tool not available: {tool_id}")))?;
    std::process::Command::new(&program)
        .args(&args)
        .current_dir(&canon)
        .spawn()
        .map_err(|e| AppError::Internal(format!("spawn {program}: {e}")))?;
    Ok(())
}

// ---------- Git ----------

#[tauri::command]
pub async fn git_status(path: String, state: State<'_, Arc<AppState>>) -> AppResult<GitStatus> {
    // Gate through the project allowlist. Without this, a renderer could
    // probe arbitrary directories on disk for the existence of a git repo
    // and learn branch / dirty / ahead-behind counts for paths that are
    // outside the user's project sandbox.
    let verified = crate::state::verify_read_path(&state, &path)?;
    let status = tokio::task::spawn_blocking(move || git::status_for(&verified))
        .await
        .map_err(|e| AppError::Internal(format!("git join: {e}")))?;
    Ok(status)
}

// ---------- Workspace export / import (Phase 3.4) ----------

#[derive(Debug, Serialize, Deserialize)]
pub struct WorkspaceExport {
    pub version: u32,
    pub projects: Vec<Project>,
    pub tabs: Vec<TabRecord>,
    pub presets: Vec<Preset>,
    pub settings: AppSettings,
}

#[tauri::command]
pub async fn export_workspace(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> AppResult<WorkspaceExport> {
    let projects: Vec<Project> = sqlx::query(
        "SELECT id, name, path, color, sort_order, created_at, updated_at FROM projects",
    )
    .fetch_all(&state.db)
    .await?
    .into_iter()
    .map(|r| Project {
        id: r.get("id"),
        name: r.get("name"),
        path: r.get("path"),
        color: r.get("color"),
        sort_order: r.get("sort_order"),
        created_at: r.get("created_at"),
        updated_at: r.get("updated_at"),
    })
    .collect();

    let tab_rows = sqlx::query(
        "SELECT id, project_id, title, cwd, command, args_json, sort_order, created_at, layout_json FROM tabs",
    )
    .fetch_all(&state.db)
    .await?;
    let mut tabs = Vec::with_capacity(tab_rows.len());
    for r in tab_rows {
        let args_json: String = r.get("args_json");
        let args: Vec<String> = serde_json::from_str(&args_json).unwrap_or_else(|e| {
            tracing::warn!(error = %e, table = "tabs", op = "export", "corrupt args_json");
            Vec::new()
        });
        tabs.push(TabRecord {
            id: r.get("id"),
            project_id: r.get("project_id"),
            title: r.get("title"),
            cwd: r.get("cwd"),
            command: r.get("command"),
            args,
            sort_order: r.get("sort_order"),
            created_at: r.get("created_at"),
            layout_json: r.get("layout_json"),
        });
    }

    let preset_rows = sqlx::query(
        "SELECT id, project_id, name, command, args_json, icon, builtin, sort_order FROM preset_commands WHERE builtin = 0",
    )
    .fetch_all(&state.db)
    .await?;
    let mut presets = Vec::with_capacity(preset_rows.len());
    for r in preset_rows {
        let args_json: String = r.get("args_json");
        let builtin_i: i64 = r.get("builtin");
        let args: Vec<String> = serde_json::from_str(&args_json).unwrap_or_else(|e| {
            tracing::warn!(error = %e, table = "preset_commands", op = "export", "corrupt args_json");
            Vec::new()
        });
        presets.push(Preset {
            id: r.get("id"),
            project_id: r.get("project_id"),
            name: r.get("name"),
            command: r.get("command"),
            args,
            icon: r.get("icon"),
            builtin: builtin_i != 0,
            sort_order: r.get("sort_order"),
        });
    }

    let settings = load_settings(app).await?;

    Ok(WorkspaceExport {
        version: 1,
        projects,
        tabs,
        presets,
        settings,
    })
}

#[tauri::command]
pub async fn import_workspace(
    data: WorkspaceExport,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    // Run the entire DB import in a single transaction so a partial failure
    // (constraint violation, disk error mid-batch) rolls back cleanly rather
    // than leaving the workspace half-imported.
    let mut tx = state.db.begin().await?;
    for p in &data.projects {
        // Imported project paths feed the filesystem allowlist via
        // `refresh_allowed_roots`. Reject non-absolute paths so a crafted
        // export file can't widen the sandbox with relative entries. A
        // valid absolute path that does not yet exist is acceptable.
        if !std::path::Path::new(&p.path).is_absolute() {
            tracing::warn!(
                project_id = %p.id,
                path = %p.path,
                "import_workspace: skipping project with non-absolute path"
            );
            continue;
        }
        sqlx::query(
            "INSERT OR REPLACE INTO projects (id, name, path, color, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&p.id)
        .bind(&p.name)
        .bind(&p.path)
        .bind(&p.color)
        .bind(p.sort_order)
        .bind(&p.created_at)
        .bind(&p.updated_at)
        .execute(&mut *tx)
        .await?;
    }
    for t in &data.tabs {
        let args_json = serde_json::to_string(&t.args)
            .map_err(|e| AppError::Internal(format!("serialize tab args: {e}")))?;
        sqlx::query(
            "INSERT OR REPLACE INTO tabs (id, project_id, title, cwd, command, args_json, sort_order, created_at, layout_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&t.id)
        .bind(&t.project_id)
        .bind(&t.title)
        .bind(&t.cwd)
        .bind(&t.command)
        .bind(&args_json)
        .bind(t.sort_order)
        .bind(&t.created_at)
        .bind(&t.layout_json)
        .execute(&mut *tx)
        .await?;
    }
    for p in &data.presets {
        let args_json = serde_json::to_string(&p.args)
            .map_err(|e| AppError::Internal(format!("serialize preset args: {e}")))?;
        sqlx::query(
            "INSERT OR REPLACE INTO preset_commands (id, project_id, name, command, args_json, icon, builtin, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&p.id)
        .bind(&p.project_id)
        .bind(&p.name)
        .bind(&p.command)
        .bind(&args_json)
        .bind(&p.icon)
        .bind(if p.builtin { 1i64 } else { 0 })
        .bind(p.sort_order)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    crate::state::refresh_allowed_roots(&state).await?;
    save_settings(data.settings, app).await?;
    Ok(())
}
