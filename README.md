# Pi Studio

A desktop app for the **[pi](https://pi.dev)** coding agent — a Codex-style, minimal UI on top of
the `pi` CLI that is already installed on your machine. No account, no cloud, no telemetry: the app
spawns your local `pi` and talks to it over its RPC protocol.

![Pi Studio](site/screenshots/app.png)

## What it does

- **Local by default.** It drives `pi --mode rpc` as a child process; your prompts and files never
  leave the machine except where `pi` itself sends them.
- **Sessions in folders.** Every session is bound to a working directory, exactly like running
  `pi` in that folder.
- **A transcript you can read.** Messages, tool calls and their output, compaction and retry
  notices — streamed live, not dumped as terminal scrollback.
- **Model and thinking pickers.** Whatever `pi` reports as available, without editing config files.
- **Keyboard-first.** `Ctrl+N` new session, `Ctrl+B` toggle the sidebar, `Ctrl+K` focus the
  composer, `Esc` to abort a running turn.

## Requirements

- Windows 10/11 x64
- `pi` installed and on `PATH` (`npm i -g @earendil-works/pi`), or set `PI_BIN` to the binary

## Install

Download the latest build from [Releases](https://github.com/itsaxon/pi-studio/releases/latest):

- `Pi-Studio-Setup-<version>.exe` — installer
- `Pi-Studio-Portable-<version>.exe` — no install

## Build from source

```bash
npm install
npm run dev        # Vite + Electron with hot reload
npm run dist       # Windows installer + portable build into release/
```

See [docs/BUILD.md](docs/BUILD.md) for the Windows specifics (Electron's postinstall is blocked by
newer npm versions — the doc has the fix).

## Architecture

Electron main owns one `pi --mode rpc` child per session; the renderer is React over a
`contextBridge` API. Details, including the exact RPC commands and the file-ownership map:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

MIT