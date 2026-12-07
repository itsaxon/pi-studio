# Building Pi Studio on Windows

Pi Studio ships as two Windows x64 artifacts built by [electron-builder](https://www.electron.build/):

| Artifact | File | Notes |
|---|---|---|
| NSIS installer | `release/Pi-Studio-Setup-<version>.exe` | Per-user install, choose the folder, uninstall entry |
| Portable | `release/Pi-Studio-Portable-<version>.exe` | Single self-extracting `.exe`, no install |

Both are unsigned. Windows SmartScreen will show “Windows protected your PC” until the project
has a code-signing certificate; use **More info → Run anyway** to test a local build.

## Prerequisites

- Windows 10 or 11, x64.
- **Node.js 20 or newer** (CI uses Node 20). `node --version` and `npm --version` should work.
- A local `pi` CLI for actually running the app: `npm i -g @earendil-works/pi`, then make sure
  `pi --version` works in a fresh terminal. Building does not need `pi`.
- ~2 GB free disk space and an internet connection for the first build (Electron, NSIS and the
  code-signing tools are downloaded into `%LOCALAPPDATA%\electron-builder\Cache`).

## Install dependencies

From the repository root:

```powershell
npm ci
```

`npm install` works too; `npm ci` is what CI uses and keeps `package-lock.json` authoritative.

### Electron postinstall caveat

npm can skip lifecycle scripts (`ignore-scripts`, a corporate policy, or the newer
install-scripts approval flow), which leaves `node_modules/electron/dist/` empty. The app then
fails to start with `Electron failed to install correctly` or `Cannot find module ...`.

Check for the binary:

```powershell
Test-Path node_modules/electron/dist/electron.exe
Get-Content node_modules/electron/path.txt   # should print: electron.exe
```

Fix it, in order of preference:

1. **Re-run Electron's installer** (downloads the correct binary):

   ```powershell
   node node_modules/electron/install.js
   ```

2. **Approve the install script** with npm's install-scripts command (npm 11+; Node 20 ships
   npm 10, where lifecycle scripts run by default unless `ignore-scripts` is set), then reinstall:

   ```powershell
   npm install-scripts approve electron
   npm install-scripts approve esbuild
   npm ci
   ```

   On npm 10, confirm `npm config get ignore-scripts` prints `false` and re-run `npm install`
   if it does not.

   `package.json` already lists `electron@33.4.11` and `esbuild@0.25.12` under `allowScripts`
   for npm versions that honour it.

3. **Manual fallback.** Extract the cached zip into `node_modules/electron/dist` and write
   `path.txt`:

   ```powershell
   New-Item -ItemType Directory node_modules/electron/dist -Force | Out-Null
   $zip = Get-ChildItem "$env:LOCALAPPDATA\electron\Cache" -Recurse -Filter "electron-v33.4.11-win32-x64.zip" |
     Select-Object -First 1
   Expand-Archive -LiteralPath $zip.FullName -DestinationPath node_modules/electron/dist -Force
   Set-Content node_modules/electron/path.txt "electron.exe" -NoNewline
   ```

   The cache path contains a hashed folder, which is why the command searches recursively. Use
   the Electron version printed by `node -p "require('electron/package.json').version"` if it is
   not `33.4.11`.

esbuild has the same failure mode. Its install script is idempotent:

```powershell
node node_modules/esbuild/install.js
node -e "require('esbuild').transformSync('const ok = 1'); console.log('esbuild ok')"
```

## Build the installers

```powershell
npm run dist
```

This runs, in order:

1. `npm run build` → Vite bundles the renderer into `dist/renderer/`, `tsc` compiles the main
   process, preload and shared types into `dist/main/`, `dist/preload/`, `dist/shared/`.
2. `electron-builder --win` → packages NSIS and portable targets for x64 using the `build`
   block in `package.json`, with `build/icon.ico` as the app icon.

Output lands in `release/`:

```text
release/
  Pi-Studio-Setup-0.1.0.exe        NSIS installer
  Pi-Studio-Portable-0.1.0.exe     portable exe
  latest.yml                       update metadata
  *.blockmap                       differential-update blocks
  win-unpacked/                    unpacked app used by the packagers
```

