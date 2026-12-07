# Pi Studio — architecture

A Windows desktop app that wraps the **local `pi` CLI** in a Codex-style minimal UI.
Electron + React + TypeScript + Vite. No cloud, no account: it drives the `pi` binary
already installed on the user's machine.

```
┌──────────────────────── Electron main (Node) ────────────────────────┐
│  SessionManager                                                       │
│    └─ one child process per session:  pi --mode rpc [--model m]       │
│         stdin  ← JSONL commands                                       │
│         stdout → JSONL responses + session events   ──┐               │
│  IPC handlers (ipcMain.handle)                        │               │
└───────────────────────────────────────────────────────┼───────────────┘
                    │ contextBridge (preload)            │ webContents.send
                    ▼                                    ▼
┌──────────────────────── Renderer (React) ────────────────────────────┐
│  sidebar: sessions │ transcript: messages + tool cards │ composer     │
└──────────────────────────────────────────────────────────────────────┘
```

## Why `pi --mode rpc` and not `pi -p`

`pi --mode rpc` is a long-lived subprocess protocol (see pi's `docs/rpc.md`):
- **JSONL framing**, one JSON object per line, LF terminated.
- Commands go to stdin; each gets a `{"type":"response","command":…,"success":…}` back,
  correlated by an optional `id`.
- Session events stream on stdout: message deltas, tool execution, queue, compaction, retry.
- `agent_settled` is the only reliable "this turn is truly finished" signal
  (`agent_end` can be followed by retries, compaction or follow-ups).

`pi -p` is one-shot and cannot stream, so it is unfit for a chat UI.

### Commands the app uses

| Command | Purpose |
|---|---|
| `prompt` | send a user message (`data.disposition` = `started` / `queued` / `handled`) |
| `steer` | inject guidance into the running turn |
| `follow_up` | queue a message after the turn |
| `abort` | stop the current turn |
| `new_session` | reset the conversation |
| `get_state` | model, thinking level, cwd, queue, session id |
| `get_messages` | full transcript snapshot (used to rehydrate the UI) |
| `get_available_models` / `set_model` / `cycle_model` | model picker |
| `get_available_thinking_levels` / `set_thinking_level` | reasoning effort |
| `compact` | compact the context manually |

Read pi's own docs at
`C:\Users\dev\.pi\agent\install\releases\1.7.0\node_modules\@earendil-works\pi-coding-agent\docs`
(`rpc.md`, `rpc-commands.md`, `json.md`, `rpc-extension-ui.md`).

## File ownership (this is enforced — do not write outside your scope)

| Path | Owner |
|---|---|
| `src/shared/types.ts` | **integrator only** |
| `src/main/**`, `src/preload/**` | backend worker (codex) |
| `src/renderer/**` | UI worker (claude) |
| `build/**`, `.github/**`, `site/**`, `scripts/**`, `docs/**` | release worker (pi) |
| `package.json`, `vite.config.ts`, `tsconfig*.json` | **integrator only** |

If you need a new dependency or a change to `src/shared/types.ts`, stop and message the
integrator (`orca orchestration send`) with the exact addition. Do not edit those files.

## Runtime facts already verified

- `npm install` is done; `electron@33.4.11` binary is present.
- `npm run build:renderer` → `dist/renderer/index.html` (Vite, `base: './'`).
- `npm run build:main` → `dist/main/index.js`, `dist/preload/index.js`, `dist/shared/types.js`.
- `electron .` launches and loads `dist/renderer/index.html` — the skeleton renders.
- Dev mode: `PI_STUDIO_DEV=1` makes main load `http://localhost:5273` (vite dev server).

## Design language: Codex-like

- Dark, near-black background (`#0b0b0c`), one accent colour, no gradients or shadows-heavy chrome.
- Dense but calm: 13px UI text, 14px transcript, monospaced only for code and tool output.
- The composer is the anchor of the screen: multi-line, grows to a max height, `Enter` sends,
  `Shift+Enter` newline, `Esc` aborts a running turn.
- Tool calls render as collapsible rows: name, one-line summary, expandable output,
  status dot (running / ok / error).
- Everything must be reachable by keyboard; hover states must not be the only affordance.
- Windows-first: no macOS-only chrome assumptions; the window uses its own titlebar space.

## Non-goals for v0.1

- No accounts, no telemetry, no auto-update, no Linux/macOS packaging (config may allow it,
  but the shipped artifact is Windows x64).