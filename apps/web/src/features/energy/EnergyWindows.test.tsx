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

// Settings > Resources is the board's now (#2158); the weekly job counts are read here.
it('counts the new games and edits left this week', () => {
  const weeklyJobs = {
    newGames: { limit: 2, remaining: 1 },
    edits: { limit: 20, remaining: 18 },
    resetsAt: '2026-11-30T08:00:00.000Z',
  };
  render(<EnergyWindows view={{ level: 'high', windows: [], sources: [], weeklyJobs } as never} />);
  expect(screen.getByText(/1 of 2 left/)).toBeVisible();
  expect(screen.getByText(/18 of 20 left/)).toBeVisible();
});
