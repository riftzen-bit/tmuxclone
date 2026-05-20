import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pencil,
  Trash2,
} from "lucide-react";

import { useStore } from "@/store";
import { cn } from "@/lib/utils";
import type { FileEntry } from "@/types/ipc";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useFileTreeCtx } from "./FileTreeContext";

interface Props {
  entry: FileEntry;
  depth: number;
}

const CODE_EXT = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "rs",
  "py",
  "go",
  "java",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "rb",
  "php",
  "swift",
  "kt",
  "scala",
  "sh",
  "bash",
  "zsh",
  "css",
  "scss",
  "sass",
  "html",
  "htm",
]);
const JSON_EXT = new Set(["json", "jsonc", "yaml", "yml", "toml"]);
const TEXT_EXT = new Set(["md", "mdx", "markdown", "txt", "rst"]);

function iconFor(entry: FileEntry, expanded: boolean) {
  if (entry.is_dir) return expanded ? FolderOpen : Folder;
  const ext = entry.name.split(".").pop()?.toLowerCase() ?? "";
  if (CODE_EXT.has(ext)) return FileCode;
  if (JSON_EXT.has(ext)) return FileJson;
  if (TEXT_EXT.has(ext)) return FileText;
  return File;
}

function InlineEditRow({
  depth,
  initial,
  iconKind,
  onCommit,
  onCancel,
}: {
  depth: number;
  initial: string;
  iconKind: "file" | "folder";
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const Icon = iconKind === "folder" ? Folder : File;

  return (
    <div
      className="flex w-full items-center gap-1.5 rounded-sm px-1 py-1 text-sm"
      style={{ paddingLeft: `${depth * 14 + 6}px` }}
    >
      <span className="inline-block h-4 w-4 shrink-0" />
      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
      <input
        ref={ref}
        value={value}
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
          if (v && v !== initial) onCommit(v);
          else onCancel();
        }}
        className="min-w-0 flex-1 rounded-sm border border-border bg-background px-1 py-0.5 text-sm text-foreground outline-none focus:border-primary"
      />
    </div>
  );
}

export function FileTreeNode({ entry, depth }: Props) {
  const expanded = useStore((s) => !!s.fileTreeExpanded[entry.path]);
  const children = useStore((s) => s.fileTreeChildren[entry.path]);
  const loading = useStore((s) => !!s.fileTreeLoading[entry.path]);
  const error = useStore((s) => s.fileTreeError[entry.path]);
  const toggleDir = useStore((s) => s.toggleDir);
  const openFileSmart = useStore((s) => s.openFileSmart);
  const ctx = useFileTreeCtx();

  const Icon = useMemo(() => iconFor(entry, expanded), [entry, expanded]);

  const isRenaming =
    ctx.edit?.kind === "rename" && ctx.edit.path === entry.path;
  const showCreateChild =
    entry.is_dir &&
    expanded &&
    ctx.edit !== null &&
    (ctx.edit.kind === "create-file" || ctx.edit.kind === "create-folder") &&
    ctx.edit.parent === entry.path;

  const onClick = () => {
    if (entry.is_dir) {
      void toggleDir(entry.path);
    } else {
      void openFileSmart(entry.path);
    }
  };

  if (isRenaming) {
    return (
      <InlineEditRow
        depth={depth}
        initial={entry.name}
        iconKind={entry.is_dir ? "folder" : "file"}
        onCommit={(name) => void ctx.commitEdit(name)}
        onCancel={ctx.cancelEdit}
      />
    );
  }

  return (
    <div>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            onClick={onClick}
            className={cn(
              "group flex w-full items-center gap-1.5 rounded-sm px-1 py-1 text-left text-sm",
              "hover:bg-sidebar-accent/60",
            )}
            style={{ paddingLeft: `${depth * 14 + 6}px` }}
            title={entry.path}
          >
            {entry.is_dir ? (
              expanded ? (
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              )
            ) : (
              <span className="inline-block h-4 w-4 shrink-0" />
            )}
            <Icon
              className={cn(
                "h-4 w-4 shrink-0",
                entry.is_dir
                  ? "text-primary/80"
                  : "text-muted-foreground group-hover:text-foreground",
              )}
            />
            <span className="truncate text-sidebar-foreground">
              {entry.name}
            </span>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          {entry.is_dir && (
            <>
              <ContextMenuItem
                onSelect={() => {
                  if (!expanded) void toggleDir(entry.path);
                  ctx.startCreateFile(entry.path);
                }}
              >
                <FilePlus className="h-3.5 w-3.5" />
                New File
              </ContextMenuItem>
              <ContextMenuItem
                onSelect={() => {
                  if (!expanded) void toggleDir(entry.path);
                  ctx.startCreateFolder(entry.path);
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                New Folder
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuItem onSelect={() => ctx.startRename(entry.path)}>
            <Pencil className="h-3.5 w-3.5" />
            Rename
          </ContextMenuItem>
          <ContextMenuItem
            variant="destructive"
            onSelect={() => void ctx.deleteEntry(entry.path, entry.is_dir)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {entry.is_dir && expanded && (
        <div>
          {loading && !children && (
            <div
              className="flex items-center gap-1.5 px-1 py-1 text-xs text-muted-foreground"
              style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading…
            </div>
          )}
          {error && (
            <div
              className="px-1 py-1 text-xs text-destructive"
              style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
              title={error}
            >
              error
            </div>
          )}
          {showCreateChild && ctx.edit && (
            <InlineEditRow
              depth={depth + 1}
              initial=""
              iconKind={
                ctx.edit.kind === "create-folder" ? "folder" : "file"
              }
              onCommit={(name) => void ctx.commitEdit(name)}
              onCancel={ctx.cancelEdit}
            />
          )}
          {children?.map((c) => (
            <FileTreeNode key={c.path} entry={c} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}
