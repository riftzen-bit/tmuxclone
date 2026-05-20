import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Bot, Loader2, Send, Square, User, Wrench } from "lucide-react";

import { aiChatApi, onAIStream } from "@/lib/ai-chat";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";
import { Selector } from "@/components/settings/SettingsShell";
import type {
  AIContentBlock,
  AIConversation,
  AIMessage,
  AIProviderConfig,
} from "@/types/ipc";

interface AIChatViewProps {
  paneId: string;
  conversationId: string | null;
}

interface StreamState {
  streamId: string;
  text: string;
  tools: { id: string; name: string; result?: string; isError?: boolean }[];
}

export function AIChatView({ paneId, conversationId }: AIChatViewProps) {
  const activeProjectId = useStore((s) => s.activeProjectId);
  const setPaneConversation = useStore((s) => s.setPaneConversation);

  const [providers, setProviders] = useState<AIProviderConfig[]>([]);
  const [conversation, setConversation] = useState<AIConversation | null>(null);
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [stream, setStream] = useState<StreamState | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const streamIdRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Kept current every render so the async stream "done" handler always
  // reloads the conversation that is displayed now, not the one captured
  // in the listener's closure.
  const conversationIdRef = useRef<string | null>(conversationId);
  conversationIdRef.current = conversationId;

  useEffect(() => {
    void aiChatApi.listProviders().then(setProviders).catch(() => {});
  }, []);

  useEffect(() => {
    if (!conversationId) {
      setConversation(null);
      setMessages([]);
      return;
    }
    let cancelled = false;
    void aiChatApi
      .listMessages(conversationId)
      .then((m) => {
        if (!cancelled) setMessages(m);
      })
      .catch((e) => !cancelled && setError(String(e)));
    // When the pane mounts with an existing conversation (e.g. workspace
    // reload), the AIConversation object itself is not in state — load it so
    // the conversation view renders instead of the "New AI Chat" setup screen.
    void aiChatApi
      .getConversation(conversationId)
      .then((c) => {
        if (!cancelled && c) setConversation(c);
      })
      .catch((e) => {
        // Non-fatal: fall through to the setup screen.
        console.error("getConversation failed", e);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // Single stream listener for this pane; filters by the active stream id.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void onAIStream((event) => {
      if (event.stream_id !== streamIdRef.current) return;
      setStream((prev) => {
        if (!prev || prev.streamId !== event.stream_id) return prev;
        switch (event.kind) {
          case "delta":
            return { ...prev, text: prev.text + event.text };
          case "tool_use":
            return {
              ...prev,
              tools: [...prev.tools, { id: event.id, name: event.name }],
            };
          case "tool_result":
            return {
              ...prev,
              tools: prev.tools.map((t) =>
                t.id === event.tool_use_id
                  ? { ...t, result: event.content, isError: event.is_error }
                  : t,
              ),
            };
          case "error":
            setError(event.message);
            return prev;
          case "done":
            return prev;
        }
      });
      if (event.kind === "done") {
        // Cleared here as a normal statement, not inside the setStream
        // updater: under StrictMode an updater may run twice and side
        // effects inside it are unsafe.
        streamIdRef.current = null;
        const convId = conversationIdRef.current;
        if (convId) {
          void aiChatApi
            .listMessages(convId)
            .then(setMessages)
            .catch(() => {})
            .finally(() => setStream(null));
        } else {
          setStream(null);
        }
      }
    }).then((fn) => {
      // The effect may have been torn down before onAIStream resolved;
      // unsubscribe immediately so a stale listener does not leak and
      // keep writing another conversation's messages into state.
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [conversationId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, stream]);

  const isStreaming = stream !== null && streamIdRef.current !== null;

  const send = useCallback(async (convId: string, text: string) => {
    setError(null);
    setMessages((prev) => [
      ...prev,
      {
        id: Date.now(),
        conversation_id: convId,
        role: "user",
        content: [{ type: "text", text }],
        tokens_in: null,
        tokens_out: null,
        created_at: new Date().toISOString(),
      },
    ]);
    try {
      const streamId = await aiChatApi.sendMessage(convId, text);
      streamIdRef.current = streamId;
      setStream({ streamId, text: "", tools: [] });
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || isStreaming) return;
    setInput("");
    if (conversation && conversationId) {
      await send(conversationId, text);
    }
  }, [input, isStreaming, conversation, conversationId, send]);

  const handleCancel = useCallback(() => {
    const sid = streamIdRef.current;
    if (sid) void aiChatApi.cancelStream(sid).catch(() => {});
  }, []);

  if (!conversationId || !conversation) {
    return (
      <ChatSetup
        providers={providers}
        onStart={async (providerId, model, systemPrompt) => {
          try {
            const conv = await aiChatApi.createConversation({
              project_id: activeProjectId,
              provider_id: providerId,
              model,
              system_prompt: systemPrompt || null,
            });
            setConversation(conv);
            setMessages([]);
            setPaneConversation(paneId, conv.id);
          } catch (e) {
            setError(String(e));
          }
        }}
        error={error}
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-background">
      <header className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs">
        <Bot className="h-4 w-4 text-primary" />
        <span className="font-medium">{conversation.title}</span>
        <span className="ml-auto text-muted-foreground">
          {conversation.model}
        </span>
      </header>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-3">
        {messages.map((m) => (
          <MessageBubble key={m.id} role={m.role} blocks={m.content} />
        ))}
        {stream && <StreamingBubble text={stream.text} tools={stream.tools} />}
        {messages.length === 0 && !stream && (
          <p className="text-center text-xs text-muted-foreground">
            Send your first message to get started.
          </p>
        )}
      </div>

      {error && (
        <p className="border-t border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </p>
      )}

      <Composer
        value={input}
        onChange={setInput}
        onSend={handleSend}
        onCancel={handleCancel}
        streaming={isStreaming}
      />
    </div>
  );
}

interface ChatSetupProps {
  providers: AIProviderConfig[];
  onStart: (
    providerId: string,
    model: string,
    systemPrompt: string,
  ) => Promise<void>;
  error: string | null;
}

function ChatSetup({ providers, onStart, error }: ChatSetupProps) {
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");

  const selected = providers.find((p) => p.id === providerId);
  useEffect(() => {
    if (!providerId && providers.length > 0) {
      setProviderId(providers[0].id);
      setModel(providers[0].default_model);
    }
  }, [providers, providerId]);

  if (providers.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        No AI providers yet. Go to Settings → AI to add one.
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-6">
      <h2 className="text-sm font-semibold">New AI Chat</h2>
      <label className="text-xs text-muted-foreground">Provider</label>
      <Selector
        value={providerId}
        onChange={(id) => {
          setProviderId(id);
          const p = providers.find((x) => x.id === id);
          if (p) setModel(p.default_model);
        }}
        options={providers.map((p) => ({
          value: p.id,
          label: `${p.label} (${p.kind})`,
        }))}
      />
      <label className="text-xs text-muted-foreground">Model</label>
      <input
        value={model}
        onChange={(e) => setModel(e.target.value)}
        className="rounded bg-muted/50 px-2 py-1.5 text-sm"
        placeholder={selected?.default_model ?? "model name"}
      />
      <label className="text-xs text-muted-foreground">
        System prompt (optional)
      </label>
      <textarea
        value={systemPrompt}
        onChange={(e) => setSystemPrompt(e.target.value)}
        rows={3}
        className="resize-none rounded bg-muted/50 px-2 py-1.5 text-sm"
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <button
        type="button"
        disabled={!providerId || !model.trim()}
        onClick={() => void onStart(providerId, model.trim(), systemPrompt)}
        className="mt-1 rounded bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-50"
      >
        Start chat
      </button>
    </div>
  );
}

function MessageBubble({
  role,
  blocks,
}: {
  role: string;
  blocks: AIContentBlock[];
}) {
  if (role === "tool") {
    return (
      <>
        {blocks.map((b, i) =>
          b.type === "tool_result" ? (
            <ToolResultBlock key={i} content={b.content} isError={b.is_error} />
          ) : null,
        )}
      </>
    );
  }
  const isUser = role === "user";
  return (
    <div className={cn("flex gap-2", isUser ? "flex-row-reverse" : "flex-row")}>
      <div className="mt-0.5 shrink-0">
        {isUser ? (
          <User className="h-4 w-4 text-muted-foreground" />
        ) : (
          <Bot className="h-4 w-4 text-primary" />
        )}
      </div>
      <div
        className={cn(
          "max-w-[85%] rounded-lg px-3 py-2 text-sm",
          isUser ? "bg-primary/15" : "bg-muted/60",
        )}
      >
        {blocks.map((b, i) => {
          if (b.type === "text") return <Markdown key={i} text={b.text} />;
          if (b.type === "tool_use")
            return <ToolUseBlock key={b.id} name={b.name} input={b.input} />;
          return null;
        })}
      </div>
    </div>
  );
}

function StreamingBubble({
  text,
  tools,
}: {
  text: string;
  tools: StreamState["tools"];
}) {
  return (
    <div className="flex gap-2">
      <Bot className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <div className="max-w-[85%] rounded-lg bg-muted/60 px-3 py-2 text-sm">
        {text && <Markdown text={text} />}
        {tools.map((t) => (
          <div key={t.id}>
            <ToolUseBlock name={t.name} input={undefined} />
            {t.result !== undefined && (
              <ToolResultBlock content={t.result} isError={t.isError} />
            )}
          </div>
        ))}
        <Loader2 className="mt-1 h-3 w-3 animate-spin text-muted-foreground" />
      </div>
    </div>
  );
}

function ToolUseBlock({ name, input }: { name: string; input: unknown }) {
  return (
    <div className="my-1 rounded border border-border bg-background/60 px-2 py-1 text-xs">
      <div className="flex items-center gap-1 font-medium">
        <Wrench className="h-3 w-3" /> {name}
      </div>
      {input !== undefined && (
        <pre className="mt-1 overflow-x-auto text-[11px] text-muted-foreground">
          {JSON.stringify(input, null, 2)}
        </pre>
      )}
    </div>
  );
}

function ToolResultBlock({
  content,
  isError,
}: {
  content: string;
  isError?: boolean;
}) {
  return (
    <pre
      className={cn(
        "my-1 max-h-48 overflow-auto rounded border px-2 py-1 text-[11px]",
        isError
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-border bg-background/60 text-muted-foreground",
      )}
    >
      {content}
    </pre>
  );
}

/** Minimal markdown: fenced code blocks + preserved whitespace. */
function Markdown({ text }: { text: string }) {
  const parts = useMemo(() => text.split("```"), [text]);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 1) {
          const nl = part.indexOf("\n");
          const code = nl >= 0 ? part.slice(nl + 1) : part;
          return (
            <pre
              key={i}
              className="my-1 overflow-x-auto rounded bg-background/80 p-2 text-[12px]"
            >
              <code>{code}</code>
            </pre>
          );
        }
        return (
          <span key={i} className="whitespace-pre-wrap break-words">
            {part}
          </span>
        );
      })}
    </>
  );
}

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onCancel: () => void;
  streaming: boolean;
}

function Composer({
  value,
  onChange,
  onSend,
  onCancel,
  streaming,
}: ComposerProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  };
  return (
    <div className="flex items-end gap-2 border-t border-border p-2">
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        rows={2}
        placeholder="Type a message… (Enter to send, Shift+Enter for newline)"
        className="flex-1 resize-none rounded bg-muted/50 px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-primary"
      />
      {streaming ? (
        <button
          type="button"
          onClick={onCancel}
          className="rounded bg-destructive px-3 py-2 text-destructive-foreground"
          title="Stop"
          aria-label="Cancel"
        >
          <Square className="h-4 w-4" />
        </button>
      ) : (
        <button
          type="button"
          onClick={onSend}
          disabled={!value.trim()}
          className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50"
          title="Send"
          aria-label="Send"
        >
          <Send className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
