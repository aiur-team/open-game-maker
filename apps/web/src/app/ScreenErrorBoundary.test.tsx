import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Link, MemoryRouter } from 'react-router';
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

it('keeps a game’s editor as it was behind its Resources, and starts any other screen afresh', () => {
  function Counter() {
    const [count, setCount] = useState(0);
    return <button onClick={() => setCount(count + 1)}>{count}</button>;
  }
  render(
    <MemoryRouter initialEntries={['/g/cellar?mode=edit']}>
      <Link to="/g/cellar/resources?mode=edit">Resources</Link>
      <Link to="/g/cellar/versions">Versions</Link>
      <ScreenErrorBoundary>
        <Counter />
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('link', { name: 'Resources' }));
  expect(screen.getByRole('button')).toHaveTextContent('1');
  fireEvent.click(screen.getByRole('link', { name: 'Versions' }));
  expect(screen.getByRole('button')).toHaveTextContent('0');
});
