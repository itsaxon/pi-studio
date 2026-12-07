import { useEffect, useState } from 'react';
import type { SessionMeta } from '@shared/types';
import { basename, shortModel, statusClass, timeAgo } from '../utils';
import { PanelIcon, PlusIcon } from './Icons';

type SidebarProps = {
  sessions: SessionMeta[];
  activeId: string | null;
  onSelect(id: string): void;
  onNew(): void;
  onToggleRail(): void;
};

export default function Sidebar({ sessions, activeId, onSelect, onNew, onToggleRail }: SidebarProps) {
  const [, setTick] = useState(0);

  // Relative timestamps should not go stale in a long-lived window.
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const active = sessions.find((session) => session.id === activeId) ?? null;
  const modelLabel = active ? shortModel(active.model) || 'default' : 'no session';
  const thinkingLabel = active ? active.thinking || 'default' : 'no session';

  return (
    <aside className="rail" aria-label="Sessions">
      <div className="rail-inner">
        <div className="rail-header">
          <span className="app-mark" aria-hidden="true">
            π
          </span>
          <span className="app-name">Pi Studio</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleRail}
            title="Hide sidebar (Ctrl+B)"
            aria-label="Hide sidebar"
          >
            <PanelIcon />
          </button>
        </div>

        <div className="rail-new">
          <button type="button" onClick={onNew} title="New session (Ctrl+N)">
            <PlusIcon className="plus" />
            <span>New session</span>
            <kbd>Ctrl N</kbd>
          </button>
        </div>

        <nav className="session-list" aria-label="Session list">
          {sessions.length === 0 ? <div className="rail-empty">No sessions yet</div> : null}
          {sessions.map((session) => {
            const isActive = session.id === activeId;
            const folder = basename(session.cwd) || 'no folder';
            return (
              <button
                key={session.id}
                type="button"
                className={`session-item${isActive ? ' active' : ''}`}
                onClick={() => onSelect(session.id)}
                aria-current={isActive ? 'page' : undefined}
                title={session.cwd || session.name || 'Session'}
              >
                <span
                  className={`session-dot ${statusClass(session.status)}`}
                  aria-hidden="true"
                />
                <span className="session-main">
                  <span className="session-name">{session.name || 'Session'}</span>
                  <span className="session-sub">{folder}</span>
                </span>
                <span className="session-time">{timeAgo(session.createdAt)}</span>
              </button>
            );
          })}
        </nav>

        <div className="rail-footer">
          <div className="rail-footer-row">
            <span className="label">Model</span>
            <span className="value" title={active?.model || ''}>
              {modelLabel}
            </span>
          </div>
          <div className="rail-footer-row">
            <span className="label">Thinking</span>
            <span className="value">{thinkingLabel}</span>
          </div>
        </div>
      </div>
    </aside>
  );
}