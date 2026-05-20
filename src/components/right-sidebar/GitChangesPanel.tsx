import { useEffect, useMemo } from "react";
import { GitBranch, RefreshCw } from "lucide-react";

import { useStore } from "@/store";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ChangedFile } from "@/types/ipc";

const STATUS_META: Record<
  ChangedFile["status"],
  { label: string; short: string; tone: string }
> = {
  "modified": { label: "Modified", short: "M", tone: "text-yellow-500" },
  "added": { label: "Added", short: "A", tone: "text-green-500" },
  "deleted": { label: "Deleted", short: "D", tone: "text-red-500" },
  "untracked": { label: "Untracked", short: "U", tone: "text-green-400" },
  "renamed": { label: "Renamed", short: "R", tone: "text-blue-400" },
  "typechange": { label: "Type change", short: "T", tone: "text-purple-400" },
  "staged-added": { label: "Staged: added", short: "A", tone: "text-green-500" },
  "staged-modified": {
    label: "Staged: modified",
    short: "M",
    tone: "text-yellow-500",
  },
  "staged-deleted": {
    label: "Staged: deleted",
    short: "D",
    tone: "text-red-500",
  },
  "staged-renamed": {
    label: "Staged: renamed",
    short: "R",
    tone: "text-blue-400",
  },
  "unknown": { label: "Unknown", short: "?", tone: "text-muted-foreground" },
};

export function GitChangesPanel() {
  const activeProjectId = useStore((s) => s.activeProjectId);
  const projects = useStore((s) => s.projects);
  const filesByProject = useStore((s) => s.gitChangedFiles);
  const loadingByProject = useStore((s) => s.gitChangedFilesLoading);
  const errorByProject = useStore((s) => s.gitChangedFilesError);
  const refreshGitChanges = useStore((s) => s.refreshGitChanges);
  const openFileSmart = useStore((s) => s.openFileSmart);
  const openDiffSmart = useStore((s) => s.openDiffSmart);

  const project = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );
  const files = activeProjectId ? filesByProject[activeProjectId] : undefined;
  const loading = activeProjectId
    ? loadingByProject[activeProjectId]
    : false;
  const error = activeProjectId ? errorByProject[activeProjectId] : null;

  useEffect(() => {
    if (!activeProjectId) return;
    void refreshGitChanges(activeProjectId);
  }, [activeProjectId, refreshGitChanges]);

  const { staged, unstaged } = useMemo(() => {
    const s: ChangedFile[] = [];
    const u: ChangedFile[] = [];
    (files ?? []).forEach((f) => {
      if (f.status.startsWith("staged-")) s.push(f);
      else u.push(f);
    });
    return { staged: s, unstaged: u };
  }, [files]);

  if (!project) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <GitBranch className="h-6 w-6 opacity-40" />
        <div>No project selected</div>
      </div>
    );
  }

  // Default click opens the diff view; Shift+Click opens the raw file.
  const openDiff = (p: string, withShift: boolean) => {
    const abs = p.startsWith("/") ? p : `${project.path}/${p}`;
    if (withShift) void openFileSmart(abs);
    else void openDiffSmart(abs);
  };

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-sidebar-border px-2 py-1">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {files ? `${files.length} change${files.length === 1 ? "" : "s"}` : "—"}
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="h-5 w-5"
          onClick={() => void refreshGitChanges(project.id)}
          disabled={loading}
          title="Refresh"
        >
          <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {error && (
          <div className="mx-2 my-1 rounded border border-destructive/30 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
            Failed to load git status: {error}
          </div>
        )}
        {!files && loading && !error && (
          <div className="px-2 py-1 text-[11px] text-muted-foreground">
            Loading…
          </div>
        )}
        {files && files.length === 0 && !error && (
          <div className="flex flex-col items-center gap-1 p-6 text-center text-[11px] text-muted-foreground">
            <GitBranch className="h-5 w-5 opacity-40" />
            <div>No changes</div>
          </div>
        )}
        {staged.length > 0 && (
          <FileGroup
            title="Staged"
            files={staged}
            onClick={openDiff}
          />
        )}
        {unstaged.length > 0 && (
          <FileGroup
            title="Changes"
            files={unstaged}
            onClick={openDiff}
          />
        )}
      </div>
    </div>
  );
}

function FileGroup({
  title,
  files,
  onClick,
}: {
  title: string;
  files: ChangedFile[];
  onClick: (path: string, withShift: boolean) => void;
}) {
  return (
    <div className="mb-2">
      <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title} · {files.length}
      </div>
      {files.map((f) => {
        const meta = STATUS_META[f.status] ?? STATUS_META.unknown;
        const name = f.path.split("/").pop() ?? f.path;
        return (
          <button
            key={`${title}-${f.path}`}
            type="button"
            onClick={(e) => onClick(f.path, e.shiftKey)}
            className="flex w-full items-center gap-2 px-2 py-0.5 text-left text-xs hover:bg-sidebar-accent/60"
            title={`${meta.label} · ${f.path}  (Shift+Click to open file)`}
          >
            <span className="truncate text-sidebar-foreground">{name}</span>
            <span className="ml-auto truncate text-[10px] text-muted-foreground">
              {f.path}
            </span>
            <span
              className={cn(
                "shrink-0 font-mono text-[10px] font-bold",
                meta.tone,
              )}
            >
              {meta.short}
            </span>
          </button>
        );
      })}
    </div>
  );
}
