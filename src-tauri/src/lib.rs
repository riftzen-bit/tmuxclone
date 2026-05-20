mod ai;
mod ai_launcher;
mod ai_roles;
mod browser;
mod commands;
mod db;
mod detect;
mod error;
mod events;
mod fs_ops;
mod git;
mod pty;
mod state;

use std::sync::Arc;
use tauri::{Manager, RunEvent};

use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let app_data_dir = handle.path().app_data_dir().expect("missing app_data_dir");
            std::fs::create_dir_all(&app_data_dir).expect("create app_data_dir");
            let db_path = app_data_dir.join("tmuxclone.db");

            let pool =
                tauri::async_runtime::block_on(crate::db::init(&db_path)).expect("db init failed");

            let app_state = Arc::new(AppState::new(pool));
            if let Err(e) =
                tauri::async_runtime::block_on(crate::state::refresh_allowed_roots(&app_state))
            {
                tracing::error!(error = %e, "failed to refresh allowed roots at startup");
            }
            handle.manage(app_state);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::spawn_pty,
            commands::write_pty,
            commands::resize_pty,
            commands::kill_pty,
            commands::list_projects,
            commands::create_project,
            commands::update_project,
            commands::delete_project,
            commands::list_tabs,
            commands::save_tab,
            commands::delete_tab,
            commands::list_presets,
            commands::load_settings,
            commands::save_settings,
            commands::get_app_state,
            commands::set_app_state,
            commands::detect_tools,
            commands::open_external_terminal,
            commands::list_ai_roles,
            commands::resolve_ai_role_launch,
            commands::git_status,
            commands::export_workspace,
            commands::import_workspace,
            fs_ops::list_dir,
            fs_ops::read_text_file,
            fs_ops::write_text_file,
            fs_ops::search_in_files,
            fs_ops::watch_directory,
            fs_ops::unwatch_directory,
            fs_ops::git_changed_files,
            fs_ops::git_file_diff,
            fs_ops::create_file,
            fs_ops::create_dir,
            fs_ops::delete_path,
            fs_ops::rename_path,
            browser::browser_spawn,
            browser::browser_set_bounds,
            browser::browser_navigate,
            browser::browser_reload,
            browser::browser_go_back,
            browser::browser_go_forward,
            browser::browser_close,
            browser::browser_set_visible,
            browser::browser_open_devtools,
            browser::browser_close_devtools,
            browser::browser_find_in_page,
            browser::browser_open_window,
            browser::browser_list_bookmarks,
            browser::browser_create_bookmark,
            browser::browser_delete_bookmark,
            browser::browser_list_history,
            browser::browser_record_visit,
            browser::browser_clear_history,
            ai::commands::ai_list_providers,
            ai::commands::ai_save_provider,
            ai::commands::ai_delete_provider,
            ai::commands::ai_test_provider,
            ai::commands::ai_list_conversations,
            ai::commands::ai_create_conversation,
            ai::commands::ai_rename_conversation,
            ai::commands::ai_delete_conversation,
            ai::commands::ai_list_messages,
            ai::commands::ai_get_conversation,
            ai::commands::ai_send_message,
            ai::commands::ai_cancel_stream,
            ai::commands::mcp_list_servers,
            ai::commands::mcp_save_server,
            ai::commands::mcp_delete_server,
            ai::commands::mcp_start_server,
            ai::commands::mcp_stop_server,
            ai::commands::mcp_list_tools,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::ExitRequested { .. } = event {
                if let Some(state) = app.try_state::<Arc<AppState>>() {
                    state.ptys.kill_all();
                }
            }
        });
}
