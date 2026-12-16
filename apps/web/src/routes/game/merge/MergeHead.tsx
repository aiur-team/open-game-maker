import { Icon } from '../../../components/Icon';
import { GlassOrb, GlassPinnedNav } from '../../../components/glass';

export function MergeHead({ onBack }: { onBack(): void }) {
  return (
    <GlassPinnedNav className="versioning-head">
      <GlassOrb size="sm" aria-label="Back" onClick={onBack}>
        <Icon name="caretLeft" />
      </GlassOrb>
      <h1 id="merge-title">Merge versions</h1>
    </GlassPinnedNav>
  );
}
