import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Link, MemoryRouter, useLocation } from 'react-router';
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

it('keeps a game’s editor as it was behind its Resources and its assets, and starts any other screen afresh', () => {
  function Counter() {
    const [count, setCount] = useState(0);
    return <button onClick={() => setCount(count + 1)}>{count}</button>;
  }
  render(
    <MemoryRouter initialEntries={['/g/cellar?mode=edit']}>
      <Link to="/g/cellar/resources?mode=edit">Resources</Link>
      <Link to="/g/cellar/assets?mode=edit">Assets</Link>
      <Link to="/g/cellar/assets/scope?mode=edit">Asset scope</Link>
      <Link to="/g/cellar/versions">Versions</Link>
      <ScreenErrorBoundary>
        <Counter />
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button'));
  for (const page of ['Resources', 'Assets', 'Asset scope']) {
    fireEvent.click(screen.getByRole('link', { name: page }));
    expect(screen.getByRole('button'), page).toHaveTextContent('1');
  }
  fireEvent.click(screen.getByRole('link', { name: 'Versions' }));
  expect(screen.getByRole('button')).toHaveTextContent('0');
});

it('opens the editor again after its Resources crashed', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  function Game() {
    if (useLocation().pathname.endsWith('/resources')) throw new Error('boom');
    return <p>Editor</p>;
  }
  render(
    <MemoryRouter initialEntries={['/g/cellar/resources']}>
      <Link to="/g/cellar">Back</Link>
      <ScreenErrorBoundary>
        <Game />
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Back' }));
  expect(screen.getByText('Editor')).toBeVisible();
});
