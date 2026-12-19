import type { ComponentProps } from 'react';
import type { GameManifest } from '@ogm/contracts/browser';

import { GlassSegmented } from '../../components/glass';
import { GlassDevPanel } from '../../components/glass/GlassDevPanel';
import './dev-panel.css';

type Panel = NonNullable<GameManifest['editorPanels']>[number];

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

/** A panel's actions by group, first declaration of each id only. */
export function groupActions(actions: NonNullable<Panel['actions']>) {
  const groups = new Map<string, NonNullable<Panel['actions']>>();
  const seen = new Set<string>();
  for (const action of actions) {
    if (seen.has(action.id)) continue;
    seen.add(action.id);
    const group = action.group || 'Actions';
    groups.set(group, [...(groups.get(group) ?? []), action]);
  }
  return groups;
}
