import type {
  SessionMeta,
  SessionStatus,
  ToolCall,
  TranscriptItem,
  TranscriptRole,
} from '@shared/types';
import { basename, isRecord, safeText } from './utils';

const SESSION_STATUSES: string[] = ['idle', 'running', 'error', 'closed'];
const TRANSCRIPT_ROLES: string[] = ['user', 'assistant', 'system'];
const TOOL_STATUSES: string[] = ['pending', 'running', 'ok', 'error'];

export function isSessionStatus(value: unknown): value is SessionStatus {
  return typeof value === 'string' && SESSION_STATUSES.includes(value);
}

function isRole(value: unknown): value is TranscriptRole {
  return typeof value === 'string' && TRANSCRIPT_ROLES.includes(value);
}

function isToolStatus(value: unknown): value is ToolCall['status'] {
  return typeof value === 'string' && TOOL_STATUSES.includes(value);
}

function numericOr(value: unknown, fallback: () => number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback();
}

/**
 * Build a complete SessionMeta from a possibly partial event payload.
 * Every field is defaulted so the rest of the UI can render without
 * `undefined` checks; `base` supplies values a delta-style meta omits.
 */
export function normalizeMeta(raw: unknown, sessionId: string, base?: SessionMeta): SessionMeta {
  const record = isRecord(raw) ? raw : {};
  const cwd = typeof record.cwd === 'string' ? record.cwd : base?.cwd ?? '';
  const rawName = typeof record.name === 'string' ? record.name.trim() : '';
  const name = rawName || base?.name || basename(cwd) || 'Session';
  const createdAt =
    typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
      ? record.createdAt
      : base?.createdAt ?? Date.now();
  const model =
    typeof record.model === 'string' && record.model.trim() ? record.model : base?.model;
  const thinking =
    typeof record.thinking === 'string' && record.thinking.trim()
      ? record.thinking
      : base?.thinking;
  const status = isSessionStatus(record.status) ? record.status : base?.status ?? 'idle';

  let error = base?.error;
  if (typeof record.error === 'string' && record.error.trim()) error = record.error;
  else if (record.error === null) error = undefined;

  return { id: sessionId, cwd, name, createdAt, model, thinking, status, error };
}

function normalizeToolCall(raw: unknown): ToolCall {
  const record = isRecord(raw) ? raw : {};
  const id = typeof record.id === 'string' ? record.id : '';
  const name = typeof record.name === 'string' && record.name ? record.name : 'tool';
  const output =
    typeof record.output === 'string'
      ? record.output
      : record.output === undefined
        ? undefined
        : safeText(record.output);
  return {
    id,
    name,
    input: record.input,
    output,
    status: isToolStatus(record.status) ? record.status : undefined,
    error:
      typeof record.error === 'string'
        ? record.error
        : record.error === undefined
          ? undefined
          : safeText(record.error),
  };
}

/** Coerce any event/snapshot item into the strict TranscriptItem shape. */
export function normalizeItem(raw: unknown, nextSeq: () => number): TranscriptItem | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind;
  if (kind === 'message') {
    const text = typeof raw.text === 'string' ? raw.text : safeText(raw.text);
    return {
      kind: 'message',
      seq: numericOr(raw.seq, nextSeq),
      role: isRole(raw.role) ? raw.role : 'assistant',
      text,
      streaming: raw.streaming === true,
    };
  }
  if (kind === 'tool') {
    return {
      kind: 'tool',
      seq: numericOr(raw.seq, nextSeq),
      call: normalizeToolCall(raw.call),
    };
  }
  if (kind === 'notice') {
    const level = raw.level === 'warn' || raw.level === 'error' ? raw.level : 'info';
    return {
      kind: 'notice',
      seq: numericOr(raw.seq, nextSeq),
      level,
      text: typeof raw.text === 'string' ? raw.text : safeText(raw.text),
    };
  }
  return null;
}

function mergeToolCalls(oldCall: ToolCall, nextCall: ToolCall): ToolCall {
  const oldOutput = typeof oldCall.output === 'string' ? oldCall.output : '';
  const nextOutput = typeof nextCall.output === 'string' ? nextCall.output : '';
  return {
    id: nextCall.id || oldCall.id,
    name: nextCall.name && nextCall.name !== 'tool' ? nextCall.name : oldCall.name,
    input: nextCall.input !== undefined ? nextCall.input : oldCall.input,
    output: nextOutput.length >= oldOutput.length ? nextOutput : oldOutput,
    status: nextCall.status ?? oldCall.status,
    error: nextCall.error ?? oldCall.error,
  };
}

/** Combine a live item with a fresh duplicate, keeping the richest text. */
export function mergeItem(oldItem: TranscriptItem, nextItem: TranscriptItem): TranscriptItem {
  if (oldItem.kind === 'message' && nextItem.kind === 'message') {
    const oldText = typeof oldItem.text === 'string' ? oldItem.text : '';
    const nextText = typeof nextItem.text === 'string' ? nextItem.text : '';
    return {
      ...nextItem,
      text: nextText.length >= oldText.length ? nextText : oldText,
      role: nextItem.role || oldItem.role,
      streaming:
        typeof nextItem.streaming === 'boolean' ? nextItem.streaming : oldItem.streaming,
    };
  }
  if (oldItem.kind === 'tool' && nextItem.kind === 'tool') {
    return { ...nextItem, call: mergeToolCalls(oldItem.call, nextItem.call) };
  }
  return nextItem;
}

/** Insert or replace by (kind, seq), keeping the list sorted by sequence. */
export function upsertItem(list: TranscriptItem[], item: TranscriptItem): TranscriptItem[] {
  const index = list.findIndex((entry) => entry.kind === item.kind && entry.seq === item.seq);
  if (index >= 0) {
    const next = list.slice();
    next[index] = mergeItem(list[index], item);
    return next;
  }
  const next = list.slice();
  let at = next.length;
  while (at > 0 && next[at - 1].seq > item.seq) at -= 1;
  next.splice(at, 0, item);
  return next;
}

export function finalizeStreaming(list: TranscriptItem[]): TranscriptItem[] {
  let changed = false;
  const next = list.map((item) => {
    if (item.kind === 'message' && item.streaming) {
      changed = true;
      return { ...item, streaming: false };
    }
    return item;
  });
  return changed ? next : list;
}

/** Prefer the live transcript (it may hold deltas the snapshot lacks). */
export function mergeTranscript(
  snapshot: TranscriptItem[],
  current: TranscriptItem[] | undefined,
): TranscriptItem[] {
  if (!current || current.length === 0) return snapshot;
  const keyOf = (item: TranscriptItem): string => `${item.kind}:${item.seq}`;
  const byKey = new Map<string, TranscriptItem>();
  for (const item of snapshot) byKey.set(keyOf(item), item);
  for (const item of current) {
    const key = keyOf(item);
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeItem(existing, item) : item);
  }
  return [...byKey.values()].sort((a, b) => a.seq - b.seq);
}