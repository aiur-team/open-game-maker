import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuildPanel } from './BuildTracker';

vi.mock('./BuildOrder', () => ({ BuildOrder: () => null }));
afterEach(cleanup);

describe('build tracker row labels', () => {
  // #3434: an Open ticket reads Queued, not In progress; blocked and held ride beside the state, not instead of it.
  it('labels a queued ticket Queued and shows blocked or held beside its state', () => {
    render(
      <BuildPanel
        id="builds"
        workers={[
          { ticket: '1', title: 'Forest backdrop', percent: null, etaSeconds: null, state: 'queued', held: true },
          { ticket: '2', title: 'Boss attack', percent: null, etaSeconds: null, state: 'in-progress', blocked: true },
        ]}
      />,
    );
    expect(screen.getByText('Queued · Held')).toBeVisible();
    expect(screen.getByText('In progress · Blocked')).toBeVisible();
  });
});
