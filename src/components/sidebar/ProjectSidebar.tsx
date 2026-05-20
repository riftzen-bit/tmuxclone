import { useEffect, useMemo, useState } from "react";
import { Folder, GitBranch, Moon, Plus, Settings as SettingsIcon, Sun, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { useStore } from "@/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

import { NewProjectDialog } from "./NewProjectDialog";

export function ProjectSidebar() {
  const projects = useStore((s) => s.projects);
  const activeProjectId = useStore((s) => s.activeProjectId);
  const selectProject = useStore((s) => s.selectProject);
  const deleteProject = useStore((s) => s.deleteProject);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const gitByProjectId = useStore((s) => s.gitByProjectId);
  const refreshGit = useStore((s) => s.refreshGit);

  // Derive paneCount-per-project with shallow equality so unrelated store
  // mutations (e.g. typing into a pane) don't trigger a sidebar re-render.
  const ptyCountByProject = useStore(
    useShallow((s) => {
      const counts: Record<string, number> = {};
      for (const [, tabId] of Object.entries(s.tabIdByPaneId)) {
        const tab = s.tabsById[tabId];
        if (!tab) continue;
        counts[tab.project_id] = (counts[tab.project_id] ?? 0) + 1;
      }
      return counts;
    }),
  );

  // Refetch git status only when the set of project IDs changes (creation /
  // deletion / rename) — not on every `projects` array identity change.
  // `loadProjects` creates a new array reference even when the contents are
  // identical, which would otherwise fire N concurrent IPC calls per call.
  const projectIdsKey = useMemo(
    () => projects.map((p) => p.id).join("|"),
    [projects],
  );
  useEffect(() => {
    for (const p of projects) void refreshGit(p.id);
    // projects is intentionally omitted; projectIdsKey is the stable signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdsKey, refreshGit]);

  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <aside className="flex h-full w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-12 shrink-0 items-center justify-between border-b px-3">
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-md bg-primary text-primary-foreground">
            <span className="text-xs font-semibold">tx</span>
          </div>
          <span className="text-sm font-medium">Workspaces</span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0"
          onClick={() => setDialogOpen(true)}
          aria-label="New project"
          title="New project"
        >
          <Plus className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {projects.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-muted-foreground">
            No projects yet. Click{" "}
            <kbd className="mx-0.5 rounded bg-muted px-1 py-0.5 text-[10px]">
              +
            </kbd>{" "}
            to add one.
          </div>
        ) : (
          <ul className="space-y-0.5">
            {projects.map((p) => {
              const isActive = p.id === activeProjectId;
              return (
                <li key={p.id}>
                  <ContextMenu>
                    <ContextMenuTrigger asChild>
                      <button
                        onClick={() => selectProject(p.id)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                          isActive
                            ? "bg-sidebar-accent text-sidebar-accent-foreground"
                            : "hover:bg-sidebar-accent/50",
                        )}
                      >
                        <Folder className="h-4 w-4 shrink-0 opacity-70" />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium leading-tight">
                              {p.name}
                            </span>
                            {ptyCountByProject[p.id] ? (
                              <span className="inline-flex h-4 min-w-[1.25rem] items-center justify-center rounded-full bg-primary/20 px-1 text-[10px] font-medium text-primary">
                                ● {ptyCountByProject[p.id]}
                              </span>
                            ) : null}
                          </span>
                          <span className="truncate text-[11px] opacity-60">
                            {p.path}
                          </span>
                          {gitByProjectId[p.id]?.is_repo && (
                            <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] opacity-70">
                              <GitBranch className="h-2.5 w-2.5" />
                              <span className="truncate">
                                {gitByProjectId[p.id]?.branch ?? "HEAD"}
                              </span>
                              {(gitByProjectId[p.id]?.dirty_count ?? 0) > 0 && (
                                <span className="text-yellow-500">
                                  ({gitByProjectId[p.id]?.dirty_count})
                                </span>
                              )}
                            </span>
                          )}
                        </span>
                      </button>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuItem
                        className="text-destructive"
                        onSelect={() => void deleteProject(p.id)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete project
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex h-10 shrink-0 items-center justify-between border-t px-3">
        <span className="text-[11px] text-muted-foreground">
          {projects.length} project{projects.length === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant={view === "settings" ? "secondary" : "ghost"}
            size="sm"
            className="h-7 w-7 p-0"
            onClick={() =>
              setView(view === "settings" ? "terminal" : "settings")
            }
            aria-label="Settings"
            title="Settings"
          >
            <SettingsIcon className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            onClick={() => void setTheme(theme === "dark" ? "light" : "dark")}
            aria-label="Toggle theme"
            title="Toggle theme"
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>

      <NewProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </aside>
  );
}
