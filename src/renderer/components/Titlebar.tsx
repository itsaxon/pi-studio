import type { SessionMeta } from '@shared/types';
import type { ModelMenuState } from '../ui-types';
import { statusClass } from '../utils';
import { PanelIcon } from './Icons';
import { ModelPicker, ThinkingPicker } from './Pickers';

type TitlebarProps = {
  session: SessionMeta | null;
  railOpen: boolean;
  onToggleRail(): void;
  modelState?: ModelMenuState;
  onOpenModels(): void;
  onSelectModel(value: string): void;
  thinkingLevels: string[];
  onSelectThinking(level: string): void;
};

export default function Titlebar({
  session,
  railOpen,
  onToggleRail,
  modelState,
  onOpenModels,
  onSelectModel,
  thinkingLevels,
  onSelectThinking,
}: TitlebarProps) {
  const status = statusClass(session?.status);
  const statusLabel = status === 'running' ? 'running' : status === 'error' ? 'error' : 'idle';
  const statusTitle = session?.error
    ? `Session status: ${statusLabel} — ${session.error}`
    : `Session status: ${statusLabel}`;

  return (
    <header className="titlebar">
      <button
        type="button"
        className="icon-btn titlebar-toggle"
        onClick={onToggleRail}
        title={railOpen ? 'Hide sidebar (Ctrl+B)' : 'Show sidebar (Ctrl+B)'}
        aria-label={railOpen ? 'Hide sidebar' : 'Show sidebar'}
      >
        <PanelIcon />
      </button>
      <div className="titlebar-path" title={session?.cwd || 'No folder selected'}>
        {session?.cwd || 'No folder selected'}
      </div>
      <div className="titlebar-right">
        <ModelPicker
          variant="chip"
          value={session?.model}
          state={modelState}
          disabled={!session}
          onOpen={onOpenModels}
          onSelect={onSelectModel}
        />
        <ThinkingPicker
          variant="chip"
          value={session?.thinking}
          levels={thinkingLevels}
          disabled={!session}
          onSelect={onSelectThinking}
        />
        <div className={`status-pill ${status}`} title={statusTitle} aria-label={statusTitle}>
          <span className="status-dot" aria-hidden="true" />
          <span className="status-text">{statusLabel}</span>
        </div>
      </div>
    </header>
  );
}