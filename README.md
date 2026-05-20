<div align="center">

# ▦ tmuxclone

**One window. A tree of panes. Your whole dev loop — terminal, editor, browser, and AI — without leaving the room.**

[![CI](https://github.com/riftzen-bit/tmuxclone/actions/workflows/ci.yml/badge.svg)](https://github.com/riftzen-bit/tmuxclone/actions/workflows/ci.yml)
[![Build](https://github.com/riftzen-bit/tmuxclone/actions/workflows/build.yml/badge.svg)](https://github.com/riftzen-bit/tmuxclone/actions/workflows/build.yml)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)

<br />

<img src="docs/screenshots/workspace.png" alt="tmuxclone — a single window split into two code editors, a live terminal, and a project file tree" width="100%" />

<sub><i>One tab, a recursive tree of panes — two CodeMirror editors, a live PTY terminal, and the project file tree, all in one window.</i></sub>

</div>

---

> **Not GNU tmux.** This is a graphical, native desktop IDE that *borrows tmux's best idea* —
> splitting one surface into a recursive tree of panes — and lets each leaf be something
> different: a real shell, a code buffer, a live website, or a conversation with an LLM.

## Anatomy of a window

Every tab is a binary tree. Split anywhere, drop any pane type into any leaf:

```
┌─ tab: "feature/auth" ───────────────────────────────────────────┐
│                              │                                  │
│   src/login.tsx              │   ▸ http://localhost:1420         │
│   ───────────────            │   ┌────────────────────────┐     │
│   1  export function Log…    │   │  [ live app preview ]  │     │
│   2    const [user, set…     │   │                        │     │
│   3    return <Form …/>      │   └────────────────────────┘     │
│   📝 editor pane             │   🌐 browser pane                 │
│──────────────────────────────┼──────────────────────────────────│
│  $ cargo test --lib          │   ✦ AI Chat — claude              │
│  test result: ok. 40 passed  │   you ▸ why is login flaky?       │
│  $ ▏                         │   ai  ▸ the token refresh races…  │
│  ⌷ terminal pane             │   ✦ ai chat pane (streaming)      │
└──────────────────────────────┴──────────────────────────────────┘
```

Resize by dragging the gutters. The whole layout — every split ratio, every pane —
is serialized to SQLite and restored exactly when you reopen the app.

## What lives in a pane

| Pane | What it is | Powered by |
|------|------------|------------|
| ⌷ **Terminal** | A real PTY, not an emulation toy | `portable-pty` + xterm.js (WebGL renderer) |
| 📝 **Editor / Diff** | Syntax-aware buffers and side-by-side diffs | CodeMirror 6 |
| 🌐 **Browser** | A *native* child webview — real cookies, real devtools, not an `<iframe>` | Tauri 2 multi-webview ([docs](docs/browser.md)) |
| ✦ **AI Chat** | Streaming chat with MCP tool-calling | Claude · Ollama · any OpenAI-compatible API ([docs](docs/ai-chat.md)) |

Plus the things that hold it together: a file tree, project-scoped **git status**,
in-files search, a **command palette**, an **AI Role launcher** (spawn a CLI with a
role-scoped system prompt), 8 theme variants, and remappable keyboard shortcuts.

## Why it exists

The modern dev loop is *edit → run → look → ask*. Most people do that across four
apps and four window managers. tmuxclone collapses the loop into a single surface
where the terminal that ran the test, the editor with the bug, the browser showing
the failure, and the AI you're asking about it are all **one keyboard away** — and
all remembered between sessions.

## Quick start

```bash
pnpm install
pnpm tauri dev          # launch the app
```

```bash
pnpm build              # tsc + vite production build
pnpm test               # frontend unit tests (vitest)
pnpm e2e                # end-to-end tests (wdio + tauri-driver)
```

Rust backend (`src-tauri/`):

```bash
cargo test   --manifest-path src-tauri/Cargo.toml --lib
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets
```

### Build prerequisites

- **Node 22+** and **pnpm 11** · **Rust** stable · the [Tauri 2 system dependencies](https://tauri.app/start/prerequisites/) for your OS
- Linux also needs `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libsoup-3.0-dev`, `librsvg2-dev`, and `libdbus-1-dev`

## Under the hood

```
        React 19 + Zustand + Tailwind v4 + shadcn/ui
                          │  Tauri IPC (commands + events)
        ┌─────────────────┴──────────────────┐
        │            Rust core               │
        │  PTYs · git2 · fs watcher · AI      │
        │  HTTP (reqwest) · MCP client        │
        └─────────────────┬──────────────────┘
                          │
                  SQLite (sqlx) — layout tree, projects,
                  tabs, bookmarks, history, conversations
```

- **Frontend** — React 19, Zustand store, Tailwind v4, shadcn/ui components
- **Backend** — Rust, Tauri 2 (`unstable` feature for multi-webview), `sqlx`/SQLite, `reqwest` (rustls) for AI providers
- **Persistence** — everything is local; the pane tree is stored as `tabs.layout_json`
- **IPC** — Tauri commands and events bridge the two halves

## Continuous integration

Every push is verified green on a wide surface — see the badges above:

- **`ci.yml`** — frontend build + Vitest, Rust `fmt` / `clippy -D warnings` / tests,
  and a cross-distro matrix building the Rust core inside **Debian, Fedora, and Arch** containers
- **`build.yml`** — full Tauri release bundles for **Linux (`.deb`/`.rpm`)**, **macOS (`.dmg`)**, and **Windows (`.msi`/`.exe`)**

## Documentation

- [docs/browser.md](docs/browser.md) — the embedded browser pane
- [docs/ai-chat.md](docs/ai-chat.md) — AI chat, providers, and MCP tool calling

---

<div align="center">
<sub>Built with Tauri 2 · React 19 · Rust — split a pane, fill it with anything.</sub>
</div>
