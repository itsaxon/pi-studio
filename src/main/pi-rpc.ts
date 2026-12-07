import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PiEvent } from '../shared/types';

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const STDERR_LIMIT = 32_768;
const WINDOWS_CMD_EXTENSIONS = new Set(['.bat', '.cmd']);

export type RpcCommand = Record<string, unknown> & { type: string };

export type PiRpcOptions = {
  cwd: string;
  model?: string;
  thinking?: string;
  binaryPath?: string;
  env?: NodeJS.ProcessEnv;
  onEvent?: (event: PiEvent) => void;
  onDiagnostic?: (message: string) => void;
  onExit?: (error: Error) => void;
};

type PendingRequest = {
  command: string;
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function isWindowsCommandScript(filePath: string): boolean {
  return process.platform === 'win32' && WINDOWS_CMD_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function executableExtensions(): string[] {
  if (process.platform !== 'win32') return [''];
  const configured = process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD';
  const extensions = configured
    .split(';')
    .map((extension) => extension.trim().toLowerCase())
    .filter(Boolean);
  return extensions.length > 0 ? extensions : ['.com', '.exe', '.bat', '.cmd'];
}

function isExecutableFile(filePath: string): boolean {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(command: string): string | undefined {
  const pathValue = process.env.PATH ?? process.env.Path ?? '';
  const directories = pathValue.split(path.delimiter).filter(Boolean);
  const hasExtension = path.extname(command).length > 0;
  const names = hasExtension
    ? [command]
    : process.platform === 'win32'
      ? executableExtensions().map((extension) => `${command}${extension}`)
      : [command];

  for (const directory of directories) {
    const normalizedDirectory = directory.trim().replace(/^"(.*)"$/, '$1');
    for (const name of names) {
      const candidate = path.resolve(normalizedDirectory, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return undefined;
}

function resolveExplicitBinary(command: string): string {
  const looksLikePath =
    path.isAbsolute(command) ||
    command.includes('/') ||
    command.includes('\\') ||
    path.extname(command).length > 0;

  if (looksLikePath) {
    const candidate = path.resolve(command);
    if (!isExecutableFile(candidate)) {
      throw new Error(`PI_BIN does not point to an executable file: ${candidate}`);
    }
    return candidate;
  }

  const found = findOnPath(command);
  if (!found) throw new Error(`PI_BIN command was not found on PATH: ${command}`);
  return found;
}

function quoteForCommandScript(value: string): string {
  if (/[\r\n"]/.test(value)) {
    throw new Error(`Cannot safely launch a Windows .cmd with this argument: ${JSON.stringify(value)}`);
  }
  if (value.includes('%')) {
    throw new Error('Cannot safely launch a Windows .cmd with a percent sign in its path or arguments');
  }
  return `"${value}"`;
}

/**
 * Resolve pi in the documented order: PI_BIN, PATH, then the standard Windows
 * user install location.
 */
export function resolvePiBinary(): string {
  const configured = nonEmptyString(process.env.PI_BIN);
  if (configured) return resolveExplicitBinary(configured);

  const fromPath = findOnPath('pi');
  if (fromPath) return fromPath;

  const home = process.env.USERPROFILE || os.homedir();
  const fallback = path.join(home, '.pi', 'agent', 'bin', 'pi.cmd');
  if (isExecutableFile(fallback)) return fallback;

  throw new Error('Could not find the pi CLI. Set PI_BIN or install pi on PATH.');
}

function spawnPiProcess(
  binaryPath: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): ChildProcess {
  const common: Parameters<typeof spawn>[2] = {
    cwd: options.cwd,
    env: options.env,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  };

  if (isWindowsCommandScript(binaryPath)) {
    const commandShell = process.env.ComSpec || `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\cmd.exe`;
    const command = [binaryPath, ...args].map(quoteForCommandScript).join(' ');
    // cmd.exe needs one additional outer quote pair when the command itself
    // starts with a quoted executable path.
    return spawn(commandShell, ['/d', '/s', '/v:off', '/c', `"${command}"`], {
      ...common,
      windowsVerbatimArguments: true,
    });
  }

  return spawn(binaryPath, args, common);
}

function runPiCommand(
  binaryPath: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawnPiProcess(binaryPath, args, { cwd, env: process.env });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ stdout, stderr });
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`Timed out after ${timeoutMs}ms running: ${path.basename(binaryPath)} ${args.join(' ')}`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 1_000_000) {
        stdout = stdout.slice(-1_000_000);
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 1_000_000) {
        stderr = stderr.slice(-1_000_000);
      }
    });
    child.once('error', (error) => finish(error));
    child.once('close', (code, signal) => {
      if (code === 0) {
        finish();
        return;
      }
      const detail = stderr.trim();
      finish(
        new Error(
          `pi command failed (code=${String(code)}, signal=${String(signal)})${detail ? `: ${detail}` : ''}`,
        ),
      );
    });
  });
}

