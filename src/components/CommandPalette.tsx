import { useEffect, useState } from "react";
import { Folder, Globe, MessageSquare, Terminal as TerminalIcon, Settings as SettingsIcon, ExternalLink } from "lucide-react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useStore } from "@/store";
import * as api from "@/lib/tauri";
import { aiChatApi } from "@/lib/ai-chat";
import { pickItemIcon } from "@/lib/itemIcons";
import { useShortcut } from "@/hooks/useShortcut";
import type { AIRole } from "@/types/ipc";

// CLIs the backend's ai_launcher can inject a system prompt into for v1.
// Keep in sync with src-tauri/src/ai_launcher.rs::is_supported. CLIs outside
// this set still appear in the role picker but route through CopyPromptModal
// instead of resolveAIRoleLaunch.
const SUPPORTED_AI_CLIS = new Set(["claude", "codex"]);

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [pickedRoleId, setPickedRoleId] = useState<string | null>(null);
  // When set, the palette shows an inline URL field instead of a blocking
  // native window.prompt (unreliable under WebKitGTK).
  const [urlInput, setUrlInput] = useState<string | null>(null);

  const projects = useStore((s) => s.projects);
  const tabsById = useStore((s) => s.tabsById);
  const tabOrderByProject = useStore((s) => s.tabOrderByProject);
  const activeProjectId = useStore((s) => s.activeProjectId);
  const presets = useStore((s) => s.presets);
  const detectedTools = useStore((s) => s.detectedTools);
  const aiRoles = useStore((s) => s.aiRoles);

  const selectProject = useStore((s) => s.selectProject);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const createTab = useStore((s) => s.createTab);
  const setView = useStore((s) => s.setView);
  const loadAIRoles = useStore((s) => s.loadAIRoles);
  const launchAIRole = useStore((s) => s.launchAIRole);
  const openCopyPrompt = useStore((s) => s.openCopyPrompt);
  const openBrowserSmart = useStore((s) => s.openBrowserSmart);
  const openAIChatSmart = useStore((s) => s.openAIChatSmart);
  const setModalOpen = useStore((s) => s.setModalOpen);

  // Task 10: open an AI Chat pane seeded with a role's system prompt. Uses
  // the first configured provider; with none, falls back to the chat setup
  // screen so the user can add a provider first.
  const runRoleInline = async (role: AIRole) => {
    try {
      const providers = await aiChatApi.listProviders();
      if (providers.length === 0) {
        await openAIChatSmart();
        return;
      }
      const provider = providers[0];
      const conv = await aiChatApi.createConversation({
        project_id: activeProjectId,
        provider_id: provider.id,
        model: provider.default_model,
        system_prompt: role.system_prompt,
        role_id: role.id,
        title: role.name,
      });
      await openAIChatSmart(conv.id);
    } catch (e) {
      console.error("runRoleInline failed", e);
    }
  };

  useShortcut("palette.command", () => setOpen((v) => !v));

  // Lazy-load roles the first time the palette opens.
  useEffect(() => {
    if (open && aiRoles.length === 0) {
      void loadAIRoles();
    }
    if (!open) {
      setPickedRoleId(null);
      setUrlInput(null);
    }
  }, [open, aiRoles.length, loadAIRoles]);

  // Hide any open browser pane native webview while the palette is open.
  useEffect(() => {
    setModalOpen(open);
  }, [open, setModalOpen]);

  const pickedRole = pickedRoleId
    ? aiRoles.find((r) => r.id === pickedRoleId)
    : null;

  const tabs = activeProjectId
    ? (tabOrderByProject[activeProjectId] ?? [])
        .map((id) => tabsById[id])
        .filter(Boolean)
    : [];

  // Inline URL entry: avoids window.prompt, which blocks the event loop and
  // is unreliable under WebKitGTK.
  if (urlInput !== null) {
    const submitUrl = () => {
      const url = urlInput.trim();
      if (!url) return;
      setOpen(false);
      void openBrowserSmart(url);
    };
    return (
      <CommandDialog open={open} onOpenChange={setOpen} title="Open URL">
        <form
          className="flex items-center gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            submitUrl();
          }}
        >
          <Globe className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setUrlInput(null);
            }}
            placeholder="URL to open…"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </form>
      </CommandDialog>
    );
  }

  // Step 2: a role is picked — show every allowed + detected AI CLI. Supported
  // CLIs (claude, codex) launch with the prompt auto-injected; the rest route
  // through CopyPromptModal so the user can paste the prompt manually.
  if (pickedRole) {
    const allowed = new Set(pickedRole.allowed_clis);
    const cliCandidates = detectedTools.filter(
      (t) => t.category === "ai" && allowed.has(t.id),
    );
    return (
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={`Launch role: ${pickedRole.name}`}
      >
        <CommandInput placeholder={`Pick a CLI for "${pickedRole.name}"…`} />
        <CommandList>
          <CommandEmpty>
            No AI CLI installed that this role allows. Install one of:{" "}
            {pickedRole.allowed_clis.join(", ")}.
          </CommandEmpty>
          <CommandGroup heading="Available CLIs">
            {cliCandidates.map((t) => {
              const supported = SUPPORTED_AI_CLIS.has(t.id);
              const CliIcon = pickItemIcon(t.display_name);
              return (
                <CommandItem
                  key={"role-cli-" + t.id}
                  value={"cli " + t.display_name}
                  onSelect={() => {
                    const role = pickedRole;
                    setOpen(false);
                    if (supported) {
                      void launchAIRole(role.id, t.id).catch((e) => {
                        console.error("launchAIRole failed", e);
                      });
                    } else {
                      openCopyPrompt(role, t);
                    }
                  }}
                >
                  <CliIcon className="mr-2 h-4 w-4" />
                  <span>{t.display_name}</span>
                  <span className="ml-2 text-[11px] uppercase text-muted-foreground">
                    {t.id}
                  </span>
                  {!supported && (
                    <span className="ml-auto text-[11px] text-muted-foreground">
                      copy & paste
                    </span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
          <CommandGroup heading="In-app">
            <CommandItem
              value="run inline ai chat"
              onSelect={() => {
                const role = pickedRole;
                setOpen(false);
                void runRoleInline(role);
              }}
            >
              <MessageSquare className="mr-2 h-4 w-4" />
              <span>Run inline (AI Chat panel)</span>
              <span className="ml-auto text-[11px] text-muted-foreground">
                streaming chat
              </span>
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Back">
            <CommandItem
              value="back"
              onSelect={() => setPickedRoleId(null)}
            >
              ← Back to roles
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    );
  }

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Command palette">
      <CommandInput placeholder="Search projects, tabs, presets, tools…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>

        {activeProjectId && aiRoles.length > 0 && (
          <CommandGroup heading="AI Roles (pick role → pick CLI)">
            {aiRoles.map((r) => {
              const RoleIcon = pickItemIcon(r.name);
              return (
                <CommandItem
                  key={"role-" + r.id}
                  value={"role " + r.name + " " + r.description}
                  onSelect={() => setPickedRoleId(r.id)}
                >
                  <RoleIcon className="mr-2 h-4 w-4" />
                  <span>{r.name}</span>
                  <span className="ml-2 truncate text-[11px] text-muted-foreground">
                    {r.description}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        {activeProjectId && (
          <CommandGroup heading="Browser">
            <CommandItem
              value="browser new tab"
              onSelect={() => {
                void openBrowserSmart("https://www.google.com");
                setOpen(false);
              }}
            >
              <Globe className="mr-2 h-4 w-4" />
              <span>New browser tab</span>
            </CommandItem>
            <CommandItem
              value="browser open url"
              onSelect={() => {
                setUrlInput("https://");
              }}
            >
              <Globe className="mr-2 h-4 w-4" />
              <span>Open URL in browser pane…</span>
            </CommandItem>
            <CommandItem
              value="ai chat new"
              onSelect={() => {
                void openAIChatSmart();
                setOpen(false);
              }}
            >
              <MessageSquare className="mr-2 h-4 w-4" />
              <span>New AI Chat</span>
            </CommandItem>
          </CommandGroup>
        )}

        {projects.length > 0 && (
          <CommandGroup heading="Projects">
            {projects.map((p) => (
              <CommandItem
                key={"proj-" + p.id}
                value={"project " + p.name + " " + p.path}
                onSelect={() => {
                  selectProject(p.id);
                  setView("terminal");
                  setOpen(false);
                }}
              >
                <Folder className="mr-2 h-4 w-4" />
                <span>{p.name}</span>
                <span className="ml-2 text-[11px] text-muted-foreground">
                  {p.path}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {tabs.length > 0 && (
          <CommandGroup heading="Tabs">
            {tabs.map((t) => (
              <CommandItem
                key={"tab-" + t.id}
                value={"tab " + t.title}
                onSelect={() => {
                  setActiveTab(t.project_id, t.id);
                  setView("terminal");
                  setOpen(false);
                }}
              >
                <TerminalIcon className="mr-2 h-4 w-4" />
                <span>{t.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {presets.length > 0 && activeProjectId && (
          <CommandGroup heading="Spawn preset">
            {presets.map((p) => {
              const PresetIcon = pickItemIcon(p.name);
              return (
                <CommandItem
                  key={"preset-" + p.id}
                  value={"preset " + p.name + " " + p.command}
                  onSelect={() => {
                    void createTab(activeProjectId, {
                      command: p.command,
                      args: p.args,
                      title: p.name,
                    });
                    setView("terminal");
                    setOpen(false);
                  }}
                >
                  <PresetIcon className="mr-2 h-4 w-4" />
                  <span>{p.name}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        {detectedTools.length > 0 && activeProjectId && (
          <CommandGroup heading="Detected tools">
            {detectedTools.map((t) => {
              // External tools keep the link glyph (it signals "opens
              // outside the app"); in-app tools get a distinct per-tool icon.
              const ToolIcon =
                t.launch_mode === "external"
                  ? ExternalLink
                  : pickItemIcon(t.display_name);
              return (
                <CommandItem
                  key={"tool-" + t.id}
                  value={"tool " + t.display_name + " " + t.category}
                  onSelect={() => {
                    if (t.launch_mode === "external") {
                      const project = projects.find(
                        (p) => p.id === activeProjectId,
                      );
                      void api
                        .openExternalTerminal(t.id, project?.path ?? "~")
                        .catch(() => {});
                    } else {
                      void createTab(activeProjectId, {
                        command: t.command,
                        args: t.default_args,
                        title: t.display_name,
                      });
                    }
                    setView("terminal");
                    setOpen(false);
                  }}
                >
                  <ToolIcon className="mr-2 h-4 w-4" />
                  <span>{t.display_name}</span>
                  <span className="ml-2 text-[11px] uppercase text-muted-foreground">
                    {t.category}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        <CommandGroup heading="Settings">
          <CommandItem
            value="settings open"
            onSelect={() => {
              setView("settings");
              setOpen(false);
            }}
          >
            <SettingsIcon className="mr-2 h-4 w-4" />
            <span>Open Settings</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
