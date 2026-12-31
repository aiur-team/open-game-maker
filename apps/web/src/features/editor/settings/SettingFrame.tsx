import { useRef, type ComponentProps, type HTMLAttributes, type ReactNode } from 'react';

import type { ControlDecl } from '@ogm/contracts/browser';

import { GlassDevControl, type GlassSlider } from '../../../components/glass';
import type { ControlContext } from '../Inspector';
import { useEditorShell } from '../shell';

export type SettingRowProps = {
  context: ControlContext;
  disabled?: boolean;
  /** It differs from the game's own value. */
  changed?: boolean;
  /** Goes back to the game's own value. */
  onReset?(): void;
  resetDisabled?: boolean;
  /** Its way back is a button beside the value, as in prototypes/ui/editor-properties. */
  hasButton?: boolean;
  /** While Compare is held: what players have, shown in its place. */
  compared?: { value: unknown };
};

type Reset = NonNullable<ComponentProps<typeof GlassDevControl>['reset']>;

export type SliderState = Pick<ComponentProps<typeof GlassSlider>, 'changed' | 'reset'>;
/** As V2SettingsArena draws it: a changed value is yellow, with nothing beside it, so the value takes the change back. */
export const sliderState = (changed?: boolean, reset?: Reset, hasButton?: boolean): SliderState => ({
  changed,
  reset: reset && { ...reset, by: hasButton ? undefined : 'value' },
});

/** The name of a setting, its input and, once it is changed, the way back. */
export function SettingFrame({
  context: { control },
  changed,
  onReset,
  resetDisabled,
  compared,
  children,
  ...handlers
}: Omit<SettingRowProps, 'disabled' | 'context' | 'hasButton'> &
  Omit<HTMLAttributes<HTMLDivElement>, 'onReset' | 'children'> & {
    context: { control: Pick<ControlDecl, 'label' | 'applies' | 'next'> };
    /** A function draws the way back itself: a slider's changed value is its reset. */
    children: ReactNode | ((reset: Reset | undefined) => ReactNode);
  }) {
  const { manifest } = useEditorShell().editor;
  const row = useRef<HTMLDivElement>(null);
  const { applies, next = manifest.editor?.next } = control;
  const note = applies === 'restart' ? 'Restart' : applies === 'next' ? next : undefined;
  const reset = onReset && {
    label: `Reset ${control.label}`,
    disabled: resetDisabled,
    onReset() {
      onReset();
      /* The button goes away with the change, and a controller would lose its place. */
      row.current?.querySelector<HTMLElement>('input:not([type="text"]), select, button')?.focus();
    },
  };
  return (
    <div className="host" ref={row} {...handlers}>
      <GlassDevControl
        label={control.label}
        note={note}
        changed={changed}
        compared={compared && true}
        reset={typeof children === 'function' ? undefined : reset}
      >
        {typeof children === 'function' ? children(compared ? undefined : reset) : children}
      </GlassDevControl>
    </div>
  );
}
