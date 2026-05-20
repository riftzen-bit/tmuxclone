# E2E tests (tauri-driver + WebdriverIO)

## Pre-requisites

- **X11 session** (Wayland is not supported by the underlying WebKitGTK
  driver). On Fedora/GNOME: log into "GNOME on Xorg" before running.
- **WebKitWebDriver** on PATH. On Fedora: usually shipped with
  `webkit2gtk4.1` (`/usr/bin/WebKitWebDriver`).
- **tauri-driver** on PATH:

  ```bash
  cargo install tauri-driver --locked
  ```

- A **debug build** of the app:

  ```bash
  pnpm tauri build --debug
  ```

## Run

```bash
pnpm e2e
```

To override the binary location:

```bash
TMUX_E2E_BINARY=/path/to/tmux pnpm e2e
```

## What the spec covers

The automated smoke spec at `specs/smoke.spec.ts` verifies:

- App launches and renders its root within 10s.
- **F4** — Ctrl/Cmd+E opens the Recent Files palette.
- Ctrl/Cmd+P opens the Command Palette.

## Manual checklist (features that need a loaded project)

The automated harness cannot easily create a project, open a file, or
modify a git repo without mocking the system dialog. For these features,
follow this manual checklist after the smoke spec passes:

1. **F1 — Editor find & replace**
   - Open any project, click a `.ts`/`.rs` file in the file tree.
   - Press Cmd/Ctrl+F → search panel appears at the top of the editor.
   - Press Cmd/Ctrl+H → replace input appears.
   - Esc closes the panel.

2. **F2 — Editor status bar**
   - With a file open, the bottom strip shows relative path,
     "Ln N, Col M", language label, and byte size.
   - Move the caret — Ln/Col updates.
   - Type a character — dirty dot appears in the top header.

3. **F3 — Git diff viewer**
   - In a git project, modify a tracked file.
   - Open the Git panel in the right sidebar.
   - Click the changed file → side-by-side diff (HEAD vs working) opens
     in the active pane.
   - Shift+Click → opens the raw file instead.
   - Click a binary file → "Binary file — diff not shown" placeholder.

4. **F5 — Terminal scrollback search**
   - Focus a terminal pane (click on it).
   - Press Cmd/Ctrl+F → search overlay appears in the top-right of the
     pane.
   - Type a string that exists in the scrollback → matches highlight.
   - Enter = next, Shift+Enter = previous, Esc = close.
   - Switch focus to an editor pane — Cmd/Ctrl+F should now open the
     CodeMirror search panel (F1), not the terminal overlay.

## Security probes (run from devtools console while `pnpm tauri dev`)

```js
// Must reject with NotFound:
await window.__TAURI_INTERNALS__.invoke('read_text_file',
  { path: '/etc/passwd' });
await window.__TAURI_INTERNALS__.invoke('git_file_diff',
  { projectPath: '/', filePath: '/etc/passwd' });
```
