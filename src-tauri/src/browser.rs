use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{
    webview::WebviewBuilder, AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl,
    WebviewWindowBuilder,
};

use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub const BROWSER_NAV: &str = "browser:nav";

/// Monotonic counter for unique pop-out browser-window labels.
static BROWSER_WINDOW_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Serialize, Clone)]
pub struct BrowserNavPayload {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Serialize, Clone, Copy)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

fn parse_url(input: &str) -> AppResult<url::Url> {
    // Try parsing as-is first. If the input has a recognized URL scheme
    // (http/https/about/data/file/ftp), keep it. Otherwise treat it as a
    // bare host and default to https://.
    if let Ok(u) = url::Url::parse(input) {
        if matches!(
            u.scheme(),
            "http" | "https" | "about" | "data" | "file" | "ftp" | "ws" | "wss"
        ) {
            return Ok(u);
        }
    }
    url::Url::parse(&format!("https://{input}"))
        .map_err(|e| AppError::Config(format!("invalid url: {e}")))
}

fn webview_by_label(app: &AppHandle, label: &str) -> AppResult<tauri::webview::Webview> {
    app.webviews()
        .into_iter()
        .find(|(name, _)| name == label)
        .map(|(_, w)| w)
        .ok_or_else(|| AppError::NotFound(format!("webview {label} not found")))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn browser_spawn(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    label: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> AppResult<()> {
    let url = parse_url(&url)?;
    let bounds = Bounds {
        x,
        y,
        width: width.max(1.0),
        height: height.max(1.0),
    };

    // Atomically reserve the label before spawning the webview so two
    // concurrent spawns with the same label can't both pass the check.
    use dashmap::mapref::entry::Entry;
    match state.browser_bounds.entry(label.clone()) {
        Entry::Occupied(_) => {
            return Err(AppError::Config(format!(
                "browser pane already exists for label {label}"
            )));
        }
        Entry::Vacant(slot) => {
            slot.insert(bounds);
        }
    }

    let window = match app.get_window("main") {
        Some(w) => w,
        None => {
            state.browser_bounds.remove(&label);
            return Err(AppError::Internal("main window not found".into()));
        }
    };

    let nav_app = app.clone();
    let nav_label = label.clone();
    let builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(url))
        .devtools(cfg!(debug_assertions))
        .on_navigation(move |new_url| {
            let _ = nav_app.emit(
                BROWSER_NAV,
                BrowserNavPayload {
                    label: nav_label.clone(),
                    url: new_url.to_string(),
                },
            );
            true
        });

    if let Err(e) = window.add_child(
        builder,
        LogicalPosition::new(bounds.x, bounds.y),
        LogicalSize::new(bounds.width, bounds.height),
    ) {
        state.browser_bounds.remove(&label);
        return Err(AppError::Internal(format!("add_child failed: {e}")));
    }

    Ok(())
}

#[tauri::command]
pub async fn browser_set_bounds(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    label: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> AppResult<()> {
    let bounds = Bounds {
        x,
        y,
        width: width.max(1.0),
        height: height.max(1.0),
    };
    let webview = webview_by_label(&app, &label)?;
    webview
        .set_position(LogicalPosition::new(bounds.x, bounds.y))
        .map_err(|e| AppError::Internal(format!("set_position: {e}")))?;
    webview
        .set_size(LogicalSize::new(bounds.width, bounds.height))
        .map_err(|e| AppError::Internal(format!("set_size: {e}")))?;
    state.browser_bounds.insert(label, bounds);
    Ok(())
}

#[tauri::command]
pub async fn browser_navigate(app: AppHandle, label: String, url: String) -> AppResult<()> {
    let url = parse_url(&url)?;
    let webview = webview_by_label(&app, &label)?;
    webview
        .navigate(url)
        .map_err(|e| AppError::Internal(format!("navigate: {e}")))?;
    Ok(())
}

#[tauri::command]
pub async fn browser_reload(app: AppHandle, label: String) -> AppResult<()> {
    let webview = webview_by_label(&app, &label)?;
    webview
        .eval("window.location.reload();")
        .map_err(|e| AppError::Internal(format!("eval reload: {e}")))?;
    Ok(())
}

#[tauri::command]
pub async fn browser_go_back(app: AppHandle, label: String) -> AppResult<()> {
    let webview = webview_by_label(&app, &label)?;
    webview
        .eval("window.history.back();")
        .map_err(|e| AppError::Internal(format!("eval back: {e}")))?;
    Ok(())
}

#[tauri::command]
pub async fn browser_go_forward(app: AppHandle, label: String) -> AppResult<()> {
    let webview = webview_by_label(&app, &label)?;
    webview
        .eval("window.history.forward();")
        .map_err(|e| AppError::Internal(format!("eval forward: {e}")))?;
    Ok(())
}

#[tauri::command]
pub async fn browser_close(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    label: String,
) -> AppResult<()> {
    if let Ok(webview) = webview_by_label(&app, &label) {
        let _ = webview.close();
    }
    state.browser_bounds.remove(&label);
    state.browser_hidden_snapshot.remove(&label);
    Ok(())
}

#[tauri::command]
pub async fn browser_set_visible(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    label: String,
    visible: bool,
) -> AppResult<()> {
    let webview = webview_by_label(&app, &label)?;

    if visible {
        if let Some((_, original)) = state.browser_hidden_snapshot.remove(&label) {
            webview
                .set_position(LogicalPosition::new(original.x, original.y))
                .map_err(|e| AppError::Internal(format!("restore set_position: {e}")))?;
            webview
                .set_size(LogicalSize::new(original.width, original.height))
                .map_err(|e| AppError::Internal(format!("restore set_size: {e}")))?;
            state.browser_bounds.insert(label, original);
        }
    } else {
        if let Some(current) = state.browser_bounds.get(&label).map(|b| *b) {
            state.browser_hidden_snapshot.insert(label.clone(), current);
        }
        webview
            .set_position(LogicalPosition::new(-100_000.0, -100_000.0))
            .map_err(|e| AppError::Internal(format!("hide set_position: {e}")))?;
        webview
            .set_size(LogicalSize::new(1.0, 1.0))
            .map_err(|e| AppError::Internal(format!("hide set_size: {e}")))?;
    }
    Ok(())
}

/// Opens DevTools for a browser webview. DevTools is a debug-only facility:
/// in release builds the command is compiled to a no-op so the renderer
/// cannot open inspector tooling against production webviews.
#[tauri::command]
pub async fn browser_open_devtools(app: AppHandle, label: String) -> AppResult<()> {
    #[cfg(debug_assertions)]
    {
        let webview = webview_by_label(&app, &label)?;
        webview.open_devtools();
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = (&app, &label);
    }
    Ok(())
}

/// Closes DevTools for a browser webview. No-op in release builds — see
/// [`browser_open_devtools`].
#[tauri::command]
pub async fn browser_close_devtools(app: AppHandle, label: String) -> AppResult<()> {
    #[cfg(debug_assertions)]
    {
        let webview = webview_by_label(&app, &label)?;
        webview.close_devtools();
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = (&app, &label);
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_find_in_page(app: AppHandle, label: String, query: String) -> AppResult<()> {
    let webview = webview_by_label(&app, &label)?;
    // Serialize as a JSON string literal so any character (quotes,
    // backslashes, newlines) is escaped into valid JavaScript. A raw
    // newline would otherwise produce a SyntaxError that the catch
    // swallows, making the search silently do nothing.
    let arg = serde_json::to_string(&query)
        .map_err(|e| AppError::Internal(format!("serialize query: {e}")))?;
    let js = format!(
        "try {{ window.find({arg}, false, false, true, false, true, false); }} catch (e) {{}}"
    );
    webview
        .eval(&js)
        .map_err(|e| AppError::Internal(format!("eval find: {e}")))?;
    Ok(())
}

/// Open a URL in a separate top-level browser window.
///
/// Top-level webviews render reliably on every platform (unlike embedded
/// child webviews, whose positioning is broken on Linux/Wayland), and an
/// external window is not subject to iframe embedding restrictions
/// (`X-Frame-Options` / `frame-ancestors`) — so sites like google.com that
/// refuse to be framed still work here. This backs the browser pane's
/// "open in window" button.
#[tauri::command]
pub async fn browser_open_window(app: AppHandle, url: String) -> AppResult<()> {
    let url = parse_url(&url)?;
    let n = BROWSER_WINDOW_COUNTER.fetch_add(1, Ordering::Relaxed);
    let label = format!("browser-window-{n}");
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url))
        .title("Browser")
        .inner_size(1100.0, 800.0)
        .build()
        .map_err(|e| AppError::Internal(format!("open browser window: {e}")))?;
    Ok(())
}

// ---------- Bookmarks ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Bookmark {
    pub id: i64,
    pub project_id: String,
    pub title: String,
    pub url: String,
    pub sort_order: i64,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct NewBookmark {
    pub project_id: String,
    pub title: String,
    pub url: String,
}

#[tauri::command]
pub async fn browser_list_bookmarks(
    state: tauri::State<'_, Arc<AppState>>,
    project_id: String,
) -> AppResult<Vec<Bookmark>> {
    let rows = sqlx::query(
        "SELECT id, project_id, title, url, sort_order, created_at
         FROM browser_bookmarks WHERE project_id = ?
         ORDER BY sort_order ASC, created_at ASC",
    )
    .bind(&project_id)
    .fetch_all(&state.db)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| Bookmark {
            id: r.get("id"),
            project_id: r.get("project_id"),
            title: r.get("title"),
            url: r.get("url"),
            sort_order: r.get("sort_order"),
            created_at: r.get("created_at"),
        })
        .collect())
}

