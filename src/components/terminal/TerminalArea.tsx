import { useEffect, useMemo, useState } from "react";
import {
  ExternalLink,
  Gem,
  Globe,
  LayoutGrid,
  Plus,
  SplitSquareHorizontal,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useShallow } from "zustand/react/shallow";

import { useStore, parseLayout, findLeaves } from "@/store";
import { cn } from "@/lib/utils";
import * as api from "@/lib/tauri";
import { useShortcut, useShortcutWithData } from "@/hooks/useShortcut";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Selector } from "@/components/settings/SettingsShell";

import { PaneTree } from "./PaneTree";

const EMPTY_TAB_ORDER: readonly string[] = [];

const BRAND_BY_COMMAND: Record<string, string> = {
  claude: "/brand/claude.svg",
  codex: "/brand/openai.svg",
  opencode: "/brand/opencode.svg",
};

function brandIcon(command: string) {
  const brand = BRAND_BY_COMMAND[command];
  if (brand) {
    return (
      <img
        src={brand}
        alt=""
        aria-hidden="true"
        className="h-4 w-4 object-contain dark:invert"
        draggable={false}
      />
    );
  }
  return null;
}

function presetIcon(preset: { command: string; icon: string | null; name: string }) {
  return brandIcon(preset.command) ?? <TerminalIcon className="h-4 w-4" />;
}

async function openFileIntoActivePane(activeProjectId: string) {
  const state = useStore.getState();
  const project = state.projects.find((p) => p.id === activeProjectId);
  const tabId = state.activeTabIdByProject[activeProjectId];
  if (!tabId) return;
  const paneId = state.activePaneIdByTab[tabId];
  if (!paneId) return;
  const ptyId = Object.entries(state.paneIdByPtyId).find(
    ([, v]) => v === paneId,
  )?.[0];
  if (!ptyId) return;
  const selected = await openDialog({
    defaultPath: project?.path,
    multiple: true,
  }).catch(() => null);
  if (!selected) return;
  const paths = Array.isArray(selected) ? selected : [selected];
  const quoted = paths
    .map((p) => `'${p.replace(/'/g, "'\\''")}'`)
    .join(" ");
  void api.writePty(ptyId, quoted);
}

