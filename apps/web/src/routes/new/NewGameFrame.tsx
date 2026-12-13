import type { ReactNode } from 'react';

import { Icon } from '../../components/Icon';
import { CatalogueIcon, GlassOrb, GlassStepDots } from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';
import type { StepKey } from './options';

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
  const dots = (
    <GlassStepDots
      appearance={assetAdvance ? 'new-game' : 'canvas'}
      step={stepNumber}
      total={11}
      tone={step === 'talk' ? 'create' : undefined}
    />
  );
  if (assetAdvance) {
    return (
      <section className="new-game-screen new-game-asset-step" data-step={step}>
        <header className="new-asset-head">
          <GlassOrb aria-label="Back" onClick={back}>
            <CatalogueIcon name="back" size={20} />
          </GlassOrb>
          <div>
            <h1>{title}</h1>
            {dots}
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
  return (
    <section
      className={step === 'sound' ? 'new-game-screen new-game-asset-step' : 'new-game-screen'}
      data-frame={canvasHeader ? undefined : 'canvas'}
      data-step={step}
      onKeyDown={canvasHeader ? activateGlassOnEnter : undefined}
    >
      <header className={canvasHeader ? 'new-game-head new-canvas-head' : 'new-game-head'}>
        <div className="new-head-back">
          {canvasHeader ? (
            <GlassOrb size="md" aria-label="Back" onClick={back} disabled={finishing}>
              <Icon name="caretLeft" />
            </GlassOrb>
          ) : (
            <GlassOrb className="new-back" aria-label="Back" onClick={back} disabled={finishing}>
              <CatalogueIcon name="back" size={20} />
            </GlassOrb>
          )}
        </div>
        <h1>{title}</h1>
        {dots}
      </header>
      {children}
      {footer}
    </section>
  );
}
