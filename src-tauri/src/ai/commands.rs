use std::collections::HashMap;
use std::sync::Arc;

use serde::Serialize;
use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc::channel;
use uuid::Uuid;

use crate::ai::conversation::{self, AIConversation, Conversation, Message, NewConversation};
use crate::ai::mcp::{McpClient, McpServerConfig, McpTool};
use crate::ai::provider::{
    build_provider, ChatChunk, ChatMessage, ChatRequest, ContentBlock, ProviderConfig, StopReason,
    ToolDef, DEFAULT_MAX_TOKENS, MAX_TOOL_ITERATIONS,
};
use crate::error::{AppError, AppResult};
use crate::state::AppState;

const KEY_PROVIDERS: &str = "ai.providers";
const KEY_MCP_SERVERS: &str = "ai.mcp_servers";
pub const AI_STREAM_EVENT: &str = "ai://stream";

/// OS keychain service name under which provider API keys are stored, keyed
/// by provider id. Keeping keys in the keychain — not the plaintext SQLite DB
/// — limits exposure if the DB file is copied off the machine.
const KEYRING_SERVICE: &str = "tmuxclone";

/// Bounded streaming channel capacity. A bounded channel applies backpressure
/// so a slow/blocked consumer cannot cause unbounded memory growth.
const STREAM_CHANNEL_CAP: usize = 256;

/// Per-server-id async locks serialising `mcp_start_server`. The previous
/// `remove` + async `connect` + `insert` sequence was not atomic: two
/// concurrent starts of the same id both spawned a child process, and only
/// the last `insert` was retained, leaking the others. Holding this lock for
/// the whole start path makes check-spawn-replace atomic per server id.
static MCP_START_LOCKS: std::sync::LazyLock<dashmap::DashMap<String, Arc<tokio::sync::Mutex<()>>>> =
    std::sync::LazyLock::new(dashmap::DashMap::new);

/// Persist a provider's API key in the OS keychain. Keychain failures are
/// logged, not propagated: a missing keychain entry degrades to "no key set"
/// rather than blocking the user from saving provider config.
fn store_api_key(provider_id: &str, api_key: &str) {
    match keyring::Entry::new(KEYRING_SERVICE, provider_id) {
        Ok(entry) => {
            if let Err(e) = entry.set_password(api_key) {
                tracing::warn!("failed to store api key for {provider_id}: {e}");
            }
        }
        Err(e) => tracing::warn!("failed to open keychain for {provider_id}: {e}"),
    }
}

/// Read a provider's API key back from the OS keychain. Returns `None` when no
/// entry exists or the keychain is unavailable.
fn load_api_key(provider_id: &str) -> Option<String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, provider_id).ok()?;
    match entry.get_password() {
        Ok(secret) => Some(secret),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => {
            tracing::warn!("failed to read api key for {provider_id}: {e}");
            None
        }
    }
}

/// Remove a provider's API key from the OS keychain. Errors are logged only.
fn delete_api_key(provider_id: &str) {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, provider_id) {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => tracing::warn!("failed to delete api key for {provider_id}: {e}"),
        }
    }
}

/// Event payload streamed to the frontend during a chat turn.
#[derive(Serialize, Clone)]
struct StreamEvent {
    stream_id: String,
    #[serde(flatten)]
    chunk: ChatChunk,
}

// ---------- app_state JSON helpers ----------

async fn load_json<T: serde::de::DeserializeOwned + Default>(
    db: &SqlitePool,
    key: &str,
) -> AppResult<T> {
    let row: Option<(String,)> = sqlx::query_as("SELECT value FROM app_state WHERE key = ?")
        .bind(key)
        .fetch_optional(db)
        .await?;
    match row {
        Some((s,)) => {
            serde_json::from_str(&s).map_err(|e| AppError::Internal(format!("parse {key}: {e}")))
        }
        None => Ok(T::default()),
    }
}

