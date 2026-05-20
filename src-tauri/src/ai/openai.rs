use async_trait::async_trait;
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tokio::sync::mpsc::Sender;

use crate::ai::provider::{
    validate_base_url, AIProvider, ChatChunk, ChatMessage, ChatRequest, ContentBlock,
    ProviderConfig, StopReason, ToolDef, TurnResult,
};
use crate::error::{AppError, AppResult};

const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";

pub struct OpenAiProvider {
    base_url: String,
    api_key: String,
    client: reqwest::Client,
}

impl OpenAiProvider {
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

fn to_openai_messages(messages: &[ChatMessage], system: Option<&str>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    if let Some(sys) = system {
        out.push(json!({ "role": "system", "content": sys }));
    }
    for m in messages {
        match m.role.as_str() {
            "tool" => {
                for b in &m.content {
                    if let ContentBlock::ToolResult {
                        tool_use_id,
                        content,
                        ..
                    } = b
                    {
                        out.push(json!({
                            "role": "tool",
                            "tool_call_id": tool_use_id,
                            "content": content,
                        }));
                    }
                }
            }
            "assistant" => {
                let mut text = String::new();
                let mut tool_calls: Vec<Value> = Vec::new();
                for b in &m.content {
                    match b {
                        ContentBlock::Text { text: t } => text.push_str(t),
                        ContentBlock::ToolUse { id, name, input } => {
                            tool_calls.push(json!({
                                "id": id,
                                "type": "function",
                                "function": {
                                    "name": name,
                                    "arguments": input.to_string(),
                                },
                            }));
                        }
                        ContentBlock::ToolResult { .. } => {}
                    }
                }
                let mut msg = json!({ "role": "assistant" });
                msg["content"] = if text.is_empty() {
                    Value::Null
                } else {
                    json!(text)
                };
                if !tool_calls.is_empty() {
                    msg["tool_calls"] = json!(tool_calls);
                }
                out.push(msg);
            }
            _ => {
                let mut text = String::new();
                for b in &m.content {
                    match b {
                        ContentBlock::Text { text: t } => text.push_str(t),
                        ContentBlock::ToolResult { content, .. } => text.push_str(content),
                        ContentBlock::ToolUse { .. } => {}
                    }
                }
                out.push(json!({ "role": "user", "content": text }));
            }
        }
    }
    out
}

fn to_openai_tools(tools: &[ToolDef]) -> Vec<Value> {
    tools
        .iter()
        .map(|t| {
            json!({
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.input_schema,
                },
            })
        })
        .collect()
}

/// Tool call assembled from streamed deltas, keyed by `choices[].delta.tool_calls[].index`.
#[derive(Default)]
struct ToolCallAccum {
    id: String,
    name: String,
    args: String,
}

#[async_trait]
impl AIProvider for OpenAiProvider {
    fn supports_tools(&self) -> bool {
        true
    }

