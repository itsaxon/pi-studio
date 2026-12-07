import { useState } from 'react';
import type { ToolCall } from '@shared/types';
import { prettyValue, safeText, summarizeInput } from '../utils';
import { ChevronRightIcon } from './Icons';

type ToolStatus = NonNullable<ToolCall['status']>;

function resolveStatus(call: ToolCall): ToolStatus {
  if (
    call.status === 'pending' ||
    call.status === 'running' ||
    call.status === 'ok' ||
    call.status === 'error'
  ) {
    return call.status;
  }
  if (call.error) return 'error';
  if (call.output) return 'ok';
  return 'pending';
}

export default function ToolRow({ call }: { call: ToolCall }) {
  const [expanded, setExpanded] = useState(false);

  const status = resolveStatus(call);
  const name = call.name || 'tool';
  const summary = summarizeInput(call.input);
  const output = typeof call.output === 'string' ? call.output : safeText(call.output);
  const input = prettyValue(call.input);
  const error = safeText(call.error);

  return (
    <div className={`tool-item${expanded ? ' expanded' : ''}`}>
      <button
        type="button"
        className="tool-head"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        title={summary || name}
      >
        <span className={`tool-dot tool-dot-${status}`} aria-hidden="true" />
        <span className="tool-name">{name}</span>
        <span className="tool-summary">{summary}</span>
        {status === 'running' ? (
          <span className="tool-dots" aria-label="Running">
            <i />
            <i />
            <i />
          </span>
        ) : null}
        <ChevronRightIcon className="tool-chevron" />
      </button>
      {error ? <div className="tool-error">{error}</div> : null}
      {expanded ? (
        <div className="tool-body">
          {input ? (
            <div className="tool-field">
              <div className="tool-label">Input</div>
              <pre>{input}</pre>
            </div>
          ) : null}
          {output ? (
            <div className="tool-field">
              <div className="tool-label">Output</div>
              <pre>{output}</pre>
            </div>
          ) : null}
          {!input && !output ? (
            <div className="tool-empty">No details reported for this call yet.</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}