import { useMemo } from "react";
import { FileText, X } from "lucide-react";

import { useStore } from "@/store";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function OpenFilesPanel() {
  const openFiles = useStore((s) => s.openFilesByPaneId);
  const tabIdByPaneId = useStore((s) => s.tabIdByPaneId);
  const tabsById = useStore((s) => s.tabsById);
  const activePaneIdByTab = useStore((s) => s.activePaneIdByTab);
  const activeTabIdByProject = useStore((s) => s.activeTabIdByProject);
  const setActivePane = useStore((s) => s.setActivePane);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const closeFileInPane = useStore((s) => s.closeFileInPane);

  const entries = useMemo(() => {
    return Object.entries(openFiles).map(([paneId, file]) => ({
      paneId,
      file,
      tabId: tabIdByPaneId[paneId],
    }));
  }, [openFiles, tabIdByPaneId]);

  const focusPane = (paneId: string, tabId: string | undefined) => {
    if (!tabId) return;
    const projectId = tabsById[tabId]?.project_id;
    if (projectId && activeTabIdByProject[projectId] !== tabId) {
      setActiveTab(projectId, tabId);
    }
    setActivePane(tabId, paneId);
  };

  if (entries.length === 0) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <FileText className="h-6 w-6 opacity-40" />
        <div>No open files</div>
        <div className="text-[10px]">
          Click a file in Explorer to open it
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto py-1">
      {entries.map(({ paneId, file, tabId }) => {
        const fileName = file.path.split(/[\\/]/).pop() ?? file.path;
        const isActive =
          tabId !== undefined && activePaneIdByTab[tabId] === paneId;
        return (
          <div
            key={paneId}
            className={cn(
              "group flex items-center gap-1 px-2 py-1 text-xs",
              "hover:bg-sidebar-accent/60",
              isActive && "bg-sidebar-accent",
            )}
          >
            <button
              type="button"
              onClick={() => focusPane(paneId, tabId)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              title={file.path}
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate text-sidebar-foreground">
                {fileName}
              </span>
              {file.dirty && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                  title="Unsaved"
                />
              )}
            </button>
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5 opacity-0 transition-opacity group-hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation();
                closeFileInPane(paneId);
              }}
              title="Remove from list"
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
        );
      })}
    </div>
  );
}
