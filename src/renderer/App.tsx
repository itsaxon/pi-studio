import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PiModelInfo, SessionEvent, SessionMeta, TranscriptItem } from '@shared/types';
import { getPi } from './api';
import Sidebar from './components/Sidebar';
import Titlebar from './components/Titlebar';
import Transcript from './components/Transcript';
import Composer from './components/Composer';
import type { ComposerHandle } from './components/Composer';
import { XIcon } from './components/Icons';
import type { BannerMessage, ModelMenuState, PendingMessage } from './ui-types';
import { errorText, isRecord, modelRef } from './utils';
import {
  finalizeStreaming,
  mergeTranscript,
  normalizeItem,
  normalizeMeta,
  upsertItem,
} from './state';

const THINKING_FALLBACK = ['off', 'minimal', 'low', 'medium', 'high', 'ultra'];
const EMPTY_ITEMS: TranscriptItem[] = [];
const EMPTY_PENDING: PendingMessage[] = [];

function normalizeModelInfo(raw: unknown): PiModelInfo | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id : '';
  const name = typeof raw.name === 'string' ? raw.name : '';
  if (!id && !name) return null;
  const provider = typeof raw.provider === 'string' ? raw.provider : '';
  const thinkingLevels = Array.isArray(raw.thinkingLevels)
    ? raw.thinkingLevels.filter(
        (level): level is string => typeof level === 'string' && level.length > 0,
      )
    : undefined;
  return { id: id || name, name: name || id, provider, thinkingLevels };
}

type LooseEvent = {
  sessionId?: unknown;
  kind?: unknown;
  meta?: unknown;
  item?: unknown;
  seq?: unknown;
  text?: unknown;
  message?: unknown;
  event?: unknown;
};

