import { GlassBoardButton } from '../../../components/glass';
import { goAcross } from '../settings/keys';
import { EditorIcon } from '../shell/icons';
import { SPEEDS, type PlayTime } from './time';

/** Beside the folded button it is a round one of the bar, in the panel one of its own. */
export function PauseButton({ time, className, onGoOn }: { time: PlayTime; className: string; onGoOn(): void }) {
  const { paused } = time;
  return (
    <GlassBoardButton
      className={paused ? `${className} on` : className}
      aria-label={paused ? 'Go on' : 'Pause'}
      aria-pressed={paused}
      onClick={({ currentTarget }) => {
        if (paused) {
          time.goOn();
          return onGoOn();
        }
        time.pause();
        /* A finger focuses no button in Safari, and a controller goes on from here. */
        currentTarget.focus({ preventScroll: true });
      }}
    >
      <EditorIcon name={paused ? 'play' : 'pause'} size={20} />
    </GlassBoardButton>
  );
}

type TimeRowProps = { time?: PlayTime; again?: () => void; onGoOn(): void };

/** Pause, one step, the speed of the test and the same play again, from prototypes/ui/editor-time. */
export function TimeRow({ time, again, onGoOn }: TimeRowProps) {
  if (!time && !again) return null;
  return (
    <div className="time" role="group" aria-label="Time" onKeyDown={goAcross}>
      {time ? (
        <>
          <PauseButton time={time} className="gb round" onGoOn={onGoOn} />
          {time.paused ? (
            <GlassBoardButton className="gb round" aria-label="One step" onClick={time.step}>
              <EditorIcon name="step" size={18} />
            </GlassBoardButton>
          ) : null}
          <div className="seg" role="group" aria-label="Speed">
            {SPEEDS.map(({ rate, sign, name }) => (
              <GlassBoardButton
                key={rate}
                aria-label={name}
                aria-pressed={rate === time.speed}
                onClick={() => time.setSpeed(rate)}
              >
                {sign}
              </GlassBoardButton>
            ))}
          </div>
        </>
      ) : null}
      {again ? (
        <GlassBoardButton className="gb round again" aria-label="Again" onClick={again}>
          <EditorIcon name="again" size={18} />
        </GlassBoardButton>
      ) : null}
    </div>
  );
}
