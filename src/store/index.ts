import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import type { Terminal } from "@xterm/xterm";
import type { SearchAddon } from "@xterm/addon-search";

import type {
  AIRole,
  AppSettings,
  ChangedFile,
  DetectedTool,
  FileEntry,
  GitStatus,
  LayoutNode,
  Preset,
  Project,
  SearchHit,
  SearchOpts,
  TabRecord,
} from "@/types/ipc";
import * as api from "@/lib/tauri";
import {
  loadBindingOverrides,
  saveBindingOverrides,
} from "@/lib/shortcuts/persistence";
import { effectiveBindings } from "@/lib/shortcuts/registry";

export type Theme = "dark" | "light" | "system";
export type View = "terminal" | "settings";
export type RightSidebarTab = "files" | "open" | "search" | "git";

export interface RightSidebarState {
  open: boolean;
  widthPct: number;
  tab: RightSidebarTab;
}

export interface Tab extends TabRecord {}

function ensureKind(node: LayoutNode): LayoutNode {
  if (node.type === "leaf") {
    if ((node as { kind?: string }).kind) return node;
    return { ...node, kind: "terminal" };
  }
  return { ...node, children: node.children.map(ensureKind) };
}

export function parseLayout(tab: TabRecord): LayoutNode {
  if (tab.layout_json && tab.layout_json.trim() !== "") {
    try {
      return ensureKind(JSON.parse(tab.layout_json) as LayoutNode);
    } catch {
      // fall through
    }
  }
  // Migrate flat tab to single-leaf layout
  return {
    type: "leaf",
    paneId: tab.id,
    kind: "terminal",
    cwd: tab.cwd,
    command: tab.command,
    args: tab.args,
  };
}

export function findLeaves(node: LayoutNode): Array<{
  paneId: string;
  cwd: string;
  command: string | null;
  args: string[];
}> {
  if (node.type === "leaf") return [node];
  return node.children.flatMap(findLeaves);
}

function uid(): string {
  return crypto.randomUUID();
}

function replaceLeaf(
  node: LayoutNode,
  targetPaneId: string,
  replacer: (leaf: LayoutNode & { type: "leaf" }) => LayoutNode,
): LayoutNode {
  if (node.type === "leaf") {
    return node.paneId === targetPaneId ? replacer(node) : node;
  }
  return {
    ...node,
    children: node.children.map((c) => replaceLeaf(c, targetPaneId, replacer)),
  };
}

function removeLeaf(node: LayoutNode, targetPaneId: string): LayoutNode | null {
  if (node.type === "leaf") {
    return node.paneId === targetPaneId ? null : node;
  }
  const next: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((c, i) => {
    const r = removeLeaf(c, targetPaneId);
    if (r) {
      next.push(r);
      sizes.push(node.sizes[i] ?? 100 / node.children.length);
    }
  });
  if (next.length === 0) return null;
  if (next.length === 1) return next[0];
  const sum = sizes.reduce((a, b) => a + b, 0);
  return { ...node, children: next, sizes: sizes.map((s) => (s / sum) * 100) };
}

export function autoTileLayout(
  templates: { cwd: string; command: string | null; args: string[] }[],
): LayoutNode {
  if (templates.length === 0) {
    throw new Error("autoTileLayout requires at least one template");
  }
  const count = templates.length;
  if (count <= 1) {
    const t = templates[0];
    return {
      type: "leaf",
      paneId: uid(),
      kind: "terminal",
      cwd: t.cwd,
      command: t.command,
      args: t.args,
    };
  }
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const columns: LayoutNode[] = [];
  let cursor = 0;
  for (let c = 0; c < cols && cursor < count; c++) {
    const rowsThisCol = Math.min(rows, count - cursor);
    const leaves: LayoutNode[] = [];
    for (let r = 0; r < rowsThisCol; r++) {
      const t = templates[cursor++];
      leaves.push({
        type: "leaf",
        paneId: uid(),
        kind: "terminal",
        cwd: t.cwd,
        command: t.command,
        args: t.args,
      });
    }
    if (leaves.length === 1) {
      columns.push(leaves[0]);
    } else {
      columns.push({
        type: "split",
        direction: "column",
        sizes: leaves.map(() => 100 / leaves.length),
        children: leaves,
      });
    }
  }
  if (columns.length === 1) return columns[0];
  return {
    type: "split",
    direction: "row",
    sizes: columns.map(() => 100 / columns.length),
    children: columns,
  };
}

const DEFAULT_RIGHT_SIDEBAR: RightSidebarState = {
  open: true,
  widthPct: 28,
  tab: "files",
};

function persistRightSidebar(s: RightSidebarState): void {
  void api
    .setAppState("right_sidebar", JSON.stringify(s))
    .catch(() => undefined);
}

const RECENT_FILES_CAP = 50;
let recentPersistTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersistRecent(list: string[]): void {
  if (recentPersistTimer) clearTimeout(recentPersistTimer);
  recentPersistTimer = setTimeout(() => {
    void api
      .setAppState("recent_files", JSON.stringify(list))
      .catch((e) => console.warn("persist recent_files failed", e));
  }, 500);
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  font_size: 14,
  font_family: "JetBrains Mono, monospace",
  default_shell: null,
  scrollback: 5000,
  cursor_blink: true,
  webgl_enabled: false,
  editor_font_size: 13,
  editor_tab_size: 2,
  editor_word_wrap: false,
  editor_line_numbers: true,
  editor_auto_save: false,
};

interface Store {
  // Projects
  projects: Project[];
  activeProjectId: string | null;
  loadProjects: () => Promise<void>;
  createProject: (name: string, path: string) => Promise<Project>;
  deleteProject: (id: string) => Promise<void>;
  selectProject: (id: string | null) => void;

  // Tabs
  tabsById: Record<string, Tab>;
  tabOrderByProject: Record<string, string[]>;
  activeTabIdByProject: Record<string, string | null>;
  loadTabs: (projectId: string) => Promise<void>;
  createTab: (
    projectId: string,
    opts?: {
      command?: string | null;
      args?: string[];
      title?: string;
      cwd?: string;
    },
  ) => Promise<Tab>;
  closeTab: (tabId: string) => Promise<void>;
  setActiveTab: (projectId: string, tabId: string) => void;
  reorderTabs: (projectId: string, newOrder: string[]) => Promise<void>;
  renameTab: (tabId: string, title: string) => Promise<void>;

  // Presets
  presets: Preset[];
  loadPresets: (projectId: string | null) => Promise<void>;

  // Settings
  theme: Theme;
  settings: AppSettings;
  setTheme: (t: Theme) => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  loadSettings: () => Promise<void>;

  // View routing
  view: View;
  setView: (v: View) => void;

  // Browser pane modal sync — when true, BrowserView shrinks its native
  // webview off-screen so React modals/dropdowns can render on top of
  // the layout area (child webviews are always above the parent webview).
  modalOpen: boolean;
  setModalOpen: (open: boolean) => void;

  // Detected tools
  detectedTools: DetectedTool[];
  detectingTools: boolean;
  detectedAt: number;
  loadDetectedTools: (force?: boolean) => Promise<void>;

  // AI roles
  aiRoles: AIRole[];
  loadingAIRoles: boolean;
  loadAIRoles: () => Promise<void>;
  launchAIRole: (roleId: string, cliId: string) => Promise<void>;

  // CopyPromptModal: shown when the user picks a role + an AI CLI that has no
  // native system-prompt flag. The user copies the prompt to clipboard and we
  // spawn a blank PTY tab for the CLI so they can paste it manually.
  copyPrompt: { role: AIRole; cli: DetectedTool } | null;
  openCopyPrompt: (role: AIRole, cli: DetectedTool) => void;
  closeCopyPrompt: () => void;
  copyPromptAndLaunch: () => Promise<void>;

