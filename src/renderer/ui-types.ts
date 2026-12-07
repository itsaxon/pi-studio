import type { PiModelInfo } from '@shared/types';

export type ModelMenuState = {
  status: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable';
  items: PiModelInfo[];
  message?: string;
};

export type PendingMessage = {
  id: string;
  text: string;
};

export type BannerMessage = {
  level: 'info' | 'warn' | 'error';
  text: string;
};