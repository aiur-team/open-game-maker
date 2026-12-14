import type { CSSProperties } from 'react';

import { Icon } from '../../components/Icon';
import type { Option } from './options';

/** Marks a style the picked genre's use tags promote (#1540): the genre's own icon, named for screen readers. */
export function SuggestedBadge({ genre }: { genre: Option }) {
  return (
    <span
      className="new-suggested-badge"
      role="img"
      aria-label={`Suggested for ${genre.label}`}
      style={{ '--option-color': `var(--option-${genre.id}, var(--new-color))` } as CSSProperties}
    >
      <Icon name={genre.id} />
    </span>
  );
}
