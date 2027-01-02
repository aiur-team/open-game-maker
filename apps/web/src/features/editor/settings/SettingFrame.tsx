import { useEffect, useRef, type ComponentProps, type HTMLAttributes, type ReactNode } from 'react';

import type { ControlDecl } from '@ogm/contracts/browser';

import { GlassDevControl, type GlassSlider } from '../../../components/glass';
import { hailSeen, useHailed } from '../chat-context/show-request';
import type { ControlContext } from '../control-context';
import { useEditorShell } from '../shell';

export type SettingRowProps = {
  context: ControlContext;
  disabled?: boolean;
  /** It differs from the game's own value. */
  changed?: boolean;
  /** The value of the version players have, or of the build without one. */
  shipped?: unknown;
  /** Goes back to the game's own value. */
  onReset?(): void;
  resetDisabled?: boolean;
  /** While Compare is held: what players have, shown in its place. */
  compared?: { value: unknown };
};

const INPUT = 'input:not([type="text"]), select, button';
type Reset = NonNullable<ComponentProps<typeof GlassDevControl>['reset']>;

export type SliderState = Pick<ComponentProps<typeof GlassSlider>, 'changed' | 'reset' | 'was'>;
/** The name of a setting, its input and, once it is changed, the way back. */
export function SettingFrame({
  context: { control },
  changed,
  onReset,
  resetDisabled,
  compared,
  wide,
  children,
  ...handlers
}: Omit<SettingRowProps, 'disabled' | 'context' | 'shipped'> &
  Omit<HTMLAttributes<HTMLDivElement>, 'onReset' | 'children'> & {
    context: { control: Pick<ControlDecl, 'label' | 'applies' | 'next'> & Partial<Pick<ControlDecl, 'id'>> };
    /** See `GlassDevControl`. */
    wide?: ComponentProps<typeof GlassDevControl>['wide'];
    /** A function draws the way back itself: a slider has it beside its value. */
    children: ReactNode | ((reset: Reset | undefined) => ReactNode);
  }) {
  const { manifest } = useEditorShell().editor;
  const row = useRef<HTMLDivElement>(null);
  const { applies, next = manifest.editor?.next } = control;
  const note = applies === 'restart' ? 'Restart' : applies === 'next' ? next : undefined;
  /* A button of the chat opened it (#4461). */
  const hailed = useHailed(({ control: id, at }) => (id !== undefined && id === control.id ? at : undefined));
  useEffect(() => {
    if (hailed === undefined) return;
    hailSeen();
    row.current?.querySelector<HTMLElement>(INPUT)?.focus({ preventScroll: true });
    /* The row itself has no box (`display: contents`). */
    row.current?.firstElementChild?.scrollIntoView?.({ block: 'center' });
  }, [hailed]);
  const reset = onReset && {
    label: `Reset ${control.label}`,
    disabled: resetDisabled,
    onReset() {
      onReset();
      /* The button goes away with the change, and a controller would lose its place. */
      row.current?.querySelector<HTMLElement>(INPUT)?.focus();
    },
  };
  return (
    <div className="host" ref={row} data-hailed={hailed !== undefined || undefined} {...handlers}>
      <GlassDevControl
        label={control.label}
        note={note}
        changed={changed}
        compared={compared && true}
        wide={wide}
        reset={typeof children === 'function' ? undefined : reset}
      >
        {typeof children === 'function' ? children(compared ? undefined : reset) : children}
      </GlassDevControl>
    </div>
  );
}
