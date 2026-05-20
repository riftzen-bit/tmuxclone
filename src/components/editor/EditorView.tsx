import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import {
  EditorView as CmView,
  keymap,
  lineNumbers,
  highlightActiveLine,
} from "@codemirror/view";
import { indentUnit } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { AlertCircle, FileX, Loader2, RefreshCw } from "lucide-react";

import { useStore } from "@/store";
import * as api from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { buildEditorTheme } from "./editor-theme";
import { languageForPath } from "./editor-languages";
import { EditorStatusBar } from "./EditorStatusBar";

function dirnameOf(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx > 0 ? path.slice(0, idx) : path;
}

interface Props {
  paneId: string;
  filePath: string;
}

export function EditorView({ paneId, filePath }: Props) {
  const openFile = useStore((s) => s.openFilesByPaneId[paneId]);
  const themeVariant = useStore((s) => s.themeVariant);
  const theme = useStore((s) => s.theme);
  const settings = useStore((s) => s.settings);
  const openFileInPane = useStore((s) => s.openFileInPane);
  const saveFileInPane = useStore((s) => s.saveFileInPane);
  const markFileDirty = useStore((s) => s.markFileDirty);
  const cmRef = useRef<ReactCodeMirrorRef>(null);
  const dirtyRef = useRef<boolean>(false);
  const [externalChange, setExternalChange] = useState(false);
  const [cursor, setCursor] = useState<{ line: number; col: number }>({
    line: 1,
    col: 1,
  });

  const cursorListener = useMemo(
    () =>
      CmView.updateListener.of((u) => {
        if (!u.selectionSet && !u.docChanged) return;
        const head = u.state.selection.main.head;
        const line = u.state.doc.lineAt(head);
        setCursor({ line: line.number, col: head - line.from + 1 });
      }),
    [],
  );

  const updateCursorFromView = useCallback((view: CmView) => {
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    setCursor({ line: line.number, col: head - line.from + 1 });
  }, []);

  useEffect(() => {
    dirtyRef.current = !!openFile?.dirty;
  }, [openFile?.dirty]);

  useEffect(() => {
    if (!openFile || openFile.path !== filePath) {
      void openFileInPane(paneId, filePath);
    }
  }, [paneId, filePath, openFile, openFileInPane]);

  // Watch parent directory for external changes to this file.
  useEffect(() => {
    let cancelled = false;
    let watcherId: string | null = null;
    let unlisten: (() => void) | null = null;
    const dir = dirnameOf(filePath);

    void (async () => {
      try {
        watcherId = await api.watchDirectory(dir);
        if (cancelled && watcherId) {
          void api.unwatchDirectory(watcherId).catch(() => undefined);
          return;
        }
        const myWatcherId = watcherId;
        const off = await api.onFsChange((p) => {
          // Tauri emits to all JS listeners — restrict to this editor's
          // watcher so concurrent editors don't trigger spurious reloads.
          if (p.watcher_id !== myWatcherId) return;
          if (p.path !== filePath) return;
          if (p.kind === "remove") {
            setExternalChange(true);
            return;
          }
          if (dirtyRef.current) {
            setExternalChange(true);
          } else {
            void openFileInPane(paneId, filePath);
            setExternalChange(false);
          }
        });
        if (cancelled) {
          off();
        } else {
          unlisten = off;
        }
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      if (watcherId) {
        void api.unwatchDirectory(watcherId).catch(() => undefined);
      }
    };
  }, [paneId, filePath, openFileInPane]);

  const { editorTheme, highlight } = useMemo(
    () => buildEditorTheme(),
    [themeVariant, theme],
  );

  const language = useMemo(() => languageForPath(filePath), [filePath]);

  const saveKeymap = useMemo(
    () =>
      keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            void saveFileInPane(paneId);
            return true;
          },
        },
      ]),
    [paneId, saveFileInPane],
  );

  const extensions: Extension[] = useMemo(() => {
    const exts: Extension[] = [
      editorTheme,
      highlight,
      saveKeymap,
      search({ top: true }),
      keymap.of(searchKeymap),
      cursorListener,
      indentUnit.of(" ".repeat(settings.editor_tab_size)),
      highlightActiveLine(),
    ];
    if (settings.editor_line_numbers) exts.push(lineNumbers());
    if (settings.editor_word_wrap) exts.push(CmView.lineWrapping);
    if (language) exts.push(language);
    return exts;
  }, [
    editorTheme,
    highlight,
    saveKeymap,
    cursorListener,
    settings.editor_tab_size,
    settings.editor_line_numbers,
    settings.editor_word_wrap,
    language,
  ]);

  const fileName = filePath.split(/[\\/]/).pop() ?? filePath;

  return (
    <div className="flex h-full w-full flex-col bg-background">
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border bg-card/40 px-3 text-xs">
        <span className="truncate font-medium text-foreground" title={filePath}>
          {fileName}
        </span>
        {openFile?.dirty && (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
            title="Unsaved changes"
          />
        )}
        {openFile?.truncated && (
          <span className="rounded bg-yellow-500/15 px-1.5 py-0.5 text-[10px] font-medium text-yellow-500">
            truncated
          </span>
        )}
        {externalChange && (
          <button
            type="button"
            onClick={() => {
              void openFileInPane(paneId, filePath);
              setExternalChange(false);
            }}
            className="flex items-center gap-1 rounded bg-yellow-500/15 px-1.5 py-0.5 text-[10px] font-medium text-yellow-500 hover:bg-yellow-500/25"
            title="File changed on disk — click to reload"
          >
            <RefreshCw className="h-2.5 w-2.5" />
            disk changed
          </button>
        )}
        {openFile?.error && (
          <span
            className="ml-auto truncate text-[10px] text-destructive"
            title={openFile.error}
          >
            {openFile.error}
          </span>
        )}
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!openFile || openFile.loading ? (
          <div className="flex h-full w-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        ) : openFile.error ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
            <AlertCircle className="h-6 w-6 text-destructive" />
            <div className="text-sm text-foreground">Cannot open file</div>
            <div className={cn("truncate text-xs text-muted-foreground")}>
              {filePath}
            </div>
          </div>
        ) : openFile.isBinary ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
            <FileX className="h-6 w-6 text-muted-foreground" />
            <div className="text-sm text-foreground">
              Binary file — cannot preview
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {filePath}
            </div>
          </div>
        ) : (
          <CodeMirror
            ref={cmRef}
            value={openFile.content}
            extensions={extensions}
            onChange={(v) => markFileDirty(paneId, v)}
            onCreateEditor={(view) => updateCursorFromView(view)}
            theme="none"
            basicSetup={{
              lineNumbers: false,
              highlightActiveLine: false,
              highlightActiveLineGutter: false,
              highlightSelectionMatches: false,
              autocompletion: false,
              foldGutter: true,
              bracketMatching: true,
              closeBrackets: true,
              indentOnInput: true,
              searchKeymap: false,
            }}
            height="100%"
            style={{
              height: "100%",
              fontSize: `${settings.editor_font_size}px`,
            }}
          />
        )}
      </div>
      {openFile && !openFile.loading && !openFile.error && !openFile.isBinary && (
        <EditorStatusBar
          filePath={filePath}
          cursorLine={cursor.line}
          cursorCol={cursor.col}
        />
      )}
    </div>
  );
}
