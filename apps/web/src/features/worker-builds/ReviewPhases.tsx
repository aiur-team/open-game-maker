import type { FidelityPhase } from '@ogm/contracts';
import './command-review-card.css';

export const RUNG_LABEL = {
  mock: 'Mock',
  prototype: 'Prototype',
  build: 'Build',
  polish: 'Polish',
  ship: 'Ship',
} as const;

export function ReviewPhases({ phase }: { phase: FidelityPhase }) {
  return (
    <ol className="worker-review-phases" aria-label="Phase">
      {(['mock', 'prototype', 'build', ...(phase === 'polish' ? (['polish'] as const) : [])] as const).map((rung) => (
        <li key={rung} aria-current={rung === phase ? 'step' : undefined}>
          {RUNG_LABEL[rung]}
        </li>
      ))}
    </ol>
  );
}
