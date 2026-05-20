//! Token-budget trimming for AI chat history.
//!
//! `run_conversation_turn` loads the full conversation from the database and
//! sends it to the provider on every turn. Without trimming, a long
//! conversation eventually exceeds the model's context window and the provider
//! rejects the request outright. These helpers drop the oldest messages to fit
//! a budget while keeping the most recent ones and a provider-valid ordering.

use crate::ai::provider::{ChatMessage, ContentBlock};

/// Rough per-message overhead (role tags, delimiters) added on top of the
/// content estimate.
const MESSAGE_OVERHEAD_TOKENS: usize = 4;

/// Estimate the token count of a text fragment. Uses byte length over the
/// standard ~4-bytes-per-token ratio; bytes (not chars) overestimate for
/// multi-byte text, so the error leans toward trimming more — the safe side.
pub fn estimate_tokens(text: &str) -> usize {
    text.len() / 4 + 1
}

/// Input-token budget for a model, with headroom already reserved for the
/// response and tool schemas. Matched by lowercase substring, with a
/// conservative fallback for unrecognized models (e.g. local Ollama models).
pub fn context_budget_for_model(model: &str) -> usize {
    let m = model.to_lowercase();
    if m.contains("claude") {
        150_000
    } else if m.contains("gpt-4") || m.contains("gpt-5") || m.contains("o1") || m.contains("o3") {
        100_000
    } else if m.contains("gpt-3.5") {
        12_000
    } else {
        8_000
    }
}

/// Estimated token cost of a single message, content blocks plus overhead.
fn message_tokens(msg: &ChatMessage) -> usize {
    let mut total = MESSAGE_OVERHEAD_TOKENS;
    for block in &msg.content {
        total += match block {
            ContentBlock::Text { text } => estimate_tokens(text),
            ContentBlock::ToolUse { name, input, .. } => {
                estimate_tokens(name) + estimate_tokens(&input.to_string())
            }
            ContentBlock::ToolResult { content, .. } => estimate_tokens(content),
        };
    }
    total
}