export function TerminalArea() {
  const activeProjectId = useStore((s) => s.activeProjectId);
  const tabOrder = useStore((s) =>
    activeProjectId
      ? (s.tabOrderByProject[activeProjectId] ?? EMPTY_TAB_ORDER)
      : EMPTY_TAB_ORDER,
  ) as readonly string[];
  const activeTabId = useStore((s) =>
    activeProjectId ? (s.activeTabIdByProject[activeProjectId] ?? null) : null,
  );
  // Only re-render when a tab title actually changes — not when layout_json,
  // cwd, or unrelated tabs mutate. Shallow compare on the title-only map.
  const tabTitles = useStore(
    useShallow((s) =>
      Object.fromEntries(
        Object.entries(s.tabsById).map(([id, t]) => [id, t.title]),
      ),
    ),
  );
  const presets = useStore((s) => s.presets);
  const projects = useStore((s) => s.projects);
  const detectedTools = useStore((s) => s.detectedTools);

  const createTab = useStore((s) => s.createTab);
  const openBrowserSmart = useStore((s) => s.openBrowserSmart);
  const closeTab = useStore((s) => s.closeTab);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const reorderTabs = useStore((s) => s.reorderTabs);
  const loadTabs = useStore((s) => s.loadTabs);
  const loadPresets = useStore((s) => s.loadPresets);

  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<
    { id: string; side: "before" | "after" } | null
  >(null);
  const [confirmCloseTabId, setConfirmCloseTabId] = useState<string | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameTab = useStore((s) => s.renameTab);

  useEffect(() => {
    if (!activeProjectId) return;
    void loadTabs(activeProjectId);
    void loadPresets(activeProjectId);
  }, [activeProjectId, loadTabs, loadPresets]);

  // Keyboard shortcuts: split-pane, tab management, terminal find.
  // Each is registered via the central registry so it can be rebound
  // from Settings and the dispatcher can scope-gate it (editor-focused
  // input fields are skipped automatically).
  useShortcut("pane.splitRight", () => {
    if (!activeProjectId) return;
    const state = useStore.getState();
    const tabId = state.activeTabIdByProject[activeProjectId];
    if (tabId) void state.splitActivePane(tabId, "row");
  });
  useShortcut("pane.splitDown", () => {
    if (!activeProjectId) return;
    const state = useStore.getState();
    const tabId = state.activeTabIdByProject[activeProjectId];
    if (tabId) void state.splitActivePane(tabId, "column");
  });
  useShortcut("pane.close", () => {
    if (!activeProjectId) return;
    const state = useStore.getState();
    const tabId = state.activeTabIdByProject[activeProjectId];
    if (!tabId) return;
    const paneId = state.activePaneIdByTab[tabId];
    if (paneId) void state.closePane(tabId, paneId);
  });
  useShortcut("file.open", () => {
    if (!activeProjectId) return;
    void openFileIntoActivePane(activeProjectId);
  });
  useShortcut("tab.new", () => {
    if (!activeProjectId) return;
    void createTab(activeProjectId);
  });
  useShortcut("tab.close", () => {
    if (!activeProjectId) return;
    const id = useStore.getState().activeTabIdByProject[activeProjectId];
    if (id) setConfirmCloseTabId(id);
  });
  useShortcutWithData("tab.switchN", (_e, digit) => {
    if (!activeProjectId || !digit) return;
    const state = useStore.getState();
    const order = state.tabOrderByProject[activeProjectId] ?? [];
    const idx = digit - 1;
    if (idx >= 0 && idx < order.length) {
      setActiveTab(activeProjectId, order[idx]);
    }
  });
  useShortcut("terminal.search", () => {
    if (!activeProjectId) return;
    const state = useStore.getState();
    const tabId = state.activeTabIdByProject[activeProjectId];
    if (!tabId) return;
    const tab = state.tabsById[tabId];
    if (!tab) return;
    const layout = parseLayout(tab);
    const paneId =
      state.activePaneIdByTab[tabId] ?? findLeaves(layout)[0]?.paneId;
    if (!paneId) return;
    state.toggleTerminalSearch(paneId);
  });

  // Git status refresh on project change (Phase 2.3)
  const refreshGit = useStore((s) => s.refreshGit);
  useEffect(() => {
    if (!activeProjectId) return;
    void refreshGit(activeProjectId);
    const interval = setInterval(() => void refreshGit(activeProjectId), 30000);
    return () => clearInterval(interval);
  }, [activeProjectId, refreshGit]);

  if (!activeProjectId) {
    return (
      <div className="flex h-full w-full items-center justify-center text-muted-foreground">
        <div className="text-center">
          <TerminalIcon className="mx-auto h-10 w-10 opacity-40" />
          <p className="mt-3 text-sm">
            Select or create a project to get started.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b bg-card/50 pl-2 pr-1">
        <div className="flex flex-1 items-center gap-0.5 overflow-x-auto">
          {tabOrder.map((id) => {
            const title = tabTitles[id];
            if (title == null) return null;
            const isActive = id === activeTabId;
            const isDragging = draggingTabId === id;
            const showBefore =
              dropTarget?.id === id &&
              dropTarget.side === "before" &&
              draggingTabId !== id;
            const showAfter =
              dropTarget?.id === id &&
              dropTarget.side === "after" &&
              draggingTabId !== id;
            const isRenaming = renamingTabId === id;
            return (
              <button
                key={id}
                draggable={!isRenaming}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  setRenameDraft(title);
                  setRenamingTabId(id);
                }}
                onDragStart={(e) => {
                  setDraggingTabId(id);
                  e.dataTransfer.effectAllowed = "move";
                  // Some platforms need a non-empty payload to start the drag.
                  e.dataTransfer.setData("text/plain", id);
                }}
                onDragOver={(e) => {
                  if (!draggingTabId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (draggingTabId === id) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const side =
                    e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                  if (dropTarget?.id !== id || dropTarget?.side !== side) {
                    setDropTarget({ id, side });
                  }
                }}
                onDragLeave={(e) => {
                  // Only clear if leaving the button entirely (not entering a child).
                  if (
                    e.currentTarget.contains(e.relatedTarget as Node | null)
                  ) {
                    return;
                  }
                  if (dropTarget?.id === id) setDropTarget(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = draggingTabId;
                  setDraggingTabId(null);
                  setDropTarget(null);
                  if (!from || from === id) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const side =
                    e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                  const current = tabOrder;
                  const fromIdx = current.indexOf(from);
                  let targetIdx = current.indexOf(id);
                  if (fromIdx === -1 || targetIdx === -1) return;
                  const next = current.slice();
                  next.splice(fromIdx, 1);
                  if (fromIdx < targetIdx) targetIdx -= 1;
                  const insertAt = side === "before" ? targetIdx : targetIdx + 1;
                  next.splice(insertAt, 0, from);
                  void reorderTabs(activeProjectId, next);
                }}
                onDragEnd={() => {
                  setDraggingTabId(null);
                  setDropTarget(null);
                }}
                onClick={() => setActiveTab(activeProjectId, id)}
                className={cn(
                  "group relative flex h-7 max-w-[200px] items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                  isActive
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/40",
                  isDragging && "opacity-50",
                )}
              >
                {showBefore && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-primary"
                  />
                )}
                {showAfter && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -right-0.5 top-1 bottom-1 w-0.5 rounded-full bg-primary"
                  />
                )}
                <TerminalIcon className="h-3.5 w-3.5 shrink-0" />
                {isRenaming ? (
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        const draft = renameDraft;
                        setRenamingTabId(null);
                        void renameTab(id, draft);
                      } else if (e.key === "Escape") {
                        setRenamingTabId(null);
                      }
                    }}
                    onBlur={() => {
                      const draft = renameDraft;
                      setRenamingTabId(null);
                      void renameTab(id, draft);
                    }}
                    className="h-5 w-28 truncate rounded border bg-background px-1 text-xs outline-none focus:ring-1 focus:ring-primary"
                  />
                ) : (
                  <span className="truncate">{title}</span>
                )}
                <span
                  role="button"
                  tabIndex={-1}
                  draggable={false}
                  onDragStart={(e) => e.preventDefault()}
                  className={cn(
                    "ml-1 shrink-0 rounded p-0.5 opacity-0 transition-opacity hover:bg-background/70 group-hover:opacity-100",
                    isActive && "opacity-60",
                  )}
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmCloseTabId(id);
                  }}
                >
                  <X className="h-3 w-3" />
                </span>
              </button>
            );
          })}
        </div>

        <SplitDropdown activeTabId={activeTabId} />

        <AutoTileButton projectId={activeProjectId} />

        {/* Labelled (not icon-only) so the in-app browser is easy to find. */}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs"
          aria-label="Open browser"
          title="Open the in-app browser"
          onClick={() => void openBrowserSmart("https://www.google.com")}
        >
          <Globe className="h-4 w-4" />
          Browser
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              aria-label="New terminal"
            >
              <Plus className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="max-h-[480px] w-64 overflow-y-auto"
          >
            <DropdownMenuItem onSelect={() => void createTab(activeProjectId)}>
              <TerminalIcon className="mr-2 h-4 w-4" />
              <span>Default shell</span>
            </DropdownMenuItem>

            {presets.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs">Presets</DropdownMenuLabel>
                {presets.map((p) => (
                  <DropdownMenuItem
                    key={p.id}
                    onSelect={() =>
                      void createTab(activeProjectId, {
                        command: p.command,
                        args: p.args,
                        title: p.name,
                      })
                    }
                  >
                    <span className="mr-2">{presetIcon(p)}</span>
                    <span>{p.name}</span>
                  </DropdownMenuItem>
                ))}
              </>
            )}

            {(["ai", "dev", "shell"] as const).map((cat) => {
              const items = detectedTools.filter(
                (t) =>
                  t.category === cat &&
                  // Skip duplicates of seeded presets
                  !presets.some((p) => p.command === t.id || p.command === t.command),
              );
              if (items.length === 0) return null;
              return (
                <div key={cat}>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs">
                    {cat === "ai"
                      ? "AI Agents"
                      : cat === "dev"
                      ? "Dev Tools"
                      : "Shells"}
                  </DropdownMenuLabel>
                  {items.map((t) => (
                    <DropdownMenuItem
                      key={t.id}
                      onSelect={() =>
                        void createTab(activeProjectId, {
                          command: t.command,
                          args: t.default_args,
                          title: t.display_name,
                        })
                      }
                    >
                      <span className="mr-2">
                        {brandIcon(t.id) ?? (cat === "ai" && t.id === "gemini" ? (
                          <Gem className="h-4 w-4" />
                        ) : (
                          <TerminalIcon className="h-4 w-4" />
                        ))}
                      </span>
                      <span>{t.display_name}</span>
                    </DropdownMenuItem>
                  ))}
                </div>
              );
            })}

            {detectedTools.some((t) => t.category === "emulator") && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs">
                  External Terminals
                </DropdownMenuLabel>
                {detectedTools
                  .filter((t) => t.category === "emulator")
                  .map((t) => {
                    const project = projects.find((p) => p.id === activeProjectId);
                    const cwd = project?.path ?? "~";
                    return (
                      <DropdownMenuItem
                        key={t.id}
                        onSelect={() =>
                          void api.openExternalTerminal(t.id, cwd).catch(() => {})
                        }
                      >
                        <span className="mr-2">
                          <ExternalLink className="h-4 w-4" />
                        </span>
                        <span>{t.display_name}</span>
                      </DropdownMenuItem>
                    );
                  })}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="relative flex-1 overflow-hidden">
        {tabOrder.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <div className="text-center">
              <p className="text-sm">No terminals open in this project.</p>
              <Button
                className="mt-3"
                size="sm"
                onClick={() => void createTab(activeProjectId)}
              >
                <Plus className="mr-1 h-4 w-4" />
                New terminal
              </Button>
            </div>
          </div>
        ) : (
          tabOrder.map((id) => (
            <PaneTree key={id} tabId={id} hidden={id !== activeTabId} />
          ))
        )}
      </div>

      <Dialog
        open={confirmCloseTabId !== null}
        onOpenChange={(v) => {
          if (!v) setConfirmCloseTabId(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            {(() => {
              const id = confirmCloseTabId;
              const tab = id ? useStore.getState().tabsById[id] : null;
              const leaves = tab ? findLeaves(parseLayout(tab)) : [];
              const kinds = new Set(
                leaves.map((l) => (l as { kind?: string }).kind ?? "terminal"),
              );
              const hasTerminal = kinds.has("terminal");
              const hasEditor = kinds.has("editor") || kinds.has("diff");
              const title = !hasTerminal && hasEditor ? "Close file?" : "Close tab?";
              const name = id ? tabTitles[id] ?? "This tab" : "This tab";
              const body =
                !hasTerminal && hasEditor
                  ? `"${name}" will be closed. Unsaved changes will be lost.`
                  : hasEditor
                    ? `"${name}" will close. Any running process will exit and unsaved edits will be lost.`
                    : `"${name}" will be terminated. Any running process in this tab will exit.`;
              return (
                <>
                  <DialogTitle>{title}</DialogTitle>
                  <DialogDescription>{body}</DialogDescription>
                </>
              );
            })()}
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmCloseTabId(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const id = confirmCloseTabId;
                setConfirmCloseTabId(null);
                if (id) void closeTab(id);
              }}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AutoTileButton({ projectId }: { projectId: string | null }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  // Each pick carries a stable id so the Selector list reconciles correctly
  // when the pane count changes (array-index keys would mismatch controls).
  // `role` is an AI role id, or "__none" when no role is attached.
  const [picks, setPicks] = useState<
    { id: string; value: string; role: string }[]
  >(() =>
    Array.from({ length: 4 }, () => ({
      id: crypto.randomUUID(),
      value: "__shell",
      role: "__none",
    })),
  );
  const detectedTools = useStore((s) => s.detectedTools);
  const presets = useStore((s) => s.presets);
  const createTiledTab = useStore((s) => s.createTiledTab);
  const aiRoles = useStore((s) => s.aiRoles);
  const loadAIRoles = useStore((s) => s.loadAIRoles);

  const candidates = useMemo(
    () => [
      {
        key: "__shell",
        name: "Default shell",
        command: null as string | null,
        args: [] as string[],
        isAi: false,
      },
      ...presets.map((p) => ({
        key: `preset:${p.id}`,
        name: p.name,
        command: p.command,
        args: p.args,
        isAi: false,
      })),
      ...detectedTools
        .filter((t) => t.category === "ai" || t.category === "dev")
        .map((t) => ({
          key: `tool:${t.id}`,
          name: t.display_name,
          command: t.command,
          args: t.default_args,
          isAi: t.category === "ai",
        })),
    ],
    [presets, detectedTools],
  );

  const findCandidate = (key: string) =>
    candidates.find((c) => c.key === key) ?? candidates[0];

  // Roles can only be attached if at least one AI CLI was detected.
  const hasAiCli = candidates.some((c) => c.isAi);

  const setCount = (n: number) => {
    const clamped = Math.max(2, Math.min(16, n));
    setPicks((prev) => {
      if (clamped === prev.length) return prev;
      if (clamped > prev.length) {
        const lastValue = prev[prev.length - 1]?.value ?? "__shell";
        const lastRole = prev[prev.length - 1]?.role ?? "__none";
        const added = Array.from({ length: clamped - prev.length }, () => ({
          id: crypto.randomUUID(),
          value: lastValue,
          role: lastRole,
        }));
        return [...prev, ...added];
      }
      return prev.slice(0, clamped);
    });
  };

  if (!projectId) return null;
  const projectIdAtClick = projectId;

  const submit = async () => {
    const templates = picks.map((pick) => {
      const c = findCandidate(pick.value);
      // A role only applies to an AI CLI; its prompt is typed into the CLI's
      // chat input after launch (see TerminalView), never baked into args.
      const role =
        c.isAi && pick.role !== "__none"
          ? aiRoles.find((r) => r.id === pick.role)
          : undefined;
      return {
        command: c.command,
        args: c.args,
        injectPrompt: role?.system_prompt,
      };
    });
    setOpen(false);
    setName("");
    await createTiledTab(projectIdAtClick, templates, name.trim() || undefined);
  };

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 p-0"
        aria-label="Create tiled tab"
        title="Create a new tab with tiled panes"
        onClick={() => {
          setOpen(true);
          if (aiRoles.length === 0) void loadAIRoles();
        }}
      >
        <LayoutGrid className="h-4 w-4" />
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-label="New tiled tab"
            className="flex w-[34rem] flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="border-b border-border/60 px-5 py-4">
              <h3 className="text-sm font-semibold text-foreground">
                New tiled tab
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Open one tab split into panes, each running its own CLI.
              </p>
            </div>

            {/* Body */}
            <div className="space-y-5 px-5 py-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="tiled-tab-name"
                  className="text-xs font-medium text-foreground"
                >
                  Name{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <input
                  id="tiled-tab-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Auto-named on collision (e.g. shell 1)"
                  className="h-9 w-full rounded-md border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-ring/50"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-foreground">
                    Pane count
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Between 2 and 16 panes
                  </p>
                </div>
                <div className="flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0 text-base leading-none"
                    aria-label="Remove a pane"
                    onClick={() => setCount(picks.length - 1)}
                    disabled={picks.length <= 2}
                  >
                    −
                  </Button>
                  <span className="w-8 text-center text-sm font-semibold tabular-nums text-foreground">
                    {picks.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0 text-base leading-none"
                    aria-label="Add a pane"
                    onClick={() => setCount(picks.length + 1)}
                    disabled={picks.length >= 16}
                  >
                    +
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-foreground">
                  CLI &amp; role per pane
                </p>
                <ul className="max-h-[17rem] space-y-1.5 overflow-y-auto pr-1">
                  {picks.map((pick, idx) => (
                    <li
                      key={pick.id}
                      className="flex items-center gap-2 rounded-md border border-border/60 bg-background/60 px-3 py-1.5"
                    >
                      <span className="w-12 shrink-0 text-xs font-medium text-muted-foreground">
                        Pane {idx + 1}
                      </span>
                      <div className="ml-auto flex items-center gap-1.5">
                        <Selector
                          value={pick.value}
                          onChange={(v) =>
                            setPicks((prev) =>
                              prev.map((p, i) =>
                                i === idx
                                  ? {
                                      ...p,
                                      value: v,
                                      // Drop the role if the new CLI isn't AI.
                                      role: findCandidate(v).isAi
                                        ? p.role
                                        : "__none",
                                    }
                                  : p,
                              ),
                            )
                          }
                          options={candidates.map((c) => ({
                            value: c.key,
                            label: c.name,
                          }))}
                        />
                        <Selector
                          value={pick.role}
                          disabled={!hasAiCli}
                          onChange={(v) =>
                            setPicks((prev) =>
                              prev.map((p, i) => {
                                if (i !== idx) return p;
                                // Choosing a role on a non-AI pane switches it
                                // to an AI CLI so the role has somewhere to run.
                                if (
                                  v !== "__none" &&
                                  !findCandidate(p.value).isAi
                                ) {
                                  const firstAi = candidates.find(
                                    (c) => c.isAi,
                                  );
                                  if (firstAi)
                                    return { ...p, role: v, value: firstAi.key };
                                }
                                return { ...p, role: v };
                              }),
                            )
                          }
                          options={[
                            { value: "__none", label: "No role" },
                            ...aiRoles.map((r) => ({
                              value: r.id,
                              label: r.name,
                            })),
                          ]}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Footer */}
            <div className="flex justify-end gap-2 border-t border-border/60 bg-muted/30 px-5 py-3">
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => void submit()}>
                Create
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SplitDropdown({ activeTabId }: { activeTabId: string | null }) {
  const presets = useStore((s) => s.presets);
  const detectedTools = useStore((s) => s.detectedTools);
  const splitActivePane = useStore((s) => s.splitActivePane);
  const [direction, setDirection] = useState<"row" | "column">("row");

  if (!activeTabId) return null;
  const tabIdAtOpen = activeTabId;

  const doSplit = (command: string | null, args: string[]) => {
    void splitActivePane(tabIdAtOpen, direction, { command, args });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0"
          aria-label="Split pane with CLI"
          title="Split active pane with a CLI"
        >
          <SplitSquareHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-[480px] w-64 overflow-y-auto"
      >
        <div className="flex items-center justify-between px-2 py-1.5 text-xs text-muted-foreground">
          <span>Direction</span>
          <div className="flex gap-1">
            <Button
              variant={direction === "row" ? "secondary" : "ghost"}
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={(e) => {
                e.preventDefault();
                setDirection("row");
              }}
            >
              Right
            </Button>
            <Button
              variant={direction === "column" ? "secondary" : "ghost"}
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={(e) => {
                e.preventDefault();
                setDirection("column");
              }}
            >
              Down
            </Button>
          </div>
        </div>

        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => doSplit(null, [])}>
          <TerminalIcon className="mr-2 h-4 w-4" />
          <span>Default shell</span>
        </DropdownMenuItem>

        {presets.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs">Presets</DropdownMenuLabel>
            {presets.map((p) => (
              <DropdownMenuItem
                key={p.id}
                onSelect={() => doSplit(p.command, p.args)}
              >
                <span className="mr-2">{presetIcon(p)}</span>
                <span>{p.name}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}

        {(["ai", "dev", "shell"] as const).map((cat) => {
          const items = detectedTools.filter(
            (t) =>
              t.category === cat &&
              !presets.some(
                (p) => p.command === t.id || p.command === t.command,
              ),
          );
          if (items.length === 0) return null;
          return (
            <div key={cat}>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs">
                {cat === "ai"
                  ? "AI Agents"
                  : cat === "dev"
                  ? "Dev Tools"
                  : "Shells"}
              </DropdownMenuLabel>
              {items.map((t) => (
                <DropdownMenuItem
                  key={t.id}
                  onSelect={() => doSplit(t.command, t.default_args)}
                >
                  <span className="mr-2">
                    {brandIcon(t.id) ??
                      (cat === "ai" && t.id === "gemini" ? (
                        <Gem className="h-4 w-4" />
                      ) : (
                        <TerminalIcon className="h-4 w-4" />
                      ))}
                  </span>
                  <span>{t.display_name}</span>
                </DropdownMenuItem>
              ))}
            </div>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
