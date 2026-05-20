import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FilePlus, FolderOpen, FolderPlus, RefreshCw } from "lucide-react";
import { ask } from "@tauri-apps/plugin-dialog";

import { useStore } from "@/store";
import * as api from "@/lib/tauri";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { FileTreeNode } from "./FileTreeNode";
import {
  FileTreeContext,
  type EditState,
  type FileTreeCtx,
} from "./FileTreeContext";

function parentDirOf(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx > 0 ? path.slice(0, idx) : path;
}

function joinPath(parent: string, name: string): string {
  const sep = parent.includes("\\") && !parent.includes("/") ? "\\" : "/";
  return parent.endsWith(sep) ? `${parent}${name}` : `${parent}${sep}${name}`;
}

export function FileTreePanel() {
  const activeProjectId = useStore((s) => s.activeProjectId);
  const projects = useStore((s) => s.projects);
  const fileTreeChildren = useStore((s) => s.fileTreeChildren);
  const fileTreeLoading = useStore((s) => s.fileTreeLoading);
  const fileTreeError = useStore((s) => s.fileTreeError);
  const fileTreeExpanded = useStore((s) => s.fileTreeExpanded);
  const refreshDir = useStore((s) => s.refreshDir);
  const toggleDir = useStore((s) => s.toggleDir);

  const project = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );
  const rootPath = project?.path ?? null;

  const [edit, setEdit] = useState<EditState>(null);

  const startCreateFile = useCallback(
    (parent: string) => setEdit({ kind: "create-file", parent }),
    [],
  );
  const startCreateFolder = useCallback(
    (parent: string) => setEdit({ kind: "create-folder", parent }),
    [],
  );
  const startRename = useCallback(
    (path: string) => setEdit({ kind: "rename", path }),
    [],
  );
  const cancelEdit = useCallback(() => setEdit(null), []);

  const commitEdit = useCallback(
    async (name: string) => {
      if (!edit) return;
      try {
        if (edit.kind === "create-file") {
          await api.createFile(joinPath(edit.parent, name));
          void refreshDir(edit.parent);
        } else if (edit.kind === "create-folder") {
          await api.createDir(joinPath(edit.parent, name));
          void refreshDir(edit.parent);
        } else if (edit.kind === "rename") {
          const parent = parentDirOf(edit.path);
          const target = joinPath(parent, name);
          if (target !== edit.path) {
            await api.renamePath(edit.path, target);
            void refreshDir(parent);
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        setEdit(null);
      }
    },
    [edit, refreshDir],
  );

  const deleteEntry = useCallback(
    async (path: string, isDir: boolean) => {
      const ok = await ask(
        `Delete ${isDir ? "folder" : "file"} "${path}"?\n\nThis cannot be undone.`,
        { title: "Confirm Delete", kind: "warning" },
      );
      if (!ok) return;
      try {
        await api.deletePath(path);
        void refreshDir(parentDirOf(path));
      } catch (err) {
        console.error(err);
      }
    },
    [refreshDir],
  );

  const ctxValue: FileTreeCtx = useMemo(
    () => ({
      edit,
      startCreateFile,
      startCreateFolder,
      startRename,
      cancelEdit,
      commitEdit,
      deleteEntry,
    }),
    [
      edit,
      startCreateFile,
      startCreateFolder,
      startRename,
      cancelEdit,
      commitEdit,
      deleteEntry,
    ],
  );

  useEffect(() => {
    if (!rootPath) return;
    if (!fileTreeExpanded[rootPath]) {
      void toggleDir(rootPath);
    } else if (!fileTreeChildren[rootPath]) {
      void refreshDir(rootPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootPath]);

  const expandedRef = useRef(fileTreeExpanded);
  expandedRef.current = fileTreeExpanded;

  useEffect(() => {
    if (!rootPath) return;
    let cancelled = false;
    let watcherId: string | null = null;
    let unlisten: (() => void) | null = null;
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      for (const dir of pending) void refreshDir(dir);
      pending.clear();
    };

    void (async () => {
      try {
        watcherId = await api.watchDirectory(rootPath);
        if (cancelled && watcherId) {
          void api.unwatchDirectory(watcherId).catch(() => undefined);
          return;
        }
        const off = await api.onFsChange((p) => {
          const parent = parentDirOf(p.path);
          if (!expandedRef.current[parent]) return;
          pending.add(parent);
          if (timer) clearTimeout(timer);
          timer = setTimeout(flush, 200);
        });
        if (cancelled) off();
        else unlisten = off;
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (unlisten) unlisten();
      if (watcherId) {
        void api.unwatchDirectory(watcherId).catch(() => undefined);
      }
    };
  }, [rootPath, refreshDir]);

  if (!project || !rootPath) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <FolderOpen className="h-6 w-6 opacity-40" />
        <div>No project selected</div>
      </div>
    );
  }

  const children = fileTreeChildren[rootPath];
  const loading = fileTreeLoading[rootPath];
  const error = fileTreeError[rootPath];

  const rootCreating =
    edit !== null &&
    (edit.kind === "create-file" || edit.kind === "create-folder") &&
    edit.parent === rootPath;

  return (
    <FileTreeContext.Provider value={ctxValue}>
      <div className="flex h-full w-full flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-sidebar-border px-2 py-1">
          <span className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {project.name}
          </span>
          <div className="flex items-center gap-0.5">
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              onClick={() => startCreateFile(rootPath)}
              title="New File"
            >
              <FilePlus className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              onClick={() => startCreateFolder(rootPath)}
              title="New Folder"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              onClick={() => void refreshDir(rootPath)}
              disabled={loading}
              title="Refresh"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        </div>

        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              {error && (
                <div className="px-2 py-1 text-xs text-destructive">
                  {error}
                </div>
              )}
              {loading && !children && (
                <div className="px-2 py-1 text-xs text-muted-foreground">
                  Loading…
                </div>
              )}
              {rootCreating && edit && (
                <RootCreateRow
                  kind={edit.kind as "create-file" | "create-folder"}
                  onCommit={(name) => void commitEdit(name)}
                  onCancel={cancelEdit}
                />
              )}
              {children?.map((entry) => (
                <FileTreeNode key={entry.path} entry={entry} depth={0} />
              ))}
              {children && children.length === 0 && !rootCreating && (
                <div className="px-2 py-1 text-xs text-muted-foreground">
                  Empty
                </div>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-44">
            <ContextMenuItem onSelect={() => startCreateFile(rootPath)}>
              <FilePlus className="h-3.5 w-3.5" />
              New File
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => startCreateFolder(rootPath)}>
              <FolderPlus className="h-3.5 w-3.5" />
              New Folder
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => void refreshDir(rootPath)}
              disabled={loading}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </div>
    </FileTreeContext.Provider>
  );
}

function RootCreateRow({
  kind,
  onCommit,
  onCancel,
}: {
  kind: "create-file" | "create-folder";
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div
      className="flex w-full items-center gap-1.5 rounded-sm px-1 py-1 text-sm"
      style={{ paddingLeft: "6px" }}
    >
      <input
        ref={ref}
        value={value}
        placeholder={kind === "create-folder" ? "folder name" : "file name"}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            const v = value.trim();
            if (v) onCommit(v);
            else onCancel();
          } else if (e.key === "Escape") {
            onCancel();
          }
        }}
        onBlur={() => {
          const v = value.trim();
          if (v) onCommit(v);
          else onCancel();
        }}
        className="min-w-0 flex-1 rounded-sm border border-border bg-background px-1 py-0.5 text-sm text-foreground outline-none focus:border-primary"
      />
    </div>
  );
}
