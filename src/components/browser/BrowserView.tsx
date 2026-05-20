import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Bookmark as BookmarkIcon,
  ExternalLink,
} from "lucide-react";

import { browserApi } from "@/lib/browser";
import { useStore } from "@/store";

interface BrowserViewProps {
  // Passed by PaneTree for every leaf kind; the iframe browser does not need
  // a per-pane native handle, so it is intentionally unused here.
  paneId: string;
  initialUrl: string;
}

const CHROME_HEIGHT_PX = 36;

// Turn user input into a navigable URL: keep anything with an explicit
// scheme (https://, http://, about:), otherwise treat it as a bare host and
// default to https://. Mirrors the Rust `parse_url` behaviour.
function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

// Major sites that send X-Frame-Options / frame-ancestors and therefore
// render blank inside an iframe. For these we skip the iframe and show a
// "open in window" prompt instead of a confusing white screen. Any site not
// listed still gets the iframe (most sites allow framing).
const FRAME_BLOCKED_DOMAINS = [
  "google.com",
  "youtube.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "linkedin.com",
  "github.com",
];

function isFrameBlocked(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return FRAME_BLOCKED_DOMAINS.some(
      (d) => host === d || host.endsWith(`.${d}`),
    );
  } catch {
    return false;
  }
}

/**
 * In-app browser pane backed by an `<iframe>`.
 *
 * An iframe renders inside the main webview (a plain DOM element), so it is
 * always positioned and sized correctly with the pane — unlike Tauri's
 * embedded child webviews, whose positioning is broken on Linux/Wayland.
 *
 * Trade-off: sites that send `X-Frame-Options` / `frame-ancestors` (e.g.
 * google.com, youtube.com) refuse to load in an iframe. The "open in window"
 * button hands those off to a real top-level window via `browser_open_window`.
 */
export function BrowserView({ initialUrl }: BrowserViewProps) {
  const activeProjectId = useStore((s) => s.activeProjectId);

  // Our own history stack — an iframe's `history` is cross-origin and not
  // readable, so back/forward track the URLs entered in this address bar.
  const [entries, setEntries] = useState<string[]>([initialUrl]);
  const [index, setIndex] = useState(0);
  const [draftUrl, setDraftUrl] = useState(initialUrl);
  // Bumping this remounts the iframe, which is how "reload" works without
  // touching the (cross-origin) contentWindow.
  const [reloadKey, setReloadKey] = useState(0);

  const current = entries[index] ?? "about:blank";
  const canBack = index > 0;
  const canForward = index < entries.length - 1;

  // Keep the address bar in sync with the active entry after back/forward.
  useEffect(() => {
    setDraftUrl(current);
  }, [current]);

  // Record every visit for the history feature.
  useEffect(() => {
    if (!activeProjectId) return;
    if (!current || current === "about:blank") return;
    void browserApi.recordVisit(activeProjectId, current).catch(() => {});
  }, [current, activeProjectId]);

  const navigate = useCallback(
    (raw: string) => {
      const url = normalizeUrl(raw);
      if (!url) return;
      setEntries((prev) => [...prev.slice(0, index + 1), url]);
      setIndex(index + 1);
    },
    [index],
  );

  const submitUrl = (e: FormEvent) => {
    e.preventDefault();
    navigate(draftUrl);
  };

  const addBookmark = () => {
    if (!activeProjectId) return;
    void browserApi
      .createBookmark({ project_id: activeProjectId, title: current, url: current })
      .catch((err) => console.error("bookmark failed", err));
  };

  return (
    <div className="flex h-full w-full flex-col bg-background">
      <BrowserChrome
        draftUrl={draftUrl}
        canBack={canBack}
        canForward={canForward}
        onDraftChange={setDraftUrl}
        onSubmit={submitUrl}
        onBack={() => canBack && setIndex(index - 1)}
        onForward={() => canForward && setIndex(index + 1)}
        onReload={() => setReloadKey((k) => k + 1)}
        onBookmark={addBookmark}
        onPopOut={() => void browserApi.openWindow(current).catch(() => {})}
      />
      {isFrameBlocked(current) ? (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-3 bg-background p-6 text-center">
          <p className="max-w-sm text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{current}</span>
            <br />
            This site blocks being embedded in an iframe
            (X-Frame-Options). Open it in a separate window to view it.
          </p>
          <button
            type="button"
            onClick={() => void browserApi.openWindow(current).catch(() => {})}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            <ExternalLink className="h-4 w-4" />
            Open in a window
          </button>
        </div>
      ) : (
        <iframe
          key={reloadKey}
          src={current}
          title="In-app browser"
          className="min-h-0 w-full flex-1 border-0 bg-white"
          allow="clipboard-read; clipboard-write; fullscreen"
        />
      )}
    </div>
  );
}

interface BrowserChromeProps {
  draftUrl: string;
  canBack: boolean;
  canForward: boolean;
  onDraftChange: (next: string) => void;
  onSubmit: (e: FormEvent) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onBookmark: () => void;
  onPopOut: () => void;
}

function BrowserChrome({
  draftUrl,
  canBack,
  canForward,
  onDraftChange,
  onSubmit,
  onBack,
  onForward,
  onReload,
  onBookmark,
  onPopOut,
}: BrowserChromeProps) {
  return (
    <form
      onSubmit={onSubmit}
      className="flex shrink-0 items-center gap-1 border-b border-border bg-background px-2"
      style={{ height: CHROME_HEIGHT_PX }}
    >
      <button
        type="button"
        onClick={onBack}
        disabled={!canBack}
        className="rounded p-1 hover:bg-muted disabled:opacity-30"
        title="Back"
        aria-label="Back"
      >
        <ArrowLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={onForward}
        disabled={!canForward}
        className="rounded p-1 hover:bg-muted disabled:opacity-30"
        title="Forward"
        aria-label="Forward"
      >
        <ArrowRight className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={onReload}
        className="rounded p-1 hover:bg-muted"
        title="Reload"
        aria-label="Reload"
      >
        <RotateCw className="h-4 w-4" />
      </button>
      <input
        type="text"
        value={draftUrl}
        onChange={(e) => onDraftChange(e.target.value)}
        spellCheck={false}
        className="h-7 flex-1 rounded border border-border bg-background px-2 text-xs outline-none focus:border-primary"
        placeholder="Enter URL or domain…"
      />
      <button
        type="button"
        onClick={onBookmark}
        className="rounded p-1 hover:bg-muted"
        title="Bookmark"
        aria-label="Bookmark"
      >
        <BookmarkIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={onPopOut}
        className="rounded p-1 hover:bg-muted"
        title="Open in a separate window (for sites that block embedding, e.g. Google)"
        aria-label="Open in separate window"
      >
        <ExternalLink className="h-4 w-4" />
      </button>
    </form>
  );
}