async fn save_json<T: Serialize>(db: &SqlitePool, key: &str, value: &T) -> AppResult<()> {
    let json = serde_json::to_string(value)
        .map_err(|e| AppError::Internal(format!("serialize {key}: {e}")))?;
    sqlx::query(
        "INSERT INTO app_state (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(key)
    .bind(&json)
    .execute(db)
    .await?;
    Ok(())
}

/// Load provider configs from the DB and repopulate each `api_key` from the
/// OS keychain. The DB only ever holds a blanked `api_key`; the frontend still
/// receives the real key so its config UI is unchanged.
async fn load_providers(db: &SqlitePool) -> AppResult<Vec<ProviderConfig>> {
    let mut providers: Vec<ProviderConfig> = load_json(db, KEY_PROVIDERS).await?;
    for p in providers.iter_mut() {
        p.api_key = load_api_key(&p.id);
    }
    Ok(providers)
}

async fn load_mcp_servers(db: &SqlitePool) -> AppResult<Vec<McpServerConfig>> {
    load_json(db, KEY_MCP_SERVERS).await
}

// ---------- Provider commands ----------

#[tauri::command]
pub async fn ai_list_providers(
    state: tauri::State<'_, Arc<AppState>>,
) -> AppResult<Vec<ProviderConfig>> {
    load_providers(&state.db).await
}

/// Persist provider configs, moving every `api_key` into the OS keychain and
/// writing only blanked keys to the plaintext SQLite DB. Returns the in-memory
/// list with keys intact for the caller to hand back to the frontend.
async fn save_providers(
    db: &SqlitePool,
    providers: Vec<ProviderConfig>,
) -> AppResult<Vec<ProviderConfig>> {
    let mut for_db: Vec<ProviderConfig> = providers.clone();
    for p in for_db.iter_mut() {
        if let Some(key) = p.api_key.take() {
            store_api_key(&p.id, &key);
        }
    }
    save_json(db, KEY_PROVIDERS, &for_db).await?;
    Ok(providers)
}

#[tauri::command]
pub async fn ai_save_provider(
    state: tauri::State<'_, Arc<AppState>>,
    provider: ProviderConfig,
) -> AppResult<Vec<ProviderConfig>> {
    let mut providers = load_providers(&state.db).await?;
    match providers.iter_mut().find(|p| p.id == provider.id) {
        Some(existing) => *existing = provider,
        None => providers.push(provider),
    }
    save_providers(&state.db, providers).await
}

#[tauri::command]
pub async fn ai_delete_provider(
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<Vec<ProviderConfig>> {
    let mut providers = load_providers(&state.db).await?;
    providers.retain(|p| p.id != id);
    delete_api_key(&id);
    save_providers(&state.db, providers).await
}

#[tauri::command]
pub async fn ai_test_provider(
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<String> {
    let providers = load_providers(&state.db).await?;
    let cfg = providers
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| AppError::NotFound(format!("provider {id} not found")))?;
    let provider = build_provider(&cfg);
    let (tx, _rx) = channel(1);
    let req = ChatRequest {
        model: cfg.default_model.clone(),
        system: None,
        messages: vec![ChatMessage {
            role: "user".into(),
            content: vec![ContentBlock::Text {
                text: "ping".into(),
            }],
        }],
        tools: Vec::new(),
        max_tokens: 16,
    };
    provider.chat_turn(req, &tx).await?;
    Ok(format!(
        "Connected to {} ({})",
        cfg.label, cfg.default_model
    ))
}

// ---------- Conversation commands ----------

#[tauri::command]
pub async fn ai_list_conversations(
    state: tauri::State<'_, Arc<AppState>>,
    project_id: String,
) -> AppResult<Vec<Conversation>> {
    conversation::list_conversations(&state.db, &project_id).await
}

#[tauri::command]
pub async fn ai_create_conversation(
    state: tauri::State<'_, Arc<AppState>>,
    input: NewConversation,
) -> AppResult<Conversation> {
    conversation::create_conversation(&state.db, input).await
}

#[tauri::command]
pub async fn ai_rename_conversation(
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
    title: String,
) -> AppResult<()> {
    conversation::rename_conversation(&state.db, &id, &title).await
}

#[tauri::command]
pub async fn ai_delete_conversation(
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<()> {
    conversation::delete_conversation(&state.db, &id).await
}

#[tauri::command]
pub async fn ai_list_messages(
    state: tauri::State<'_, Arc<AppState>>,
    conversation_id: String,
) -> AppResult<Vec<Message>> {
    conversation::list_messages(&state.db, &conversation_id).await
}

/// Load a single conversation by id for the frontend. Returns `None` rather
/// than an error when the id is unknown so the UI can handle a stale link.
///
/// NOTE: the orchestration spec listed the state parameter as
/// `tauri::State<'_, AppState>`, but Tauri manages `Arc<AppState>` in this
/// app (see every other command in this file) — a bare `AppState` would not
/// resolve at runtime, so `Arc<AppState>` is used to match the codebase.
#[tauri::command]
pub async fn ai_get_conversation(
    id: String,
    state: tauri::State<'_, Arc<AppState>>,
) -> AppResult<Option<AIConversation>> {
    conversation::find_conversation(&state.db, &id).await
}

#[tauri::command]
pub async fn ai_cancel_stream(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    stream_id: String,
) -> AppResult<()> {
    if let Some((_, handle)) = state.ai_streams.remove(&stream_id) {
        handle.abort();
        let _ = app.emit(
            AI_STREAM_EVENT,
            StreamEvent {
                stream_id,
                chunk: ChatChunk::Done,
            },
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn ai_send_message(
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    conversation_id: String,
    content: String,
) -> AppResult<String> {
    let conv = conversation::get_conversation(&state.db, &conversation_id).await?;
    let providers = load_providers(&state.db).await?;
    let cfg = providers
        .into_iter()
        .find(|p| p.id == conv.provider_id)
        .ok_or_else(|| AppError::NotFound(format!("provider {} not found", conv.provider_id)))?;

    // Persist the user's message before streaming begins.
    let user_blocks = vec![ContentBlock::Text { text: content }];
    conversation::insert_message(
        &state.db,
        &conversation_id,
        "user",
        &user_blocks,
        None,
        None,
    )
    .await?;

    let stream_id = Uuid::new_v4().to_string();
    let db = state.db.clone();
    let app_state = Arc::clone(&state);
    let app_handle = app.clone();
    let sid = stream_id.clone();

    // Gate the streaming work on the abort handle being registered. Without
    // this the task could finish (and run its own `ai_streams.remove` below)
    // before the outer `insert` ran, leaving a stale handle that a later
    // `ai_cancel_stream` would abort against an unrelated/finished task.
    let (registered_tx, registered_rx) = tokio::sync::oneshot::channel::<()>();

    let task = tokio::spawn(async move {
        // If the sender is dropped without signalling, registration failed —
        // proceed anyway rather than hang the turn.
        let _ = registered_rx.await;
        let result = run_conversation_turn(&app_handle, &app_state, &db, &conv, &cfg, &sid).await;
        if let Err(e) = result {
            let _ = app_handle.emit(
                AI_STREAM_EVENT,
                StreamEvent {
                    stream_id: sid.clone(),
                    chunk: ChatChunk::Error {
                        message: e.to_string(),
                    },
                },
            );
        }
        let _ = app_handle.emit(
            AI_STREAM_EVENT,
            StreamEvent {
                stream_id: sid.clone(),
                chunk: ChatChunk::Done,
            },
        );
        app_state.ai_streams.remove(&sid);
    });

    state
        .ai_streams
        .insert(stream_id.clone(), task.abort_handle());
    // Handle is now registered; release the task to begin streaming.
    let _ = registered_tx.send(());
    Ok(stream_id)
}

/// Run the agentic loop: provider turn → (if tool_use) MCP calls → repeat.
async fn run_conversation_turn(
    app: &AppHandle,
    state: &Arc<AppState>,
    db: &SqlitePool,
    conv: &Conversation,
    cfg: &ProviderConfig,
    stream_id: &str,
) -> AppResult<()> {
    let provider = build_provider(cfg);

    // Collect MCP tools from running servers, mapping each tool name back to
    // the server that owns it so tool_use results can be routed correctly.
    let mut tools: Vec<ToolDef> = Vec::new();
    let mut tool_owner: HashMap<String, String> = HashMap::new();
    if provider.supports_tools() {
        let clients: Vec<Arc<McpClient>> = state
            .mcp_clients
            .iter()
            .map(|e| Arc::clone(e.value()))
            .collect();
        for client in clients {
            for t in client.tools().await {
                tool_owner.insert(t.name.clone(), client.server_id.clone());
                tools.push(ToolDef {
                    name: t.name,
                    description: t.description,
                    input_schema: t.input_schema,
                });
            }
        }
    }

    let history = conversation::list_messages(db, &conv.id).await?;
    let messages: Vec<ChatMessage> = history
        .into_iter()
        .map(|m| ChatMessage {
            role: m.role,
            content: m.content,
        })
        .collect();

    // Trim history to the model's context window before the agentic loop.
    // list_messages above returns the FULL history; a long conversation would
    // exceed the provider's limit if sent untrimmed. In-loop growth is bounded
    // by MAX_TOOL_ITERATIONS, so trimming once here is sufficient.
    let mut budget = crate::ai::context::context_budget_for_model(&conv.model);
    if let Some(sys) = &conv.system_prompt {
        budget = budget.saturating_sub(crate::ai::context::estimate_tokens(sys));
    }
    let mut messages = crate::ai::context::trim_to_budget(messages, budget);

    let (tx, mut rx) = channel::<ChatChunk>(STREAM_CHANNEL_CAP);
    let forward_app = app.clone();
    let forward_sid = stream_id.to_string();
    let forwarder = tauri::async_runtime::spawn(async move {
        while let Some(chunk) = rx.recv().await {
            let _ = forward_app.emit(
                AI_STREAM_EVENT,
                StreamEvent {
                    stream_id: forward_sid.clone(),
                    chunk,
                },
            );
        }
    });

    let mut iterations = 0;
    loop {
        iterations += 1;
        let req = ChatRequest {
            model: conv.model.clone(),
            system: conv.system_prompt.clone(),
            messages: messages.clone(),
            tools: tools.clone(),
            max_tokens: DEFAULT_MAX_TOKENS,
        };
        let turn = provider.chat_turn(req, &tx).await?;

        conversation::insert_message(
            db,
            &conv.id,
            "assistant",
            &turn.blocks,
            turn.tokens_in,
            turn.tokens_out,
        )
        .await?;
        messages.push(ChatMessage {
            role: "assistant".into(),
            content: turn.blocks.clone(),
        });

        if turn.stop_reason != StopReason::ToolUse || iterations >= MAX_TOOL_ITERATIONS {
            break;
        }

        // Execute each requested tool and feed results back as a tool message.
        let mut results: Vec<ContentBlock> = Vec::new();
        for block in &turn.blocks {
            let ContentBlock::ToolUse { id, name, input } = block else {
                continue;
            };
            let (content, is_error) = match tool_owner.get(name) {
                Some(server_id) => match state.mcp_clients.get(server_id) {
                    Some(client) => match client.call_tool(name, input.clone()).await {
                        Ok((text, err)) => (text, err),
                        Err(e) => (e.to_string(), true),
                    },
                    None => (format!("MCP server {server_id} not running"), true),
                },
                None => (format!("unknown tool: {name}"), true),
            };
            let _ = tx
                .send(ChatChunk::ToolResult {
                    tool_use_id: id.clone(),
                    content: content.clone(),
                    is_error,
                })
                .await;
            results.push(ContentBlock::ToolResult {
                tool_use_id: id.clone(),
                content,
                is_error,
            });
        }
        if results.is_empty() {
            break;
        }
        conversation::insert_message(db, &conv.id, "tool", &results, None, None).await?;
        messages.push(ChatMessage {
            role: "tool".into(),
            content: results,
        });
    }

    drop(tx);
    let _ = forwarder.await;
    conversation::touch_conversation(db, &conv.id).await?;
    Ok(())
}

// ---------- MCP commands ----------

#[tauri::command]
pub async fn mcp_list_servers(
    state: tauri::State<'_, Arc<AppState>>,
) -> AppResult<Vec<McpServerConfig>> {
    load_mcp_servers(&state.db).await
}

#[tauri::command]
pub async fn mcp_save_server(
    state: tauri::State<'_, Arc<AppState>>,
    server: McpServerConfig,
) -> AppResult<Vec<McpServerConfig>> {
    let mut servers = load_mcp_servers(&state.db).await?;
    match servers.iter_mut().find(|s| s.id == server.id) {
        Some(existing) => *existing = server,
        None => servers.push(server),
    }
    save_json(&state.db, KEY_MCP_SERVERS, &servers).await?;
    Ok(servers)
}

#[tauri::command]
pub async fn mcp_delete_server(
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<Vec<McpServerConfig>> {
    if let Some((_, client)) = state.mcp_clients.remove(&id) {
        client.shutdown().await;
    }
    let mut servers = load_mcp_servers(&state.db).await?;
    servers.retain(|s| s.id != id);
    save_json(&state.db, KEY_MCP_SERVERS, &servers).await?;
    Ok(servers)
}

#[tauri::command]
pub async fn mcp_start_server(
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
) -> AppResult<Vec<McpTool>> {
    // Serialise concurrent starts of the same server id so the check-shutdown
    // -connect-insert sequence below cannot interleave and leak a child.
    let lock = MCP_START_LOCKS
        .entry(id.clone())
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone();
    let _guard = lock.lock().await;

    if let Some((_, client)) = state.mcp_clients.remove(&id) {
        client.shutdown().await;
    }
    let servers = load_mcp_servers(&state.db).await?;
    let cfg = servers
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| AppError::NotFound(format!("mcp server {id} not found")))?;
    let client = McpClient::connect(&cfg).await?;
    let tools = client.tools().await;
    state.mcp_clients.insert(id, client);
    Ok(tools)
}

#[tauri::command]
pub async fn mcp_stop_server(state: tauri::State<'_, Arc<AppState>>, id: String) -> AppResult<()> {
    if let Some((_, client)) = state.mcp_clients.remove(&id) {
        client.shutdown().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn mcp_list_tools(
    state: tauri::State<'_, Arc<AppState>>,
    server_id: String,
) -> AppResult<Vec<McpTool>> {
    match state.mcp_clients.get(&server_id) {
        Some(client) => Ok(client.tools().await),
        None => Ok(Vec::new()),
    }
}
