import { GlassButton } from '../../components/glass';
import './play-failure.css';

/** What stopped the game, by the frame's error code. A refused change says so beside its setting. */
const REASONS: Record<string, string | undefined> = {
  'runtime-unsupported': 'This game isn’t available to play here yet.',
  'runtime-out-of-memory': 'This device doesn’t have enough memory to run this game.',
  'ready-timeout': 'The game took too long to start.',
  'first-frame-stalled': 'The game took too long to start.',
  'load-stalled': 'The game took too long to start.',
  apply_failed: undefined,
};
/** Trying again would end the same way. */
const FINAL = new Set(['runtime-unsupported', 'runtime-out-of-memory']);

/** Stands in for a game that did not start or stopped, with what happened in plain words and a way on. */
export function PlayFailure({ code = '', onRetry }: { code?: string; onRetry(): void }) {
  const reason = code in REASONS ? REASONS[code] : 'The game could not load.';
  return (
    <div className="screen-error" role="alert">
      {reason ? <p>{reason}</p> : null}
      {FINAL.has(code) ? null : (
        <GlassButton tone="go" onClick={onRetry}>
          Try again
        </GlassButton>
      )}
    </div>
  );
}
