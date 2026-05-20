use notify::{EventKind, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Arc;
use std::time::SystemTime;
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::state::{verify_read_path, verify_write_path, AppState};

pub const FS_CHANGE: &str = "fs://change";

const DEFAULT_MAX_BYTES: u64 = 2 * 1024 * 1024;
// Hard ceiling enforced on read_text_file regardless of what the renderer
// requests, so a single IPC call can never cause a multi-GB allocation
// against an attacker-influenced `max_bytes`. 32 MB is well above any text
// file the editor is expected to display.
const READ_MAX_BYTES_HARD_CAP: u64 = 32 * 1024 * 1024;
const SEARCH_HIT_CAP: usize = 500;
const SEARCH_FILE_MAX: u64 = 1_500_000;

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".next",
    ".turbo",
    "build",
    ".venv",
    "__pycache__",
];

fn is_skipped_dir(name: &str) -> bool {
    SKIP_DIRS.contains(&name)
}

#[derive(Serialize, Clone)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub mtime: Option<i64>,
}

#[derive(Serialize, Clone)]
pub struct ReadFileResult {
    pub content: String,
    pub truncated: bool,
    pub is_binary: bool,
}

#[derive(Deserialize, Default)]
pub struct SearchOpts {
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub whole_word: bool,
}

#[derive(Serialize, Clone)]
pub struct SearchHit {
    pub path: String,
    pub line_no: u32,
    pub line_text: String,
    pub col_start: u32,
    pub col_end: u32,
}

#[derive(Serialize, Clone)]
pub struct FsChangePayload {
    pub kind: String,
    pub path: String,
    pub watcher_id: String,
}

fn mtime_seconds(meta: &std::fs::Metadata) -> Option<i64> {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
}

#[tauri::command]
pub async fn list_dir(path: String, state: State<'_, Arc<AppState>>) -> AppResult<Vec<FileEntry>> {
    let verified = verify_read_path(&state, &path)?;
    tokio::task::spawn_blocking(move || -> AppResult<Vec<FileEntry>> {
        let mut out = Vec::new();
        let parent_display = verified.to_string_lossy().into_owned();
        let entries = std::fs::read_dir(&verified)?;
        for entry in entries {
            let entry = match entry {
                Ok(e) => e,
                Err(e) => {
                    tracing::warn!(parent_dir = %parent_display, error = %e, "list_dir: skipping unreadable entry");
                    continue;
                }
            };
            let name = entry.file_name().to_string_lossy().into_owned();
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(e) => {
                    tracing::warn!(entry = %name, error = %e, "list_dir: skipping entry without metadata");
                    continue;
                }
            };
            let is_dir = meta.is_dir();
            if is_dir && is_skipped_dir(&name) {
                continue;
            }
            let p = entry.path();
            out.push(FileEntry {
                name,
                path: p.to_string_lossy().into_owned(),
                is_dir,
                size: if is_dir { 0 } else { meta.len() },
                mtime: mtime_seconds(&meta),
            });
        }
        out.sort_by(|a, b| match (a.is_dir, b.is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
        });
        Ok(out)
    })
    .await
    .map_err(|e| AppError::Internal(format!("list_dir join: {e}")))?
}

#[tauri::command]
pub async fn read_text_file(
    path: String,
    max_bytes: Option<u64>,
    state: State<'_, Arc<AppState>>,
) -> AppResult<ReadFileResult> {
    let verified = verify_read_path(&state, &path)?;
    // Clamp the renderer-supplied cap against a server-side hard ceiling so
    // a bogus or hostile `max_bytes` (e.g. `u64::MAX`) can't force a
    // multi-GB allocation downstream.
    let requested = max_bytes.unwrap_or(DEFAULT_MAX_BYTES);
    let max = requested.min(READ_MAX_BYTES_HARD_CAP);
    tokio::task::spawn_blocking(move || -> AppResult<ReadFileResult> {
        use std::io::Read;
        // Open the file first, then size it via the open handle's metadata.
        // Reading metadata off the path separately would race with a
        // concurrent write/truncate and make `truncated` (and the read
        // length) disagree with the bytes actually read.
        let mut f = std::fs::File::open(&verified)?;
        let total = f.metadata()?.len();
        let truncated = total > max;
        let read_len = total.min(max);
        let bytes = if truncated {
            let mut buf = vec![0u8; read_len as usize];
            f.read_exact(&mut buf)?;
            buf
        } else {
            let mut buf = Vec::with_capacity(read_len as usize);
            f.read_to_end(&mut buf)?;
            buf
        };
        let sniff_len = bytes.len().min(8192);
        let is_binary = bytes[..sniff_len].contains(&0);
        let content = if is_binary {
            String::new()
        } else {
            String::from_utf8_lossy(&bytes).into_owned()
        };
        Ok(ReadFileResult {
            content,
            truncated,
            is_binary,
        })
    })
    .await
    .map_err(|e| AppError::Internal(format!("read join: {e}")))?
}