  // Panes / layout
  activePaneIdByTab: Record<string, string>;
  setActivePane: (tabId: string, paneId: string) => void;
  fullscreenPaneIdByTab: Record<string, string | null>;
  toggleFullscreenPane: (tabId: string, paneId: string) => void;
  exitFullscreen: (tabId: string) => void;
  splitActivePane: (
    tabId: string,
    direction: "row" | "column",
    opts?: {
      command?: string | null;
      args?: string[];
      cwd?: string;
      kind?: "terminal" | "editor" | "diff" | "browser" | "ai_chat";
      filePath?: string | null;
      url?: string | null;
      conversationId?: string | null;
    },
  ) => Promise<void>;
  openBrowserSmart: (url: string) => Promise<void>;
  openAIChatSmart: (conversationId?: string | null) => Promise<void>;
  setPaneConversation: (paneId: string, conversationId: string) => void;
  closePane: (tabId: string, paneId: string) => Promise<void>;
  autoTilePane: (
    tabId: string,
    templates: { command: string | null; args: string[]; cwd?: string }[],
  ) => Promise<void>;
  createTiledTab: (
    projectId: string,
    templates: {
      command: string | null;
      args: string[];
      cwd?: string;
      injectPrompt?: string;
    }[],
    title?: string,
  ) => Promise<void>;
  saveTabLayout: (tabId: string, layout: LayoutNode) => Promise<void>;

  // PTY ↔ pane mapping
  paneIdByPtyId: Record<string, string>;
  tabIdByPaneId: Record<string, string>;
  registerPane: (tabId: string, paneId: string) => void;
  attachPtyToPane: (paneId: string, ptyId: string) => void;
  unregisterPane: (paneId: string) => void;
  paneActivity: Record<string, boolean>;
  markPaneActivity: (paneId: string, active: boolean) => void;

  // Role prompts queued for injection into a pane's CLI once its PTY spawns.
  // Transient (never persisted); consumed exactly once by TerminalView.
  pendingInjectByPaneId: Record<string, string>;
  consumePendingInject: (paneId: string) => string | undefined;

  // Git status per project path
  gitByProjectId: Record<string, GitStatus | null>;
  refreshGit: (projectId: string) => Promise<void>;

  // Theme variant (Phase 3.3)
  themeVariant: string;
  setThemeVariant: (variant: string) => Promise<void>;

  // Editor: open files keyed by paneId
  openFilesByPaneId: Record<string, OpenFile>;
  openFileInPane: (paneId: string, filePath: string) => Promise<void>;
  saveFileInPane: (paneId: string) => Promise<void>;
  markFileDirty: (paneId: string, content: string) => void;
  closeFileInPane: (paneId: string) => void;
  openFileSmart: (filePath: string) => Promise<void>;
  openDiffSmart: (filePath: string) => Promise<void>;

  // Right sidebar
  rightSidebar: RightSidebarState;
  toggleRightSidebar: () => void;
  setRightSidebarOpen: (open: boolean) => void;
  setRightSidebarWidth: (pct: number) => void;
  setRightSidebarTab: (tab: RightSidebarTab) => void;
  loadRightSidebarPrefs: () => Promise<void>;

  // File tree
  fileTreeExpanded: Record<string, boolean>;
  fileTreeChildren: Record<string, FileEntry[]>;
  fileTreeLoading: Record<string, boolean>;
  fileTreeError: Record<string, string | null>;
  toggleDir: (path: string) => Promise<void>;
  refreshDir: (path: string) => Promise<void>;

  // Git changes per project
  gitChangedFiles: Record<string, ChangedFile[]>;
  gitChangedFilesLoading: Record<string, boolean>;
  gitChangedFilesError: Record<string, string | null>;
  refreshGitChanges: (projectId: string) => Promise<void>;

  // In-file search
  searchQuery: string;
  searchOpts: SearchOpts;
  searchHits: SearchHit[];
  searchLoading: boolean;
  searchError: string | null;
  setSearchQuery: (q: string) => void;
  setSearchOpts: (o: Partial<SearchOpts>) => void;
  runSearch: () => Promise<void>;
  clearSearch: () => void;

  // Recent files (MRU, cap 50)
  recentFiles: string[];
  loadRecentFiles: () => Promise<void>;
  pushRecent: (filePath: string) => void;

  // Per-pane terminal scrollback search overlay
  terminalSearchOpenByPaneId: Record<string, boolean>;
  toggleTerminalSearch: (paneId: string) => void;
  closeTerminalSearch: (paneId: string) => void;

  // Shortcut registry — effective bindings keyed by binding id, fully
  // populated from defaults + overrides at load time. The dispatcher
  // reads this map; the rebind UI calls setShortcutBinding / reset.
  shortcutBindings: Record<string, string>;
  loadShortcutBindings: () => Promise<void>;
  setShortcutBinding: (id: string, keys: string) => Promise<void>;
  resetShortcutBinding: (id: string) => Promise<void>;
  resetAllShortcutBindings: () => Promise<void>;

}

export interface OpenFile {
  path: string;
  content: string;
  originalContent: string;
  dirty: boolean;
  truncated: boolean;
  isBinary: boolean;
  error: string | null;
  loading: boolean;
}

