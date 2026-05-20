import {
  FolderTree,
  FileText,
  Search,
  GitBranch,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";

import { useStore, type RightSidebarTab } from "@/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FileTreePanel } from "./FileTreePanel";
import { OpenFilesPanel } from "./OpenFilesPanel";
import { SearchPanel } from "./SearchPanel";
import { GitChangesPanel } from "./GitChangesPanel";

const TAB_META: Array<{
  id: RightSidebarTab;
  label: string;
  Icon: typeof FolderTree;
}> = [
  { id: "files", label: "Explorer", Icon: FolderTree },
  { id: "open", label: "Open files", Icon: FileText },
  { id: "search", label: "Search", Icon: Search },
  { id: "git", label: "Source control", Icon: GitBranch },
];

export function RightSidebar() {
  const rightSidebar = useStore((s) => s.rightSidebar);
  const setTab = useStore((s) => s.setRightSidebarTab);
  const toggle = useStore((s) => s.toggleRightSidebar);

  const activeMeta = TAB_META.find((m) => m.id === rightSidebar.tab) ?? TAB_META[0];

  return (
    <aside className="flex h-full w-full bg-sidebar text-sidebar-foreground">
      <nav
        className="flex w-10 shrink-0 flex-col items-center gap-1 border-r border-sidebar-border py-2"
        aria-label="Right sidebar tabs"
      >
        {TAB_META.map(({ id, label, Icon }) => {
          const active = rightSidebar.tab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={cn(
                "group relative flex h-8 w-8 items-center justify-center rounded-md transition-colors",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
              )}
              title={label}
              aria-label={label}
              aria-pressed={active}
            >
              <Icon className="h-4 w-4" />
              {active && (
                <span className="absolute inset-y-1 left-0 w-0.5 rounded-r-full bg-primary" />
              )}
            </button>
          );
        })}
        <div className="mt-auto" />
        <Button
          size="icon"
          variant="ghost"
          onClick={toggle}
          className="h-8 w-8"
          title="Collapse"
          aria-label="Collapse right sidebar"
        >
          <PanelRightClose className="h-4 w-4" />
        </Button>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-9 shrink-0 items-center justify-between border-b border-sidebar-border px-3">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {activeMeta.label}
          </span>
        </header>
        <div className="min-h-0 flex-1 overflow-hidden">
          {rightSidebar.tab === "files" && <FileTreePanel />}
          {rightSidebar.tab === "open" && <OpenFilesPanel />}
          {rightSidebar.tab === "search" && <SearchPanel />}
          {rightSidebar.tab === "git" && <GitChangesPanel />}
        </div>
      </div>
    </aside>
  );
}

export function RightSidebarRail() {
  const rightSidebar = useStore((s) => s.rightSidebar);
  const setTab = useStore((s) => s.setRightSidebarTab);
  const setOpen = useStore((s) => s.setRightSidebarOpen);

  return (
    <div
      className="flex h-full w-10 shrink-0 flex-col items-center gap-1 border-l border-border bg-sidebar py-2"
      aria-label="Right sidebar icon rail"
    >
      <Button
        size="icon"
        variant="ghost"
        onClick={() => setOpen(true)}
        className="h-8 w-8"
        title="Expand sidebar"
        aria-label="Expand right sidebar"
      >
        <PanelRightOpen className="h-4 w-4" />
      </Button>
      <div className="mt-1 h-px w-6 bg-sidebar-border" />
      {TAB_META.map(({ id, label, Icon }) => {
        const active = rightSidebar.tab === id;
        return (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-md transition-colors",
              active
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
            )}
            title={label}
            aria-label={label}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );
}
