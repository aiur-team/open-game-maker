import { useState, type ReactNode } from 'react';

import { Icon } from '../../../../components/Icon';
import { GlassSegmented } from '../../../../components/glass';

export type Status = 'preferred' | 'use' | 'discouraged' | 'deprecated';
export type Entry = {
  id: string;
  name: string;
  status: Status;
  /** When to use it, or what to use instead. */
  rule: string;
  importLine: string;
  /** Library exports this entry covers. */
  exports: string[];
  /** Glass (chrome) or flat (content). */
  material: 'glass' | 'flat';
  demo?: () => ReactNode;
};
export type Collection = { id: string; title: string; rule: string; entries: Entry[] };

export const lib = (...names: string[]) => `import { ${names.join(', ')} } from '../components/glass';`;

export function Row({ children }: { children: ReactNode }) {
  return <div className="ui-demo-row">{children}</div>;
}

export function SegmentedDemo({ label, rim }: { label: string; rim?: 'line' | 'glass' }) {
  const [value, setValue] = useState('a');
  return (
    <GlassSegmented
      label={label}
      rim={rim}
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'a', label: 'Games' },
        { value: 'b', label: 'Reviews' },
        { value: 'c', label: 'Activity' },
      ]}
    />
  );
}

export function ActivityViewsDemo() {
  const [value, setValue] = useState('list');
  return (
    <GlassSegmented
      label="View"
      appearance="icons"
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'list', label: <Icon name="activityList" />, ariaLabel: 'List' },
        { value: 'board', label: <Icon name="activityBoard" />, ariaLabel: 'Board' },
        { value: 'timeline', label: <Icon name="activityTimeline" />, ariaLabel: 'Timeline' },
      ]}
    />
  );
}

export function ActivityColumnsDemo() {
  const [value, setValue] = useState('active');
  return (
    <GlassSegmented
      label="Columns"
      appearance="dots"
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'active', label: null, ariaLabel: 'Needs you and Working' },
        { value: 'later', label: null, ariaLabel: 'Next and Completed' },
      ]}
    />
  );
}
