import { useCallback, useEffect, useMemo, useRef, type ReactElement } from "react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { Maximize2, Minimize2 } from "lucide-react";

import { useStore, parseLayout, findLeaves, paneRefreshers } from "@/store";
import type { LayoutNode } from "@/types/ipc";
import { TerminalView } from "./TerminalView";
import { TerminalSearchOverlay } from "./TerminalSearchOverlay";
import { EditorView } from "@/components/editor/EditorView";
import { DiffView } from "@/components/editor/DiffView";
import { BrowserView } from "@/components/browser/BrowserView";
import { AIChatView } from "@/components/ai-chat/AIChatView";
import { cn } from "@/lib/utils";
import { useShortcut } from "@/hooks/useShortcut";

interface Props {
  tabId: string;
  hidden: boolean;
}

export function PaneTree({ tabId, hidden }: Props) {
  const tab = useStore((s) => s.tabsById[tabId]);
  const activePaneId = useStore((s) => s.activePaneIdByTab[tabId]);
  const setActivePane = useStore((s) => s.setActivePane);
  const saveTabLayout = useStore((s) => s.saveTabLayout);
  const registerPane = useStore((s) => s.registerPane);
  const unregisterPane = useStore((s) => s.unregisterPane);
  const fullscreenPaneId = useStore(
    (s) => s.fullscreenPaneIdByTab[tabId] ?? null,
  );
  const exitFullscreen = useStore((s) => s.exitFullscreen);

  // Esc to exit fullscreen — scope "fullscreen" so the dispatcher only
  // fires this when a pane is actually maximized, preventing leak into
  // xterm.js (which would forward Escape to PTYs like vim).
  useShortcut("pane.exitFullscreen", () => {
    if (hidden) return;
    if (!fullscreenPaneId) return;
    exitFullscreen(tabId);
  });

  const layout = useMemo<LayoutNode>(
    () => (tab ? parseLayout(tab) : { type: "leaf", paneId: tabId, kind: "terminal", cwd: ".", command: null, args: [] }),
    [tab, tabId],
  );

  // Fullscreen toggle flips a pane wrapper between `relative` and
  // `absolute inset-0 z-50`. ResizeObserver may not fire if the final
  // container size matches the original, leaving xterm's WebGL texture
  // atlas with stale glyphs (overlapping/misaligned characters that don't
  // recover on typing because xterm.refresh only repaints dirty rows).
  // After every fullscreen state change, broadcast an atlas-clear + repaint
  // to every leaf in this tab, deferred one frame so the browser has
  // committed the layout change first.
  useEffect(() => {
    const leaves = findLeaves(layout);
    const raf = requestAnimationFrame(() => {
      for (const leaf of leaves) {
        paneRefreshers.get(leaf.paneId)?.();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [fullscreenPaneId, layout]);

  // Ensure first pane gets focused on mount if none active
  useEffect(() => {
    if (activePaneId) return;
    const first = findLeaves(layout)[0];
    if (first) setActivePane(tabId, first.paneId);
  }, [layout, activePaneId, setActivePane, tabId]);

  // Register pane → tab mapping
  useEffect(() => {
    const leaves = findLeaves(layout);
    for (const l of leaves) registerPane(tabId, l.paneId);
    return () => {
      for (const l of leaves) unregisterPane(l.paneId);
    };
  }, [layout, registerPane, unregisterPane, tabId]);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleResize = useCallback(
    (path: number[], sizes: number[]) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        // Read the freshest layout at fire time, not the one captured when the
        // callback was created — otherwise a split/close that happens during
        // the 300ms debounce window gets overwritten by the stale layout.
        const current = useStore.getState().tabsById[tabId];
        if (!current) return;
        const fresh = parseLayout(current);
        const next = applySizes(fresh, path, sizes);
        void saveTabLayout(tabId, next);
      }, 300);
    },
    [saveTabLayout, tabId],
  );

  if (!tab) return null;

  return (
    <div
      className="absolute inset-0"
      style={{ display: hidden ? "none" : "block" }}
    >
      <Render node={layout} path={[]} tabId={tabId} onResize={handleResize} />
    </div>
  );
}

function applySizes(node: LayoutNode, path: number[], sizes: number[]): LayoutNode {
  if (path.length === 0) {
    if (node.type !== "split") return node;
    return { ...node, sizes };
  }
  if (node.type !== "split") return node;
  const [head, ...rest] = path;
  const children = node.children.map((c, i) =>
    i === head ? applySizes(c, rest, sizes) : c,
  );
  return { ...node, children };
}

function Render({
  node,
  path,
  tabId,
  onResize,
}: {
  node: LayoutNode;
  path: number[];
  tabId: string;
  onResize: (path: number[], sizes: number[]) => void;
}) {
  const activePaneId = useStore((s) => s.activePaneIdByTab[tabId]);
  const setActivePane = useStore((s) => s.setActivePane);
  const fullscreenPaneId = useStore(
    (s) => s.fullscreenPaneIdByTab[tabId] ?? null,
  );
  const toggleFullscreenPane = useStore((s) => s.toggleFullscreenPane);

  if (node.type === "leaf") {
    const isActive = activePaneId === node.paneId;
    const isFullscreen = fullscreenPaneId === node.paneId;
    let content: ReactElement;
    if (node.kind === "editor" && node.filePath) {
      content = <EditorView paneId={node.paneId} filePath={node.filePath} />;
    } else if (node.kind === "diff" && node.filePath && node.projectPath) {
      content = (
        <DiffView
          paneId={node.paneId}
          filePath={node.filePath}
          projectPath={node.projectPath}
        />
      );
    } else if (node.kind === "browser") {
      content = (
        <BrowserView
          paneId={node.paneId}
          initialUrl={node.url ?? "about:blank"}
        />
      );
    } else if (node.kind === "ai_chat") {
      content = (
        <AIChatView
          paneId={node.paneId}
          conversationId={node.conversationId ?? null}
        />
      );
    } else {
      content = (
        <>
          <TerminalView
            paneId={node.paneId}
            cwd={node.cwd}
            command={node.command}
            args={node.args}
          />
          <TerminalSearchOverlay paneId={node.paneId} />
        </>
      );
    }
    return (
      <div
        className={cn(
          "group h-full w-full",
          // Fullscreen pane jumps out of its split slot and covers the entire
          // PaneTree root (which is `absolute inset-0`). Sibling panes stay
          // mounted underneath so their PTYs and scrollback survive.
          isFullscreen
            ? "absolute inset-0 z-50 bg-background"
            : "relative",
          isActive ? "ring-1 ring-primary/40" : "ring-0",
        )}
        onMouseDown={() => setActivePane(tabId, node.paneId)}
      >
        {content}
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            toggleFullscreenPane(tabId, node.paneId);
          }}
          className="absolute right-1 top-1 z-10 rounded p-1 text-foreground/70 opacity-0 transition-opacity hover:bg-background/70 hover:text-foreground group-hover:opacity-100"
          title={isFullscreen ? "Exit fullscreen (Esc)" : "Enter fullscreen"}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    );
  }

  return (
    <PanelGroup
      direction={node.direction === "row" ? "horizontal" : "vertical"}
      onLayout={(sizes) => onResize(path, sizes)}
      className="h-full w-full"
    >
      {node.children.map((child, i) => (
        <PanelEntry
          key={leafKey(child) + ":" + i}
          child={child}
          path={[...path, i]}
          tabId={tabId}
          size={node.sizes[i] ?? 100 / node.children.length}
          onResize={onResize}
          showHandle={i > 0}
          direction={node.direction}
        />
      ))}
    </PanelGroup>
  );
}

function PanelEntry({
  child,
  path,
  tabId,
  size,
  onResize,
  showHandle,
  direction,
}: {
  child: LayoutNode;
  path: number[];
  tabId: string;
  size: number;
  onResize: (path: number[], sizes: number[]) => void;
  showHandle: boolean;
  direction: "row" | "column";
}) {
  return (
    <>
      {showHandle && (
        <PanelResizeHandle
          className={cn(
            "bg-border transition-colors hover:bg-primary/50",
            direction === "row" ? "w-px" : "h-px",
          )}
        />
      )}
      <Panel defaultSize={size} minSize={10}>
        <Render node={child} path={path} tabId={tabId} onResize={onResize} />
      </Panel>
    </>
  );
}

function leafKey(node: LayoutNode): string {
  if (node.type === "leaf") return node.paneId;
  return "split-" + node.children.map(leafKey).join("|");
}
