/**
 * Pi Studio — shared contract between main, preload and renderer.
 *
 * OWNERSHIP: this file is owned by the integrator. Workers must not change the
 * shape of what is already here; if something is missing, ask for it.
 */

/* ------------------------------------------------------------------ *
 * pi RPC records (subset we rely on; see pi's docs/json.md)
 * ------------------------------------------------------------------ */

export type PiRecord = Record<string, unknown> & { type?: string; id?: string };

export type PiEvent = {
  type: string;
  [key: string]: unknown;
};

/* ------------------------------------------------------------------ *
 * Sessions
 * ------------------------------------------------------------------ */

export type SessionStatus = 'idle' | 'running' | 'error' | 'closed';

export type SessionMeta = {
  /** Stable id for this session inside the app. */
  id: string;
  /** Working directory pi runs in. */
  cwd: string;
  /** Display name shown in the sidebar. */
  name: string;
  /** Wall-clock creation time (ms). */
  createdAt: number;
  /** Current model id as reported by pi (`provider/model`). */
  model?: string;
  /** Current thinking level as reported by pi. */
  thinking?: string;
  /** Process state. */
  status: SessionStatus;
  /** Last error message, if the process died. */
  error?: string;
};

export type CreateSessionInput = {
  cwd: string;
  name?: string;
  model?: string;
  thinking?: string;
};

/* ------------------------------------------------------------------ *
 * Transcript
 * ------------------------------------------------------------------ */

export type TranscriptRole = 'user' | 'assistant' | 'system';

export type ToolCall = {
  /** pi tool call id. */
  id: string;
  name: string;
  /** Raw JSON input as pi received it. */
  input?: unknown;
  /** Plain-text output, accumulated from tool execution updates. */
  output?: string;
  /** Terminal state. */
  status?: 'pending' | 'running' | 'ok' | 'error';
  error?: string;
};

export type TranscriptItem =
  | {
      kind: 'message';
      /** Monotonic within a session. */
      seq: number;
      role: TranscriptRole;
      text: string;
      /** True while this message is still streaming. */
      streaming?: boolean;
    }
  | {
      kind: 'tool';
      seq: number;
      call: ToolCall;
    }
  | {
      kind: 'notice';
      seq: number;
      level: 'info' | 'warn' | 'error';
      text: string;
    };

/* ------------------------------------------------------------------ *
 * Renderer → main (invoke channels)
 * ------------------------------------------------------------------ */

export type PiModelInfo = {
  provider: string;
  id: string;
  name: string;
  /** Reasoning levels the model advertises, if any. */
  thinkingLevels?: string[];
};

export type PiApi = {
  /** App/runtime info for the titlebar. */
  info(): Promise<{ version: string; piVersion?: string; piPath?: string; platform: string }>;

  /** Pick a folder with the native dialog. */
  pickFolder(): Promise<string | null>;

  /** Create a session (spawns `pi --mode rpc`). */
  createSession(input: CreateSessionInput): Promise<SessionMeta>;

  /** All live sessions. */
  listSessions(): Promise<SessionMeta[]>;

  /** Close a session and kill its process. */
  closeSession(id: string): Promise<void>;

  /** Send a prompt into a session. */
  prompt(id: string, text: string): Promise<void>;

  /** Steer a running turn. */
  steer(id: string, text: string): Promise<void>;

  /** Queue a follow-up. */
  followUp(id: string, text: string): Promise<void>;

  /** Abort the current turn. */
  abort(id: string): Promise<void>;

  /** Transcript snapshot for re-rendering after a remount. */
  getTranscript(id: string): Promise<TranscriptItem[]>;

  /** Models available to pi on this machine. */
  listModels(id: string): Promise<PiModelInfo[]>;

  /** Switch model for a session. */
  setModel(id: string, model: string): Promise<void>;

  /** Thinking level. */
  setThinking(id: string, level: string): Promise<void>;

  /** Compact the session. */
  compact(id: string): Promise<void>;

  /** Subscribe to session events. Returns an unsubscribe function. */
  onEvent(listener: (e: SessionEvent) => void): () => void;
};

export type SessionEvent =
  | { sessionId: string; kind: 'meta'; meta: SessionMeta }
  | { sessionId: string; kind: 'transcript'; item: TranscriptItem }
  | { sessionId: string; kind: 'delta'; seq: number; text: string }
  | { sessionId: string; kind: 'raw'; event: PiEvent }
  | { sessionId: string; kind: 'error'; message: string };

/* ------------------------------------------------------------------ *
 * Channel names — main and preload must agree on these exactly.
 * ------------------------------------------------------------------ */

export const CH = {
  info: 'pi:info',
  pickFolder: 'pi:pick-folder',
  createSession: 'pi:session:create',
  listSessions: 'pi:session:list',
  closeSession: 'pi:session:close',
  prompt: 'pi:session:prompt',
  steer: 'pi:session:steer',
  followUp: 'pi:session:follow-up',
  abort: 'pi:session:abort',
  transcript: 'pi:session:transcript',
  listModels: 'pi:models:list',
  setModel: 'pi:model:set',
  setThinking: 'pi:thinking:set',
  compact: 'pi:session:compact',
  event: 'pi:event',
} as const;

declare global {
  interface Window {
    pi: PiApi;
  }
}