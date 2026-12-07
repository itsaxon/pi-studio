import type { PiApi } from '@shared/types';

/**
 * `window.pi` is declared as the full PiApi, but until the backend lands it may
 * only expose a subset. Everything the UI calls goes through this accessor and
 * is invoked optionally, so a missing method degrades to a readable empty
 * state rather than a runtime crash.
 */
export function getPi(): Partial<PiApi> {
  if (typeof window === 'undefined') return {};
  const candidate = (window as unknown as { pi?: unknown }).pi;
  if (candidate && typeof candidate === 'object') return candidate as Partial<PiApi>;
  return {};
}