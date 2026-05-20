import { useEffect, useRef } from "react";
import { type UnlistenFn } from "@tauri-apps/api/event";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";

import {
  useStore,
  terminalRegistry,
  pendingOutputByPaneId,
} from "@/store";
import * as api from "@/lib/tauri";
import { ProjectSidebar } from "@/components/sidebar/ProjectSidebar";
import { TerminalArea } from "@/components/terminal/TerminalArea";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { CommandPalette } from "@/components/CommandPalette";
import { CopyPromptModal } from "@/components/CopyPromptModal";
import { RecentFilesPalette } from "@/components/RecentFilesPalette";
import { TitleBar } from "@/components/TitleBar";
import {
  RightSidebar,
  RightSidebarRail,
} from "@/components/right-sidebar/RightSidebar";
import { ShortcutDispatcher } from "@/lib/shortcuts/dispatcher";

function App() {
  const loadProjects = useStore((s) => s.loadProjects);
  const loadSettings = useStore((s) => s.loadSettings);
  const loadDetectedTools = useStore((s) => s.loadDetectedTools);
  const loadRightSidebarPrefs = useStore((s) => s.loadRightSidebarPrefs);
  const loadRecentFiles = useStore((s) => s.loadRecentFiles);
  const view = useStore((s) => s.view);
  const rightSidebar = useStore((s) => s.rightSidebar);
  const setRightSidebarWidth = useStore((s) => s.setRightSidebarWidth);
  const widthSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void loadSettings();
    void loadProjects();
    void loadDetectedTools();
    void loadRightSidebarPrefs();
    void loadRecentFiles();
  }, [
    loadProjects,
    loadSettings,
    loadDetectedTools,
    loadRightSidebarPrefs,
    loadRecentFiles,
  ]);

  useEffect(() => {
    const unlistens: UnlistenFn[] = [];
    let cancelled = false;

    const resolvePane = (
      ptyId: string,
      panePayloadId: string | null,
    ): string | undefined => {
      if (panePayloadId) return panePayloadId;
      const state = useStore.getState();
      return state.paneIdByPtyId[ptyId];
    };

    const writeOrBuffer = (paneId: string, data: string) => {
      const term = terminalRegistry.get(paneId);
      if (term) {
        term.write(data);
        return;
      }
      let q = pendingOutputByPaneId.get(paneId);
      if (!q) {
        q = [];
        pendingOutputByPaneId.set(paneId, q);
      }
      q.push(data);
    };

    void (async () => {
      const u1 = await api.onPtyOutput((p) => {
        const paneId = resolvePane(p.id, p.pane_id);
        if (!paneId) return;
        writeOrBuffer(paneId, p.data);
        const state = useStore.getState();
        const activeTab = state.tabIdByPaneId[paneId];
        const activePane = activeTab
          ? state.activePaneIdByTab[activeTab]
          : undefined;
        if (activePane !== paneId) state.markPaneActivity(paneId, true);
      });
      const u2 = await api.onPtyExit((p) => {
        const paneId = resolvePane(p.id, p.pane_id);
        if (!paneId) return;
        const code = p.exit_code ?? "unknown";
        writeOrBuffer(paneId, `\r\n\x1b[2m[process exited: ${code}]\x1b[0m\r\n`);
      });
      const u3 = await api.onPtyError((p) => {
        const paneId = resolvePane(p.id, p.pane_id);
        if (!paneId) return;
        writeOrBuffer(paneId, `\r\n\x1b[31m[pty error: ${p.message}]\x1b[0m\r\n`);
      });
      if (cancelled) {
        u1();
        u2();
        u3();
      } else {
        unlistens.push(u1, u2, u3);
      }
    })();

    return () => {
      cancelled = true;
      unlistens.forEach((u) => u());
    };
  }, []);

  return (
    <div className="flex h-full w-full flex-col bg-background text-foreground">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1">
        <PanelGroup
          direction="horizontal"
          autoSaveId="app-h-layout"
          onLayout={(sizes) => {
            if (!rightSidebar.open) return;
            const rightSize = sizes[2] ?? rightSidebar.widthPct;
            if (widthSaveTimer.current) clearTimeout(widthSaveTimer.current);
            widthSaveTimer.current = setTimeout(() => {
              setRightSidebarWidth(rightSize);
            }, 300);
          }}
          className="h-full w-full"
        >
          <Panel id="left" order={1} defaultSize={17} minSize={10} maxSize={35}>
            <ProjectSidebar />
          </Panel>
          <PanelResizeHandle className="w-px bg-border transition-colors hover:bg-primary/50" />
          <Panel id="center" order={2} minSize={30}>
            {view === "settings" ? <SettingsPage /> : <TerminalArea />}
          </Panel>
          {rightSidebar.open && (
            <>
              <PanelResizeHandle className="w-px bg-border transition-colors hover:bg-primary/50" />
              <Panel
                id="right"
                order={3}
                defaultSize={rightSidebar.widthPct}
                minSize={15}
                maxSize={50}
              >
                <RightSidebar />
              </Panel>
            </>
          )}
        </PanelGroup>
      </div>
      {!rightSidebar.open && <RightSidebarRail />}
      </div>
      <CommandPalette />
      <CopyPromptModal />
      <RecentFilesPalette />
      <ShortcutDispatcher />
    </div>
  );
}

export default App;
