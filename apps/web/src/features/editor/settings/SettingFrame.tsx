import { useRef, type HTMLAttributes, type ReactNode } from 'react';

import { GlassDevControl } from '../../../components/glass';
import type { ControlContext } from '../Inspector';

export type SettingRowProps = {
  context: ControlContext;
  disabled?: boolean;
  /** It differs from the game's own value. */
  changed?: boolean;
  /** Goes back to the game's own value. */
  onReset?(): void;
  resetDisabled?: boolean;
};

/** The name of a setting, its input and, once it is changed, the way back. */
export function SettingFrame({
  context: { control },
  changed,
  onReset,
  resetDisabled,
  children,
  ...handlers
}: Omit<SettingRowProps, 'disabled'> & Omit<HTMLAttributes<HTMLDivElement>, 'onReset'> & { children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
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
      <GlassDevControl label={control.label} changed={changed} reset={reset}>
        {children}
      </GlassDevControl>
    </div>
  );
}