`release/` is git-ignored. Version numbers come from `package.json`; bump it before tagging.

To get only the unpacked app (fast iteration, no installer):

```powershell
npm run pack
# launch release/win-unpacked/Pi Studio.exe
```

## Sanity-check the build

The repository ships a dependency-free checker:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/verify-build.ps1
```

It asserts every `release/*.exe` is larger than 40 MB, picks the newest portable build, starts it
with `--remote-debugging-port=9445`, waits for `http://127.0.0.1:9445/json/list`, prints the
target URL, and kills the app (including child processes and whatever owns the port). Options:

```powershell
# different port / longer wait; the size floor defaults to 40 MB
powershell -ExecutionPolicy Bypass -File scripts/verify-build.ps1 -Port 9555 -TimeoutSeconds 90

# check an unpacked build instead of the portable stub
powershell -ExecutionPolicy Bypass -File scripts/verify-build.ps1 `
  -PortablePath "release/win-unpacked/Pi Studio.exe"
```

Useful by hand:

1. Double-click `release/Pi-Studio-Setup-0.1.0.exe`, finish the installer, launch Pi Studio.
   Confirm the app window renders and a session starts.
2. Double-click `release/Pi-Studio-Portable-0.1.0.exe` on a machine without the repo. It should
   start from `%TEMP%` and not require an install.
3. In a terminal, run `pi --version` first. The app inherits the `PATH` of the process that
   launched it; Explorer-launched builds use the system/user `PATH`, so install `pi` globally.
4. If the window is blank, start the app with `--remote-debugging-port=9445` and open
   `http://127.0.0.1:9445/json/list` to confirm the renderer URL is `file://.../dist/renderer/index.html`.

## CI

### Landing page

`.github/workflows/pages.yml` publishes `site/` to GitHub Pages on every push to `main` (and on
manual dispatch). The URL is **https://itsaxon.github.io/pi-studio/**.

One-time repository setting: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
The workflow passes `enablement: true` to `actions/configure-pages`, which can enable Pages on a
repository where it has never been turned on; if that is blocked by an organization policy, set
the source manually.

### Release

`.github/workflows/release.yml` runs on any `v*` tag:

```powershell
git tag v0.1.0
git push origin v0.1.0
```

It uses `windows-latest`, Node 20, `npm ci`, forces Electron's and esbuild's install scripts,
runs `npm run dist`, verifies that both installers exist and exceed 40 MB, then attaches
`release/*.exe` and `release/latest*.yml` to the GitHub Release for the tag.

Things the workflow assumes:

- The tag version matches `package.json` (`v0.1.0` → `0.1.0`); artifact names come from
  `package.json`, not the tag.
- `GITHUB_TOKEN` may create releases. In **Settings → Actions → General → Workflow permissions**,
  choose **Read and write permissions** if the repository or organization default is read-only.
- The runner can download electron-builder's cached tools (NSIS, winCodeSign). These downloads
  occasionally time out; re-run the job.
- Builds are unsigned (`CSC_IDENTITY_AUTO_DISCOVERY: false`), so no signing secrets are needed
  and the artifacts trigger SmartScreen until a certificate is configured.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Electron failed to install correctly` | See the postinstall caveat above; confirm `dist/electron.exe` and `path.txt` |
| `Cannot find module 'electron'` after a fresh clone | `npm ci`, then `node node_modules/electron/install.js` |
| `esbuild` platform binary missing | `node node_modules/esbuild/install.js` |
| `EPERM` / `EBUSY` while packaging | Close Pi Studio and Electron, then retry; antivirus may briefly lock `release/` |
| electron-builder download timeout | Re-run; mirrors can be set with `ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR` |
| `verify-build.ps1` times out | Run the portable exe manually; check SmartScreen, `pi` on `PATH`, and that port 9445 is free |
| Build succeeds but UI is blank | Launch `release/win-unpacked/Pi Studio.exe --remote-debugging-port=9445` and inspect the target URL |

Do not run `npm run dist` while the app is open — the portable target extracts to `%TEMP%` and
Windows will lock the old files.