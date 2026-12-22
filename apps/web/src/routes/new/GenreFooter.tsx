import { GlassSelectionDots } from '../../components/glass';
import { NewGameActions } from './NewGameFrame';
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
        <NewGameActions onSkip={onSkip} onNext={onNext} />
      </div>
    </footer>
  );
}
