use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

use crate::error::{AppError, AppResult};

/// MCP protocol revision this client speaks. Pinned for v1 — the spec is
/// still evolving and newer revisions may change the handshake.
const MCP_PROTOCOL_VERSION: &str = "2024-11-05";

/// Upper bound for a single JSON-RPC round-trip. A stalled MCP server must
/// not hang a `request()` (and therefore a Tauri command) indefinitely.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerConfig {
    pub id: String,
    pub label: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpTool {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub input_schema: Value,
}

/// Outcome delivered to a waiting `request()` by the reader task.
type ResponseResult = AppResult<Value>;

/// Map of in-flight request id -> the channel that wakes its `request()` call.
type Pending = Arc<Mutex<HashMap<i64, oneshot::Sender<ResponseResult>>>>;

pub struct McpClient {
    pub server_id: String,
    /// Write side of the child's stdin. Separate from the read side so a
    /// blocked write never serializes against an in-flight read.
    stdin: Mutex<ChildStdin>,
    /// Owns the child handle purely so it is killed on drop / shutdown.
    child: Mutex<Child>,
    /// Waiters keyed by JSON-RPC id; the reader task fulfills these.
    pending: Pending,
    next_id: AtomicI64,
    tools: Mutex<Vec<McpTool>>,
}

impl McpClient {
    /// Spawn the server process, run the MCP handshake, and fetch its tools.
    pub async fn connect(cfg: &McpServerConfig) -> AppResult<Arc<McpClient>> {
        let mut cmd = Command::new(&cfg.command);
        cmd.args(&cfg.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        for (k, v) in &cfg.env {
            cmd.env(k, v);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| AppError::Mcp(format!("spawn {}: {e}", cfg.command)))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::Mcp("missing stdin".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::Mcp("missing stdout".into()))?;

        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));

        // Dedicated background reader: owns stdout, reads every JSON-RPC line,
        // and dispatches each response to the matching waiter by id. This is
        // what makes concurrent `request()` calls correct — no call can
        // consume another call's response.
        tokio::spawn(reader_loop(BufReader::new(stdout), pending.clone()));

        let client = Arc::new(McpClient {
            server_id: cfg.id.clone(),
            stdin: Mutex::new(stdin),
            child: Mutex::new(child),
            pending,
            next_id: AtomicI64::new(1),
            tools: Mutex::new(Vec::new()),
        });

        client
            .request(
                "initialize",
                json!({
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": { "name": "tmuxclone", "version": "0.2.0" },
                }),
            )
            .await?;
        client
            .notify("notifications/initialized", json!({}))
            .await?;

        let listed = client.request("tools/list", json!({})).await?;
        let tools = parse_tools(&listed);
        *client.tools.lock().await = tools;

        Ok(client)
    }

    pub async fn tools(&self) -> Vec<McpTool> {
        self.tools.lock().await.clone()
    }

    /// Send a JSON-RPC request and block until the matching response arrives.
    ///
    /// Registers a oneshot waiter under a fresh id, writes the request under
    /// the stdin lock, then awaits the reader task's dispatch. Concurrent
    /// calls are fully correct: each call only ever sees its own response.
    async fn request(&self, method: &str, params: Value) -> AppResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });

        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        if let Err(e) = self.write_line(&payload).await {
            // Roll back the registration so a failed write leaves no leak.
            self.pending.lock().await.remove(&id);
            return Err(AppError::Mcp(format!("write {method}: {e}")));
        }

        let v = match tokio::time::timeout(REQUEST_TIMEOUT, rx).await {
            Ok(Ok(result)) => result?,
            // Reader task dropped the sender (EOF / reader gone).
            Ok(Err(_)) => {
                return Err(AppError::Mcp(format!(
                    "server closed stdout during {method}"
                )));
            }
            Err(_) => {
                self.pending.lock().await.remove(&id);
                return Err(AppError::Mcp(format!(
                    "timed out after {}s waiting for {method}",
                    REQUEST_TIMEOUT.as_secs()
                )));
            }
        };

        if let Some(err) = v.get("error") {
            let msg = err
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("unknown error");
            return Err(AppError::Mcp(format!("{method}: {msg}")));
        }
        Ok(v.get("result").cloned().unwrap_or(Value::Null))
    }

    async fn notify(&self, method: &str, params: Value) -> AppResult<()> {
        let payload = json!({ "jsonrpc": "2.0", "method": method, "params": params });
        self.write_line(&payload)
            .await
            .map_err(|e| AppError::Mcp(format!("notify {method}: {e}")))?;
        Ok(())
    }

    /// Serialize one JSON-RPC message and write it to stdin under the write
    /// lock. The write lock only guards the write side, never a read.
    async fn write_line(&self, payload: &Value) -> std::io::Result<()> {
        let line = format!("{payload}\n");
        let mut stdin = self.stdin.lock().await;
        stdin.write_all(line.as_bytes()).await?;
        stdin.flush().await?;
        Ok(())
    }

    /// Invoke a tool. Returns the flattened text result and an error flag.
    pub async fn call_tool(&self, name: &str, args: Value) -> AppResult<(String, bool)> {
        let result = self
            .request("tools/call", json!({ "name": name, "arguments": args }))
            .await?;
        let is_error = result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let text = result
            .get("content")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|c| match c.get("type").and_then(Value::as_str) {
                        Some("text") => c.get("text").and_then(Value::as_str).map(str::to_string),
                        _ => Some(c.to_string()),
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
        Ok((text, is_error))
    }

    pub async fn shutdown(&self) {
        let mut child = self.child.lock().await;
        let _ = child.start_kill();
    }
}

