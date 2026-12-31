import { GamepadPoller, TEXT_ENTRY_CLOSED_EVENT } from '@gm/host';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { GlassButton, GlassRow, GlassSheet } from '../../components/glass';
import './controller-keyboard.css';

type TextField = HTMLInputElement | HTMLTextAreaElement;
type Entry = { field: TextField; value: string; start: number; end: number; numeric: boolean; decimal: boolean };

const letters = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '@._+-'];
const symbols = ['1234567890', "!#$%&'*/=?", '^`{|}~"():', ';,<>[]\\', '@._+-'];
const digits = ['123', '456', '789', '0'];

function textField(target: EventTarget | null): target is TextField {
  if (target instanceof HTMLTextAreaElement) return !target.disabled && !target.readOnly;
  return (
    target instanceof HTMLInputElement &&
    !target.disabled &&
    !target.readOnly &&
    ['text', 'email', 'search', 'tel', 'url', 'password', 'number'].includes(target.type)
  );
}

function updateField(field: TextField, value: string) {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

export function ControllerKeyboard() {
  const [entry, setEntry] = useState<Entry>();
  const [shift, setShift] = useState(false);
  const [showSymbols, setShowSymbols] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  const titleId = useId();

  useEffect(() => {
    function open(event: KeyboardEvent) {
      const target = event.composedPath()[0];
      if (event.key !== 'Enter' || !('ogmGamepad' in event) || event.defaultPrevented || !textField(target)) return;
      const field = target;
      event.preventDefault();
      event.stopPropagation();
      flushSync(() => {
        setShift(false);
        setShowSymbols(false);
        setEntry({
          field,
          value: field.value,
          start: field.selectionStart ?? field.value.length,
          end: field.selectionEnd ?? field.value.length,
          numeric: field.inputMode === 'numeric' || field.inputMode === 'decimal' || field.type === 'number',
          decimal: field.inputMode === 'decimal' || field.type === 'number',
        });
      });
    }
    document.addEventListener('keydown', open, true);
    return () => document.removeEventListener('keydown', open, true);
  }, []);

  useLayoutEffect(() => {
    if (!entry) return;
    const field = entry.field;
    const gamepads = new GamepadPoller({ document });
    const release = gamepads.captureSnapshots(() => {});
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      release();
      document.dispatchEvent(new Event(TEXT_ENTRY_CLOSED_EVENT));
      if (field.isConnected) field.focus();
    };
  }, [entry?.field]);

  useLayoutEffect(() => {
    const marker = caret.current;
    const preview = marker?.parentElement?.parentElement;
    if (!marker || !preview) return;
    const keepVisible = () => {
      const bounds = preview.getBoundingClientRect();
      const cursor = marker.getBoundingClientRect();
      if (cursor.left < bounds.left + 12) preview.scrollLeft += cursor.left - bounds.left - 12;
      else if (cursor.right > bounds.right - 12) preview.scrollLeft += cursor.right - bounds.right + 12;
      if (cursor.top < bounds.top + 8) preview.scrollTop += cursor.top - bounds.top - 8;
      else if (cursor.bottom > bounds.bottom - 8) preview.scrollTop += cursor.bottom - bounds.bottom + 8;
    };
    keepVisible();
    window.addEventListener('resize', keepVisible);
    return () => window.removeEventListener('resize', keepVisible);
  }, [entry?.field, entry?.value, entry?.end]);

  if (!entry) return null;

  const edit = (text: string, remove = false) => {
    setEntry((current) => {
      if (!current) return current;
      let { start, end } = current;
      if (remove && start === end && start > 0) start -= [...current.value.slice(0, start)].at(-1)?.length ?? 0;
      const value = current.value.slice(0, start) + text + current.value.slice(end);
      if (current.field.maxLength >= 0 && value.length > current.field.maxLength) return current;
      end = start + text.length;
      return { ...current, value, start: end, end };
    });
  };
  const close = (commit: boolean) => {
    flushSync(() => {
      if (commit && entry.field.isConnected) updateField(entry.field, entry.value);
      setEntry(undefined);
    });
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' || event.key === 'GamepadStart') {
      event.preventDefault();
      event.stopPropagation();
      close(event.key === 'GamepadStart');
    } else if (event.key === 'Tab') {
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if ((event.shiftKey && index <= 0) || (!event.shiftKey && index === buttons.length - 1)) {
        event.preventDefault();
        (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
      }
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      edit('', true);
    }
  };
  const rows = entry.numeric
    ? entry.decimal
      ? ['123', '456', '789', '-0.']
      : digits
    : showSymbols
      ? symbols
      : letters;
  const shown =
    entry.field instanceof HTMLInputElement && entry.field.type === 'password'
      ? '•'.repeat(entry.value.length)
      : entry.value;
  return createPortal(
    <div
      className="ogm-glass-scrim controller-keyboard-shade"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
    >
      <GlassSheet
        ref={dialog}
        className={`controller-keyboard${entry.numeric ? ' controller-keyboard-numeric' : ''}`}
        modalTitleId={titleId}
        data-controller-keyboard
        onKeyDown={onKeyDown}
      >
        <strong>
          {entry.field.labels?.[0]?.textContent ||
            entry.field.getAttribute('aria-label') ||
            (entry.numeric ? 'Enter code' : 'Enter text')}
        </strong>
        <span id={titleId} className="sr">
          {entry.numeric ? 'Numeric keyboard' : 'Keyboard'}
        </span>
        <GlassRow className="controller-keyboard-value">
          <output aria-live="polite">
            {shown.slice(0, entry.end)}
            <span ref={caret} aria-hidden="true" />
            {shown.slice(entry.end)}
          </output>
        </GlassRow>
        <div className="controller-keyboard-rows">
          {rows.map((row, index) => (
            <div className="controller-keyboard-row" key={row}>
              {[...row].map((character) => {
                const label = shift && !showSymbols ? character.toUpperCase() : character;
                return (
                  <GlassButton key={`${index}-${character}`} size="sm" onClick={() => edit(label)}>
                    {label}
                  </GlassButton>
                );
              })}
            </div>
          ))}
          {!entry.numeric && entry.field.type !== 'email' && (
            <div className="controller-keyboard-row">
              <GlassButton size="sm" onClick={() => edit(' ')}>
                Space
              </GlassButton>
            </div>
          )}
        </div>
        <div className="controller-keyboard-actions">
          {!entry.numeric && (
            <GlassButton pressed={shift} onClick={() => setShift(!shift)}>
              Shift
            </GlassButton>
          )}
          {!entry.numeric && (
            <GlassButton pressed={showSymbols} onClick={() => setShowSymbols(!showSymbols)}>
              Symbols
            </GlassButton>
          )}
          {entry.field instanceof HTMLTextAreaElement && <GlassButton onClick={() => edit('\n')}>New line</GlassButton>}
          <GlassButton onClick={() => close(false)}>Cancel</GlassButton>
          <GlassButton onClick={() => edit('', true)}>Delete</GlassButton>
          <GlassButton tone="go" onClick={() => close(true)}>
            Done
          </GlassButton>
        </div>
      </GlassSheet>
    </div>,
    document.body,
  );
}
