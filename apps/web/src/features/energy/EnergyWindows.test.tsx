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

it('shows one Minerals and Gas meter, the new games left and no estimated budget or edit count', () => {
  const reading = (id: string, label: string, usedPercent: number) => ({
    ...source,
    id,
    label,
    usedPercent,
    stale: false,
  });
  const { container } = render(
    <EnergyWindows
      view={
        {
          level: 'healthy',
          windows: [{ window: 'day', usedPercent: 40, resetsAt: '2026-11-09T08:00:00.000Z' }],
          sources: [
            reading('codex:b', 'Codex', 38),
            reading('fal', 'fal', 60),
            reading('openrouter', 'OpenRouter', 25),
          ],
          weeklyJobs: { newGames: { limit: 2, remaining: 1 }, resetsAt: '2026-11-09T08:00:00.000Z' },
        } as never
      }
    />,
  );
  expect(container).toHaveTextContent(/Minerals and Gas51% leftMinerals 62% · Gas 40%/);
  expect(container).toHaveTextContent(/New games this week50% left1 of 2 left/);
  expect(container).toHaveTextContent(/OpenRouter75% left/);
  expect(container).toHaveTextContent(/ElevenLabsUnknown/);
  expect(container).not.toHaveTextContent(/budget|edit|Today/i);
});
