use async_trait::async_trait;
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tokio::sync::mpsc::Sender;

use crate::ai::provider::{
    validate_base_url, AIProvider, ChatChunk, ChatMessage, ChatRequest, ContentBlock,
    ProviderConfig, StopReason, TurnResult,
};
use crate::error::{AppError, AppResult};

const ANTHROPIC_VERSION: &str = "2023-06-01";
const DEFAULT_BASE_URL: &str = "https://api.anthropic.com";

pub struct AnthropicProvider {
    base_url: String,
    api_key: String,
    client: reqwest::Client,
}

impl AnthropicProvider {
    pub fn new(cfg: &ProviderConfig) -> Self {
        Self {
            base_url: cfg
                .base_url
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| DEFAULT_BASE_URL.to_string()),
            api_key: cfg.api_key.clone().unwrap_or_default(),
            client: reqwest::Client::new(),
        }
    }
}

/// Map internal messages onto Anthropic's wire format. Anthropic only accepts
/// the "user" and "assistant" roles; our internal model uses a separate "tool"
/// role for messages carrying `tool_result` blocks, which the Anthropic API
/// expects to be delivered inside a "user" message. Sending `role: "tool"`
/// verbatim makes Anthropic reject every tool-use turn with HTTP 400.
fn to_anthropic_messages(messages: &[ChatMessage]) -> Vec<Value> {
    messages
        .iter()
        .map(|m| {
            let role = if m.role == "tool" {
                "user"
            } else {
                m.role.as_str()
            };
            json!({ "role": role, "content": m.content })
        })
        .collect()
}

/// In-flight content block being assembled from streamed deltas.
enum BlockAccum {
    Text(String),
    ToolUse {
        id: String,
        name: String,
        json: String,
    },
}

#[async_trait]
impl AIProvider for AnthropicProvider {
    fn supports_tools(&self) -> bool {
        true
    }

    async fn chat_turn(&self, req: ChatRequest, tx: &Sender<ChatChunk>) -> AppResult<TurnResult> {
        if self.api_key.trim().is_empty() {
            return Err(AppError::Ai("Anthropic API key is not set".into()));
        }
        validate_base_url(&self.base_url)?;

        let mut body = json!({
            "model": req.model,
            "max_tokens": req.max_tokens,
            "messages": to_anthropic_messages(&req.messages),
            "stream": true,
        });
        if let Some(sys) = &req.system {
            body["system"] = json!(sys);
        }
        if !req.tools.is_empty() {
            body["tools"] = json!(req.tools);
        }

        let url = format!("{}/v1/messages", self.base_url.trim_end_matches('/'));
        let resp = self
            .client
            .post(&url)
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .header("content-type", "application/json")
            .json(&body)
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Ai(format!("Anthropic {status}: {text}")));
        }

        let mut stream = resp.bytes_stream().eventsource();
        let mut blocks: Vec<BlockAccum> = Vec::new();
        let mut stop_reason = StopReason::EndTurn;
        let mut tokens_in: Option<i64> = None;
        let mut tokens_out: Option<i64> = None;

        while let Some(event) = stream.next().await {
            let event = event.map_err(|e| AppError::Ai(format!("SSE error: {e}")))?;
            if event.data.is_empty() {
                continue;
            }
            let v: Value = match serde_json::from_str(&event.data) {
                Ok(v) => v,
                Err(_) => continue,
            };
            match v.get("type").and_then(Value::as_str) {
                Some("message_start") => {
                    tokens_in = v
                        .pointer("/message/usage/input_tokens")
                        .and_then(Value::as_i64);
                }
                Some("content_block_start") => {
                    let cb = &v["content_block"];
                    match cb.get("type").and_then(Value::as_str) {
                        Some("text") => blocks.push(BlockAccum::Text(String::new())),
                        Some("tool_use") => blocks.push(BlockAccum::ToolUse {
                            id: cb["id"].as_str().unwrap_or_default().to_string(),
                            name: cb["name"].as_str().unwrap_or_default().to_string(),
                            json: String::new(),
                        }),
                        _ => blocks.push(BlockAccum::Text(String::new())),
                    }
                }
                Some("content_block_delta") => {
                    let Some(idx) = v["index"].as_u64() else {
                        continue;
                    };
                    let idx = idx as usize;
                    let delta = &v["delta"];
                    match delta.get("type").and_then(Value::as_str) {
                        Some("text_delta") => {
                            let text = delta["text"].as_str().unwrap_or_default();
                            if let Some(BlockAccum::Text(buf)) = blocks.get_mut(idx) {
                                buf.push_str(text);
                            }
                            if tx
                                .send(ChatChunk::Delta {
                                    text: text.to_string(),
                                })
                                .await
                                .is_err()
                            {
                                break;
                            }
                        }
                        Some("input_json_delta") => {
                            let partial = delta["partial_json"].as_str().unwrap_or_default();
                            if let Some(BlockAccum::ToolUse { json, .. }) = blocks.get_mut(idx) {
                                json.push_str(partial);
                            }
                        }
                        _ => {}
                    }
                }
                Some("message_delta") => {
                    if let Some(reason) = v.pointer("/delta/stop_reason").and_then(Value::as_str) {
                        if reason == "tool_use" {
                            stop_reason = StopReason::ToolUse;
                        }
                    }
                    tokens_out = v.pointer("/usage/output_tokens").and_then(Value::as_i64);
                }
                Some("error") => {
                    let msg = v
                        .pointer("/error/message")
                        .and_then(Value::as_str)
                        .unwrap_or("unknown stream error");
                    return Err(AppError::Ai(format!("Anthropic stream error: {msg}")));
                }
                _ => {}
            }
        }

        let mut out: Vec<ContentBlock> = Vec::with_capacity(blocks.len());
        for b in blocks {
            match b {
                BlockAccum::Text(text) => {
                    if !text.is_empty() {
                        out.push(ContentBlock::Text { text });
                    }
                }
                BlockAccum::ToolUse { id, name, json } => {
                    let input: Value = if json.trim().is_empty() {
                        json!({})
                    } else {
                        serde_json::from_str(&json)
                            .map_err(|e| AppError::Ai(format!("invalid tool input JSON: {e}")))?
                    };
                    let send_failed = tx
                        .send(ChatChunk::ToolUse {
                            id: id.clone(),
                            name: name.clone(),
                            input: input.clone(),
                        })
                        .await
                        .is_err();
                    out.push(ContentBlock::ToolUse { id, name, input });
                    if send_failed {
                        break;
                    }
                }
            }
        }

        Ok(TurnResult {
            blocks: out,
            tokens_in,
            tokens_out,
            stop_reason,
        })
    }
}