export const useStore = create<Store>()(
  subscribeWithSelector((set, get) => ({
    projects: [],
    activeProjectId: null,

    loadProjects: async () => {
      const projects = await api.listProjects();
      set({ projects });
      // Re-check activeProjectId AFTER the await for last_active_project
      // resolves — otherwise two concurrent loadProjects calls (hot reload,
      // duplicate mount) both observe `null` and both call `set`, and the
      // second one races the first.
      if (!get().activeProjectId && projects.length > 0) {
        const last = await api.getAppState("last_active_project");
        if (get().activeProjectId) return;
        const id =
          last && projects.find((p) => p.id === last) ? last : projects[0].id;
        set({ activeProjectId: id });
      }
    },

    createProject: async (name, path) => {
      const p = await api.createProject({ name, path, color: null });
      set((s) => ({ projects: [...s.projects, p], activeProjectId: p.id }));
      void api.setAppState("last_active_project", p.id);
      return p;
    },

    deleteProject: async (id) => {
      await api.deleteProject(id);
      set((s) => {
        const projects = s.projects.filter((p) => p.id !== id);
        const activeProjectId =
          s.activeProjectId === id ? (projects[0]?.id ?? null) : s.activeProjectId;
        const { [id]: _o, ...tabOrderByProject } = s.tabOrderByProject;
        const { [id]: _a, ...activeTabIdByProject } = s.activeTabIdByProject;
        return { projects, activeProjectId, tabOrderByProject, activeTabIdByProject };
      });
    },

    selectProject: (id) => {
      set({ activeProjectId: id });
      if (id) void api.setAppState("last_active_project", id);
    },

    tabsById: {},
    tabOrderByProject: {},
    activeTabIdByProject: {},

    loadTabs: async (projectId) => {
      const tabs = await api.listTabs(projectId);
      set((s) => {
        const tabsById = { ...s.tabsById };
        const order: string[] = [];
        for (const t of tabs) {
          tabsById[t.id] = { ...t };
          order.push(t.id);
        }
        const activeTabIdByProject = { ...s.activeTabIdByProject };
        if (activeTabIdByProject[projectId] == null && order.length > 0) {
          activeTabIdByProject[projectId] = order[0];
        }
        return {
          tabsById,
          tabOrderByProject: { ...s.tabOrderByProject, [projectId]: order },
          activeTabIdByProject,
        };
      });
    },

    createTab: async (projectId, opts) => {
      const project = get().projects.find((p) => p.id === projectId);
      if (!project) throw new Error(`project not found: ${projectId}`);

      const order = get().tabOrderByProject[projectId] ?? [];
      const sort_order = order.length + 1;
      const cwd = opts?.cwd ?? project.path;
      const command = opts?.command ?? null;
      const args = opts?.args ?? [];
      const baseTitle = opts?.title ?? (command ? command : "shell");
      const used = new Set(
        order
          .map((id) => get().tabsById[id]?.title)
          .filter((t): t is string => t != null),
      );
      let title = baseTitle;
      if (used.has(title)) {
        for (let i = 1; ; i++) {
          const cand = `${baseTitle} ${i}`;
          if (!used.has(cand)) {
            title = cand;
            break;
          }
        }
      }

      const tab: TabRecord = {
        id: crypto.randomUUID(),
        project_id: projectId,
        title,
        cwd,
        command,
        args,
        sort_order,
        created_at: new Date().toISOString(),
        layout_json: "",
      };
      const saved = await api.saveTab(tab);

      set((s) => ({
        tabsById: { ...s.tabsById, [saved.id]: { ...saved } },
        tabOrderByProject: {
          ...s.tabOrderByProject,
          [projectId]: [...(s.tabOrderByProject[projectId] ?? []), saved.id],
        },
        activeTabIdByProject: {
          ...s.activeTabIdByProject,
          [projectId]: saved.id,
        },
      }));

      return saved;
    },

    closeTab: async (tabId) => {
      const state = get();
      const tab = state.tabsById[tabId];
      if (!tab) return;
      // Kill every PTY whose pane belongs to this tab (multi-pane tabs).
      const ptyIds: string[] = [];
      for (const [ptyId, paneId] of Object.entries(state.paneIdByPtyId)) {
        if (state.tabIdByPaneId[paneId] === tabId) ptyIds.push(ptyId);
      }
      // Collect every paneId associated with this tab so we can purge
      // the per-pane side state in a single batched `set` below. Two
      // sources contribute: panes that are currently attached to a PTY
      // (tabIdByPaneId entries) AND panes derived from the persisted
      // layout (e.g. editor/diff leaves that never had a PTY). Together
      // they cover the leaves that PaneTree would mount.
      const paneIds = new Set<string>();
      for (const [paneId, ttabId] of Object.entries(state.tabIdByPaneId)) {
        if (ttabId === tabId) paneIds.add(paneId);
      }
      try {
        for (const leaf of findLeaves(parseLayout(tab))) {
          paneIds.add(leaf.paneId);
        }
      } catch {
        // Malformed layout — fall back to the live tabIdByPaneId set.
      }
      await Promise.all(
        ptyIds.map((id) => api.killPty(id).catch(() => undefined)),
      );
      await api.deleteTab(tabId);
      set((s) => {
        const { [tabId]: _r, ...tabsById } = s.tabsById;
        const projectId = tab.project_id;
        const order = (s.tabOrderByProject[projectId] ?? []).filter(
          (id) => id !== tabId,
        );
        const activeTabIdByProject = { ...s.activeTabIdByProject };
        if (activeTabIdByProject[projectId] === tabId) {
          activeTabIdByProject[projectId] = order[0] ?? null;
        }
        const { [tabId]: _fs, ...fullscreenPaneIdByTab } =
          s.fullscreenPaneIdByTab;
        const { [tabId]: _ap, ...activePaneIdByTab } = s.activePaneIdByTab;

        // Drop every per-pane entry owned by this tab so closed tabs
        // don't leak side state. PaneTree's unmount-effect would also
        // call unregisterPane for each leaf, but: (a) that fires after
        // React commits, leaving a transient window; (b) for tabs
        // closed before they were ever rendered, no unmount runs at all.
        const tabIdByPaneId = { ...s.tabIdByPaneId };
        const paneActivity = { ...s.paneActivity };
        const openFilesByPaneId = { ...s.openFilesByPaneId };
        const terminalSearchOpenByPaneId = { ...s.terminalSearchOpenByPaneId };
        for (const paneId of paneIds) {
          delete tabIdByPaneId[paneId];
          delete paneActivity[paneId];
          delete openFilesByPaneId[paneId];
          delete terminalSearchOpenByPaneId[paneId];
        }
        const paneIdByPtyId = Object.fromEntries(
          Object.entries(s.paneIdByPtyId).filter(
            ([, paneId]) => !paneIds.has(paneId),
          ),
        );

        return {
          tabsById,
          tabOrderByProject: { ...s.tabOrderByProject, [projectId]: order },
          activeTabIdByProject,
          fullscreenPaneIdByTab,
          activePaneIdByTab,
          tabIdByPaneId,
          paneActivity,
          openFilesByPaneId,
          terminalSearchOpenByPaneId,
          paneIdByPtyId,
        };
      });
      // Drop the module-level side maps AFTER `set` returns so the
      // updater stays pure (Zustand updaters must not have side effects).
      for (const paneId of paneIds) {
        terminalRegistry.delete(paneId);
        paneRefreshers.delete(paneId);
        paneSearchers.delete(paneId);
        pendingOutputByPaneId.delete(paneId);
      }
    },

    setActiveTab: (projectId, tabId) =>
      set((s) => ({
        activeTabIdByProject: { ...s.activeTabIdByProject, [projectId]: tabId },
      })),

    renameTab: async (tabId, title) => {
      const t = get().tabsById[tabId];
      if (!t) return;
      const trimmed = title.trim();
      if (!trimmed || trimmed === t.title) return;
      const order = get().tabOrderByProject[t.project_id] ?? [];
      const used = new Set(
        order
          .filter((id) => id !== tabId)
          .map((id) => get().tabsById[id]?.title)
          .filter((s): s is string => s != null),
      );
      let finalTitle = trimmed;
      if (used.has(finalTitle)) {
        for (let i = 1; ; i++) {
          const cand = `${trimmed} ${i}`;
          if (!used.has(cand)) {
            finalTitle = cand;
            break;
          }
        }
      }
      const next: Tab = { ...t, title: finalTitle };
      set((s) => ({ tabsById: { ...s.tabsById, [tabId]: next } }));
      try {
        await api.saveTab(next);
      } catch (e) {
        console.error("renameTab: persist failed", e);
      }
    },

    reorderTabs: async (projectId, newOrder) => {
      const prev = get().tabOrderByProject[projectId] ?? [];
      if (newOrder.length !== prev.length) return;
      let changed = false;
      for (let i = 0; i < newOrder.length; i++) {
        if (newOrder[i] !== prev[i]) {
          changed = true;
          break;
        }
      }
      if (!changed) return;

      const toPersist: TabRecord[] = [];
      set((s) => {
        const tabsById = { ...s.tabsById };
        for (let i = 0; i < newOrder.length; i++) {
          const id = newOrder[i];
          const t = tabsById[id];
          if (!t) continue;
          const next = { ...t, sort_order: i + 1 };
          tabsById[id] = next;
        }
        return {
          tabsById,
          tabOrderByProject: { ...s.tabOrderByProject, [projectId]: newOrder },
        };
      });
      // Collect the records to persist AFTER `set` returns so the updater
      // stays pure (Zustand updaters must not mutate outer state).
      const reordered = get().tabsById;
      for (const id of newOrder) {
        const t = reordered[id];
        if (t) toPersist.push(t);
      }

      try {
        await Promise.all(toPersist.map((t) => api.saveTab(t)));
      } catch (e) {
        // Optimistic update already applied. Matches updateSettings:
        // surface in devtools rather than silently dropping the write.
        console.error("reorderTabs: persist failed", e);
      }
    },

    presets: [],
    loadPresets: async (projectId) => {
      const presets = await api.listPresets(projectId);
      set({ presets });
    },

    theme: "dark",
    settings: DEFAULT_SETTINGS,
    setTheme: async (t) => {
      await get().updateSettings({ theme: t });
    },
    updateSettings: async (patch) => {
      const next = { ...get().settings, ...patch };
      set({ settings: next, theme: next.theme as Theme });
      applyThemeToHtml(next.theme as Theme);
      try {
        await api.saveSettings(next);
      } catch (e) {
        // The UI has already optimistically applied the change. The
        // expected failure mode is a read-only config dir or full disk —
        // surface it in devtools rather than silently dropping the write.
        console.error("updateSettings: saveSettings failed", e);
      }
    },
    loadSettings: async () => {
      try {
        const raw = await api.loadSettings();
        const merged: AppSettings = { ...DEFAULT_SETTINGS, ...raw };
        set({ settings: merged, theme: merged.theme as Theme });
        applyThemeToHtml(merged.theme as Theme);
        try {
          const variant = await api.getAppState("theme_variant");
          if (variant) {
            set({ themeVariant: variant });
            applyThemeVariant(variant);
          }
        } catch {
          // ignore
        }
      } catch {
        applyThemeToHtml("dark");
      }
      try {
        await get().loadShortcutBindings();
      } catch (e) {
        console.warn("loadShortcutBindings: failed", e);
      }
    },

    view: "terminal",
    setView: (v) => set({ view: v }),

    modalOpen: false,
    setModalOpen: (open) => set({ modalOpen: open }),

    aiRoles: [],
    loadingAIRoles: false,
    loadAIRoles: async () => {
      if (get().loadingAIRoles) return;
      set({ loadingAIRoles: true });
      try {
        const roles = await api.listAIRoles();
        set({ aiRoles: roles });
      } catch (e) {
        console.warn("loadAIRoles failed", e);
      } finally {
        set({ loadingAIRoles: false });
      }
    },
    launchAIRole: async (roleId, cliId) => {
      const role = get().aiRoles.find((r) => r.id === roleId);
      if (!role) throw new Error(`role not found: ${roleId}`);
      const projectId = get().activeProjectId;
      if (!projectId) throw new Error("no active project");
      const plan = await api.resolveAIRoleLaunch(roleId, cliId);
      // Reuse the existing tab-creation flow: createTab spawns a PTY with the
      // given command/args. The system prompt is already baked into plan.args
      // by the backend adapter.
      await get().createTab(projectId, {
        command: plan.command,
        args: plan.args,
        title: `${role.name} · ${cliId}`,
      });
      set({ view: "terminal" });
    },

    copyPrompt: null,
    openCopyPrompt: (role, cli) => set({ copyPrompt: { role, cli } }),
    closeCopyPrompt: () => set({ copyPrompt: null }),
    copyPromptAndLaunch: async () => {
      const pending = get().copyPrompt;
      if (!pending) return;
      const projectId = get().activeProjectId;
      if (!projectId) throw new Error("no active project");
      // Copy first — if the clipboard write fails the user gets the error
      // before we spawn a PTY they'd have to clean up.
      await navigator.clipboard.writeText(pending.role.system_prompt);
      // Spawn the CLI with no args so it lands at its normal prompt; the
      // user pastes the system prompt as their first message.
      await get().createTab(projectId, {
        command: pending.cli.command,
        args: pending.cli.default_args,
        title: `${pending.role.name} · ${pending.cli.id}`,
      });
      set({ view: "terminal", copyPrompt: null });
    },

    detectedTools: [],
    detectingTools: false,
    detectedAt: 0,
    loadDetectedTools: async (force = false) => {
      const s = get();
      if (s.detectingTools) return;
      if (!force && s.detectedTools.length > 0 && Date.now() - s.detectedAt < 60_000) {
        return;
      }
      set({ detectingTools: true });
      try {
        const tools = await api.detectTools();
        set({ detectedTools: tools, detectedAt: Date.now() });
      } catch (e) {
        // Detection is best-effort but still log so a misconfigured PATH
        // or backend error is debuggable from devtools instead of being
        // invisible.
        console.warn("loadDetectedTools: detection failed", e);
      } finally {
        set({ detectingTools: false });
      }
    },

    activePaneIdByTab: {},
    setActivePane: (tabId, paneId) =>
      set((s) => ({
        activePaneIdByTab: { ...s.activePaneIdByTab, [tabId]: paneId },
      })),

    fullscreenPaneIdByTab: {},
    toggleFullscreenPane: (tabId, paneId) =>
      set((s) => {
        const current = s.fullscreenPaneIdByTab[tabId] ?? null;
        return {
          fullscreenPaneIdByTab: {
            ...s.fullscreenPaneIdByTab,
            [tabId]: current === paneId ? null : paneId,
          },
        };
      }),
    exitFullscreen: (tabId) =>
      set((s) => {
        if ((s.fullscreenPaneIdByTab[tabId] ?? null) === null) return s;
        return {
          fullscreenPaneIdByTab: {
            ...s.fullscreenPaneIdByTab,
            [tabId]: null,
          },
        };
      }),

    splitActivePane: async (tabId, direction, opts) => {
      const tab = get().tabsById[tabId];
      if (!tab) return;
      const layout = parseLayout(tab);
      const activePane =
        get().activePaneIdByTab[tabId] ??
        findLeaves(layout)[0]?.paneId ??
        tab.id;
      const newLeaf: LayoutNode = {
        type: "leaf",
        paneId: uid(),
        kind: opts?.kind ?? "terminal",
        cwd: opts?.cwd ?? tab.cwd,
        command: opts?.command ?? null,
        args: opts?.args ?? [],
        filePath: opts?.filePath ?? null,
        url: opts?.url ?? null,
        conversationId: opts?.conversationId ?? null,
      };
      const next = replaceLeaf(layout, activePane, (leaf) => ({
        type: "split",
        direction,
        sizes: [50, 50],
        children: [leaf, newLeaf],
      }));
      await get().saveTabLayout(tabId, next);
      get().setActivePane(tabId, newLeaf.paneId);
    },

    closePane: async (tabId, paneId) => {
      const tab = get().tabsById[tabId];
      if (!tab) return;
      const layout = parseLayout(tab);
      const next = removeLeaf(layout, paneId);
      if (!next) {
        // last pane → close whole tab
        await get().closeTab(tabId);
        return;
      }
      await get().saveTabLayout(tabId, next);
      // Clear fullscreen if the closed pane was the fullscreen one.
      if ((get().fullscreenPaneIdByTab[tabId] ?? null) === paneId) {
        get().exitFullscreen(tabId);
      }
      const firstLeaf = findLeaves(next)[0];
      if (firstLeaf) get().setActivePane(tabId, firstLeaf.paneId);
    },

    createTiledTab: async (projectId, templates, title) => {
      if (templates.length === 0) return;
      const project = get().projects.find((p) => p.id === projectId);
      if (!project) return;
      // Pick a sensible base title: explicit > first non-null command > "shell".
      const baseTitle =
        title ?? templates.find((t) => t.command)?.command ?? "shell";
      const tab = await get().createTab(projectId, {
        title: baseTitle,
        command: null,
        args: [],
      });
      const layout = autoTileLayout(
        templates.map((t) => ({
          cwd: t.cwd ?? project.path,
          command: t.command,
          args: t.args,
        })),
      );
      // autoTileLayout consumes templates in order and findLeaves traverses in
      // the same order, so leaf[i] corresponds to template[i]. Queue any role
      // prompts so TerminalView can type them into each CLI once it spawns.
      const injects: Record<string, string> = {};
      findLeaves(layout).forEach((leaf, i) => {
        const prompt = templates[i]?.injectPrompt;
        if (prompt) injects[leaf.paneId] = prompt;
      });
      if (Object.keys(injects).length > 0) {
        set((s) => ({
          pendingInjectByPaneId: { ...s.pendingInjectByPaneId, ...injects },
        }));
      }
      await get().saveTabLayout(tab.id, layout);
      const firstLeaf = findLeaves(layout)[0];
      if (firstLeaf) get().setActivePane(tab.id, firstLeaf.paneId);
    },

    autoTilePane: async (tabId, templates) => {
      const tab = get().tabsById[tabId];
      if (!tab || templates.length === 0) return;
      const layout = autoTileLayout(
        templates.map((t) => ({
          cwd: t.cwd ?? tab.cwd,
          command: t.command,
          args: t.args,
        })),
      );
      await get().saveTabLayout(tabId, layout);
      const firstLeaf = findLeaves(layout)[0];
      if (firstLeaf) get().setActivePane(tabId, firstLeaf.paneId);
    },

    saveTabLayout: async (tabId, layout) => {
      const tab = get().tabsById[tabId];
      if (!tab) return;
      const previous = tab;
      const updated: Tab = { ...tab, layout_json: JSON.stringify(layout) };
      set((s) => ({ tabsById: { ...s.tabsById, [tabId]: updated } }));
      try {
        await api.saveTab(updated);
      } catch (e) {
        // Roll back the optimistic state — otherwise the UI shows a layout
        // the backend will never restore on next launch.
        console.error("saveTabLayout: saveTab failed", { tabId, error: e });
        set((s) => {
          const current = s.tabsById[tabId];
          // Only roll back if no one else has touched this tab in the meantime.
          if (current !== updated) return s;
          return { tabsById: { ...s.tabsById, [tabId]: previous } };
        });
      }
    },

    paneIdByPtyId: {},
    tabIdByPaneId: {},
    paneActivity: {},
    pendingInjectByPaneId: {},
    consumePendingInject: (paneId) => {
      const prompt = get().pendingInjectByPaneId[paneId];
      if (prompt === undefined) return undefined;
      set((s) => {
        const { [paneId]: _omit, ...rest } = s.pendingInjectByPaneId;
        return { pendingInjectByPaneId: rest };
      });
      return prompt;
    },
    registerPane: (tabId, paneId) =>
      set((s) => ({
        tabIdByPaneId: { ...s.tabIdByPaneId, [paneId]: tabId },
      })),
    attachPtyToPane: (paneId, ptyId) =>
      set((s) => ({ paneIdByPtyId: { ...s.paneIdByPtyId, [ptyId]: paneId } })),
    unregisterPane: (paneId) => {
      set((s) => {
        const { [paneId]: _t, ...tabIdByPaneId } = s.tabIdByPaneId;
        const paneIdByPtyId = Object.fromEntries(
          Object.entries(s.paneIdByPtyId).filter(([, v]) => v !== paneId),
        );
        const { [paneId]: _a, ...paneActivity } = s.paneActivity;
        const { [paneId]: _f, ...openFilesByPaneId } = s.openFilesByPaneId;
        const { [paneId]: _ts, ...terminalSearchOpenByPaneId } =
          s.terminalSearchOpenByPaneId;
        return {
          tabIdByPaneId,
          paneIdByPtyId,
          paneActivity,
          openFilesByPaneId,
          terminalSearchOpenByPaneId,
        };
      });
      // NOTE: terminalRegistry / paneRefreshers / paneSearchers /
      // pendingOutputByPaneId are deliberately NOT cleared here. They are
      // owned by TerminalView's own mount/unmount lifecycle. unregisterPane
      // is also called by PaneTree's effect cleanup whenever the `tab`
      // object reference changes (e.g. a layout re-save after a resize),
      // while the TerminalView stays mounted. Clearing those maps here
      // would evict the live terminal — every later PTY_OUTPUT event would
      // then resolve to a missing entry and the pane would go blank.
    },
    markPaneActivity: (paneId, active) =>
      set((s) => ({
        paneActivity: { ...s.paneActivity, [paneId]: active },
      })),

    gitByProjectId: {},
    refreshGit: async (projectId) => {
      const project = get().projects.find((p) => p.id === projectId);
      if (!project) return;
      try {
        const status = await api.gitStatus(project.path);
        set((s) => ({
          gitByProjectId: { ...s.gitByProjectId, [projectId]: status },
        }));
      } catch {
        set((s) => ({
          gitByProjectId: { ...s.gitByProjectId, [projectId]: null },
        }));
      }
    },

    themeVariant: "default",
    setThemeVariant: async (variant) => {
      set({ themeVariant: variant });
      applyThemeVariant(variant);
      try {
        await api.setAppState("theme_variant", variant);
      } catch {
        // ignore
      }
    },

    openFilesByPaneId: {},
    openFileInPane: async (paneId, filePath) => {
      get().pushRecent(filePath);
      set((s) => ({
        openFilesByPaneId: {
          ...s.openFilesByPaneId,
          [paneId]: {
            path: filePath,
            content: "",
            originalContent: "",
            dirty: false,
            truncated: false,
            isBinary: false,
            error: null,
            loading: true,
          },
        },
      }));
      try {
        const res = await api.readTextFile(filePath);
        // Discard a stale read: while this IPC was in flight the pane may
        // have been pointed at a different file. Without this guard the
        // response that returns last wins, not the request issued last.
        if (get().openFilesByPaneId[paneId]?.path !== filePath) return;
        set((s) => ({
          openFilesByPaneId: {
            ...s.openFilesByPaneId,
            [paneId]: {
              path: filePath,
              content: res.content,
              originalContent: res.content,
              dirty: false,
              truncated: res.truncated,
              isBinary: res.is_binary,
              error: null,
              loading: false,
            },
          },
        }));
      } catch (e) {
        // Same staleness guard as the success path: a failed read for a
        // file the pane no longer wants must not clobber the current file.
        if (get().openFilesByPaneId[paneId]?.path !== filePath) return;
        set((s) => ({
          openFilesByPaneId: {
            ...s.openFilesByPaneId,
            [paneId]: {
              path: filePath,
              content: "",
              originalContent: "",
              dirty: false,
              truncated: false,
              isBinary: false,
              error: String(e),
              loading: false,
            },
          },
        }));
      }
    },
    saveFileInPane: async (paneId) => {
      const f = get().openFilesByPaneId[paneId];
      if (!f || f.isBinary || f.error || !f.dirty) return;
      try {
        await api.writeTextFile(f.path, f.content);
        set((s) => {
          const cur = s.openFilesByPaneId[paneId];
          if (!cur) return s;
          return {
            openFilesByPaneId: {
              ...s.openFilesByPaneId,
              [paneId]: {
                ...cur,
                originalContent: cur.content,
                dirty: false,
              },
            },
          };
        });
      } catch (e) {
        set((s) => {
          const cur = s.openFilesByPaneId[paneId];
          if (!cur) return s;
          return {
            openFilesByPaneId: {
              ...s.openFilesByPaneId,
              [paneId]: { ...cur, error: `Save failed: ${e}` },
            },
          };
        });
      }
    },
    markFileDirty: (paneId, content) =>
      set((s) => {
        const cur = s.openFilesByPaneId[paneId];
        if (!cur) return s;
        return {
          openFilesByPaneId: {
            ...s.openFilesByPaneId,
            [paneId]: {
              ...cur,
              content,
              dirty: content !== cur.originalContent,
            },
          },
        };
      }),
    closeFileInPane: (paneId) =>
      set((s) => {
        const { [paneId]: _, ...rest } = s.openFilesByPaneId;
        return { openFilesByPaneId: rest };
      }),
    rightSidebar: DEFAULT_RIGHT_SIDEBAR,
    toggleRightSidebar: () => {
      const next = { ...get().rightSidebar, open: !get().rightSidebar.open };
      set({ rightSidebar: next });
      persistRightSidebar(next);
    },
    setRightSidebarOpen: (open) => {
      const next = { ...get().rightSidebar, open };
      set({ rightSidebar: next });
      persistRightSidebar(next);
    },
    setRightSidebarWidth: (widthPct) => {
      const clamped = Math.max(15, Math.min(50, widthPct));
      const next = { ...get().rightSidebar, widthPct: clamped };
      set({ rightSidebar: next });
      persistRightSidebar(next);
    },
    setRightSidebarTab: (tab) => {
      const next = { ...get().rightSidebar, tab, open: true };
      set({ rightSidebar: next });
      persistRightSidebar(next);
    },
    loadRightSidebarPrefs: async () => {
      try {
        const raw = await api.getAppState("right_sidebar");
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<RightSidebarState>;
        const merged: RightSidebarState = {
          open: parsed.open ?? DEFAULT_RIGHT_SIDEBAR.open,
          widthPct: Math.max(
            15,
            Math.min(50, parsed.widthPct ?? DEFAULT_RIGHT_SIDEBAR.widthPct),
          ),
          tab: ((): RightSidebarTab => {
            const t = parsed.tab;
            return t === "files" ||
              t === "open" ||
              t === "search" ||
              t === "git"
              ? t
              : DEFAULT_RIGHT_SIDEBAR.tab;
          })(),
        };
        set({ rightSidebar: merged });
      } catch {
        // ignore
      }
    },

    openFileSmart: async (filePath) => {
      const state = get();
      const projectId = state.activeProjectId;
      if (!projectId) return;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) return;

      const activeTabId = state.activeTabIdByProject[projectId];
      // No tab → create one with a single editor leaf
      if (!activeTabId) {
        const fileName = filePath.split(/[\\/]/).pop() ?? "untitled";
        const tab = await get().createTab(projectId, {
          title: fileName,
          cwd: project.path,
        });
        // Build single-leaf editor layout
        const editorLeaf: LayoutNode = {
          type: "leaf",
          paneId: crypto.randomUUID(),
          kind: "editor",
          cwd: project.path,
          command: null,
          args: [],
          filePath,
        };
        await get().saveTabLayout(tab.id, editorLeaf);
        get().setActivePane(tab.id, editorLeaf.paneId);
        return;
      }

      const tab = state.tabsById[activeTabId];
      if (!tab) return;
      const layout = parseLayout(tab);
      const activePaneId =
        state.activePaneIdByTab[activeTabId] ?? findLeaves(layout)[0]?.paneId;

      // Find the active leaf
      const activeLeaf = activePaneId
        ? findLeaves(layout).find((l) => l.paneId === activePaneId)
        : undefined;

      // If active leaf is an editor → swap file in it.
      // Re-derive layout from the freshest tab state immediately before
      // building the replacement so a concurrent split/close performed
      // between the initial `get()` snapshot and now isn't overwritten.
      if (activeLeaf && (activeLeaf as { kind?: string }).kind === "editor") {
        const freshTab = get().tabsById[activeTabId];
        const freshLayout = freshTab ? parseLayout(freshTab) : layout;
        const next = replaceLeafByPaneId(
          freshLayout,
          activeLeaf.paneId,
          (leaf) => ({
            ...leaf,
            kind: "editor",
            filePath,
          }),
        );
        await get().saveTabLayout(activeTabId, next);
        // Reload file in the same pane
        await get().openFileInPane(activeLeaf.paneId, filePath);
        return;
      }

      // Else split active pane (row = horizontal handle, editor on right)
      await get().splitActivePane(activeTabId, "row", {
        kind: "editor",
        filePath,
        cwd: project.path,
      });
    },

    openDiffSmart: async (filePath) => {
      const state = get();
      const projectId = state.activeProjectId;
      if (!projectId) return;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) return;

      const activeTabId = state.activeTabIdByProject[projectId];
      if (!activeTabId) {
        const fileName = filePath.split(/[\\/]/).pop() ?? "untitled";
        const tab = await get().createTab(projectId, {
          title: `Δ ${fileName}`,
          cwd: project.path,
        });
        const diffLeaf: LayoutNode = {
          type: "leaf",
          paneId: crypto.randomUUID(),
          kind: "diff",
          cwd: project.path,
          command: null,
          args: [],
          filePath,
          projectPath: project.path,
        };
        await get().saveTabLayout(tab.id, diffLeaf);
        get().setActivePane(tab.id, diffLeaf.paneId);
        return;
      }

      const tab = state.tabsById[activeTabId];
      if (!tab) return;
      const layout = parseLayout(tab);
      const activePaneId =
        state.activePaneIdByTab[activeTabId] ?? findLeaves(layout)[0]?.paneId;
      const activeLeaf = activePaneId
        ? findLeaves(layout).find((l) => l.paneId === activePaneId)
        : undefined;

      // If active leaf is an editor or diff → replace contents with the diff.
      if (
        activeLeaf &&
        ((activeLeaf as { kind?: string }).kind === "editor" ||
          (activeLeaf as { kind?: string }).kind === "diff")
      ) {
        const freshTab = get().tabsById[activeTabId];
        const freshLayout = freshTab ? parseLayout(freshTab) : layout;
        const next = replaceLeafByPaneId(
          freshLayout,
          activeLeaf.paneId,
          (leaf) => ({
            ...leaf,
            kind: "diff",
            filePath,
            projectPath: project.path,
          }),
        );
        await get().saveTabLayout(activeTabId, next);
        return;
      }

      // Else split active pane into a diff view.
      await get().splitActivePane(activeTabId, "row", {
        kind: "diff",
        filePath,
        cwd: project.path,
      });
      // splitActivePane doesn't currently carry projectPath; rewrite the
      // freshly-split leaf to add it so DiffView can call git_file_diff.
      const after = get().tabsById[activeTabId];
      if (after) {
        const afterLayout = parseLayout(after);
        const newLeaves = findLeaves(afterLayout).filter(
          (l) =>
            (l as { kind?: string }).kind === "diff" &&
            (l as { filePath?: string }).filePath === filePath,
        );
        const target = newLeaves[newLeaves.length - 1];
        if (target) {
          const fixed = replaceLeafByPaneId(
            afterLayout,
            target.paneId,
            (leaf) => ({ ...leaf, projectPath: project.path }),
          );
          await get().saveTabLayout(activeTabId, fixed);
        }
      }
    },

    openBrowserSmart: async (url) => {
      const state = get();
      const projectId = state.activeProjectId;
      if (!projectId) return;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) return;

      const activeTabId = state.activeTabIdByProject[projectId];
      // No tab → create one with a single browser leaf.
      if (!activeTabId) {
        const tab = await get().createTab(projectId, {
          title: "Browser",
          cwd: project.path,
        });
        const leaf: LayoutNode = {
          type: "leaf",
          paneId: crypto.randomUUID(),
          kind: "browser",
          cwd: project.path,
          command: null,
          args: [],
          url,
        };
        await get().saveTabLayout(tab.id, leaf);
        get().setActivePane(tab.id, leaf.paneId);
        return;
      }

      // Existing tab → split active pane horizontally with a browser leaf.
      await get().splitActivePane(activeTabId, "row", {
        kind: "browser",
        url,
        cwd: project.path,
      });
    },

    openAIChatSmart: async (conversationId) => {
      const state = get();
      const projectId = state.activeProjectId;
      if (!projectId) return;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) return;

      const activeTabId = state.activeTabIdByProject[projectId];
      if (!activeTabId) {
        const tab = await get().createTab(projectId, {
          title: "AI Chat",
          cwd: project.path,
        });
        const leaf: LayoutNode = {
          type: "leaf",
          paneId: crypto.randomUUID(),
          kind: "ai_chat",
          cwd: project.path,
          command: null,
          args: [],
          conversationId: conversationId ?? null,
        };
        await get().saveTabLayout(tab.id, leaf);
        get().setActivePane(tab.id, leaf.paneId);
        return;
      }

      await get().splitActivePane(activeTabId, "row", {
        kind: "ai_chat",
        conversationId: conversationId ?? null,
        cwd: project.path,
      });
    },

    // Persist the conversation a chat pane is bound to, so reloading the
    // workspace reopens the same conversation in that leaf.
    setPaneConversation: (paneId, conversationId) => {
      const tabId = get().tabIdByPaneId[paneId];
      if (!tabId) return;
      const tab = get().tabsById[tabId];
      if (!tab) return;
      const layout = parseLayout(tab);
      const next = replaceLeaf(layout, paneId, (leaf) => ({
        ...leaf,
        conversationId,
      }));
      void get().saveTabLayout(tabId, next);
    },

    fileTreeExpanded: {},
    fileTreeChildren: {},
    fileTreeLoading: {},
    fileTreeError: {},
    toggleDir: async (path) => {
      const isOpen = !!get().fileTreeExpanded[path];
      if (isOpen) {
        set((s) => ({
          fileTreeExpanded: { ...s.fileTreeExpanded, [path]: false },
        }));
        return;
      }
      set((s) => ({
        fileTreeExpanded: { ...s.fileTreeExpanded, [path]: true },
      }));
      if (!get().fileTreeChildren[path]) {
        await get().refreshDir(path);
      }
    },
    refreshDir: async (path) => {
      set((s) => ({
        fileTreeLoading: { ...s.fileTreeLoading, [path]: true },
        fileTreeError: { ...s.fileTreeError, [path]: null },
      }));
      try {
        const entries = await api.listDir(path);
        entries.sort((a, b) => {
          if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        set((s) => ({
          fileTreeChildren: { ...s.fileTreeChildren, [path]: entries },
          fileTreeLoading: { ...s.fileTreeLoading, [path]: false },
        }));
      } catch (e) {
        set((s) => ({
          fileTreeLoading: { ...s.fileTreeLoading, [path]: false },
          fileTreeError: { ...s.fileTreeError, [path]: String(e) },
        }));
      }
    },

    gitChangedFiles: {},
    gitChangedFilesLoading: {},
    gitChangedFilesError: {},
    refreshGitChanges: async (projectId) => {
      const project = get().projects.find((p) => p.id === projectId);
      if (!project) return;
      set((s) => ({
        gitChangedFilesLoading: {
          ...s.gitChangedFilesLoading,
          [projectId]: true,
        },
        gitChangedFilesError: {
          ...s.gitChangedFilesError,
          [projectId]: null,
        },
      }));
      try {
        const files = await api.gitChangedFiles(project.path);
        set((s) => ({
          gitChangedFiles: { ...s.gitChangedFiles, [projectId]: files },
          gitChangedFilesLoading: {
            ...s.gitChangedFilesLoading,
            [projectId]: false,
          },
          gitChangedFilesError: {
            ...s.gitChangedFilesError,
            [projectId]: null,
          },
        }));
      } catch (e) {
        // Surface the error so the UI can show "couldn't load git status"
        // instead of an indistinguishable "no changes".
        console.error("refreshGitChanges failed", { projectId, error: e });
        set((s) => ({
          gitChangedFiles: { ...s.gitChangedFiles, [projectId]: [] },
          gitChangedFilesLoading: {
            ...s.gitChangedFilesLoading,
            [projectId]: false,
          },
          gitChangedFilesError: {
            ...s.gitChangedFilesError,
            [projectId]: String(e),
          },
        }));
      }
    },

    terminalSearchOpenByPaneId: {},
    toggleTerminalSearch: (paneId) =>
      set((s) => ({
        terminalSearchOpenByPaneId: {
          ...s.terminalSearchOpenByPaneId,
          [paneId]: !s.terminalSearchOpenByPaneId[paneId],
        },
      })),
    closeTerminalSearch: (paneId) =>
      set((s) => {
        if (!s.terminalSearchOpenByPaneId[paneId]) return s;
        return {
          terminalSearchOpenByPaneId: {
            ...s.terminalSearchOpenByPaneId,
            [paneId]: false,
          },
        };
      }),

    recentFiles: [],
    loadRecentFiles: async () => {
      try {
        const raw = await api.getAppState("recent_files");
        if (!raw) return;
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return;
        const arr = parsed
          .filter((x): x is string => typeof x === "string")
          .slice(0, RECENT_FILES_CAP);
        set({ recentFiles: arr });
      } catch (e) {
        console.warn("loadRecentFiles: parse failed, resetting", e);
        void api.setAppState("recent_files", "[]").catch(() => {});
      }
    },
    pushRecent: (filePath: string) => {
      const cur = get().recentFiles;
      if (cur[0] === filePath) return;
      const next = [filePath, ...cur.filter((p) => p !== filePath)].slice(
        0,
        RECENT_FILES_CAP,
      );
      set({ recentFiles: next });
      schedulePersistRecent(next);
    },

    searchQuery: "",
    searchOpts: { case_sensitive: false, regex: false, whole_word: false },
    searchHits: [],
    searchLoading: false,
    searchError: null,
    setSearchQuery: (q) => set({ searchQuery: q }),
    setSearchOpts: (o) =>
      set((s) => ({ searchOpts: { ...s.searchOpts, ...o } })),
    clearSearch: () =>
      set({ searchQuery: "", searchHits: [], searchError: null }),
    runSearch: async () => {
      const state = get();
      const q = state.searchQuery.trim();
      if (!q) {
        set({ searchHits: [], searchError: null });
        return;
      }
      const projectId = state.activeProjectId;
      if (!projectId) return;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) return;
      set({ searchLoading: true, searchError: null });
      try {
        const hits = await api.searchInFiles(project.path, q, state.searchOpts);
        set({ searchHits: hits, searchLoading: false });
      } catch (e) {
        set({ searchHits: [], searchLoading: false, searchError: String(e) });
      }
    },

    shortcutBindings: effectiveBindings({}),
    loadShortcutBindings: async () => {
      const overrides = await loadBindingOverrides();
      set({ shortcutBindings: effectiveBindings(overrides) });
    },
    setShortcutBinding: async (id, keys) => {
      const overrides = await loadBindingOverrides();
      const next = { ...overrides, [id]: keys };
      await saveBindingOverrides(next);
      set({ shortcutBindings: effectiveBindings(next) });
    },
    resetShortcutBinding: async (id) => {
      const overrides = await loadBindingOverrides();
      const { [id]: _removed, ...next } = overrides;
      await saveBindingOverrides(next);
      set({ shortcutBindings: effectiveBindings(next) });
    },
    resetAllShortcutBindings: async () => {
      await saveBindingOverrides({});
      set({ shortcutBindings: effectiveBindings({}) });
    },

  })),
);

