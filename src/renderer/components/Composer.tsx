import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ModelMenuState } from '../ui-types';
import { ArrowUpIcon, StopIcon } from './Icons';
import { ModelPicker, ThinkingPicker } from './Pickers';

const MAX_TEXTAREA_HEIGHT = 220;

type ComposerProps = {
  value: string;
  onChange(value: string): void;
  onSend(text: string): void;
  onAbort(): void;
  disabled: boolean;
  running: boolean;
  placeholder: string;
  modelValue?: string;
  modelState?: ModelMenuState;
  onOpenModels(): void;
  onSelectModel(value: string): void;
  thinkingValue?: string;
  thinkingLevels: string[];
  onSelectThinking(level: string): void;
};

export type ComposerHandle = {
  focus(): void;
};

const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(props, ref) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        textareaRef.current?.focus();
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    const next = Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT);
    element.style.height = `${next}px`;
    element.style.overflowY = element.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
  }, [props.value, props.disabled]);

  const canSend =
    !props.disabled && !props.running && props.value.trim().length > 0;

  const submit = () => {
    if (canSend) props.onSend(props.value);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    const native = event.nativeEvent as KeyboardEvent & { keyCode?: number };
    if (native.isComposing || native.keyCode === 229) return;
    // Enter always means "send" (never a surprise newline), even mid-turn.
    event.preventDefault();
    submit();
  };

  const hint = props.running
    ? 'Esc to stop'
    : props.disabled
      ? ''
      : 'Enter to send · Shift+Enter for newline';

  return (
    <div className="composer-wrap">
      <div className={`composer${props.disabled ? ' is-disabled' : ''}`}>
        <textarea
          ref={textareaRef}
          rows={1}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={onKeyDown}
          disabled={props.disabled}
          placeholder={props.placeholder}
          aria-label="Message pi"
          spellCheck={false}
        />
        <div className="composer-footer">
          <div className="composer-pickers">
            <ModelPicker
              variant="mini"
              value={props.modelValue}
              state={props.modelState}
              disabled={props.disabled}
              onOpen={props.onOpenModels}
              onSelect={props.onSelectModel}
            />
            <ThinkingPicker
              variant="mini"
              value={props.thinkingValue}
              levels={props.thinkingLevels}
              disabled={props.disabled}
              onSelect={props.onSelectThinking}
            />
          </div>
          <span className="composer-hint">{hint}</span>
          {props.running ? (
            <button
              type="button"
              className="send-btn is-stop"
              onClick={props.onAbort}
              title="Stop (Esc)"
              aria-label="Stop"
            >
              <StopIcon />
            </button>
          ) : (
            <button
              type="button"
              className="send-btn"
              onClick={submit}
              disabled={!canSend}
              title="Send (Enter)"
              aria-label="Send"
            >
              <ArrowUpIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

export default Composer;