const versionCache = new Map<string, Promise<string | undefined>>();

export function getPiVersion(binaryPath = resolvePiBinary()): Promise<string | undefined> {
  const cached = versionCache.get(binaryPath);
  if (cached) return cached;

  const request = runPiCommand(binaryPath, ['--version'], process.cwd(), 10_000)
    .then(({ stdout, stderr }) => {
      const combined = `${stdout}\n${stderr}`;
      return combined
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
    })
    .catch(() => undefined);

  versionCache.set(binaryPath, request);
  return request;
}

export class PiRpc {
  private readonly options: PiRpcOptions;
  private readonly requestedBinaryPath?: string;
  private child: ChildProcess | undefined;
  private stderr = '';
  private stdoutBytes: Buffer = Buffer.alloc(0);
  private readonly pending = new Map<string, PendingRequest>();
  private readonly eventListeners = new Set<(event: PiEvent) => void>();
  private requestCounter = 0;
  private startPromise: Promise<void> | undefined;
  private closePromise: Promise<void> | undefined;
  private exitError: Error | undefined;
  private expectedExit = false;
  private started = false;

  constructor(options: PiRpcOptions) {
    this.options = options;
    this.requestedBinaryPath = options.binaryPath;
  }

  async start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.startInternal();
    return this.startPromise;
  }

  private async startInternal(): Promise<void> {
    if (this.started) throw new Error('pi RPC process has already been started');

    const binaryPath = this.requestedBinaryPath ?? resolvePiBinary();
    const args = ['--mode', 'rpc', '--no-session'];
    if (this.options.model) args.push('--model', this.options.model);
    if (this.options.thinking) args.push('--thinking', this.options.thinking);

    const child = spawnPiProcess(binaryPath, args, {
      cwd: this.options.cwd,
      env: this.options.env ?? process.env,
    });
    this.child = child;
    this.started = true;

    child.stdout?.on('data', (chunk: Buffer) => this.consumeStdout(chunk));
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.stderr = `${this.stderr}${text}`.slice(-STDERR_LIMIT);
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) this.options.onDiagnostic?.(line.trim());
      }
    });
    child.stdin?.on('error', (error) => {
      if (this.expectedExit) return;
      this.fail(new Error(`pi RPC stdin failed: ${error.message}${this.stderrDetail()}`));
    });
    child.stdout?.on('error', (error) => {
      if (this.expectedExit) return;
      this.fail(new Error(`pi RPC stdout failed: ${error.message}${this.stderrDetail()}`));
    });
    child.once('error', (error) => {
      this.fail(new Error(`Failed to start pi (${binaryPath}): ${error.message}${this.stderrDetail()}`));
    });
    child.once('exit', (code, signal) => {
      this.handleExit(code, signal);
    });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`Timed out starting pi RPC process: ${binaryPath}`));
      }, 10_000);

      child.once('spawn', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
      child.once('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Failed to start pi (${binaryPath}): ${error.message}${this.stderrDetail()}`));
      });
    });
  }

  onEvent(listener: (event: PiEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  async send<T = unknown>(command: RpcCommand, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): Promise<T> {
    if (!this.started) throw new Error('pi RPC client has not been started');
    if (this.exitError) throw this.exitError;
    if (!this.child || this.child.exitCode !== null || this.child.killed) {
      throw new Error(`pi RPC process is not running${this.stderrDetail()}`);
    }

    const id = `pi_studio_${++this.requestCounter}`;
    const payload = { ...command, id };
    const response = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${command.type} response${this.stderrDetail()}`));
      }, timeoutMs);

      this.pending.set(id, {
        command: command.type,
        resolve,
        reject,
        timer,
      });
    });

    try {
      await this.writeRecord(payload);
    } catch (error) {
      const pending = this.pending.get(id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(id);
        pending.reject(error instanceof Error ? error : new Error(String(error)));
      }
      // Consume the response promise's rejection below; the write error is more useful.
      void response.catch(() => undefined);
      throw error;
    }

    return (await response) as T;
  }

  async sendExtensionResponse(response: Record<string, unknown>): Promise<void> {
    if (!this.started || this.exitError) return;
    try {
      await this.writeRecord({ type: 'extension_ui_response', ...response });
    } catch (error) {
      this.options.onDiagnostic?.(
        `Could not send extension UI response: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  getStderr(): string {
    return this.stderr;
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closePromise = this.closeInternal();
    return this.closePromise;
  }

  private async closeInternal(): Promise<void> {
    this.expectedExit = true;
    const child = this.child;
    if (!child || child.exitCode !== null) {
      this.rejectAll(new Error('pi RPC session was closed'));
      this.child = undefined;
      return;
    }

    const exitPromise = this.waitForExit(child, 1_500);
    try {
      child.stdin?.end();
    } catch {
      // The process may already have gone away.
    }

    const exitedGracefully = await exitPromise;
    if (!exitedGracefully && child.exitCode === null) {
      if (process.platform === 'win32') {
        const killedTree = await this.killProcessTree(child);
        if (!killedTree) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Nothing else can be done for this process.
          }
        }
        await this.waitForExit(child, 2_000);
      } else {
        try {
          child.kill('SIGTERM');
        } catch {
          // Fall through to SIGKILL below.
        }
        const exitedAfterTerm = await this.waitForExit(child, 750);
        if (!exitedAfterTerm && child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Nothing else can be done for this process.
          }
        }
      }
    }

    if (child.exitCode === null) {
      const exitedAfterKill = await this.waitForExit(child, 2_000);
      if (!exitedAfterKill && child.exitCode === null) {
        if (process.platform === 'win32') {
          await this.killProcessTree(child);
        } else {
          try {
            child.kill('SIGKILL');
          } catch {
            // Nothing else can be done for this process.
          }
        }
      }
    }

    this.rejectAll(new Error('pi RPC session was closed'));
    this.child = undefined;
  }

  private async killProcessTree(child: ChildProcess): Promise<boolean> {
    if (process.platform !== 'win32' || !child.pid) return false;
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    return new Promise<boolean>((resolve) => {
      execFile(
        taskkill,
        ['/pid', String(child.pid), '/T', '/F'],
        { windowsHide: true, timeout: 10_000 },
        (error) => resolve(!error),
      );
    });
  }

  private waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
    if (child.exitCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (exited: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.removeListener('exit', onExit);
        resolve(exited);
      };
      const onExit = (): void => finish(true);
      const timer = setTimeout(() => finish(false), timeoutMs);
      child.once('exit', onExit);
    });
  }

  private consumeStdout(chunk: Buffer): void {
    this.stdoutBytes = this.stdoutBytes.length === 0 ? chunk : Buffer.concat([this.stdoutBytes, chunk]);
    let newlineIndex = this.stdoutBytes.indexOf(0x0a);
    while (newlineIndex !== -1) {
      let line = this.stdoutBytes.subarray(0, newlineIndex);
      this.stdoutBytes = this.stdoutBytes.subarray(newlineIndex + 1);
      if (line.length > 0 && line[line.length - 1] === 0x0d) {
        line = line.subarray(0, line.length - 1);
      }
      if (line.length > 0) this.handleLine(line.toString('utf8'));
      newlineIndex = this.stdoutBytes.indexOf(0x0a);
    }
  }

  private handleLine(line: string): void {
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      this.options.onDiagnostic?.(`Ignoring malformed JSON from pi stdout: ${line.slice(0, 500)}`);
      return;
    }

    if (!isRecord(record) || typeof record.type !== 'string') {
      this.options.onDiagnostic?.('Ignoring stdout record without a type');
      return;
    }

    if (record.type === 'response') {
      const id = nonEmptyString(record.id);
      if (!id) {
        this.options.onDiagnostic?.('pi returned a command response without an id');
        return;
      }
      const pending = this.pending.get(id);
      if (!pending) {
        this.options.onDiagnostic?.(`Dropping response for unknown request ${id}`);
        return;
      }
      this.pending.delete(id);
      clearTimeout(pending.timer);

      if (record.success === true) {
        pending.resolve(record.data);
      } else {
        const message = nonEmptyString(record.error) ?? `Unknown ${pending.command} error`;
        pending.reject(new Error(message));
      }
      return;
    }

    const event = record as PiEvent;
    for (const listener of [...this.eventListeners]) {
      try {
        listener(event);
      } catch (error) {
        this.options.onDiagnostic?.(
          `Event listener failed for ${event.type}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    try {
      this.options.onEvent?.(event);
    } catch (error) {
      this.options.onDiagnostic?.(
        `Event handler failed for ${event.type}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private writeRecord(record: Record<string, unknown>): Promise<void> {
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed || !stdin.writable) {
      return Promise.reject(new Error(`pi RPC stdin is not writable${this.stderrDetail()}`));
    }

    const line = `${JSON.stringify(record)}\n`;
    return new Promise((resolve, reject) => {
      let callbackDone = false;
      let drained = true;
      let settled = false;

      const cleanup = (): void => {
        stdin.removeListener('drain', onDrain);
        stdin.removeListener('error', onError);
        stdin.removeListener('close', onClose);
      };
      const settle = (error?: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const maybeSettle = (): void => {
        if (callbackDone && drained) settle();
      };
      const onDrain = (): void => {
        drained = true;
        maybeSettle();
      };
      const onError = (error: Error): void => settle(error);
      const onClose = (): void => settle(new Error('pi RPC stdin closed before the command was written'));

      stdin.once('drain', onDrain);
      stdin.once('error', onError);
      stdin.once('close', onClose);

      try {
        const writable = stdin.write(line, 'utf8', (error) => {
          if (error) {
            settle(error);
            return;
          }
          callbackDone = true;
          maybeSettle();
        });
        if (!writable) drained = false;
      } catch (error) {
        settle(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private handleExit(code: number | null, signal: NodeJS.Signals | null): void {
    const error = new Error(
      `pi RPC process exited (code=${String(code)}, signal=${String(signal)})${this.stderrDetail()}`,
    );
    if (this.expectedExit) {
      this.rejectAll(new Error('pi RPC session was closed'));
      return;
    }
    this.fail(error);
  }

  private fail(error: Error): void {
    if (this.exitError) return;
    this.exitError = error;
    this.rejectAll(error);
    this.options.onExit?.(error);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private stderrDetail(): string {
    const detail = this.stderr.trim();
    if (!detail) return '';
    return `\nstderr: ${detail.slice(-4_000)}`;
  }
}