#[tauri::command]
pub async fn browser_create_bookmark(
    state: tauri::State<'_, Arc<AppState>>,
    input: NewBookmark,
) -> AppResult<Bookmark> {
    let row = sqlx::query(
        "INSERT INTO browser_bookmarks (project_id, title, url, sort_order)
         VALUES (?, ?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM browser_bookmarks WHERE project_id = ?), 0))
         RETURNING id, project_id, title, url, sort_order, created_at",
    )
    .bind(&input.project_id)
    .bind(&input.title)
    .bind(&input.url)
    .bind(&input.project_id)
    .fetch_one(&state.db)
    .await?;
    Ok(Bookmark {
        id: row.get("id"),
        project_id: row.get("project_id"),
        title: row.get("title"),
        url: row.get("url"),
        sort_order: row.get("sort_order"),
        created_at: row.get("created_at"),
    })
}

#[tauri::command]
pub async fn browser_delete_bookmark(
    state: tauri::State<'_, Arc<AppState>>,
    id: i64,
) -> AppResult<()> {
    sqlx::query("DELETE FROM browser_bookmarks WHERE id = ?")
        .bind(id)
        .execute(&state.db)
        .await?;
    Ok(())
}

// ---------- History ----------

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct HistoryEntry {
    pub id: i64,
    pub project_id: String,
    pub url: String,
    pub title: Option<String>,
    pub visit_count: i64,
    pub last_visited_at: String,
}