/// Background task that owns the child's stdout. It reads every JSON-RPC line
/// and routes each response to the matching waiter via the pending map.
/// Notifications (no `id`) and unparseable lines are ignored, as before.
///
/// On EOF or a read error every still-pending waiter is failed so no
/// `request()` is left hanging.
async fn reader_loop<R>(mut stdout: R, pending: Pending)
where
    R: AsyncBufReadExt + Unpin,
{
    let mut buf = String::new();
    loop {
        buf.clear();
        match stdout.read_line(&mut buf).await {
            Ok(0) => {
                fail_all_pending(&pending, "server closed stdout").await;
                return;
            }
            Ok(_) => {}
            Err(e) => {
                fail_all_pending(&pending, &format!("read error: {e}")).await;
                return;
            }
        }
        let trimmed = buf.trim();
        if trimmed.is_empty() {
            continue;
        }
        let v: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(_) => continue,
        };
        // Notifications carry no id — nothing to dispatch.
        let Some(id) = v.get("id").and_then(Value::as_i64) else {
            continue;
        };
        if let Some(tx) = pending.lock().await.remove(&id) {
            // A dropped receiver (e.g. timed-out caller) is fine to ignore.
            let _ = tx.send(Ok(v));
        }
    }
}

/// Fail every outstanding waiter with an MCP error so callers don't hang.
async fn fail_all_pending(pending: &Pending, reason: &str) {
    let mut map = pending.lock().await;
    for (_, tx) in map.drain() {
        let _ = tx.send(Err(AppError::Mcp(reason.to_string())));
    }
}

fn parse_tools(listed: &Value) -> Vec<McpTool> {
    listed
        .get("tools")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|t| {
                    let name = t.get("name").and_then(Value::as_str)?.to_string();
                    Some(McpTool {
                        name,
                        description: t
                            .get("description")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                        input_schema: t
                            .get("inputSchema")
                            .cloned()
                            .unwrap_or_else(|| json!({ "type": "object" })),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    // MCP's `tools/list` uses camelCase `inputSchema`; our `McpTool` uses
    // snake_case `input_schema`. The mapping must happen in `parse_tools`
    // or every tool reaches the model with an empty schema.
    #[test]
    fn parse_tools_maps_input_schema_from_camel_case() {
        let listed = json!({
            "tools": [{
                "name": "read_file",
                "description": "Read a file",
                "inputSchema": { "type": "object", "properties": { "path": {} } }
            }]
        });
        let tools = parse_tools(&listed);
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].name, "read_file");
        assert_eq!(tools[0].input_schema["type"], "object");
    }

    #[test]
    fn parse_tools_defaults_schema_when_absent() {
        let listed = json!({ "tools": [{ "name": "noop" }] });
        let tools = parse_tools(&listed);
        assert_eq!(tools[0].input_schema["type"], "object");
    }

    #[test]
    fn parse_tools_handles_missing_tools_key() {
        assert!(parse_tools(&json!({})).is_empty());
    }
}