/// Trim conversation history to fit `max_input_tokens`, keeping the most
/// recent messages.
///
/// Guarantees the returned window starts with a `user` message, or is empty
/// when the input is empty or contains no `user` message at all. A window
/// beginning with an orphaned `assistant`/`tool` message would be rejected by
/// providers: Anthropic requires the first message to be `user`, and a
/// `tool_result` without its preceding `tool_use` is invalid. The most recent
/// message is kept even if it alone exceeds the budget, as long as it is the
/// `user` prompt.
pub fn trim_to_budget(messages: Vec<ChatMessage>, max_input_tokens: usize) -> Vec<ChatMessage> {
    if messages.is_empty() {
        return messages;
    }

    // Walk from the newest message backward, accumulating cost until the next
    // message would exceed the budget. `start` ends at the oldest message that
    // still fits; the last message is always included unconditionally.
    let last = messages.len() - 1;
    let mut used = message_tokens(&messages[last]);
    let mut start = last;
    for i in (0..last).rev() {
        let cost = message_tokens(&messages[i]);
        if used + cost > max_input_tokens {
            break;
        }
        used += cost;
        start = i;
    }

    // Drop leading orphaned messages so the window starts with `user`. If the
    // conversation contains no `user` message at all, `start` advances past
    // the end and the window collapses to empty — never a provider-invalid
    // first message. `start` only increments, so the loop always terminates.
    while start <= last && messages[start].role != "user" {
        start += 1;
    }

    messages.into_iter().skip(start).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn user(text: &str) -> ChatMessage {
        ChatMessage {
            role: "user".into(),
            content: vec![ContentBlock::Text { text: text.into() }],
        }
    }

    fn assistant(text: &str) -> ChatMessage {
        ChatMessage {
            role: "assistant".into(),
            content: vec![ContentBlock::Text { text: text.into() }],
        }
    }

    fn assistant_tool_use() -> ChatMessage {
        ChatMessage {
            role: "assistant".into(),
            content: vec![ContentBlock::ToolUse {
                id: "tu_1".into(),
                name: "read_file".into(),
                input: json!({ "path": "/tmp/x" }),
            }],
        }
    }

    fn tool_result() -> ChatMessage {
        ChatMessage {
            role: "tool".into(),
            content: vec![ContentBlock::ToolResult {
                tool_use_id: "tu_1".into(),
                content: "file contents".into(),
                is_error: false,
            }],
        }
    }

    #[test]
    fn estimate_tokens_grows_with_length() {
        assert!(estimate_tokens("") <= 1);
        assert!(estimate_tokens(&"a".repeat(400)) > estimate_tokens(&"a".repeat(40)));
    }

    #[test]
    fn context_budget_matches_known_model_families() {
        assert_eq!(context_budget_for_model("claude-sonnet-4"), 150_000);
        assert_eq!(context_budget_for_model("gpt-4o"), 100_000);
        assert_eq!(context_budget_for_model("gpt-3.5-turbo"), 12_000);
        // Unknown / local models fall back to the conservative default.
        assert_eq!(context_budget_for_model("llama3"), 8_000);
    }

    #[test]
    fn short_conversation_under_budget_is_unchanged() {
        let msgs = vec![user("hi"), assistant("hello"), user("how are you")];
        let out = trim_to_budget(msgs.clone(), 1_000_000);
        assert_eq!(out.len(), msgs.len());
        assert_eq!(out.last().unwrap().role, "user");
    }

    #[test]
    fn long_conversation_over_budget_is_trimmed_keeping_latest() {
        let big = "x".repeat(400); // ~100 tokens each
        let mut msgs: Vec<ChatMessage> = Vec::new();
        for i in 0..100 {
            if i % 2 == 0 {
                msgs.push(user(&big));
            } else {
                msgs.push(assistant(&big));
            }
        }
        // Unique marker on the final (most recent) message.
        msgs.push(user("LATEST-PROMPT-MARKER"));

        let out = trim_to_budget(msgs.clone(), 1_000);
        assert!(out.len() < msgs.len(), "expected the window to shrink");
        assert!(!out.is_empty());
        // The current user prompt must survive trimming.
        match &out.last().unwrap().content[0] {
            ContentBlock::Text { text } => assert_eq!(text, "LATEST-PROMPT-MARKER"),
            _ => panic!("expected text block"),
        }
    }

    #[test]
    fn trimmed_window_never_starts_with_a_tool_message() {
        let big = "x".repeat(4_000);
        // Oldest message is huge so the budget pushes the window start forward
        // into the assistant/tool pair, which must then be dropped.
        let msgs = vec![
            user(&big),
            assistant_tool_use(),
            tool_result(),
            user("latest"),
        ];
        let out = trim_to_budget(msgs, 200);
        assert!(!out.is_empty());
        assert_ne!(out[0].role, "tool");
        assert_eq!(out[0].role, "user");
    }

    #[test]
    fn trimmed_window_starts_with_user_and_keeps_intact_tool_pair() {
        let big = "x".repeat(4_000);
        // Window should land on the small `user` at index 2, keeping the
        // assistant tool_use + tool_result pair that follows it intact.
        let msgs = vec![
            user(&big),
            assistant("old reply"),
            user("recent question"),
            assistant_tool_use(),
            tool_result(),
            user("latest"),
        ];
        let out = trim_to_budget(msgs, 300);
        assert_eq!(out[0].role, "user");
        // The tool message is present but never first.
        assert!(out.iter().any(|m| m.role == "tool"));
        assert_ne!(out[0].role, "tool");
    }

    #[test]
    fn single_message_larger_than_budget_is_still_returned() {
        let msgs = vec![user(&"x".repeat(100_000))];
        let out = trim_to_budget(msgs, 10);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].role, "user");
    }

    #[test]
    fn empty_input_returns_empty_without_panic() {
        let out = trim_to_budget(Vec::new(), 1_000);
        assert!(out.is_empty());
    }

    #[test]
    fn conversation_without_any_user_message_yields_empty_window() {
        // A malformed conversation with no `user` message must not be turned
        // into a provider-invalid request (a first message that is not `user`).
        let out = trim_to_budget(vec![assistant("a"), assistant("b")], 1_000_000);
        assert!(out.is_empty());
    }
}
