# Embedded Browser Pane

The browser pane turns tmuxclone into a true "code + terminal + browser" IDE.
It is a real native webview, not an iframe — so it can load any site, run
DevTools, and behaves like a normal browser tab.

## Opening a browser

- **Command palette** (`Ctrl+P`) → **New browser tab** or
  **Open URL in browser pane…**
- The pane opens as the 4th leaf kind in the layout tree (alongside
  terminal, editor, diff).

## How it works

The browser is implemented with the Tauri 2 multi-webview API
(`WebviewBuilder` + `Window::add_child`), which requires the `unstable`
Cargo feature. A native child webview is spawned and positioned over the
React layout where the pane's placeholder `<div>` sits.

- `BrowserView` (`src/components/browser/BrowserView.tsx`) measures its
  container with a `ResizeObserver` and keeps the native webview's bounds
  in sync via `requestAnimationFrame`-throttled IPC calls.
- All spawn/navigate/control logic lives in Rust commands
  (`src-tauri/src/browser.rs`) — the renderer never touches the `unstable`
  webview JS API directly, which keeps the attack surface small.

### Z-order workaround

A Tauri child webview always renders **above** the parent (React) webview.
That means any React modal or dropdown would be hidden behind the browser.
To handle this, the store exposes a `modalOpen` flag: while a modal is open
(e.g. the command palette), `BrowserView` shrinks the native webview
off-screen and restores it when the modal closes.

## Bookmarks & history

Bookmarks and visit history are stored per project in SQLite
(`browser_bookmarks`, `browser_history` — see migration `0005_browser.sql`).
Navigation events are recorded automatically as you browse.

## Limitations (v1)

- Back/forward history stack is not persisted — only the current URL is
  saved into the tab's `layout_json`.
- Find-in-page uses an injected `window.find()` script (no native API).
