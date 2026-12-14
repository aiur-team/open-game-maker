import type { ComponentProps } from 'react';

import { GlassSegmented } from '../../components/glass';
import { GlassDevPanel } from '../../components/glass/GlassDevPanel';
import './dev-panel.css';

type DevPanelProps = Omit<ComponentProps<typeof GlassDevPanel>, 'headerControls' | 'className'> & {
  /** Before/after split over the game; the toggle shows only while the panel has unsaved changes. */
  compare?: { on: boolean; onChange(on: boolean): void };
};

/** The shared frame for a game-declared editor panel. */
export function DevPanel({ compare, ...props }: DevPanelProps) {
  return (
    <GlassDevPanel
      {...props}
      className="dev-panel"
      headerControls={
        compare && props.changed > 0 ? (
          <GlassSegmented
            label="Compare"
            value={compare.on ? 'split' : 'off'}
            options={[
              { value: 'split', label: 'Split' },
              { value: 'off', label: 'Off' },
            ]}
            onValueChange={(value) => compare.onChange(value === 'split')}
          />
        ) : null
      }
    />
  );
}
