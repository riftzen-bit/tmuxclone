use async_trait::async_trait;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tokio::sync::mpsc::Sender;

use crate::ai::provider::{
    validate_base_url, AIProvider, ChatChunk, ChatMessage, ChatRequest, ContentBlock,
    ProviderConfig, StopReason, TurnResult,
};
use crate::error::{AppError, AppResult};

const DEFAULT_BASE_URL: &str = "http://localhost:11434";

pub struct OllamaProvider {
    base_url: String,
    client: reqwest::Client,
}

impl OllamaProvider {
    pub fn new(cfg: &ProviderConfig) -> Self {
        Self {
            base_url: cfg
                .base_url
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| DEFAULT_BASE_URL.to_string()),
            client: reqwest::Client::new(),
        }
    }
}

/// Ollama has no structured content blocks — flatten to plain text.
fn blocks_to_text(blocks: &[ContentBlock]) -> String {
    blocks
        .iter()
        .filter_map(|b| match b {
            ContentBlock::Text { text } => Some(text.clone()),
            ContentBlock::ToolResult { content, .. } => Some(format!("[tool result]\n{content}")),
            ContentBlock::ToolUse { .. } => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn to_ollama_messages(messages: &[ChatMessage], system: Option<&str>) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(sys) = system {
        out.push(json!({ "role": "system", "content": sys }));
    }
    for m in messages {
        let role = if m.role == "tool" { "user" } else { &m.role };
        out.push(json!({ "role": role, "content": blocks_to_text(&m.content) }));
    }
    out
}

#[async_trait]
impl AIProvider for OllamaProvider {
    fn supports_tools(&self) -> bool {
        false
    }

    async fn chat_turn(&self, req: ChatRequest, tx: &Sender<ChatChunk>) -> AppResult<TurnResult> {
        validate_base_url(&self.base_url)?;
        let body = json!({
            "model": req.model,
            "messages": to_ollama_messages(&req.messages, req.system.as_deref()),
            "stream": true,
        });

        let url = format!("{}/api/chat", self.base_url.trim_end_matches('/'));
        let resp = self.client.post(&url).json(&body).send().await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Ai(format!("Ollama {status}: {text}")));
        }

        let mut stream = resp.bytes_stream();
        let mut buf = String::new();
        let mut text = String::new();
        let mut tokens_in: Option<i64> = None;
        let mut tokens_out: Option<i64> = None;

        while let Some(chunk) = stream.next().await {
            let chunk = chunk?;
            buf.push_str(&String::from_utf8_lossy(&chunk));
            while let Some(nl) = buf.find('\n') {
                let line: String = buf.drain(..=nl).collect();
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let v: Value = match serde_json::from_str(line) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if let Some(delta) = v.pointer("/message/content").and_then(Value::as_str) {
                    if !delta.is_empty() {
                        text.push_str(delta);
                        if tx
                            .send(ChatChunk::Delta {
                                text: delta.to_string(),
                            })
                            .await
                            .is_err()
                        {
                            return Ok(TurnResult {
                                blocks: vec![ContentBlock::Text { text }],
                                tokens_in,
                                tokens_out,
                                stop_reason: StopReason::EndTurn,
                            });
                        }
                    }
                }
                if v.get("done").and_then(Value::as_bool).unwrap_or(false) {
                    tokens_in = v.get("prompt_eval_count").and_then(Value::as_i64);
                    tokens_out = v.get("eval_count").and_then(Value::as_i64);
                }
            }
        }

        let blocks = if text.is_empty() {
            Vec::new()
        } else {
            vec![ContentBlock::Text { text }]
        };
        Ok(TurnResult {
            blocks,
            tokens_in,
            tokens_out,
            stop_reason: StopReason::EndTurn,
        })
    }
}
