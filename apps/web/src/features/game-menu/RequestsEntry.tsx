import type { ComponentProps } from 'react';

import { GlassMenuItem, GlassStatus } from '../../components/glass';
import { Icon } from '../../components/Icon';

/** The menu's row that leads to the requests, with how many wait there. */
export function RequestsEntry({
  count,
  ...props
}: { count: number } & Pick<ComponentProps<typeof GlassMenuItem>, 'ref' | 'onClick'>) {
  return (
    <GlassMenuItem
      {...props}
      className="studio-reviews-entry"
      aria-label={`Requests, ${count} open`}
      data-none={count === 0 || undefined}
    >
      <span className="studio-reviews-entry-icon">
        <Icon name="request" />
      </span>
      <strong>Requests</strong>
      {count > 0 && <GlassStatus tone="you">{count}</GlassStatus>}
      <Icon name="caretRight" />
    </GlassMenuItem>
  );
}
