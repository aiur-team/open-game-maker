import { GlassButton } from '../glass';

/** An empty list; one of a game's allowed assets leads to all of them. */
export const NoAssets = ({ onAll }: { onAll?: () => void }) => (
  <p>
    No assets found.{' '}
    {onAll && (
      <GlassButton size="sm" onClick={onAll}>
        All assets
      </GlassButton>
    )}
  </p>
);
