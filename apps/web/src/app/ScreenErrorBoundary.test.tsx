import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../features/bug-report', () => ({ captureError: vi.fn() }));

import { ScreenErrorBoundary } from './ScreenErrorBoundary';

function Crash(): never {
  throw new Error('boom');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('offers Try again as a library button after a screen crashes (core #2423)', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  render(
    <MemoryRouter>
      <ScreenErrorBoundary>
        <Crash />
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
});
