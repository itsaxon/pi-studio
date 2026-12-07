import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron';
import path from 'node:path';
import type { CreateSessionInput, PiApi } from '../shared/types';
import { CH } from '../shared/types';
import { getPiVersion, resolvePiBinary } from './pi-rpc';
import { SessionManager } from './session-manager';

const isDev = process.env.PI_STUDIO_DEV === '1';

type RuntimeInfo = Awaited<ReturnType<PiApi['info']>>;

const sessionManager = new SessionManager((event) => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
    try {
      win.webContents.send(CH.event, event);
    } catch {
      // A window can close between the checks above and this send.
    }
  }
});

let runtimeInfoPromise: Promise<RuntimeInfo> | undefined;
let ipcRegistered = false;
let quitting = false;

function rendererUrl(): string {
  return isDev ? 'http://localhost:5273' : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value;
}

function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  return value;
}

function parseCreateInput(value: unknown): CreateSessionInput {
  if (!isRecord(value)) throw new Error('createSession input must be an object');
  return {
    cwd: requiredString(value.cwd, 'cwd'),
    name: optionalString(value.name, 'name'),
    model: optionalString(value.model, 'model'),
    thinking: optionalString(value.thinking, 'thinking'),
  };
}

function runtimeInfo(): Promise<RuntimeInfo> {
  runtimeInfoPromise ??= (async () => {
    try {
      const piPath = resolvePiBinary();
      const piVersion = await getPiVersion(piPath);
      return {
        version: app.getVersion(),
        platform: process.platform,
        piPath,
        ...(piVersion ? { piVersion } : {}),
      };
    } catch (error) {
      console.warn('Could not inspect the pi runtime:', error);
      return {
        version: app.getVersion(),
        platform: process.platform,
      };
    }
  })();
  return runtimeInfoPromise;
}

function registerIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle(CH.info, async () => runtimeInfo());

  ipcMain.handle(CH.pickFolder, async (event) => {
    const options: OpenDialogOptions = { properties: ['openDirectory'] };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  });

  ipcMain.handle(CH.createSession, async (_event, input: unknown) => {
    return sessionManager.create(parseCreateInput(input));
  });
  ipcMain.handle(CH.listSessions, async () => sessionManager.listSessions());
  ipcMain.handle(CH.closeSession, async (_event, id: unknown) => {
    await sessionManager.closeSession(requiredString(id, 'session id'));
  });
  ipcMain.handle(CH.prompt, async (_event, id: unknown, text: unknown) => {
    await sessionManager.prompt(requiredString(id, 'session id'), requiredString(text, 'prompt'));
  });
  ipcMain.handle(CH.steer, async (_event, id: unknown, text: unknown) => {
    await sessionManager.steer(requiredString(id, 'session id'), requiredString(text, 'steering message'));
  });
  ipcMain.handle(CH.followUp, async (_event, id: unknown, text: unknown) => {
    await sessionManager.followUp(requiredString(id, 'session id'), requiredString(text, 'follow-up message'));
  });
  ipcMain.handle(CH.abort, async (_event, id: unknown) => {
    await sessionManager.abort(requiredString(id, 'session id'));
  });
  ipcMain.handle(CH.transcript, async (_event, id: unknown) => {
    return sessionManager.getTranscript(requiredString(id, 'session id'));
  });
  ipcMain.handle(CH.listModels, async (_event, id: unknown) => {
    return sessionManager.listModels(requiredString(id, 'session id'));
  });
  ipcMain.handle(CH.setModel, async (_event, id: unknown, model: unknown) => {
    await sessionManager.setModel(requiredString(id, 'session id'), requiredString(model, 'model'));
  });
  ipcMain.handle(CH.setThinking, async (_event, id: unknown, level: unknown) => {
    await sessionManager.setThinking(requiredString(id, 'session id'), requiredString(level, 'thinking level'));
  });
  ipcMain.handle(CH.compact, async (_event, id: unknown) => {
    await sessionManager.compact(requiredString(id, 'session id'));
  });
}

function appIconPath(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'icon.png'),
    path.join(__dirname, '../../build/icon.png'),
  ];
  for (const c of candidates) {
    try {
      if (c && require('node:fs').existsSync(c)) return c;
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

async function createWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    icon: appIconPath(),
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#0b0b0c',
    titleBarStyle: 'hiddenInset',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    await win.loadURL(rendererUrl());
  } else {
    await win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
  return win;
}

app
  .whenReady()
  .then(async () => {
    registerIpc();
    await createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow().catch((error) => console.error('Could not recreate window:', error));
      }
    });
  })
  .catch((error) => {
    console.error('Could not start Pi Studio:', error);
    app.quit();
  });

app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  void sessionManager.closeAll().finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
