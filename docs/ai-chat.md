# AI Chat Pane

The AI Chat pane is a streaming chat panel embedded directly in the IDE.
Instead of spawning an external CLI, you chat with a model in-app, with
conversations persisted per project.

## Providers

Three provider kinds are supported. Configure them in **Settings → AI →
Providers**.

| Kind             | Endpoint                         | Tool calling |
| ---------------- | -------------------------------- | ------------ |
| `claude`         | Anthropic Messages API (SSE)     | yes          |
| `ollama`         | Ollama `/api/chat` (NDJSON)      | no (v1)      |
| `openai_compat`  | OpenAI `/v1/chat/completions`    | yes          |

The `openai_compat` kind has a configurable base URL, so it also works with
OpenRouter, Groq, LM Studio, vLLM, and similar gateways.

Each provider stores `{ id, kind, label, base_url?, api_key?, default_model }`.
Configs are saved as JSON under the `app_state` key `ai.providers`.

> **Security**: API keys are stored in the local SQLite database
> (`app_state`). They are masked in the UI. Migrating to an OS keyring is
> planned but out of scope for v1.

## Opening a chat

- **Command palette** (`Ctrl+P`) → **New AI Chat**.
- Pick a provider + model on the setup screen, then start chatting.
- Conversations and messages are stored in SQLite (`ai_conversations`,
  `ai_messages` — see migration `0006_ai_chat.sql`). The pane remembers its
  conversation across reloads via the `conversationId` on its layout leaf.

### Run a role inline

From the **AI Roles** picker in the command palette, choose **Run inline
(AI Chat panel)**. This opens a chat pane seeded with the role's system
prompt, using your first configured provider.

## Streaming

`ai_send_message` persists the user message, then spawns a background task
that streams the response. Chunks are emitted on the `ai://stream` event
(filtered by `stream_id`): `delta`, `tool_use`, `tool_result`, `done`,
`error`. Press the stop button to `ai_cancel_stream` mid-response.

## MCP tool calling

MCP (Model Context Protocol) servers are external processes that expose
tools. Configure them in **Settings → AI → MCP Servers** with
`{ command, args, env }`, then start one to make its tools available.

When a tool-capable provider (Claude or OpenAI) runs a turn, every running
server's tools are offered to the model. Tool calls are executed via the
MCP client (`src-tauri/src/ai/mcp.rs`, JSON-RPC over stdio, protocol
`2024-11-05`) and the results are fed back into the conversation. The
agentic loop is capped at `MAX_TOOL_ITERATIONS` turns.

> **Security**: MCP servers run as child processes with your user
> permissions and the env you provide. Only add servers you trust.

## Limitations (v1)

- Ollama is chat-only — no tool calling.
- No context trimming/summarization: long conversations cost more tokens
  and will eventually hit the provider's context limit.
