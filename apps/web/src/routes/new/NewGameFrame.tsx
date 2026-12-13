import type { ReactNode } from 'react';

import { CatalogueIcon, GlassOrb, GlassStepDots } from '../../components/glass';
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
    <section className="new-game-screen" data-frame="canvas" data-step={step}>
      <header className="new-game-head">
        <div className="new-head-back">
          <GlassOrb className="new-back" aria-label="Back" onClick={back} disabled={finishing}>
            <CatalogueIcon name="back" size={20} />
          </GlassOrb>
        </div>
        <h1>{title}</h1>
        {dots}
      </header>
      {children}
      {footer && <footer className="new-game-foot">{footer}</footer>}
    </section>
  );
}
