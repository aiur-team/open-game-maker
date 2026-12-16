import { Icon } from '../../components/Icon';
import { GlassButton, GlassSelectionDots } from '../../components/glass';
import { STATIC_STEPS } from './options';

export function GenreFooter({ count, onSkip, onNext }: { count: number; onSkip(): void; onNext(): void }) {
  const { hint, max } = STATIC_STEPS.genre;
  return (
    <footer className="new-game-foot new-genre-foot">
      <div className="new-genre-capacity">
        <span>{hint}</span>
        <GlassSelectionDots count={count} max={max} />
      </div>
      <div className="new-genre-actions">
        <GlassButton material="catalogue" onClick={onSkip}>
          Skip
        </GlassButton>
        <GlassButton tone="info" aria-label="Next" onClick={onNext}>
          <Icon name="arrowRight" />
        </GlassButton>
      </div>
    </footer>
  );
}
