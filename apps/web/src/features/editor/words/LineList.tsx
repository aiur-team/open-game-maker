import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import { oneLine } from '@ogm/design-log/browser';

import { GlassBoardButton, GlassTextarea } from '../../../components/glass';
import { GlassControlReset } from '../../../components/glass/GlassForms';
import '../../../components/glass/glass-editor-lines.css';
import { EditorIcon } from '../shell/icons';
import type { LineGroup, LineRow } from './lines';

/* What changed texts look like (prototypes/ui/editor-words). Nothing here knows the game or where the texts go. */

/** Letters left are shown from here on. */
const FEW_LEFT = 20;

/** Whose lines to see. Pressed again, a lit name gives everybody's back. */
export function Speakers({
  names,
  picked,
  onPick,
}: {
  names: readonly string[];
  picked?: string;
  onPick(name: string | undefined): void;
}) {
  /* A tapped thing without a speaker has its own name here, or there would be no way back to all lines. */
  const all = picked === undefined || names.includes(picked) ? names : [picked, ...names];
  if (!all.length) return null;
  return (
    <div className="who" role="group" aria-label="Who speaks">
      {all.map((name) => (
        <GlassBoardButton
          key={name}
          aria-pressed={name === picked}
          onClick={() => onPick(name === picked ? undefined : name)}
        >
          <span>
            {name}
            {name === picked ? <EditorIcon name="close" size={14} stroke={2.4} /> : null}
          </span>
        </GlassBoardButton>
      ))}
    </div>
  );
}

/** The texts in their groups. `open` is the one being written, drawn by `children`. */
export function LineList({
  groups,
  open,
  disabled,
  onOpen,
  onReset,
  children,
}: {
  groups: readonly LineGroup[];
  open?: string;
  disabled?: boolean;
  onOpen(row: LineRow): void;
  onReset(row: LineRow): void;
  children(row: LineRow, by: string | undefined): ReactNode;
}) {
  return groups.map(({ title, rows }, index) => (
    <section key={title ?? index} aria-label={title}>
      {title ? <h3 className="cap">{title}</h3> : null}
      <div className="said">
        {rows.map((row) => {
          /* The group says whose the others are. */
          const by = row.speaker === title ? undefined : row.speaker;
          return row.id === open ? (
            <div className="one open" key={row.id} data-line={row.id} data-changed={row.changed || undefined}>
              {children(row, by)}
            </div>
          ) : (
            <div className="one" key={row.id} data-line={row.id} data-changed={row.changed || undefined}>
              <GlassBoardButton className="text" disabled={disabled} onClick={() => onOpen(row)}>
                {by ? <span className="by">{by}</span> : null}
                <WithSlots text={row.text} />
              </GlassBoardButton>
              {row.silent ? (
                <span className="mute" role="img" aria-label="The recording says the old words">
                  <EditorIcon name="silent" size={20} />
                </span>
              ) : null}
              {row.changed ? (
                <GlassControlReset label="Reset this line" disabled={disabled} onReset={() => onReset(row)} />
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  ));
}

/** The text as written: `<b>` is four letters, and only what the game fills in looks different. */
const WithSlots = ({ text }: { text: string }) =>
  text.split(/(\{[^{}\s]+\})/).map((part, index) =>
    index % 2 ? (
      <span className="slot" key={index}>
        {part}
      </span>
    ) : (
      part
    ),
  );

/** A press on a button beside the field leaves the keyboard open. */
const keepFocus = (event: PointerEvent) => event.preventDefault();

/** The one line being written. */
export function LineField({
  text,
  max,
  slots,
  by,
  rows,
  focus,
  disabled,
  onText,
  onDone,
  onReset,
  onShow,
}: {
  text: string;
  max: number;
  /** What the game fills in, each with a button that puts it in again. */
  slots: readonly string[];
  /** Who says it, where the list doesn't say so already. */
  by?: string;
  rows: number;
  /** Write at once. */
  focus: boolean;
  disabled?: boolean;
  onText(text: string): void;
  onDone(): void;
  onReset?(): void;
  /** Shows it in the game. */
  onShow?(): void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number>(undefined);
  useLayoutEffect(() => {
    if (caret.current === undefined) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  });
  const left = Math.max(0, max - text.length);
  const putIn = (slot: string) => {
    const { selectionStart: from, selectionEnd: to } = field.current!;
    /* Without room it would push out the end of the line. */
    if (text.length - (to - from) + slot.length > max) return;
    caret.current = from + slot.length;
    onText(text.slice(0, from) + slot + text.slice(to));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    /* Enter that picks a word of an input method is not the end of the line. */
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onDone();
  };
  return (
    <>
      {by ? <span className="by">{by}</span> : null}
      <GlassTextarea
        ref={field}
        rows={rows}
        aria-label={by ?? 'Line'}
        enterKeyHint="done"
        data-full={left === 0 || undefined}
        value={text}
        disabled={disabled}
        autoFocus={focus}
        onChange={({ currentTarget }) => {
          const next = oneLine(currentTarget.value, max);
          if (next !== currentTarget.value)
            caret.current = Math.min(currentTarget.selectionStart - (currentTarget.value.length - next.length), max);
          onText(next);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="foot" onPointerDown={keepFocus}>
        {slots.map((slot) => (
          <GlassBoardButton
            className="put-in"
            key={slot}
            aria-label={`Put ${slot} in`}
            disabled={disabled}
            onClick={() => putIn(slot)}
          >
            <span>{slot}</span>
          </GlassBoardButton>
        ))}
        {left <= FEW_LEFT ? (
          <span className="left" data-none={left === 0 || undefined} aria-label={`${left} letters left`}>
            {left}
          </span>
        ) : (
          <span className="sp" />
        )}
        {onReset ? <GlassControlReset label="Reset this line" disabled={disabled} onReset={onReset} /> : null}
        {onShow ? (
          <GlassBoardButton className="show" aria-label="Show in the game" onClick={onShow}>
            <EditorIcon name="eye" size={22} />
          </GlassBoardButton>
        ) : null}
      </div>
    </>
  );
}
