import { useEffect, useState } from "react";
import { Bot, Plug, Trash2, Play, Square } from "lucide-react";

import { aiChatApi } from "@/lib/ai-chat";
import { Button } from "@/components/ui/button";
import type {
  AIProviderConfig,
  AIProviderKind,
  McpServerConfig,
} from "@/types/ipc";
import { SettingsSection, Selector } from "../SettingsShell";

const SECTION_ID = "ai";

const PROVIDER_KINDS: { value: AIProviderKind; label: string }[] = [
  { value: "claude", label: "Anthropic (Claude)" },
  { value: "ollama", label: "Ollama (local)" },
  { value: "openai_compat", label: "OpenAI-compatible" },
];

function emptyProvider(): AIProviderConfig {
  return {
    id: crypto.randomUUID(),
    kind: "claude",
    label: "",
    base_url: "",
    api_key: "",
    default_model: "",
  };
}

function emptyServer(): McpServerConfig {
  return {
    id: crypto.randomUUID(),
    label: "",
    command: "",
    args: [],
    env: {},
    enabled: false,
  };
}

export function AISection() {
  const [providers, setProviders] = useState<AIProviderConfig[]>([]);
  const [servers, setServers] = useState<McpServerConfig[]>([]);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [providerForm, setProviderForm] = useState<AIProviderConfig | null>(null);
  const [serverForm, setServerForm] = useState<McpServerConfig | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void aiChatApi.listProviders().then(setProviders).catch(() => {});
    void aiChatApi.listMcpServers().then(setServers).catch(() => {});
  }, []);

  const saveProvider = async () => {
    if (!providerForm) return;
    try {
      const next = await aiChatApi.saveProvider(providerForm);
      setProviders(next);
      setProviderForm(null);
      setStatus("Provider saved.");
    } catch (e) {
      setStatus(String(e));
    }
  };

  const testProvider = async (id: string) => {
    setStatus("Testing…");
    try {
      setStatus(await aiChatApi.testProvider(id));
    } catch (e) {
      setStatus(String(e));
    }
  };

  const saveServer = async () => {
    if (!serverForm) return;
    try {
      const next = await aiChatApi.saveMcpServer(serverForm);
      setServers(next);
      setServerForm(null);
      setStatus("MCP server saved.");
    } catch (e) {
      setStatus(String(e));
    }
  };

  const toggleServer = async (server: McpServerConfig) => {
    setStatus("Working on MCP server…");
    try {
      if (running.has(server.id)) {
        await aiChatApi.stopMcpServer(server.id);
        setRunning((prev) => {
          const n = new Set(prev);
          n.delete(server.id);
          return n;
        });
        setStatus(`Stopped ${server.label}.`);
      } else {
        const tools = await aiChatApi.startMcpServer(server.id);
        setRunning((prev) => new Set(prev).add(server.id));
        setStatus(`${server.label}: ${tools.length} tool(s) ready.`);
      }
    } catch (e) {
      setStatus(String(e));
    }
  };

  return (
    <SettingsSection
      id={SECTION_ID}
      title="AI"
      description="Chat providers and MCP tool servers"
      icon={<Bot className="h-4 w-4" />}
    >
      {status && (
        <p className="mb-3 rounded bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          {status}
        </p>
      )}

      <div className="space-y-4">
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-medium">Providers</h3>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setProviderForm(emptyProvider())}
            >
              Add provider
            </Button>
          </div>
          <div className="space-y-1">
            {providers.map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-2 rounded bg-muted/40 px-3 py-2 text-sm"
              >
                <span className="font-medium">{p.label || "(unnamed)"}</span>
                <span className="text-[11px] uppercase text-muted-foreground">
                  {p.kind}
                </span>
                <span className="text-xs text-muted-foreground">
                  {p.default_model}
                </span>
                <div className="ml-auto flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void testProvider(p.id)}
                  >
                    Test
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setProviderForm({ ...p })}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      try {
                        setProviders(await aiChatApi.deleteProvider(p.id));
                      } catch (e) {
                        setStatus(String(e));
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            {providers.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No providers yet.
              </p>
            )}
          </div>
          {providerForm && (
            <ProviderForm
              value={providerForm}
              onChange={setProviderForm}
              onSave={() => void saveProvider()}
              onCancel={() => setProviderForm(null)}
            />
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-1 text-sm font-medium">
              <Plug className="h-3.5 w-3.5" /> MCP Servers
            </h3>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setServerForm(emptyServer())}
            >
              Add server
            </Button>
          </div>
          <p className="mb-2 text-[11px] text-muted-foreground">
            MCP servers run with your privileges — only add servers you trust.
          </p>
          <div className="space-y-1">
            {servers.map((s) => (
              <div
                key={s.id}
                className="flex items-center gap-2 rounded bg-muted/40 px-3 py-2 text-sm"
              >
                <span className="font-medium">{s.label || "(unnamed)"}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {s.command} {s.args.join(" ")}
                </span>
                <div className="ml-auto flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void toggleServer(s)}
                  >
                    {running.has(s.id) ? (
                      <Square className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setServerForm({ ...s })}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      try {
                        setServers(await aiChatApi.deleteMcpServer(s.id));
                      } catch (e) {
                        setStatus(String(e));
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            {servers.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No MCP servers yet.
              </p>
            )}
          </div>
          {serverForm && (
            <McpForm
              value={serverForm}
              onChange={setServerForm}
              onSave={() => void saveServer()}
              onCancel={() => setServerForm(null)}
            />
          )}
        </div>
      </div>
    </SettingsSection>
  );
}

const inputCls =
  "w-full rounded bg-muted/50 px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-primary";

interface ProviderFormProps {
  value: AIProviderConfig;
  onChange: (next: AIProviderConfig) => void;
  onSave: () => void;
  onCancel: () => void;
}

function ProviderForm({ value, onChange, onSave, onCancel }: ProviderFormProps) {
  return (
    <div className="mt-2 space-y-2 rounded border border-border p-3">
      <Selector
        value={value.kind}
        onChange={(kind) => onChange({ ...value, kind })}
        options={PROVIDER_KINDS}
      />
      <input
        className={inputCls}
        placeholder="Label (e.g. Main Claude)"
        value={value.label}
        onChange={(e) => onChange({ ...value, label: e.target.value })}
      />
      <input
        className={inputCls}
        placeholder="Default model (e.g. claude-opus-4-7)"
        value={value.default_model}
        onChange={(e) => onChange({ ...value, default_model: e.target.value })}
      />
      <input
        className={inputCls}
        placeholder="Base URL (optional — leave empty for default)"
        value={value.base_url ?? ""}
        onChange={(e) => onChange({ ...value, base_url: e.target.value })}
      />
      <input
        className={inputCls}
        type="password"
        placeholder="API key"
        value={value.api_key ?? ""}
        onChange={(e) => onChange({ ...value, api_key: e.target.value })}
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={!value.label.trim()}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

interface McpFormProps {
  value: McpServerConfig;
  onChange: (next: McpServerConfig) => void;
  onSave: () => void;
  onCancel: () => void;
}

function McpForm({ value, onChange, onSave, onCancel }: McpFormProps) {
  const envText = Object.entries(value.env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  return (
    <div className="mt-2 space-y-2 rounded border border-border p-3">
      <input
        className={inputCls}
        placeholder="Label"
        value={value.label}
        onChange={(e) => onChange({ ...value, label: e.target.value })}
      />
      <input
        className={inputCls}
        placeholder="Command (e.g. npx)"
        value={value.command}
        onChange={(e) => onChange({ ...value, command: e.target.value })}
      />
      <input
        className={inputCls}
        placeholder="Args (space-separated)"
        value={value.args.join(" ")}
        onChange={(e) =>
          onChange({
            ...value,
            args: e.target.value.split(/\s+/).filter(Boolean),
          })
        }
      />
      <textarea
        className={`${inputCls} resize-none`}
        rows={3}
        placeholder="Env (KEY=VALUE per line)"
        value={envText}
        onChange={(e) =>
          onChange({
            ...value,
            env: Object.fromEntries(
              e.target.value
                .split("\n")
                .map((line) => line.split("="))
                .filter((pair) => pair.length >= 2 && pair[0].trim())
                .map(([k, ...rest]) => [k.trim(), rest.join("=")]),
            ),
          })
        }
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={onSave}
          disabled={!value.label.trim() || !value.command.trim()}
        >
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
