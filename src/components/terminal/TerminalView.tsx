import { useEffect, useRef } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";

import {
  terminalRegistry,
  flushPendingOutput,
  paneRefreshers,
  paneSearchers,
  useStore,
} from "@/store";
import * as api from "@/lib/tauri";

interface Props {
  paneId: string;
  cwd: string;
  command: string | null;
  args: string[];
  hidden?: boolean;
}

// Ink-based CLIs reprint their <Static> components at the cursor position on
// every SIGWINCH and leave the previous copy in scrollback. For these only,
// we wipe the screen+scrollback before forwarding the resize so the reprint
// lands in an empty buffer. Normal shells / vim / htop redraw themselves and
// don't need (or want) this — wiping their screen on resize causes a flicker
// of blank content for every drag-handle release.
const INK_TUI_COMMANDS = new Set(["claude", "codex", "opencode"]);
function isInkTui(command: string | null): boolean {
  if (!command) return false;
  const base = command.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return INK_TUI_COMMANDS.has(base);
}

// When a tiled-tab pane is launched with an AI role, we type the role's prompt
// into the CLI's input as a bracketed paste once its startup output settles.
const INJECT_QUIET_MS = 700; // CLI output must stay idle this long before inject
const INJECT_MAX_WAIT_MS = 8000; // hard cap so a chatty CLI still gets the prompt

function themeFromCssVars(): ITheme {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) =>
    s.getPropertyValue(name).trim() || fallback;
  return {
    background: v("--background", "#1e1e2e"),
    foreground: v("--foreground", "#cdd6f4"),
    cursor: v("--foreground", "#cdd6f4"),
    cursorAccent: v("--background", "#1e1e2e"),
    selectionBackground: v("--accent", "#45475a"),
    black: v("--term-black", "#45475a"),
    red: v("--term-red", "#f38ba8"),
    green: v("--term-green", "#a6e3a1"),
    yellow: v("--term-yellow", "#f9e2af"),
    blue: v("--term-blue", "#89b4fa"),
    magenta: v("--term-magenta", "#f5c2e7"),
    cyan: v("--term-cyan", "#94e2d5"),
    white: v("--term-white", "#bac2de"),
    brightBlack: v("--term-bright-black", "#585b70"),
    brightRed: v("--term-bright-red", "#f38ba8"),
    brightGreen: v("--term-bright-green", "#a6e3a1"),
    brightYellow: v("--term-bright-yellow", "#f9e2af"),
    brightBlue: v("--term-bright-blue", "#89b4fa"),
    brightMagenta: v("--term-bright-magenta", "#f5c2e7"),
    brightCyan: v("--term-bright-cyan", "#94e2d5"),
    brightWhite: v("--term-bright-white", "#cdd6f4"),
  };
}

