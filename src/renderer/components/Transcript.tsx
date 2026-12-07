import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { SessionMeta, TranscriptItem } from '@shared/types';
import type { PendingMessage } from '../ui-types';
import { basename } from '../utils';
import { ArrowDownIcon, FolderIcon } from './Icons';
import RichText from './RichText';
import ToolRow from './ToolRow';

const EXAMPLES = [
  'Explain how this project is structured',
  'Find the most complex function here and walk me through it',
  'Suggest three small improvements I could make today',
];

type TranscriptProps = {
  session: SessionMeta | null;
  items: TranscriptItem[];
  pending: PendingMessage[];
  booting: boolean;
  hasSessions: boolean;
  onChooseFolder(): void;
  onPickExample(text: string): void;
};

function itemKey(item: TranscriptItem): string {
  if (item.kind === 'tool') return `tool-${item.call.id || item.seq}`;
  return `${item.kind}-${item.seq}`;
}

export default function Transcript({
  session,
  items,
  pending,
  booting,
  hasSessions,
  onChooseFolder,
  onPickExample,
}: TranscriptProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const onScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const atBottom = distance < 48;
    stickToBottom.current = atBottom;
    setShowJump((current) => (current === !atBottom ? current : !atBottom));
  }, []);

  // Streaming should follow the tail, but only while the reader is at the tail.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !stickToBottom.current) return;
    element.scrollTop = element.scrollHeight;
  }, [items, pending]);

  const jumpToLatest = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    stickToBottom.current = true;
    setShowJump(false);
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
  }, []);

  if (!session) {
    return (
      <div className="transcript-area">
        <div className="transcript-empty">
          <div className="empty">
            {booting ? (
              <>
                <h2 className="empty-title">Starting Pi Studio</h2>
                <p className="empty-hint">Looking for sessions…</p>
              </>
            ) : (
              <>
                <h2 className="empty-title">{hasSessions ? 'Select a session' : 'No session yet'}</h2>
                <p className="empty-hint">
                  {hasSessions
                    ? 'Pick a session from the sidebar, or start a new one in another folder.'
                    : 'Ask pi anything in this folder. Pi Studio runs your local pi CLI in a directory you choose.'}
                </p>
                <button type="button" className="btn-primary" onClick={onChooseFolder}>
                  <FolderIcon />
                  <span>Choose folder</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isEmpty = items.length === 0 && pending.length === 0;
  const folder = basename(session.cwd);

  if (isEmpty) {
    return (
      <div className="transcript-area">
        <div className="transcript-empty">
          <div className="empty">
            {session.status === 'running' ? (
              <>
                <p className="empty-hint">Pi is working…</p>
                <span className="thinking-dots thinking-dots-large" aria-label="Pi is working">
                  <i />
                  <i />
                  <i />
                </span>
              </>
            ) : (
              <>
                <h2 className="empty-title">Ask pi anything in this folder</h2>
                <p className="empty-hint">
                  {folder ? `Working in ${folder}` : 'Ready for your first message.'}
                </p>
                <div className="examples">
                  {EXAMPLES.map((example) => (
                    <button
                      key={example}
                      type="button"
                      className="example"
                      onClick={() => onPickExample(example)}
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="transcript-area">
      <div className="transcript" ref={scrollRef} onScroll={onScroll}>
        <div className="transcript-inner">
          {items.map((item) => {
            const key = itemKey(item);
            if (item.kind === 'tool') return <ToolRow key={key} call={item.call} />;
            if (item.kind === 'notice') {
              return (
                <div key={key} className={`notice notice-${item.level}`}>
                  {item.text}
                </div>
              );
            }
            if (item.role === 'user') {
              if (!item.text) return null;
              return (
                <div key={key} className="msg msg-user">
                  <div className="bubble">{item.text}</div>
                </div>
              );
            }
            if (item.role === 'system') {
              if (!item.text) return null;
              return (
                <div key={key} className="msg-system">
                  {item.text}
                </div>
              );
            }
            if (!item.text && !item.streaming) return null;
            return (
              <div key={key} className="msg msg-assistant">
                {item.text ? <RichText text={item.text} /> : null}
                {item.streaming && !item.text ? (
                  <span className="thinking-dots" aria-label="Pi is thinking">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : null}
              </div>
            );
          })}
          {pending.map((message) => (
            <div key={message.id} className="msg msg-user msg-pending">
              <div className="bubble">{message.text}</div>
            </div>
          ))}
        </div>
      </div>
      {showJump ? (
        <button type="button" className="jump-pill" onClick={jumpToLatest}>
          <ArrowDownIcon />
          <span>Jump to latest</span>
        </button>
      ) : null}
    </div>
  );
}