#[tauri::command]
pub async fn write_text_file(
    path: String,
    content: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    let verified = verify_write_path(&state, &path)?;
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let p = verified;
        let parent = p.parent().unwrap_or_else(|| Path::new("."));
        let tmp_name = format!(
            ".{}.tmp.{}",
            p.file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "file".into()),
            Uuid::new_v4().simple()
        );
        let tmp = parent.join(tmp_name);
        let result = (|| -> std::io::Result<()> {
            use std::io::Write;
            let mut f = std::fs::File::create(&tmp)?;
            f.write_all(content.as_bytes())?;
            f.sync_all()?;
            std::fs::rename(&tmp, &p)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        result
    })
    .await
    .map_err(|e| AppError::Internal(format!("write join: {e}")))??;
    Ok(())
}

#[tauri::command]
pub async fn search_in_files(
    root: String,
    query: String,
    opts: Option<SearchOpts>,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<SearchHit>> {
    let verified = verify_read_path(&state, &root)?;
    let opts = opts.unwrap_or_default();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    tokio::task::spawn_blocking(move || -> AppResult<Vec<SearchHit>> {
        let escaped = if opts.regex {
            query.clone()
        } else {
            regex::escape(&query)
        };
        let pattern = if opts.whole_word {
            format!(r"\b(?:{}){}", escaped, r"\b")
        } else {
            escaped
        };
        let re = regex::RegexBuilder::new(&pattern)
            .case_insensitive(!opts.case_sensitive)
            .build()
            .map_err(|e| AppError::Internal(format!("regex: {e}")))?;

        let mut hits: Vec<SearchHit> = Vec::new();
        let walker = ignore::WalkBuilder::new(&verified)
            .hidden(false)
            .git_ignore(true)
            .git_exclude(true)
            .filter_entry(|entry| {
                let name = entry.file_name().to_string_lossy();
                !is_skipped_dir(name.as_ref())
            })
            .build();
        'outer: for result in walker {
            if hits.len() >= SEARCH_HIT_CAP {
                break;
            }
            let entry = match result {
                Ok(e) => e,
                Err(_) => continue,
            };
            if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                continue;
            }
            if let Ok(m) = entry.metadata() {
                if m.len() > SEARCH_FILE_MAX {
                    continue;
                }
            }
            let path = entry.path().to_path_buf();
            let bytes = match std::fs::read(&path) {
                Ok(b) => b,
                Err(_) => continue,
            };
            let sniff_len = bytes.len().min(2048);
            if bytes[..sniff_len].contains(&0) {
                continue;
            }
            let text = match std::str::from_utf8(&bytes) {
                Ok(s) => s,
                Err(_) => continue,
            };
            let path_str = path.to_string_lossy().into_owned();
            for (line_no, line) in text.lines().enumerate() {
                for m in re.find_iter(line) {
                    hits.push(SearchHit {
                        path: path_str.clone(),
                        line_no: (line_no + 1) as u32,
                        line_text: line.to_string(),
                        col_start: m.start() as u32,
                        col_end: m.end() as u32,
                    });
                    if hits.len() >= SEARCH_HIT_CAP {
                        break 'outer;
                    }
                }
            }
        }
        Ok(hits)
    })
    .await
    .map_err(|e| AppError::Internal(format!("search join: {e}")))?
}

