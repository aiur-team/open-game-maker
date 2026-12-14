import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { EnergyWindows } from './EnergyWindows';

afterEach(cleanup);

const source = { id: 'codex:b', label: 'Codex', resetsAt: null, basis: 'reported' as const };
const view = (usedPercent: number, stale: boolean) =>
  ({ level: 'high', windows: [], sources: [{ ...source, usedPercent, stale, observedAt: null }] }) as never;

// An old reading must not look like capacity the creator still has.
it('does not present a stale reading as current capacity', () => {
  render(<EnergyWindows view={view(90, true)} />);
  expect(screen.queryByText(/% left/)).not.toBeInTheDocument();
});
