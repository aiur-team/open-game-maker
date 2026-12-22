import { Icon } from '../../components/Icon';
import { GlassOrb, GlassPane } from '../../components/glass';

export function ActivityError({ text, onRetry }: { text: string; onRetry(): void }) {
  return (
    <GlassPane className="activity-error" role="alert">
      <Icon name="bug" />
      <span>{text}</span>
      <GlassOrb size="sm" aria-label="Retry" onClick={onRetry}>
        <Icon name="replay" />
      </GlassOrb>
    </GlassPane>
  );
}
