import type { ReactNode } from 'react';

import { GlassBoardButton, GlassBoardDots, GlassOrb, GlassPinnedNav, GlassStepDots } from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { STEP_ORDER, type StepKey } from './options';

/* The step shell copies the Ng* boards (NgLook.dc.html:16-21): `.glows` (GlowBackdrop canvas, the shipped port of
   glass.css 28-33), `.top` header, `.gb.round` Back, `.dots`. Boards whose root is `g cat phone rim` get `.rim`. */
const RIM_STEPS = new Set<StepKey>(['genre', 'vibe', 'world', 'players', 'adjust', 'sound']);

/** The boards' Skip/Next footer pair (NgLook.dc.html:21: `button.gb` Skip, `a.gb.acc` Next). */
export function NewGameActions({
  onSkip,
  onNext,
  nextDisabled,
  skipClassName = 'new-skip',
  nextClassName = 'new-next',
}: {
  onSkip?(): void;
  onNext(): void;
  nextDisabled?: boolean;
  skipClassName?: string;
  nextClassName?: string;
}) {
  return (
    <>
      {onSkip && (
        <GlassBoardButton className={`gb ${skipClassName}`} onClick={onSkip}>
          Skip
        </GlassBoardButton>
      )}
      <GlassBoardButton
        className={`gb acc ${nextClassName}`}
        aria-label="Next"
        disabled={nextDisabled}
        onClick={onNext}
      >
        <svg
          viewBox="0 0 24 24"
          width="24"
          height="24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </GlassBoardButton>
    </>
  );
}

function BoardChevron({ d, size = 20, stroke = 2 }: { d: string; size?: number; stroke?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/** The boards' Back arrow (NgLook.dc.html:18: `a.gb.round`). Talk's board draws it in a smaller orb. */
export function BoardBackIcon({ talk }: { talk?: boolean }) {
  return <BoardChevron d="M15 5l-7 7 7 7" {...(talk && { size: 18, stroke: 2.2 })} />;
}

export function NewGameFrame({
  step,
  index,
  title,
  back,
  finishing,
  assetAdvance,
  footer,
  children,
}: {
  step: StepKey;
  index: number;
  title: string;
  back(): void;
  finishing: boolean;
  /** The Assets board (ABNewGame.dc.html) has Next in its header and no footer; starting picks count only when ticked. */
  assetAdvance?: { onClick(): void; disabled: boolean };
  footer?: ReactNode;
  children: ReactNode;
}) {
  const stepNumber = index + 1;
  const canvasHeader = step === 'genre' || step === 'adjust' || step === 'sound';
  // Talk's board (NewGameChat.dc.html) is not a .cat board: it keeps its glass orb and create-tone dots.
  const talk = step === 'talk';
  const Header = talk ? GlassPinnedNav : 'header';
  return (
    <section
      className={[
        'new-game-screen',
        (step === 'adjust' || step === 'sound') && 'new-game-asset-step',
        !talk && 'cat',
        (talk || RIM_STEPS.has(step)) && 'rim',
        talk && 'chat',
        talk && 'ogm-talk-board',
      ]
        .filter(Boolean)
        .join(' ')}
      data-frame={canvasHeader ? undefined : 'canvas'}
      data-step={step}
      onKeyDown={canvasHeader ? activateGlassOnEnter : undefined}
    >
      <GlowBackdrop presentation="canvas" />
      <Header className={['new-game-head', canvasHeader && 'new-canvas-head', 'top'].filter(Boolean).join(' ')}>
        <div className="new-head-back">
          {talk ? (
            <GlassOrb className="new-back orb sm" size="sm" aria-label="Back" onClick={back} disabled={finishing}>
              <BoardBackIcon talk />
            </GlassOrb>
          ) : (
            <GlassBoardButton className="gb round" aria-label="Back" onClick={back} disabled={finishing}>
              <BoardBackIcon />
            </GlassBoardButton>
          )}
        </div>
        {talk ? (
          <div className="sp">
            <h1 className="h1">{title}</h1>
            <GlassStepDots step={stepNumber} total={STEP_ORDER.length} tone="create" />
          </div>
        ) : (
          <>
            <h1>{title}</h1>
            <GlassBoardDots className="new-dots" step={stepNumber} total={STEP_ORDER.length} />
            {assetAdvance && (
              <div className="new-head-next">
                <GlassBoardButton
                  className="gb round acc"
                  aria-label="Next"
                  onClick={assetAdvance.onClick}
                  disabled={assetAdvance.disabled}
                >
                  <BoardChevron d="M9 5l7 7-7 7" />
                </GlassBoardButton>
              </div>
            )}
          </>
        )}
      </Header>
      {children}
      {footer}
    </section>
  );
}
