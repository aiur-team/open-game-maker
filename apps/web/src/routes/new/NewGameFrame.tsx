import type { ReactNode } from 'react';

import {
  CatalogueIcon,
  GlassBoardButton,
  GlassBoardDots,
  GlassOrb,
  GlassPinnedNav,
  GlassStepDots,
} from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import type { StepKey } from './options';

/* The step shell copies the Ng* boards (NgLook.dc.html:16-21): `.glows` (GlowBackdrop canvas, the shipped port of
   glass.css 28-33), `.top` header, `.gb.round` Back, `.dots`. Boards whose root is `g cat phone rim` get `.rim`. */
const RIM_STEPS = new Set<StepKey>(['genre', 'vibe', 'world', 'players', 'sound']);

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
  assetAdvance?: { label: 'Next' | 'Skip'; onClick(): void; disabled: boolean };
  footer?: ReactNode;
  children: ReactNode;
}) {
  // The released sequence reserves step 10 for the Logo screen (#2590).
  const stepNumber = step === 'talk' ? 11 : index + 1;
  const canvasHeader = step === 'genre' || step === 'sound';
  if (assetAdvance) {
    return (
      <section className="new-game-screen new-game-asset-step" data-step={step}>
        <header className="new-asset-head">
          <GlassOrb aria-label="Back" onClick={back}>
            <CatalogueIcon name="back" size={20} />
          </GlassOrb>
          <div>
            <h1>{title}</h1>
            <GlassStepDots appearance="new-game" step={stepNumber} total={11} />
          </div>
          <GlassOrb
            aria-label={assetAdvance.label}
            tone="info"
            onClick={assetAdvance.onClick}
            disabled={assetAdvance.disabled}
          >
            <CatalogueIcon name="chevronRight" size={20} />
          </GlassOrb>
        </header>
        {children}
      </section>
    );
  }
  // Talk's board (NewGameChat.dc.html) is not a .cat board: it keeps its glass orb and create-tone dots.
  const talk = step === 'talk';
  const Header = talk ? GlassPinnedNav : 'header';
  return (
    <section
      className={[
        'new-game-screen',
        step === 'sound' && 'new-game-asset-step',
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
              <CatalogueIcon name="back" size={18} />
            </GlassOrb>
          ) : (
            <GlassBoardButton className="gb round" aria-label="Back" onClick={back} disabled={finishing}>
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </GlassBoardButton>
          )}
        </div>
        {talk ? (
          <div className="sp">
            <h1 className="h1">{title}</h1>
            <GlassStepDots step={stepNumber} total={11} tone="create" />
          </div>
        ) : (
          <>
            <h1>{title}</h1>
            <GlassBoardDots className="new-dots" step={stepNumber} total={11} />
          </>
        )}
      </Header>
      {children}
      {footer}
    </section>
  );
}