#[tauri::command]
pub async fn watch_directory(
    path: String,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> AppResult<String> {
    let verified = verify_read_path(&state, &path)?;
    let watcher_id = Uuid::new_v4().to_string();
    let watcher_id_clone = watcher_id.clone();
    let app_clone = app.clone();

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else {
            return;
        };
        let kind = match event.kind {
            EventKind::Create(_) => "create",
            EventKind::Modify(_) => "modify",
            EventKind::Remove(_) => "remove",
            _ => return,
        };
        for p in event.paths {
            if let Err(e) = app_clone.emit(
                FS_CHANGE,
                FsChangePayload {
                    kind: kind.into(),
                    path: p.to_string_lossy().into_owned(),
                    watcher_id: watcher_id_clone.clone(),
                },
            ) {
                tracing::debug!(error = %e, "fs_change emit failed");
            }
        }
    })
    .map_err(|e| AppError::Internal(format!("watcher init: {e}")))?;

    watcher
        .watch(&verified, RecursiveMode::Recursive)
        .map_err(|e| AppError::Internal(format!("watch start: {e}")))?;

    state
        .watchers
        .lock()
        .insert(watcher_id.clone(), Box::new(watcher));
    Ok(watcher_id)
}

#[tauri::command]
pub async fn unwatch_directory(id: String, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    state.watchers.lock().remove(&id);
    Ok(())
}

#[tauri::command]
pub async fn git_changed_files(
    path: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<Vec<crate::git::ChangedFile>> {
    let verified = verify_read_path(&state, &path)?;
    tokio::task::spawn_blocking(move || crate::git::changed_files_for(&verified))
        .await
        .map_err(|e| AppError::Internal(format!("git changes join: {e}")))?
}

#[tauri::command]
pub async fn git_file_diff(
    project_path: String,
    file_path: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<crate::git::DiffResult> {
    // Both endpoints of the diff must clear the path-allowlist. The file
    // path is verified separately rather than constructed from the project
    // because the caller is the renderer and is not trusted to derive
    // safe paths on its own.
    let project = verify_read_path(&state, &project_path)?;
    let file = verify_read_path(&state, &file_path)?;
    // After canonicalization the file must be physically inside the project
    // — this blocks symlink escape (allowlist-resolves to a project that
    // contains a symlink to /etc, then asks for files via that link).
    if !file.starts_with(&project) {
        return Err(AppError::NotFound(format!(
            "file outside project: {file_path}"
        )));
    }
    let rel = file
        .strip_prefix(&project)
        .map_err(|_| AppError::NotFound("path strip failed".into()))?
        .to_path_buf();
    tokio::task::spawn_blocking(move || crate::git::file_diff_for(&project, &rel))
        .await
        .map_err(|e| AppError::Internal(format!("git diff join: {e}")))?
}

#[tauri::command]
pub async fn create_file(path: String, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    let verified = verify_write_path(&state, &path)?;
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let p = verified;
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&p)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::Internal(format!("create_file join: {e}")))??;
    Ok(())
}

#[tauri::command]
pub async fn create_dir(path: String, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    let verified = verify_write_path(&state, &path)?;
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let p = verified;
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::create_dir(&p)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::Internal(format!("create_dir join: {e}")))??;
    Ok(())
}

#[tauri::command]
pub async fn delete_path(path: String, state: State<'_, Arc<AppState>>) -> AppResult<()> {
    let verified = verify_read_path(&state, &path)?;
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let p = verified;
        let meta = std::fs::symlink_metadata(&p)?;
        if meta.is_dir() {
            std::fs::remove_dir_all(&p)?;
        } else {
            std::fs::remove_file(&p)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| AppError::Internal(format!("delete_path join: {e}")))??;
    Ok(())
}

#[tauri::command]
pub async fn rename_path(
    from: String,
    to: String,
    state: State<'_, Arc<AppState>>,
) -> AppResult<()> {
    let from_verified = verify_read_path(&state, &from)?;
    let to_verified = verify_write_path(&state, &to)?;
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        if to_verified.exists() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "destination already exists",
            ));
        }
        if let Some(parent) = to_verified.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(&from_verified, &to_verified)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::Internal(format!("rename_path join: {e}")))??;
    Ok(())
}
