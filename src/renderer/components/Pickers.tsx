import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ModelMenuState } from '../ui-types';
import { modelRef, shortModel } from '../utils';
import { CheckIcon, ChevronDownIcon } from './Icons';

type Variant = 'chip' | 'mini';

type DismissableRef = RefObject<HTMLElement | null>;

function useDismiss(open: boolean, ref: DismissableRef, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const node = ref.current;
      if (node && event.target instanceof Node && !node.contains(event.target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Escape closes the menu and must not also abort the running turn.
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, ref, close]);
}

type ModelPickerProps = {
  variant: Variant;
  value?: string;
  state?: ModelMenuState;
  disabled?: boolean;
  onOpen(): void;
  onSelect(value: string): void;
};

export function ModelPicker({
  variant,
  value,
  state,
  disabled,
  onOpen,
  onSelect,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const close = () => setOpen(false);
  useDismiss(open, wrapRef, close);

  const label = shortModel(value) || 'default';
  const toggle = () => {
    if (!open) onOpen();
    setOpen((current) => !current);
  };

  const items = state?.items ?? [];

  // With long model lists the current choice may start out of view.
  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const active = menu?.querySelector<HTMLElement>('.menu-item.active');
    if (!menu || !active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = Math.max(0, top - 4);
    else if (bottom > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = bottom - menu.clientHeight + 4;
    }
  }, [open, items.length]);

  return (
    <div className={`picker-wrap${open ? ' open' : ''}`} ref={wrapRef}>
      <button
        type="button"
        className={variant === 'chip' ? 'chip picker-chip' : 'mini-picker'}
        onClick={toggle}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Model: ${label}`}
        title={`Model: ${value || 'default'}`}
      >
        {variant === 'chip' ? <span className="chip-key">model</span> : null}
        <span className="picker-value">{label}</span>
        <ChevronDownIcon className="chev" />
      </button>
      {open ? (
        <div
          className={`menu ${variant === 'chip' ? 'menu-down' : 'menu-up'}`}
          role="menu"
          ref={menuRef}
        >
          <div className="menu-heading">Model</div>
          {!state || state.status === 'idle' || state.status === 'loading' ? (
            <div className="menu-empty">Loading models…</div>
          ) : null}
          {state?.status === 'unavailable' ? (
            <div className="menu-empty">{state.message ?? 'The model list is not available yet.'}</div>
          ) : null}
          {state?.status === 'error' ? (
            <div className="menu-empty menu-error">{state.message ?? 'Could not load models.'}</div>
          ) : null}
          {state?.status === 'ready' && items.length === 0 ? (
            <div className="menu-empty">No models reported by pi.</div>
          ) : null}
          {items.map((model, index) => {
            const reference = modelRef(model);
            const isCurrent = Boolean(
              value && (value === reference || value === model.id || value === model.name),
            );
            const name = model.name || model.id || 'Unnamed model';
            return (
              <button
                key={`${model.provider}:${model.id}:${model.name}:${index}`}
                type="button"
                className={`menu-item${isCurrent ? ' active' : ''}`}
                role="menuitemradio"
                aria-checked={isCurrent}
                onClick={() => {
                  onSelect(reference);
                  close();
                }}
                title={reference || name}
              >
                <span className="menu-item-text">
                  <span className="menu-item-label">{name}</span>
                  {model.provider ? <span className="menu-item-sub">{model.provider}</span> : null}
                </span>
                {isCurrent ? <CheckIcon className="check" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

type ThinkingPickerProps = {
  variant: Variant;
  value?: string;
  levels: string[];
  disabled?: boolean;
  onSelect(level: string): void;
};

export function ThinkingPicker({ variant, value, levels, disabled, onSelect }: ThinkingPickerProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const close = () => setOpen(false);
  useDismiss(open, wrapRef, close);

  const label = value || 'default';

  return (
    <div className={`picker-wrap${open ? ' open' : ''}`} ref={wrapRef}>
      <button
        type="button"
        className={variant === 'chip' ? 'chip picker-chip' : 'mini-picker'}
        onClick={() => setOpen((current) => !current)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Thinking level: ${label}`}
        title={`Thinking level: ${label}`}
      >
        {variant === 'chip' ? <span className="chip-key">thinking</span> : null}
        <span className="picker-value">{label}</span>
        <ChevronDownIcon className="chev" />
      </button>
      {open ? (
        <div className={`menu ${variant === 'chip' ? 'menu-down' : 'menu-up'}`} role="menu">
          <div className="menu-heading">Thinking level</div>
          {levels.map((level) => {
            const isCurrent = level === value;
            return (
              <button
                key={level}
                type="button"
                className={`menu-item${isCurrent ? ' active' : ''}`}
                role="menuitemradio"
                aria-checked={isCurrent}
                onClick={() => {
                  onSelect(level);
                  close();
                }}
              >
                <span className="menu-item-text">
                  <span className="menu-item-label">{level}</span>
                </span>
                {isCurrent ? <CheckIcon className="check" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}