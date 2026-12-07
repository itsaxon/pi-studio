import type { PiModelInfo } from '@shared/types';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Last path segment of a Windows or POSIX path. Never throws, never returns undefined. */
export function basename(path: string | null | undefined): string {
  const raw = typeof path === 'string' ? path : '';
  const trimmed = raw.replace(/[\\/]+$/, '');
  if (!trimmed) return '';
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

/** `provider/model` → `model`, for tight UI chips. */
export function shortModel(model: string | null | undefined): string {
  if (typeof model !== 'string' || !model) return '';
  const idx = model.lastIndexOf('/');
  return idx >= 0 ? model.slice(idx + 1) : model;
}

/** Consistent, JSON-safe reference for a model reported by pi. */
export function modelRef(model: PiModelInfo): string {
  const id = model.id || model.name;
  if (!id) return '';
  if (id.includes('/') || !model.provider) return id;
  return `${model.provider}/${id}`;
}

/** Collapse whitespace and cut to `max` characters (ellipsis included). */
export function truncate(text: string, max = 120): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Render anything as text without ever producing `[object Object]`. */
export function safeText(value: unknown): string {
  if (value === null || value === undefined) return '';
  const kind = typeof value;
  if (kind === 'string') return value as string;
  if (kind === 'number' || kind === 'boolean' || kind === 'bigint') return String(value);
  if (value instanceof Error) return value.message || value.name || 'Error';
  if (Array.isArray(value)) {
    return value
      .map((entry) => safeText(entry))
      .filter((entry) => entry.length > 0)
      .join(', ');
  }
  if (kind === 'object') {
    try {
      const json = JSON.stringify(value);
      return typeof json === 'string' ? json : '';
    } catch {
      return '';
    }
  }
  return '';
}

/** Multi-line representation for tool input/output panes. */
export function prettyValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    const json = JSON.stringify(value, null, 2);
    if (typeof json === 'string') return json;
  } catch {
    /* fall through */
  }
  return safeText(value);
}

const SUMMARY_KEYS = [
  'command',
  'cmd',
  'path',
  'file_path',
  'filePath',
  'pattern',
  'query',
  'url',
  'prompt',
  'description',
  'name',
  'target',
  'text',
  'title',
];

/** One-line, human-readable gist of a tool call's arguments. */
export function summarizeInput(input: unknown): string {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string') return truncate(input);
  if (typeof input === 'number' || typeof input === 'boolean') return String(input);
  if (Array.isArray(input)) {
    if (input.length === 0) return '';
    const strings = input.filter((entry): entry is string => typeof entry === 'string');
    if (strings.length === input.length) return truncate(strings.join(' '));
    return truncate(safeText(input));
  }
  if (isRecord(input)) {
    for (const key of SUMMARY_KEYS) {
      const value = input[key];
      if (typeof value === 'string' && value.trim()) return truncate(value);
      if (typeof value === 'number') return String(value);
    }
    for (const value of Object.values(input)) {
      if (typeof value === 'string' && value.trim()) return truncate(value);
    }
    const json = safeText(input);
    return json && json !== '{}' ? truncate(json) : '';
  }
  return truncate(safeText(input));
}

export function timeAgo(timestamp: number | null | undefined, now = Date.now()): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return '';
  const diff = Math.max(0, now - timestamp);
  const seconds = Math.floor(diff / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  try {
    return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  const text = safeText(error);
  return text || 'Unknown error';
}

/** Collapse a session status to the three states the titlebar displays. */
export function statusClass(status: string | null | undefined): 'idle' | 'running' | 'error' {
  return status === 'running' || status === 'error' ? status : 'idle';
}