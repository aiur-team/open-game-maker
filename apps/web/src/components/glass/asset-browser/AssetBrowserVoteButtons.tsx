import { CatalogueIcon } from '../CatalogueIcon';
import { GlassOrb } from '../Glass';
import type { AssetBrowserVote } from './types';

const thumbs = [
  { value: 'want', label: 'Thumbs up', icon: 'like', tone: 'go' },
  { value: 'avoid', label: 'Thumbs down', icon: 'dislike', tone: 'danger' },
] as const;

/** Both thumbs look the same until one is chosen: only a coloured background says "selected". */
export function AssetBrowserVoteButtons({
  vote,
  target,
  canAllow = true,
  disabled,
  onVote,
}: {
  vote?: AssetBrowserVote;
  /** What the thumbs rate, for screens that show more than one pair. */
  target?: string;
  canAllow?: boolean;
  disabled?: boolean;
  onVote(vote: AssetBrowserVote): void;
}) {
  return thumbs.map(({ value, label, icon, tone }) => (
    <GlassOrb
      key={value}
      aria-label={target ? `${label} on ${target}` : label}
      aria-pressed={vote === value}
      tone={vote === value ? tone : 'glass'}
      disabled={disabled || (value === 'want' && !canAllow)}
      onClick={() => onVote(value)}
    >
      <CatalogueIcon name={icon} />
    </GlassOrb>
  ));
}
