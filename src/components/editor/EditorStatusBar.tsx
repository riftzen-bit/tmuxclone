import { useStore } from "@/store";
import { labelForPath } from "./editor-languages";

interface Props {
  filePath: string;
  cursorLine: number;
  cursorCol: number;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function relativePath(filePath: string, projectRoot: string | undefined): string {
  if (!projectRoot) return filePath;
  if (!filePath.startsWith(projectRoot)) return filePath;
  const rest = filePath.slice(projectRoot.length);
  return rest.startsWith("/") || rest.startsWith("\\") ? rest.slice(1) : rest;
}

export function EditorStatusBar({ filePath, cursorLine, cursorCol }: Props) {
  const projectRoot = useStore((s) => {
    const p = s.projects.find((proj) => proj.id === s.activeProjectId);
    return p?.path;
  });
  const openFile = useStore((s) => {
    for (const f of Object.values(s.openFilesByPaneId)) {
      if (f?.path === filePath) return f;
    }
    return null;
  });

  const rel = relativePath(filePath, projectRoot);
  const language = labelForPath(filePath);
  const size = openFile ? new Blob([openFile.content]).size : 0;

  return (
    <div
      className="flex h-6 shrink-0 items-center gap-3 border-t border-border bg-card/30 px-3 text-[11px] text-muted-foreground"
      role="status"
      aria-label="Editor status"
    >
      <span className="truncate" title={filePath}>
        {rel}
      </span>
      {openFile?.dirty && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
          title="Unsaved changes"
        />
      )}
      <span className="ml-auto shrink-0 tabular-nums">
        Ln {cursorLine}, Col {cursorCol}
      </span>
      <span className="shrink-0">{language}</span>
      <span className="shrink-0 tabular-nums">{formatBytes(size)}</span>
    </div>
  );
}
