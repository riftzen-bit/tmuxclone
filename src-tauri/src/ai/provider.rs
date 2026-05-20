use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, ToSocketAddrs};
use tokio::sync::mpsc::Sender;

use crate::error::{AppError, AppResult};

/// Default cap on output tokens per turn when a provider needs one.
pub const DEFAULT_MAX_TOKENS: u32 = 4096;

/// Hard limit on agentic tool-calling loops, so a misbehaving model that
/// keeps requesting tools can't spin forever and burn the user's budget.
pub const MAX_TOOL_ITERATIONS: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    Claude,
    Ollama,
    OpenaiCompat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderConfig {
    pub id: String,
    pub kind: ProviderKind,
    pub label: String,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub api_key: Option<String>,
    pub default_model: String,
}

/// One structured block of message content. Mirrors the Anthropic content
/// block shape, which the other providers are converted to/from.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ContentBlock {
    Text {
        text: String,
    },
    ToolUse {
        id: String,
        name: String,
        input: serde_json::Value,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
        #[serde(default)]
        is_error: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String, // "user" | "assistant"
    pub content: Vec<ContentBlock>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolDef {
    pub name: String,
    pub description: String,
    pub input_schema: serde_json::Value,
}

#[derive(Debug, Clone)]
pub struct ChatRequest {
    pub model: String,
    pub system: Option<String>,
    pub messages: Vec<ChatMessage>,
    pub tools: Vec<ToolDef>,
    pub max_tokens: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    EndTurn,
    ToolUse,
}

/// Result of a single provider turn: the full assistant message and whether
/// the model wants to call tools (which drives the agentic loop).
#[derive(Debug, Clone)]
pub struct TurnResult {
    pub blocks: Vec<ContentBlock>,
    pub tokens_in: Option<i64>,
    pub tokens_out: Option<i64>,
    pub stop_reason: StopReason,
}

/// Streaming chunk emitted live to the frontend as `ai://stream` events.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ChatChunk {
    Delta {
        text: String,
    },
    ToolUse {
        id: String,
        name: String,
        input: serde_json::Value,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
        is_error: bool,
    },
    Done,
    Error {
        message: String,
    },
}

#[async_trait]
pub trait AIProvider: Send + Sync {
    /// Run one provider turn, streaming text deltas through `tx`, and return
    /// the fully assembled assistant message for persistence + loop control.
    async fn chat_turn(&self, req: ChatRequest, tx: &Sender<ChatChunk>) -> AppResult<TurnResult>;

    /// Whether this provider can use MCP tools. Ollama is chat-only in v1.
    fn supports_tools(&self) -> bool;
}

pub fn build_provider(cfg: &ProviderConfig) -> Box<dyn AIProvider> {
    match cfg.kind {
        ProviderKind::Claude => Box::new(super::anthropic::AnthropicProvider::new(cfg)),
        ProviderKind::Ollama => Box::new(super::ollama::OllamaProvider::new(cfg)),
        ProviderKind::OpenaiCompat => Box::new(super::openai::OpenAiProvider::new(cfg)),
    }
}

/// Reject a destination IP if it points at a host that must never be reached
/// from an attacker-controlled `base_url`: link-local space (which includes
/// the cloud-metadata endpoint 169.254.169.254) and IPv6 link-local. Loopback
/// is intentionally allowed so a locally-run Ollama instance keeps working.
fn is_blocked_ip(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_link_local(),
        IpAddr::V6(v6) => {
            // IPv6 link-local is fe80::/10.
            (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

/// Validate a provider `base_url` before issuing a request against it. The
/// `base_url` comes from DB config and fully controls the HTTP target, so an
/// attacker who can write config could otherwise pivot to internal/metadata
/// endpoints (SSRF). Rejects non-http(s) schemes and any host that resolves
/// to a link-local / cloud-metadata address.
pub fn validate_base_url(base_url: &str) -> AppResult<()> {
    let parsed =
        url::Url::parse(base_url).map_err(|e| AppError::Ai(format!("invalid base_url: {e}")))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(AppError::Ai(format!(
                "base_url scheme '{other}' is not allowed"
            )))
        }
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::Ai("base_url has no host".into()))?;

    // A literal IP host is checked directly; a name host is resolved and every
    // candidate address is checked, so a name that maps to metadata is blocked.
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_blocked_ip(&ip) {
            return Err(AppError::Ai(format!("base_url host {ip} is not allowed")));
        }
        return Ok(());
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    let addrs = (host, port)
        .to_socket_addrs()
        .map_err(|e| AppError::Ai(format!("base_url host '{host}' did not resolve: {e}")))?;
    for addr in addrs {
        if is_blocked_ip(&addr.ip()) {
            return Err(AppError::Ai(format!(
                "base_url host '{host}' resolves to a blocked address"
            )));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // The Anthropic provider sends `ChatMessage`/`ContentBlock` straight onto
    // the wire — if the serde shape drifts from Anthropic's content-block
    // schema, every Claude request silently breaks. Pin the wire format.
    #[test]
    fn text_block_serializes_to_anthropic_shape() {
        let v = serde_json::to_value(ContentBlock::Text { text: "hi".into() }).unwrap();
        assert_eq!(v["type"], "text");
        assert_eq!(v["text"], "hi");
    }

    #[test]
    fn tool_result_uses_snake_case_wire_fields() {
        let v = serde_json::to_value(ContentBlock::ToolResult {
            tool_use_id: "tu_1".into(),
            content: "done".into(),
            is_error: true,
        })
        .unwrap();
        assert_eq!(v["type"], "tool_result");
        assert_eq!(v["tool_use_id"], "tu_1");
        assert_eq!(v["is_error"], true);
    }

    #[test]
    fn tool_use_block_round_trips() {
        let block = ContentBlock::ToolUse {
            id: "tu_1".into(),
            name: "read_file".into(),
            input: json!({ "path": "/etc/hosts" }),
        };
        let restored: ContentBlock =
            serde_json::from_str(&serde_json::to_string(&block).unwrap()).unwrap();
        match restored {
            ContentBlock::ToolUse { id, name, input } => {
                assert_eq!(id, "tu_1");
                assert_eq!(name, "read_file");
                assert_eq!(input["path"], "/etc/hosts");
            }
            _ => panic!("expected tool_use"),
        }
    }

    #[test]
    fn provider_kind_deserializes_snake_case() {
        let k: ProviderKind = serde_json::from_str("\"openai_compat\"").unwrap();
        assert_eq!(k, ProviderKind::OpenaiCompat);
    }
}