// Right sidebar slice — defined as fns; consumed inside create() below.
function replaceLeafByPaneId(
  node: LayoutNode,
  targetPaneId: string,
  fn: (leaf: LayoutNode & { type: "leaf" }) => LayoutNode,
): LayoutNode {
  if (node.type === "leaf") {
    return node.paneId === targetPaneId ? fn(node) : node;
  }
  return {
    ...node,
    children: node.children.map((c) => replaceLeafByPaneId(c, targetPaneId, fn)),
  };
}

function applyThemeToHtml(t: Theme) {
  const html = document.documentElement;
  const isDark =
    t === "dark" ||
    (t === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  html.classList.toggle("dark", isDark);
}

// Theme variant palettes (Phase 3.3). Applied as inline CSS variables on :root,
// override the defaults in globals.css.
export const THEME_VARIANTS: Record<string, Record<string, string>> = {
  default: {},
  "catppuccin-mocha": {
    "--background": "#1e1e2e",
    "--foreground": "#cdd6f4",
    "--card": "#181825",
    "--card-foreground": "#cdd6f4",
    "--popover": "#181825",
    "--popover-foreground": "#cdd6f4",
    "--primary": "#cba6f7",
    "--primary-foreground": "#1e1e2e",
    "--secondary": "#313244",
    "--secondary-foreground": "#cdd6f4",
    "--muted": "#313244",
    "--muted-foreground": "#a6adc8",
    "--accent": "#45475a",
    "--accent-foreground": "#cdd6f4",
    "--border": "#313244",
    "--sidebar": "#181825",
    "--sidebar-foreground": "#cdd6f4",
    "--sidebar-accent": "#313244",
    "--sidebar-accent-foreground": "#cdd6f4",
    "--sidebar-border": "#313244",
  },
  "tokyo-night": {
    "--background": "#1a1b26",
    "--foreground": "#c0caf5",
    "--card": "#16161e",
    "--card-foreground": "#c0caf5",
    "--popover": "#16161e",
    "--popover-foreground": "#c0caf5",
    "--primary": "#7aa2f7",
    "--primary-foreground": "#1a1b26",
    "--secondary": "#24283b",
    "--secondary-foreground": "#c0caf5",
    "--muted": "#24283b",
    "--muted-foreground": "#9aa5ce",
    "--accent": "#414868",
    "--accent-foreground": "#c0caf5",
    "--border": "#24283b",
    "--sidebar": "#16161e",
    "--sidebar-foreground": "#c0caf5",
    "--sidebar-accent": "#24283b",
    "--sidebar-accent-foreground": "#c0caf5",
    "--sidebar-border": "#24283b",
  },
  solarized: {
    "--background": "#002b36",
    "--foreground": "#839496",
    "--card": "#073642",
    "--card-foreground": "#93a1a1",
    "--popover": "#073642",
    "--popover-foreground": "#93a1a1",
    "--primary": "#268bd2",
    "--primary-foreground": "#fdf6e3",
    "--secondary": "#073642",
    "--secondary-foreground": "#93a1a1",
    "--muted": "#073642",
    "--muted-foreground": "#586e75",
    "--accent": "#586e75",
    "--accent-foreground": "#fdf6e3",
    "--border": "#073642",
    "--sidebar": "#073642",
    "--sidebar-foreground": "#93a1a1",
    "--sidebar-accent": "#586e75",
    "--sidebar-accent-foreground": "#fdf6e3",
    "--sidebar-border": "#073642",
  },
  dracula: {
    "--background": "#282a36",
    "--foreground": "#f8f8f2",
    "--card": "#21222c",
    "--card-foreground": "#f8f8f2",
    "--popover": "#21222c",
    "--popover-foreground": "#f8f8f2",
    "--primary": "#bd93f9",
    "--primary-foreground": "#282a36",
    "--secondary": "#44475a",
    "--secondary-foreground": "#f8f8f2",
    "--muted": "#44475a",
    "--muted-foreground": "#6272a4",
    "--accent": "#ff79c6",
    "--accent-foreground": "#282a36",
    "--border": "#44475a",
    "--sidebar": "#21222c",
    "--sidebar-foreground": "#f8f8f2",
    "--sidebar-accent": "#44475a",
    "--sidebar-accent-foreground": "#f8f8f2",
    "--sidebar-border": "#44475a",
    "--term-black": "#21222c",
    "--term-red": "#ff5555",
    "--term-green": "#50fa7b",
    "--term-yellow": "#f1fa8c",
    "--term-blue": "#bd93f9",
    "--term-magenta": "#ff79c6",
    "--term-cyan": "#8be9fd",
    "--term-white": "#f8f8f2",
    "--term-bright-black": "#6272a4",
    "--term-bright-red": "#ff6e6e",
    "--term-bright-green": "#69ff94",
    "--term-bright-yellow": "#ffffa5",
    "--term-bright-blue": "#d6acff",
    "--term-bright-magenta": "#ff92df",
    "--term-bright-cyan": "#a4ffff",
    "--term-bright-white": "#ffffff",
  },
  nord: {
    "--background": "#2e3440",
    "--foreground": "#d8dee9",
    "--card": "#3b4252",
    "--card-foreground": "#eceff4",
    "--popover": "#3b4252",
    "--popover-foreground": "#eceff4",
    "--primary": "#88c0d0",
    "--primary-foreground": "#2e3440",
    "--secondary": "#434c5e",
    "--secondary-foreground": "#eceff4",
    "--muted": "#434c5e",
    "--muted-foreground": "#7b88a1",
    "--accent": "#81a1c1",
    "--accent-foreground": "#2e3440",
    "--border": "#434c5e",
    "--sidebar": "#3b4252",
    "--sidebar-foreground": "#d8dee9",
    "--sidebar-accent": "#434c5e",
    "--sidebar-accent-foreground": "#eceff4",
    "--sidebar-border": "#434c5e",
    "--term-black": "#3b4252",
    "--term-red": "#bf616a",
    "--term-green": "#a3be8c",
    "--term-yellow": "#ebcb8b",
    "--term-blue": "#81a1c1",
    "--term-magenta": "#b48ead",
    "--term-cyan": "#88c0d0",
    "--term-white": "#e5e9f0",
    "--term-bright-black": "#4c566a",
    "--term-bright-red": "#bf616a",
    "--term-bright-green": "#a3be8c",
    "--term-bright-yellow": "#ebcb8b",
    "--term-bright-blue": "#81a1c1",
    "--term-bright-magenta": "#b48ead",
    "--term-bright-cyan": "#8fbcbb",
    "--term-bright-white": "#eceff4",
  },
  "gruvbox-dark": {
    "--background": "#282828",
    "--foreground": "#ebdbb2",
    "--card": "#1d2021",
    "--card-foreground": "#ebdbb2",
    "--popover": "#1d2021",
    "--popover-foreground": "#ebdbb2",
    "--primary": "#fabd2f",
    "--primary-foreground": "#282828",
    "--secondary": "#3c3836",
    "--secondary-foreground": "#ebdbb2",
    "--muted": "#3c3836",
    "--muted-foreground": "#a89984",
    "--accent": "#d65d0e",
    "--accent-foreground": "#fbf1c7",
    "--border": "#504945",
    "--sidebar": "#1d2021",
    "--sidebar-foreground": "#ebdbb2",
    "--sidebar-accent": "#3c3836",
    "--sidebar-accent-foreground": "#ebdbb2",
    "--sidebar-border": "#504945",
    "--term-black": "#282828",
    "--term-red": "#cc241d",
    "--term-green": "#98971a",
    "--term-yellow": "#d79921",
    "--term-blue": "#458588",
    "--term-magenta": "#b16286",
    "--term-cyan": "#689d6a",
    "--term-white": "#a89984",
    "--term-bright-black": "#928374",
    "--term-bright-red": "#fb4934",
    "--term-bright-green": "#b8bb26",
    "--term-bright-yellow": "#fabd2f",
    "--term-bright-blue": "#83a598",
    "--term-bright-magenta": "#d3869b",
    "--term-bright-cyan": "#8ec07c",
    "--term-bright-white": "#ebdbb2",
  },
  "rose-pine": {
    "--background": "#191724",
    "--foreground": "#e0def4",
    "--card": "#1f1d2e",
    "--card-foreground": "#e0def4",
    "--popover": "#1f1d2e",
    "--popover-foreground": "#e0def4",
    "--primary": "#c4a7e7",
    "--primary-foreground": "#191724",
    "--secondary": "#26233a",
    "--secondary-foreground": "#e0def4",
    "--muted": "#26233a",
    "--muted-foreground": "#908caa",
    "--accent": "#eb6f92",
    "--accent-foreground": "#191724",
    "--border": "#26233a",
    "--sidebar": "#1f1d2e",
    "--sidebar-foreground": "#e0def4",
    "--sidebar-accent": "#26233a",
    "--sidebar-accent-foreground": "#e0def4",
    "--sidebar-border": "#26233a",
    "--term-black": "#26233a",
    "--term-red": "#eb6f92",
    "--term-green": "#31748f",
    "--term-yellow": "#f6c177",
    "--term-blue": "#9ccfd8",
    "--term-magenta": "#c4a7e7",
    "--term-cyan": "#ebbcba",
    "--term-white": "#e0def4",
    "--term-bright-black": "#6e6a86",
    "--term-bright-red": "#eb6f92",
    "--term-bright-green": "#31748f",
    "--term-bright-yellow": "#f6c177",
    "--term-bright-blue": "#9ccfd8",
    "--term-bright-magenta": "#c4a7e7",
    "--term-bright-cyan": "#ebbcba",
    "--term-bright-white": "#e0def4",
  },
  "one-dark": {
    "--background": "#282c34",
    "--foreground": "#abb2bf",
    "--card": "#21252b",
    "--card-foreground": "#abb2bf",
    "--popover": "#21252b",
    "--popover-foreground": "#abb2bf",
    "--primary": "#61afef",
    "--primary-foreground": "#282c34",
    "--secondary": "#3e4451",
    "--secondary-foreground": "#abb2bf",
    "--muted": "#3e4451",
    "--muted-foreground": "#5c6370",
    "--accent": "#c678dd",
    "--accent-foreground": "#282c34",
    "--border": "#3e4451",
    "--sidebar": "#21252b",
    "--sidebar-foreground": "#abb2bf",
    "--sidebar-accent": "#3e4451",
    "--sidebar-accent-foreground": "#abb2bf",
    "--sidebar-border": "#3e4451",
    "--term-black": "#282c34",
    "--term-red": "#e06c75",
    "--term-green": "#98c379",
    "--term-yellow": "#e5c07b",
    "--term-blue": "#61afef",
    "--term-magenta": "#c678dd",
    "--term-cyan": "#56b6c2",
    "--term-white": "#abb2bf",
    "--term-bright-black": "#5c6370",
    "--term-bright-red": "#e06c75",
    "--term-bright-green": "#98c379",
    "--term-bright-yellow": "#e5c07b",
    "--term-bright-blue": "#61afef",
    "--term-bright-magenta": "#c678dd",
    "--term-bright-cyan": "#56b6c2",
    "--term-bright-white": "#ffffff",
  },
};

// Keys set by the most recently applied theme variant. Only these are
// removed before applying a new variant, so CSS variables set by other
// code on document.documentElement are left intact.
let appliedThemeKeys: string[] = [];

export function applyThemeVariant(variant: string) {
  const root = document.documentElement;
  // Resolve the palette before clearing anything: an unknown variant must
  // not strip the existing variables only to restore nothing afterwards.
  const palette = THEME_VARIANTS[variant];
  if (!palette) return;
  // Clear only the variables the previous variant set.
  for (const prop of appliedThemeKeys) {
    root.style.removeProperty(prop);
  }
  for (const [k, v] of Object.entries(palette)) {
    root.style.setProperty(k, v);
  }
  appliedThemeKeys = Object.keys(palette);
}

// Module-level registry mapping paneId -> xterm.js Terminal instance.
// Lives outside React so the hot pty://output stream can call term.write()
// directly without round-tripping through render.
export const terminalRegistry = new Map<string, Terminal>();

// Per-pane refresher closures. TerminalView registers a function that clears
// its WebGL texture atlas and repaints the visible rows. PaneTree invokes
// these after a fullscreen toggle to recover from atlas corruption that
// ResizeObserver wouldn't catch (positioning change without size delta).
export const paneRefreshers = new Map<string, () => void>();

// Per-pane SearchAddon instances, registered by TerminalView. Lives outside
// React so the search overlay can call findNext/findPrevious imperatively
// without re-rendering the terminal canvas.
export const paneSearchers = new Map<string, SearchAddon>();

// Buffer PTY output that arrives before the Terminal instance is registered
// (xterm.open() hasn't completed yet). TerminalView flushes this after open.
export const pendingOutputByPaneId = new Map<string, string[]>();

export function flushPendingOutput(paneId: string, term: Terminal): void {
  const q = pendingOutputByPaneId.get(paneId);
  if (!q || q.length === 0) return;
  for (const chunk of q) term.write(chunk);
  pendingOutputByPaneId.delete(paneId);
}