export function TerminalView({ paneId, cwd, command, args, hidden }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const webglRef = useRef<WebglAddon | null>(null);
  const ptyIdRef = useRef<string | null>(null);
  // Track the last (cols, rows) we sent to the PTY so we don't fire a
  // redundant SIGWINCH on every ResizeObserver tick — TUIs (claude/codex)
  // redraw on each SIGWINCH and can stack frames if hit too often.
  const lastSentDimsRef = useRef<{ cols: number; rows: number } | null>(null);
  const resizeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const initialSettings = useStore.getState().settings;
    const defaultShell = initialSettings.default_shell;
    const term = new Terminal({
      fontSize: initialSettings.font_size,
      fontFamily: initialSettings.font_family,
      cursorBlink: initialSettings.cursor_blink,
      allowProposedApi: true,
      theme: themeFromCssVars(),
      scrollback: initialSettings.scrollback,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    paneSearchers.set(paneId, searchAddon);
    // Only follow http(s) URLs. Without this filter, the default handler
    // opens any URL-shaped token — including `file://...` links a malicious
    // program could print to exfiltrate local files. Matching links open in
    // the app's built-in browser pane instead of the system browser.
    term.loadAddon(
      new WebLinksAddon((event, uri) => {
        event.preventDefault();
        if (!/^https?:\/\//i.test(uri)) return;
        void useStore.getState().openBrowserSmart(uri);
      }),
    );
    term.open(containerRef.current);

    // WebGL renderer is opt-in: on Linux/WebKitGTK its texture atlas can
    // corrupt, garbling glyphs. Respect the webgl_enabled setting so users
    // can fall back to the DOM renderer.
    if (initialSettings.webgl_enabled) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => {
          webgl.dispose();
          webglRef.current = null;
        });
        term.loadAddon(webgl);
        webglRef.current = webgl;
      } catch {
        webglRef.current = null;
      }
    }

    try {
      fit.fit();
    } catch {
      // initial fit may fail if container is hidden — re-fit on show
    }

    termRef.current = term;
    fitRef.current = fit;
    terminalRegistry.set(paneId, term);
    // Allow PaneTree to force an atlas-clear + repaint after a fullscreen
    // toggle, when ResizeObserver may not fire (final container size matches
    // original) but the WebGL glyph cache ended up stale.
    paneRefreshers.set(paneId, () => {
      webglRef.current?.clearTextureAtlas();
      const t = termRef.current;
      if (!t) return;
      try {
        t.refresh(0, t.rows - 1);
      } catch {
        // ignore
      }
    });
    // Flush any PTY output that arrived before we mounted (race with reader).
    flushPendingOutput(paneId, term);

    let disposed = false;
    let onDataDisposable: { dispose: () => void } = { dispose: () => {} };
    let onResizeDisposable: { dispose: () => void } = { dispose: () => {} };

    // Defer spawn one frame so a fresh-mounted container has valid dimensions
    // before we ask the PTY to start producing output at term.cols × term.rows.
    const spawnRaf = requestAnimationFrame(() => {
      try {
        fit.fit();
      } catch {
        // ignore
      }
      void (async () => {
        try {
          const ptyId = await api.spawnPty({
            cwd,
            command: command ?? defaultShell ?? null,
            args,
            env: [],
            cols: term.cols || 80,
            rows: term.rows || 24,
            pane_id: paneId,
          });
          if (disposed) {
            await api.killPty(ptyId).catch(() => {});
            return;
          }
          ptyIdRef.current = ptyId;
          useStore.getState().attachPtyToPane(paneId, ptyId);
          // Flush again: output may have arrived between term mount and spawn return.
          flushPendingOutput(paneId, term);

          // If this pane was launched with an AI role (tiled tab), type the
          // role's prompt into the CLI's input once its startup output goes
          // quiet. Bracketed-paste markers keep a multi-line prompt intact and
          // let the user review it before submitting (we don't send Enter).
          const rolePrompt = useStore.getState().consumePendingInject(paneId);
          if (rolePrompt) {
            let injected = false;
            let quietTimer: ReturnType<typeof setTimeout> | null = null;
            const parsed = term.onWriteParsed(() => {
              if (injected) return;
              if (quietTimer != null) clearTimeout(quietTimer);
              quietTimer = setTimeout(inject, INJECT_QUIET_MS);
            });
            function inject() {
              if (injected || disposed || !ptyIdRef.current) return;
              injected = true;
              if (quietTimer != null) clearTimeout(quietTimer);
              parsed.dispose();
              void api.writePty(
                ptyIdRef.current,
                `\x1b[200~${rolePrompt}\x1b[201~`,
              );
            }
            setTimeout(inject, INJECT_MAX_WAIT_MS);
          }

          // Record the dims we spawned with so onResize only fires SIGWINCH
          // when they actually change. Otherwise an idempotent resize after
          // mount causes TUIs to redraw on top of the previous frame.
          lastSentDimsRef.current = {
            cols: term.cols || 80,
            rows: term.rows || 24,
          };

          onDataDisposable = term.onData((data) => {
            if (ptyIdRef.current) void api.writePty(ptyIdRef.current, data);
          });
          // Coalesce the SIGWINCH stream: when the user drags a split handle
          // or maximizes the OS window, xterm fires onResize repeatedly with
          // shifting dims. Each SIGWINCH makes TUIs like claude/codex (ink)
          // reprint <Static> components at the cursor position, stacking
          // banners in the alternate buffer. The wait window must outlast
          // compositor maximize/restore animations (GNOME/Wayland step the
          // size in ~200ms chunks); otherwise an intermediate SIGWINCH fires
          // mid-animation and we stack frames at multiple widths.
          onResizeDisposable = term.onResize(({ cols, rows }) => {
            if (!ptyIdRef.current) return;
            const last = lastSentDimsRef.current;
            if (last && last.cols === cols && last.rows === rows) return;
            if (resizeDebounceRef.current != null) {
              clearTimeout(resizeDebounceRef.current);
            }
            resizeDebounceRef.current = setTimeout(() => {
              resizeDebounceRef.current = null;
              if (disposed || !ptyIdRef.current) return;
              const t = termRef.current;
              if (!t) return;
              const target = { cols: t.cols, rows: t.rows };
              const sent = lastSentDimsRef.current;
              if (sent && sent.cols === target.cols && sent.rows === target.rows) {
                return;
              }
              lastSentDimsRef.current = target;
              // CSI 2J wipes the visible screen, CSI 3J wipes scrollback
              // (xterm extension), CSI H homes the cursor. Only emit this
              // for Ink TUIs that re-render their <Static> items on
              // SIGWINCH; doing it for normal shells / vim / htop causes a
              // blank-screen flicker on every drag-handle resize.
              if (isInkTui(command)) {
                t.write("\x1b[2J\x1b[3J\x1b[H");
              }
              void api
                .resizePty(ptyIdRef.current, target.cols, target.rows)
                .catch(() => {});
            }, 250);
          });

          // Force a repaint after the container has fully settled.
          // Some WebViews defer the first WebGL paint until a focus/click
          // event, leaving the pane visually empty even after PTY output
          // arrived. fit() also calls term.onResize which (above) skips
          // sending if dims didn't change — so this doesn't spam SIGWINCH.
          const settle = () => {
            if (disposed || !termRef.current) return;
            try {
              fitRef.current?.fit();
            } catch {
              // ignore
            }
            try {
              termRef.current.refresh(0, termRef.current.rows - 1);
            } catch {
              // ignore
            }
          };
          requestAnimationFrame(settle);
          setTimeout(settle, 80);
        } catch (e) {
          term.writeln(
            `\r\n\x1b[31m[failed to spawn pty: ${(e as Error).message ?? e}]\x1b[0m`,
          );
        }
      })();
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(spawnRaf);
      onDataDisposable.dispose();
      onResizeDisposable.dispose();
      terminalRegistry.delete(paneId);
      paneRefreshers.delete(paneId);
      paneSearchers.delete(paneId);
      if (ptyIdRef.current) {
        void api.killPty(ptyIdRef.current).catch(() => {});
      }
      webglRef.current?.dispose();
      webglRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [paneId]);

  useEffect(() => {
    if (hidden) return;
    const el = containerRef.current;
    if (!el) return;

    const raf = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // ignore
      }
    });

    // Coalesce ResizeObserver bursts (drag-handle dragging fires per frame,
    // and OS window maximize/restore may step the container size over
    // ~200ms) into one fit() per animation frame and one final repaint
    // after the burst settles. The settle window has to outlast the
    // compositor's resize animation so we don't double-fit at intermediate
    // sizes and trigger duplicate SIGWINCH events downstream.
    //
    // Read fitRef.current inside the callback rather than capturing it at
    // effect entry — the FitAddon can be replaced if the outer mount effect
    // re-runs, and capturing keeps the old (possibly disposed) instance.
    let pendingRaf: number | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (pendingRaf != null) return;
      pendingRaf = requestAnimationFrame(() => {
        pendingRaf = null;
        try {
          fitRef.current?.fit();
        } catch {
          // ignore
        }
        // After resizing the canvas, the WebGL renderer leaves the newly-
        // exposed framebuffer area black until something forces a redraw
        // (focus/click). Repaint every frame of the drag so the terminal
        // stays visible instead of going black mid-resize.
        const term = termRef.current;
        if (!term) return;
        webglRef.current?.clearTextureAtlas();
        try {
          term.refresh(0, term.rows - 1);
        } catch {
          // ignore
        }
      });
      if (settleTimer != null) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        try {
          fitRef.current?.fit();
        } catch {
          // ignore
        }
        const term = termRef.current;
        if (!term) return;
        webglRef.current?.clearTextureAtlas();
        try {
          term.refresh(0, term.rows - 1);
        } catch {
          // ignore
        }
      }, 250);
    };

    const obs = new ResizeObserver(onResize);
    obs.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      if (pendingRaf != null) cancelAnimationFrame(pendingRaf);
      if (settleTimer != null) clearTimeout(settleTimer);
      obs.disconnect();
    };
  }, [hidden]);

  // Apply settings (font/scrollback/cursor blink) to xterm reactively.
  // Subscribe to atomic primitives so unrelated settings changes (e.g. theme)
  // don't re-run this effect.
  const fontSize = useStore((s) => s.settings.font_size);
  const fontFamily = useStore((s) => s.settings.font_family);
  const cursorBlink = useStore((s) => s.settings.cursor_blink);
  const scrollback = useStore((s) => s.settings.scrollback);
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = fontSize;
    term.options.fontFamily = fontFamily;
    term.options.cursorBlink = cursorBlink;
    term.options.scrollback = scrollback;
    webglRef.current?.clearTextureAtlas();
    try {
      fitRef.current?.fit();
    } catch {
      // ignore
    }
  }, [fontSize, fontFamily, cursorBlink, scrollback]);

  useEffect(() => {
    const applyTheme = () => {
      const term = termRef.current;
      if (!term) return;
      term.options.theme = themeFromCssVars();
      webglRef.current?.clearTextureAtlas();
      term.refresh(0, term.rows - 1);
    };
    const mo = new MutationObserver(() => {
      // Defer one frame so CSS variables resolved from the new `.dark` class
      // are picked up by getComputedStyle, then force xterm to repaint.
      requestAnimationFrame(applyTheme);
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => mo.disconnect();
  }, []);

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };
  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    const pid = ptyIdRef.current;
    if (!pid) return;
    const quoted = files
      .map((f) => {
        const path = (f as File & { path?: string }).path ?? f.name;
        // POSIX single-quote escape: 'foo'\''bar'
        return `'${path.replace(/'/g, "'\\''")}'`;
      })
      .join(" ");
    void api.writePty(pid, quoted);
  };

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 bg-background"
      style={{ display: hidden ? "none" : "block" }}
      onDragOver={onDragOver}
      onDrop={onDrop}
    />
  );
}
