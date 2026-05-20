import { useEffect, useMemo, useRef, useState } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView as CmView, lineNumbers } from "@codemirror/view";
import { MergeView } from "@codemirror/merge";
import { AlertCircle, FileX, FileText, Loader2 } from "lucide-react";

import { useStore } from "@/store";
import * as api from "@/lib/tauri";
import type { DiffResult } from "@/types/ipc";
import { buildEditorTheme } from "./editor-theme";
import { languageForPath } from "./editor-languages";

interface Props {
  paneId: string;
  filePath: string;
  projectPath: string;
}

export function DiffView({ paneId, filePath, projectPath }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mergeRef = useRef<MergeView | null>(null);
  const themeVariant = useStore((s) => s.themeVariant);
  const theme = useStore((s) => s.theme);
  const settings = useStore((s) => s.settings);
  const openFileSmart = useStore((s) => s.openFileSmart);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ok"; diff: DiffResult }
    | { kind: "error"; message: string }
  >({ kind: "loading" });

  void paneId;

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    void (async () => {
      try {
        const diff = await api.gitFileDiff(projectPath, filePath);
        if (cancelled) return;
        setState({ kind: "ok", diff });
      } catch (e) {
        if (cancelled) return;
        setState({ kind: "error", message: String(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectPath, filePath]);

  const { editorTheme, highlight } = useMemo(
    () => buildEditorTheme(),
    [themeVariant, theme],
  );

  const language = useMemo(() => languageForPath(filePath), [filePath]);

  useEffect(() => {
    if (state.kind !== "ok") return;
    if (state.diff.is_binary || state.diff.too_large) return;
    const el = containerRef.current;
    if (!el) return;

    const extensions = [
      editorTheme,
      highlight,
      lineNumbers(),
      CmView.editable.of(false),
      EditorState.readOnly.of(true),
      ...(language ? [language] : []),
    ];

    const view = new MergeView({
      a: { doc: state.diff.old_content, extensions },
      b: { doc: state.diff.new_content, extensions },
      parent: el,
      revertControls: undefined,
    });
    mergeRef.current = view;

    return () => {
      view.destroy();
      mergeRef.current = null;
    };
  }, [state, editorTheme, highlight, language]);

  return (
    <div className="flex h-full w-full flex-col bg-background">
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border bg-card/40 px-3 text-xs">
        <FileText className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="truncate font-medium text-foreground" title={filePath}>
          {filePath.split(/[\\/]/).pop()}
        </span>
        <span className="rounded bg-muted/40 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
          diff · HEAD → working
        </span>
        <button
          type="button"
          onClick={() => void openFileSmart(filePath)}
          className="ml-auto rounded px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
          title="Open file (no diff)"
        >
          Open file
        </button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto">
        {state.kind === "loading" && (
          <div className="flex h-full w-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading diff…
          </div>
        )}
        {state.kind === "error" && (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
            <AlertCircle className="h-6 w-6 text-destructive" />
            <div className="text-sm text-foreground">Cannot load diff</div>
            <div className="truncate text-xs text-muted-foreground">
              {state.message}
            </div>
          </div>
        )}
        {state.kind === "ok" && state.diff.is_binary && (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
            <FileX className="h-6 w-6 text-muted-foreground" />
            <div className="text-sm text-foreground">
              Binary file — diff not shown
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {filePath}
            </div>
          </div>
        )}
        {state.kind === "ok" && state.diff.too_large && (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
            <AlertCircle className="h-6 w-6 text-muted-foreground" />
            <div className="text-sm text-foreground">
              Diff too large to display
            </div>
            <button
              type="button"
              onClick={() => void openFileSmart(filePath)}
              className="mt-2 rounded border border-border px-3 py-1 text-xs hover:bg-accent"
            >
              Open file instead
            </button>
          </div>
        )}
        {state.kind === "ok" &&
          !state.diff.is_binary &&
          !state.diff.too_large && (
            <div
              ref={containerRef}
              className="h-full w-full"
              style={{ fontSize: `${settings.editor_font_size}px` }}
            />
          )}
      </div>
    </div>
  );
}