#[tauri::command]
pub async fn browser_list_history(
    state: tauri::State<'_, Arc<AppState>>,
    project_id: String,
    limit: Option<i64>,
) -> AppResult<Vec<HistoryEntry>> {
    let limit = limit.unwrap_or(200).clamp(1, 1000);
    let rows = sqlx::query(
        "SELECT id, project_id, url, title, visit_count, last_visited_at
         FROM browser_history WHERE project_id = ?
         ORDER BY last_visited_at DESC LIMIT ?",
    )
    .bind(&project_id)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| HistoryEntry {
            id: r.get("id"),
            project_id: r.get("project_id"),
            url: r.get("url"),
            title: r.get("title"),
            visit_count: r.get("visit_count"),
            last_visited_at: r.get("last_visited_at"),
        })
        .collect())
}

#[tauri::command]
pub async fn browser_record_visit(
    state: tauri::State<'_, Arc<AppState>>,
    project_id: String,
    url: String,
    title: Option<String>,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO browser_history (project_id, url, title, visit_count, last_visited_at)
         VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
         ON CONFLICT(project_id, url) DO UPDATE SET
             visit_count = visit_count + 1,
             last_visited_at = CURRENT_TIMESTAMP,
             title = COALESCE(excluded.title, browser_history.title)",
    )
    .bind(&project_id)
    .bind(&url)
    .bind(&title)
    .execute(&state.db)
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn browser_clear_history(
    state: tauri::State<'_, Arc<AppState>>,
    project_id: String,
) -> AppResult<()> {
    sqlx::query("DELETE FROM browser_history WHERE project_id = ?")
        .bind(&project_id)
        .execute(&state.db)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_url_accepts_full_https() {
        let u = parse_url("https://github.com").expect("parse");
        assert_eq!(u.scheme(), "https");
    }

    #[test]
    fn parse_url_defaults_to_https_for_bare_host() {
        let u = parse_url("github.com").expect("parse");
        assert_eq!(u.scheme(), "https");
        assert_eq!(u.host_str(), Some("github.com"));
    }

    #[test]
    fn parse_url_rejects_garbage() {
        assert!(parse_url("ht tp://x x").is_err());
    }
}
