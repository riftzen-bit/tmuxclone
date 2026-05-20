use dashmap::DashMap;
use notify::Watcher;
use parking_lot::{Mutex, RwLock};
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::browser::Bounds;
use crate::error::{AppError, AppResult};
use crate::pty::PtyRegistry;

pub struct AppState {
    pub db: SqlitePool,
    pub ptys: Arc<PtyRegistry>,
    pub watchers: Mutex<HashMap<String, Box<dyn Watcher + Send>>>,
    pub allowed_roots: RwLock<Vec<PathBuf>>,
    pub browser_bounds: DashMap<String, Bounds>,
    pub browser_hidden_snapshot: DashMap<String, Bounds>,
    pub ai_streams: DashMap<String, tokio::task::AbortHandle>,
    pub mcp_clients: DashMap<String, Arc<crate::ai::mcp::McpClient>>,
}

impl AppState {
    pub fn new(db: SqlitePool) -> Self {
        Self {
            db,
            ptys: Arc::new(PtyRegistry::new()),
            watchers: Mutex::new(HashMap::new()),
            allowed_roots: RwLock::new(Vec::new()),
            browser_bounds: DashMap::new(),
            browser_hidden_snapshot: DashMap::new(),
            ai_streams: DashMap::new(),
            mcp_clients: DashMap::new(),
        }
    }
}

pub async fn refresh_allowed_roots(state: &AppState) -> AppResult<()> {
    let rows = sqlx::query("SELECT path FROM projects")
        .fetch_all(&state.db)
        .await?;
    let roots: Vec<PathBuf> = rows
        .into_iter()
        .filter_map(|r| {
            let p: String = r.get("path");
            std::fs::canonicalize(&p).ok()
        })
        .collect();
    *state.allowed_roots.write() = roots;
    Ok(())
}

fn is_within_roots(roots: &[PathBuf], candidate: &Path) -> bool {
    roots.iter().any(|root| candidate.starts_with(root))
}

pub fn verify_read_path(state: &AppState, path: &str) -> AppResult<PathBuf> {
    // Relative paths resolve against the process CWD, which is not a
    // meaningful sandbox boundary — reject up front so the renderer can't
    // reach files outside an allowed root by omitting a leading `/`.
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(AppError::NotFound(format!("path not allowed: {path}")));
    }
    let canon = std::fs::canonicalize(p)
        .map_err(|_| AppError::NotFound(format!("path not allowed: {path}")))?;
    let roots = state.allowed_roots.read();
    if !is_within_roots(&roots, &canon) {
        return Err(AppError::NotFound(format!("path not allowed: {path}")));
    }
    Ok(canon)
}

pub fn verify_write_path(state: &AppState, path: &str) -> AppResult<PathBuf> {
    let p = PathBuf::from(path);
    if !p.is_absolute() {
        return Err(AppError::NotFound(format!("path not allowed: {path}")));
    }
    let parent = p
        .parent()
        .ok_or_else(|| AppError::NotFound(format!("path not allowed: {path}")))?;
    // Path::file_name returns None for trailing `..`, so the `ok_or_else`
    // below already rejects parent-escape via the leaf component. The
    // canonicalize+is_within_roots check on the parent rejects any
    // traversal embedded earlier in the path.
    let file_name = p
        .file_name()
        .ok_or_else(|| AppError::NotFound(format!("path not allowed: {path}")))?;
    let parent_canon = std::fs::canonicalize(parent)
        .map_err(|_| AppError::NotFound(format!("path not allowed: {path}")))?;
    let roots = state.allowed_roots.read();
    if !is_within_roots(&roots, &parent_canon) {
        return Err(AppError::NotFound(format!("path not allowed: {path}")));
    }
    Ok(parent_canon.join(file_name))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_state_with_root(root: &std::path::Path) -> AppState {
        let canon = std::fs::canonicalize(root).expect("canonicalize root");
        AppState {
            db: build_dummy_pool(),
            ptys: std::sync::Arc::new(crate::pty::PtyRegistry::new()),
            watchers: parking_lot::Mutex::new(std::collections::HashMap::new()),
            allowed_roots: parking_lot::RwLock::new(vec![canon]),
            browser_bounds: dashmap::DashMap::new(),
            browser_hidden_snapshot: dashmap::DashMap::new(),
            ai_streams: dashmap::DashMap::new(),
            mcp_clients: dashmap::DashMap::new(),
        }
    }

    fn build_dummy_pool() -> sqlx::SqlitePool {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("rt");
        rt.block_on(async {
            sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .expect("pool")
        })
    }

    #[test]
    fn rejects_path_outside_allowlist() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = empty_state_with_root(dir.path());
        let res = verify_read_path(&state, "/etc/passwd");
        assert!(res.is_err(), "/etc/passwd must be rejected");
    }

    #[test]
    fn accepts_path_inside_allowlist() {
        let dir = tempfile::tempdir().expect("tempdir");
        let inner = dir.path().join("foo.txt");
        std::fs::write(&inner, "x").expect("write");
        let state = empty_state_with_root(dir.path());
        let res = verify_read_path(&state, inner.to_str().unwrap());
        assert!(res.is_ok(), "in-allowlist path must be accepted");
    }

    #[test]
    fn rejects_dotdot_traversal_to_outside() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = empty_state_with_root(dir.path());
        let escape = dir.path().join("..").join("etc").join("passwd");
        let res = verify_read_path(&state, escape.to_str().unwrap());
        assert!(res.is_err(), "../ escape must be rejected");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape() {
        // Critical security regression guard: a symlink inside the project
        // that points outside it must NOT be a way to read /etc.
        let dir = tempfile::tempdir().expect("tempdir");
        let link = dir.path().join("escape-link");
        std::os::unix::fs::symlink("/etc", &link).expect("symlink");
        let state = empty_state_with_root(dir.path());
        let target = link.join("passwd");
        let res = verify_read_path(&state, target.to_str().unwrap());
        assert!(res.is_err(), "symlink escape must be rejected");
    }

    #[test]
    fn rejects_relative_read_path() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = empty_state_with_root(dir.path());
        let res = verify_read_path(&state, "etc/passwd");
        assert!(res.is_err(), "relative paths must be rejected");
    }

    #[test]
    fn rejects_relative_write_path() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = empty_state_with_root(dir.path());
        let res = verify_write_path(&state, "foo.txt");
        assert!(res.is_err(), "relative write paths must be rejected");
    }

    #[test]
    fn rejects_write_path_traversal_outside_allowlist() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = empty_state_with_root(dir.path());
        // `<root>/../etc/passwd` must reject — canonicalize-on-parent
        // resolves to `/etc`, which is outside the allowlist.
        let escape = dir.path().join("..").join("etc").join("passwd");
        let res = verify_write_path(&state, escape.to_str().unwrap());
        assert!(res.is_err(), "../etc/passwd must be rejected for write");
    }

    #[test]
    fn accepts_write_path_inside_allowlist() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = empty_state_with_root(dir.path());
        let target = dir.path().join("new.txt");
        let res = verify_write_path(&state, target.to_str().unwrap());
        assert!(res.is_ok(), "in-allowlist write path must be accepted");
    }
}