    async fn chat_turn(&self, req: ChatRequest, tx: &Sender<ChatChunk>) -> AppResult<TurnResult> {
        validate_base_url(&self.base_url)?;
        let mut body = json!({
            "model": req.model,
            "messages": to_openai_messages(&req.messages, req.system.as_deref()),
            "max_tokens": req.max_tokens,
            "stream": true,
            "stream_options": { "include_usage": true },
        });
        if !req.tools.is_empty() {
            body["tools"] = json!(to_openai_tools(&req.tools));
        }

        let url = format!("{}/chat/completions", self.base_url.trim_end_matches('/'));
        let mut request = self
            .client
            .post(&url)
            .header("content-type", "application/json");
        if !self.api_key.trim().is_empty() {
            request = request.bearer_auth(&self.api_key);
        }
        let resp = request.json(&body).send().await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Ai(format!("OpenAI {status}: {text}")));
        }

        let mut stream = resp.bytes_stream().eventsource();
        let mut text = String::new();
        let mut tool_calls: Vec<ToolCallAccum> = Vec::new();
        let mut stop_reason = StopReason::EndTurn;
        let mut tokens_in: Option<i64> = None;
        let mut tokens_out: Option<i64> = None;

        while let Some(event) = stream.next().await {
            let event = event.map_err(|e| AppError::Ai(format!("SSE error: {e}")))?;
            if event.data.trim() == "[DONE]" {
                break;
            }
            let v: Value = match serde_json::from_str(&event.data) {
                Ok(v) => v,
                Err(_) => continue,
            };
            if let Some(usage) = v.get("usage").filter(|u| !u.is_null()) {
                tokens_in = usage.get("prompt_tokens").and_then(Value::as_i64);
                tokens_out = usage.get("completion_tokens").and_then(Value::as_i64);
            }
            let Some(choice) = v.pointer("/choices/0") else {
                continue;
            };
            if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str) {
                if reason == "tool_calls" {
                    stop_reason = StopReason::ToolUse;
                }
            }
            let delta = &choice["delta"];
            if let Some(content) = delta.get("content").and_then(Value::as_str) {
                if !content.is_empty() {
                    text.push_str(content);
                    if tx
                        .send(ChatChunk::Delta {
                            text: content.to_string(),
                        })
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
            }
            if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
                for call in calls {
                    let idx = call.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                    while tool_calls.len() <= idx {
                        tool_calls.push(ToolCallAccum::default());
                    }
                    let acc = &mut tool_calls[idx];
                    if let Some(id) = call.get("id").and_then(Value::as_str) {
                        if !id.is_empty() {
                            acc.id = id.to_string();
                        }
                    }
                    if let Some(name) = call.pointer("/function/name").and_then(Value::as_str) {
                        if !name.is_empty() {
                            acc.name = name.to_string();
                        }
                    }
                    if let Some(args) = call.pointer("/function/arguments").and_then(Value::as_str)
                    {
                        acc.args.push_str(args);
                    }
                }
            }
        }

        let mut blocks: Vec<ContentBlock> = Vec::new();
        if !text.is_empty() {
            blocks.push(ContentBlock::Text { text });
        }
        for acc in tool_calls {
            if acc.name.is_empty() {
                continue;
            }
            let input: Value = if acc.args.trim().is_empty() {
                json!({})
            } else {
                serde_json::from_str(&acc.args)
                    .map_err(|e| AppError::Ai(format!("invalid tool input JSON: {e}")))?
            };
            let send_failed = tx
                .send(ChatChunk::ToolUse {
                    id: acc.id.clone(),
                    name: acc.name.clone(),
                    input: input.clone(),
                })
                .await
                .is_err();
            blocks.push(ContentBlock::ToolUse {
                id: acc.id,
                name: acc.name,
                input,
            });
            if send_failed {
                break;
            }
        }

        Ok(TurnResult {
            blocks,
            tokens_in,
            tokens_out,
            stop_reason,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(role: &str, blocks: Vec<ContentBlock>) -> ChatMessage {
        ChatMessage {
            role: role.into(),
            content: blocks,
        }
    }

    // OpenAI requires one `{role:"tool"}` message per tool result, whereas
    // our internal model groups them into a single "tool" message. If this
    // expansion regresses, OpenAI rejects the whole request with a 400.
    #[test]
    fn tool_role_message_expands_to_one_tool_message_per_result() {
        let messages = vec![msg(
            "tool",
            vec![
                ContentBlock::ToolResult {
                    tool_use_id: "a".into(),
                    content: "ra".into(),
                    is_error: false,
                },
                ContentBlock::ToolResult {
                    tool_use_id: "b".into(),
                    content: "rb".into(),
                    is_error: false,
                },
            ],
        )];
        let out = to_openai_messages(&messages, None);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["role"], "tool");
        assert_eq!(out[0]["tool_call_id"], "a");
        assert_eq!(out[1]["tool_call_id"], "b");
    }

    #[test]
    fn assistant_tool_use_becomes_tool_calls() {
        let messages = vec![msg(
            "assistant",
            vec![ContentBlock::ToolUse {
                id: "call_1".into(),
                name: "search".into(),
                input: json!({ "q": "rust" }),
            }],
        )];
        let out = to_openai_messages(&messages, None);
        assert_eq!(out[0]["role"], "assistant");
        let calls = out[0]["tool_calls"].as_array().unwrap();
        assert_eq!(calls[0]["id"], "call_1");
        assert_eq!(calls[0]["function"]["name"], "search");
    }

    #[test]
    fn system_prompt_is_prepended() {
        let out = to_openai_messages(&[], Some("be terse"));
        assert_eq!(out[0]["role"], "system");
        assert_eq!(out[0]["content"], "be terse");
    }

    #[test]
    fn tool_def_wraps_schema_under_function_parameters() {
        let tools = vec![ToolDef {
            name: "read".into(),
            description: "reads".into(),
            input_schema: json!({ "type": "object" }),
        }];
        let out = to_openai_tools(&tools);
        assert_eq!(out[0]["type"], "function");
        assert_eq!(out[0]["function"]["name"], "read");
        assert_eq!(out[0]["function"]["parameters"]["type"], "object");
    }
}
