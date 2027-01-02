import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Link, MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../features/bug-report', () => ({ captureError: vi.fn() }));

import { captureError } from '../features/bug-report';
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

it('keeps what is around the tabs of Settings, and starts a tool of Settings afresh', () => {
  render(
    <MemoryRouter initialEntries={['/settings/display']}>
      <Link to="/settings/people">People</Link>
      <Link to="/settings/tools/builds">Build history</Link>
      <ScreenErrorBoundary>
        <button>Back</button>
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  const back = screen.getByRole('button', { name: 'Back' });
  back.focus();
  fireEvent.click(screen.getByRole('link', { name: 'People' }));
  expect(screen.getByRole('button', { name: 'Back' })).toBe(back);
  expect(back).toHaveFocus();
  fireEvent.click(screen.getByRole('link', { name: 'Build history' }));
  expect(screen.getByRole('button', { name: 'Back' })).not.toBe(back);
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

it('reopens a crashed Games screen from "Your games", and offers Try again if it crashes once more', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let broken = true;
  function Games() {
    if (broken) throw new Error('boom');
    return <p>Library</p>;
  }
  render(
    <MemoryRouter initialEntries={['/all']}>
      <ScreenErrorBoundary>
        <Games />
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('link', { name: 'Your games' }));
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  broken = false;
  fireEvent.click(screen.getByRole('link', { name: 'Your games' }));
  expect(screen.getByText('Library')).toBeVisible();
});

it('leads from a crash to the Games screen without its first game, which may be what crashed', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  // Like the real screen in a wide window, this opens its first game by itself unless it is told not to.
  function Games() {
    const state = useLocation().state as { spotlightDismissed?: boolean } | null;
    if (!state?.spotlightDismissed) throw new Error('boom');
    return <p>Library</p>;
  }
  render(
    <MemoryRouter initialEntries={['/all']}>
      <ScreenErrorBoundary>
        <Games />
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('link', { name: 'Your games' }));
  expect(screen.getByText('Library')).toBeVisible();
});

it('reports a crash that a navigation caused once, and waits to be asked before trying again', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(captureError).mockClear();
  let broken = true;
  function Games() {
    if (useLocation().search && broken) throw new Error('boom');
    return <p>Library</p>;
  }
  render(
    <MemoryRouter initialEntries={['/all']}>
      <Link to="/all?spotlight=g_1">Spotlight</Link>
      <ScreenErrorBoundary>
        <Games />
      </ScreenErrorBoundary>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('link', { name: 'Spotlight' }));
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(captureError).toHaveBeenCalledTimes(1);
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText('Library')).toBeVisible();
});
