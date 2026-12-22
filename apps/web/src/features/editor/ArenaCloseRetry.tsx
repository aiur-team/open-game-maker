import { GlassButton } from '../../components/glass';
import { useArenaButtonFocus } from './ArenaPanel';

/** Stands in for the mode switch while the arena could not close. */
export function ArenaCloseRetry({ disabled, onRetry }: { disabled: boolean; onRetry(): void }) {
  const focus = useArenaButtonFocus(!disabled, true);
  return (
    <GlassButton {...focus} disabled={disabled} onClick={onRetry}>
      Retry arena close
    </GlassButton>
  );
}