export default function App() {
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<Record<string, TranscriptItem[]>>({});
  const [pending, setPending] = useState<Record<string, PendingMessage[]>>({});
  const [draft, setDraft] = useState('');
  const [railOpen, setRailOpen] = useState(true);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [booted, setBooted] = useState(false);
  const [modelMenus, setModelMenus] = useState<Record<string, ModelMenuState>>({});

  const composerRef = useRef<ComposerHandle | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const seqRef = useRef(1_000_000_000);
  const pendingSeqRef = useRef(0);
  const loadedTranscripts = useRef<Set<string>>(new Set());
  const loadedModels = useRef<Set<string>>(new Set());

  const nextLocalSeq = useCallback(() => {
    seqRef.current += 1;
    return seqRef.current;
  }, []);

  const ensureSession = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.some((session) => session.id === sessionId)
        ? prev
        : [normalizeMeta({}, sessionId), ...prev],
    );
  }, []);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    setDraft('');
  }, [activeId]);

  // Boot: list what the backend already knows about.
  useEffect(() => {
    let alive = true;
    const api = getPi();

    void (async () => {
      let list: SessionMeta[] = [];
      try {
        const lister = api.listSessions;
        if (typeof lister === 'function') {
          const raw = await lister();
          if (Array.isArray(raw)) {
            list = raw.map((entry, index) => {
              const record: Record<string, unknown> = isRecord(entry) ? entry : {};
              const id =
                typeof record.id === 'string' && record.id ? record.id : `session-${index + 1}`;
              return normalizeMeta(record, id);
            });
          }
        }
      } catch (error) {
        if (alive) {
          setBanner({ level: 'error', text: `Could not load sessions: ${errorText(error)}` });
        }
      }
      if (!alive) return;
      list.sort((a, b) => b.createdAt - a.createdAt);
      setSessions(list);
      setActiveId((current) => current ?? list[0]?.id ?? null);
      setBooted(true);
    })();

    return () => {
      alive = false;
    };
  }, []);

  const handleEvent = useCallback(
    (event: SessionEvent) => {
      if (!event || typeof event !== 'object') return;
      const loose = event as unknown as LooseEvent;
      const sessionId = typeof loose.sessionId === 'string' ? loose.sessionId : '';
      if (!sessionId) return;

      if (loose.kind === 'meta') {
        setSessions((prev) => {
          const index = prev.findIndex((session) => session.id === sessionId);
          if (index === -1) return [normalizeMeta(loose.meta, sessionId), ...prev];
          const next = prev.slice();
          next[index] = normalizeMeta(loose.meta, sessionId, prev[index]);
          return next;
        });
        const metaRecord = isRecord(loose.meta) ? loose.meta : {};
        if (
          metaRecord.status === 'idle' ||
          metaRecord.status === 'error' ||
          metaRecord.status === 'closed'
        ) {
          setTranscripts((prev) =>
            prev[sessionId]
              ? { ...prev, [sessionId]: finalizeStreaming(prev[sessionId]) }
              : prev,
          );
        }
        return;
      }

      if (loose.kind === 'transcript') {
        const item = normalizeItem(loose.item, nextLocalSeq);
        if (!item) return;
        ensureSession(sessionId);
        setTranscripts((prev) => ({
          ...prev,
          [sessionId]: upsertItem(prev[sessionId] ?? EMPTY_ITEMS, item),
        }));
        if (item.kind === 'message' && item.role === 'user') {
          const text = item.text.trim();
          if (text) {
            setPending((prev) => {
              const list = prev[sessionId];
              if (!list || list.length === 0) return prev;
              const index = list.findIndex((entry) => entry.text.trim() === text);
              if (index === -1) return prev;
              const next = list.slice();
              next.splice(index, 1);
              return { ...prev, [sessionId]: next };
            });
          }
        }
        return;
      }

      if (loose.kind === 'delta') {
        const text = typeof loose.text === 'string' ? loose.text : '';
        if (!text) return;
        const rawSeq =
          typeof loose.seq === 'number' && Number.isFinite(loose.seq) ? loose.seq : null;
        const seq = rawSeq ?? nextLocalSeq();
        ensureSession(sessionId);
        setTranscripts((prev) => {
          const list = prev[sessionId] ?? EMPTY_ITEMS;
          let index =
            rawSeq !== null
              ? list.findIndex((entry) => entry.kind === 'message' && entry.seq === rawSeq)
              : -1;
          if (index === -1 && rawSeq === null) {
            for (let i = list.length - 1; i >= 0; i -= 1) {
              const entry = list[i];
              if (entry.kind === 'message' && entry.role === 'assistant' && entry.streaming) {
                index = i;
                break;
              }
            }
          }
          if (index >= 0) {
            const current = list[index];
            if (current.kind !== 'message') return prev;
            const next = list.slice();
            next[index] = {
              ...current,
              text: `${current.text ?? ''}${text}`,
              streaming: true,
            };
            return { ...prev, [sessionId]: next };
          }
          return {
            ...prev,
            [sessionId]: upsertItem(list, {
              kind: 'message',
              seq,
              role: 'assistant',
              text,
              streaming: true,
            }),
          };
        });
        setSessions((prev) =>
          prev.map((session) =>
            session.id === sessionId ? { ...session, status: 'running' } : session,
          ),
        );
        return;
      }

      if (loose.kind === 'error') {
        const message =
          typeof loose.message === 'string' && loose.message.trim()
            ? loose.message
            : 'The session reported an error.';
        const noticeSeq = nextLocalSeq();
        ensureSession(sessionId);
        setSessions((prev) =>
          prev.map((session) =>
            session.id === sessionId
              ? { ...session, status: 'error', error: message }
              : session,
          ),
        );
        setTranscripts((prev) => ({
          ...prev,
          [sessionId]: upsertItem(finalizeStreaming(prev[sessionId] ?? EMPTY_ITEMS), {
            kind: 'notice',
            seq: noticeSeq,
            level: 'error',
            text: message,
          }),
        }));
        return;
      }

      if (loose.kind === 'raw') {
        const raw = loose.event;
        const type = isRecord(raw) && typeof raw.type === 'string' ? raw.type : '';
        if (type === 'agent_settled') {
          setSessions((prev) =>
            prev.map((session) =>
              session.id === sessionId && session.status === 'running'
                ? { ...session, status: 'idle' }
                : session,
            ),
          );
          setTranscripts((prev) =>
            prev[sessionId]
              ? { ...prev, [sessionId]: finalizeStreaming(prev[sessionId]) }
              : prev,
          );
        }
      }
    },
    [ensureSession, nextLocalSeq],
  );

  // Subscribe once; every update flows through the functional state above.
  useEffect(() => {
    const api = getPi();
    const subscribe = api.onEvent;
    if (typeof subscribe !== 'function') return;
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = subscribe(handleEvent);
    } catch (error) {
      setBanner({
        level: 'error',
        text: `Could not subscribe to session events: ${errorText(error)}`,
      });
      return;
    }
    return () => {
      try {
        unsubscribe?.();
      } catch {
        /* the backend may already be gone */
      }
    };
  }, [handleEvent]);

  // Lazy-load the transcript of the selected session.
  useEffect(() => {
    if (!activeId) return;
    if (loadedTranscripts.current.has(activeId)) return;
    loadedTranscripts.current.add(activeId);
    const api = getPi();
    const load = api.getTranscript;
    if (typeof load !== 'function') {
      setTranscripts((prev) => (prev[activeId] ? prev : { ...prev, [activeId]: EMPTY_ITEMS }));
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const raw = await load(activeId);
        if (!alive) return;
        const items = Array.isArray(raw)
          ? raw
              .map((entry) => normalizeItem(entry, nextLocalSeq))
              .filter((entry): entry is TranscriptItem => entry !== null)
          : [];
        setTranscripts((prev) => ({
          ...prev,
          [activeId]: mergeTranscript(items, prev[activeId]),
        }));
        if (items.length > 0) {
          const userTexts = new Set<string>();
          for (const item of items) {
            if (item.kind === 'message' && item.role === 'user') userTexts.add(item.text.trim());
          }
          if (userTexts.size > 0) {
            setPending((prev) => {
              const list = prev[activeId];
              if (!list || list.length === 0) return prev;
              const next = list.filter((entry) => !userTexts.has(entry.text.trim()));
              return next.length === list.length ? prev : { ...prev, [activeId]: next };
            });
          }
        }
      } catch (error) {
        if (!alive) return;
        setBanner({
          level: 'error',
          text: `Could not load the transcript: ${errorText(error)}`,
        });
        setTranscripts((prev) => (prev[activeId] ? prev : { ...prev, [activeId]: EMPTY_ITEMS }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [activeId, nextLocalSeq]);

  const newSession = useCallback(async () => {
    const api = getPi();
    const pick = api.pickFolder;
    if (typeof pick !== 'function') {
      setBanner({
        level: 'error',
        text: 'Choosing a folder is not available yet: the app backend does not expose window.pi.pickFolder.',
      });
      return;
    }
    let folder: string | null = null;
    try {
      folder = await pick();
    } catch (error) {
      setBanner({ level: 'error', text: `Could not open the folder picker: ${errorText(error)}` });
      return;
    }
    if (!folder) return;
    const create = api.createSession;
    if (typeof create !== 'function') {
      setBanner({
        level: 'error',
        text: 'Creating sessions is not available yet: the session backend does not expose window.pi.createSession.',
      });
      return;
    }
    try {
      const raw = await create({ cwd: folder });
      const record: Record<string, unknown> = isRecord(raw) ? raw : {};
      const id = typeof record.id === 'string' && record.id ? record.id : `local-${Date.now()}`;
      const meta = normalizeMeta(record, id);
      loadedTranscripts.current.add(meta.id);
      loadedModels.current.delete(meta.id);
      setSessions((prev) => [meta, ...prev.filter((session) => session.id !== meta.id)]);
      setTranscripts((prev) => ({ ...prev, [meta.id]: EMPTY_ITEMS }));
      setPending((prev) => ({ ...prev, [meta.id]: [] }));
      setActiveId(meta.id);
      setDraft('');
      setBanner(null);
    } catch (error) {
      setBanner({ level: 'error', text: `Could not create a session: ${errorText(error)}` });
    }
  }, []);

  const loadModels = useCallback(async (sessionId: string) => {
    if (loadedModels.current.has(sessionId)) return;
    loadedModels.current.add(sessionId);
    const api = getPi();
    const load = api.listModels;
    if (typeof load !== 'function') {
      loadedModels.current.delete(sessionId);
      setModelMenus((prev) => ({
        ...prev,
        [sessionId]: {
          status: 'unavailable',
          items: prev[sessionId]?.items ?? [],
          message: 'The session backend does not expose model listing yet.',
        },
      }));
      return;
    }
    setModelMenus((prev) => ({
      ...prev,
      [sessionId]: { status: 'loading', items: prev[sessionId]?.items ?? [] },
    }));
    try {
      const raw = await load(sessionId);
      const items: PiModelInfo[] = Array.isArray(raw)
        ? raw
            .map((entry) => normalizeModelInfo(entry))
            .filter((entry): entry is PiModelInfo => entry !== null)
        : [];
      setModelMenus((prev) => ({ ...prev, [sessionId]: { status: 'ready', items } }));
    } catch (error) {
      loadedModels.current.delete(sessionId);
      setModelMenus((prev) => ({
        ...prev,
        [sessionId]: {
          status: 'error',
          items: prev[sessionId]?.items ?? [],
          message: errorText(error),
        },
      }));
    }
  }, []);

  const openModelMenu = useCallback(() => {
    const sessionId = activeIdRef.current;
    if (sessionId) void loadModels(sessionId);
  }, [loadModels]);

  const selectModel = useCallback(async (model: string) => {
    const sessionId = activeIdRef.current;
    if (!sessionId || !model) return;
    const api = getPi();
    const setModel = api.setModel;
    if (typeof setModel !== 'function') {
      setBanner({
        level: 'error',
        text: 'Switching models is not available yet: the session backend does not expose window.pi.setModel.',
      });
      return;
    }
    try {
      await setModel(sessionId, model);
      setSessions((prev) =>
        prev.map((session) => (session.id === sessionId ? { ...session, model } : session)),
      );
      setBanner(null);
    } catch (error) {
      setBanner({ level: 'error', text: `Could not switch models: ${errorText(error)}` });
    }
  }, []);

  const selectThinking = useCallback(async (level: string) => {
    const sessionId = activeIdRef.current;
    if (!sessionId || !level) return;
    const api = getPi();
    const setThinking = api.setThinking;
    if (typeof setThinking !== 'function') {
      setBanner({
        level: 'error',
        text: 'Changing the thinking level is not available yet: the session backend does not expose window.pi.setThinking.',
      });
      return;
    }
    try {
      await setThinking(sessionId, level);
      setSessions((prev) =>
        prev.map((session) => (session.id === sessionId ? { ...session, thinking: level } : session)),
      );
      setBanner(null);
    } catch (error) {
      setBanner({ level: 'error', text: `Could not set the thinking level: ${errorText(error)}` });
    }
  }, []);

  const sendMessage = useCallback(
    async (text: string) => {
      const sessionId = activeIdRef.current;
      const trimmed = text.trim();
      if (!sessionId || !trimmed) return;
      const api = getPi();
      const prompt = api.prompt;
      if (typeof prompt !== 'function') {
        setBanner({
          level: 'error',
          text: 'Sending is not available yet: the session backend does not expose window.pi.prompt.',
        });
        return;
      }
      pendingSeqRef.current += 1;
      const pendingId = `pending-${pendingSeqRef.current}`;
      setPending((prev) => ({
        ...prev,
        [sessionId]: [...(prev[sessionId] ?? []), { id: pendingId, text: trimmed }],
      }));
      setDraft('');
      setBanner(null);
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId
            ? { ...session, status: 'running', error: undefined }
            : session,
        ),
      );
      try {
        await prompt(sessionId, trimmed);
      } catch (error) {
        const message = errorText(error);
        setPending((prev) => ({
          ...prev,
          [sessionId]: (prev[sessionId] ?? []).filter((entry) => entry.id !== pendingId),
        }));
        setSessions((prev) =>
          prev.map((session) =>
            session.id === sessionId
              ? { ...session, status: 'error', error: message }
              : session,
          ),
        );
        setTranscripts((prev) => ({
          ...prev,
          [sessionId]: upsertItem(prev[sessionId] ?? EMPTY_ITEMS, {
            kind: 'notice',
            seq: nextLocalSeq(),
            level: 'error',
            text: `Prompt failed: ${message}`,
          }),
        }));
      }
    },
    [nextLocalSeq],
  );

  const abortTurn = useCallback(async () => {
    const sessionId = activeIdRef.current;
    if (!sessionId) return;
    const api = getPi();
    const abort = api.abort;
    if (typeof abort !== 'function') {
      setBanner({
        level: 'error',
        text: 'Stopping is not available yet: the session backend does not expose window.pi.abort.',
      });
      return;
    }
    try {
      await abort(sessionId);
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId && session.status === 'running'
            ? { ...session, status: 'idle' }
            : session,
        ),
      );
      setTranscripts((prev) =>
        prev[sessionId]
          ? { ...prev, [sessionId]: finalizeStreaming(prev[sessionId]) }
          : prev,
      );
    } catch (error) {
      setBanner({ level: 'error', text: `Could not stop the turn: ${errorText(error)}` });
    }
  }, []);

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeId) ?? null,
    [sessions, activeId],
  );
  const activeItems = activeId ? transcripts[activeId] ?? EMPTY_ITEMS : EMPTY_ITEMS;
  const activePending = activeId ? pending[activeId] ?? EMPTY_PENDING : EMPTY_PENDING;
  const running = activeSession?.status === 'running';

  const runningRef = useRef(false);
  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  // Window-level shortcuts, including Esc-to-abort from anywhere.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (modifier && key === 'n') {
        event.preventDefault();
        void newSession();
        return;
      }
      if (modifier && key === 'b') {
        event.preventDefault();
        setRailOpen((value) => !value);
        return;
      }
      if (modifier && key === 'k') {
        event.preventDefault();
        composerRef.current?.focus();
        return;
      }
      if (event.key === 'Escape' && runningRef.current) {
        event.preventDefault();
        void abortTurn();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [newSession, abortTurn]);

  const thinkingLevels = useMemo(() => {
    const levels = [...THINKING_FALLBACK];
    if (!activeSession) return levels;
    const menu = activeId ? modelMenus[activeId] : undefined;
    const match = menu?.items.find((model) => {
      const reference = modelRef(model);
      return (
        reference === activeSession.model ||
        model.id === activeSession.model ||
        model.name === activeSession.model
      );
    });
    const source = match?.thinkingLevels?.length ? [...match.thinkingLevels] : levels;
    if (activeSession.thinking && !source.includes(activeSession.thinking)) {
      source.unshift(activeSession.thinking);
    }
    return source;
  }, [activeId, activeSession, modelMenus]);

  const pickExample = useCallback((text: string) => {
    setDraft(text);
    window.requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  const placeholder = !activeSession
    ? booted
      ? 'Choose a folder to start a session'
      : 'Starting…'
    : running
      ? 'Pi is working — press Esc or Stop to abort'
      : 'Ask pi anything in this folder';

  const activeModelState = activeId ? modelMenus[activeId] : undefined;
  const toggleRail = useCallback(() => setRailOpen((value) => !value), []);

  return (
    <div className={`app${railOpen ? '' : ' rail-collapsed'}`}>
      <Sidebar
        sessions={sessions}
        activeId={activeId}
        onSelect={setActiveId}
        onNew={newSession}
        onToggleRail={toggleRail}
      />
      <div className="main">
        <Titlebar
          session={activeSession}
          railOpen={railOpen}
          onToggleRail={toggleRail}
          modelState={activeModelState}
          onOpenModels={openModelMenu}
          onSelectModel={selectModel}
          thinkingLevels={thinkingLevels}
          onSelectThinking={selectThinking}
        />
        {banner ? (
          <div
            className={`banner banner-${banner.level}`}
            role={banner.level === 'error' ? 'alert' : 'status'}
          >
            <span className="banner-text">{banner.text}</span>
            <button
              type="button"
              className="icon-btn banner-close"
              onClick={() => setBanner(null)}
              aria-label="Dismiss message"
            >
              <XIcon />
            </button>
          </div>
        ) : null}
        <Transcript
          key={activeId ?? '__none__'}
          session={activeSession}
          items={activeItems}
          pending={activePending}
          booting={!booted}
          hasSessions={sessions.length > 0}
          onChooseFolder={newSession}
          onPickExample={pickExample}
        />
        <Composer
          ref={composerRef}
          value={draft}
          onChange={setDraft}
          onSend={sendMessage}
          onAbort={abortTurn}
          disabled={!activeSession}
          running={running}
          placeholder={placeholder}
          modelValue={activeSession?.model}
          modelState={activeModelState}
          onOpenModels={openModelMenu}
          onSelectModel={selectModel}
          thinkingValue={activeSession?.thinking}
          thinkingLevels={thinkingLevels}
          onSelectThinking={selectThinking}
        />
      </div>
    </div>
  );
}