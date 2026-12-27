import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  data: undefined as unknown,
  error: null as unknown,
  isPending: false,
  refetch: vi.fn(),
}));

vi.mock('../../lib/api/session', () => ({ useSession: () => session }));
const setSound = vi.hoisted(() => vi.fn());
const sound = vi.hoisted(() => ({
  status: 'tap' as 'tap' | 'on' | 'off',
  listeners: new Set<() => void>(),
}));
vi.mock('../../lib/sound', () => ({
  set: setSound,
  status: () => sound.status,
  onChange: (f: () => void) => {
    sound.listeners.add(f);
    return () => sound.listeners.delete(f);
  },
}));
vi.mock('../games/WarmGames', () => ({ WarmGames: () => <i data-testid="warm" /> }));
const markTitleShown = vi.hoisted(() => vi.fn());
vi.mock('../../lib/title-start', () => ({ markTitleShown }));
vi.mock('./TitleTown', () => ({ TitleTown: () => null }));
vi.mock('../../app/StudioMenu', () => ({ StudioMenu: () => <button>Menu</button> }));
vi.mock('../../lib/input', async () => {
  const actual = await vi.importActual<typeof import('../../lib/input')>('../../lib/input');
  return { ...actual, useInitialFocus: vi.fn(), useFocusable: () => ({ ref: vi.fn() }) };
});

import { TitleScreen } from './TitleScreen';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderTitle() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route
          path="/"
          element={
            <>
              <TitleScreen />
              <LocationProbe />
            </>
          }
        />
        <Route path="/signin" element={<LocationProbe />} />
        <Route path="/all" element={<LocationProbe />} />
        <Route path="/connect/github" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  session.data = undefined;
  session.error = null;
  session.isPending = false;
  session.refetch.mockReset();
  sound.status = 'tap';
});

describe('title screen', () => {
  beforeEach(() => {
    session.data = undefined;
  });

  it('does not show the studio menu', () => {
    renderTitle();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  });

  it('shows the recolored default logo', () => {
    renderTitle();
    expect(screen.getByRole('img', { name: 'Open Game Maker' })).toHaveAttribute('src', '/brand/logo.webp');
  });

  it.each(['load', 'error'] as const)('lets the rest of the app load after the logo fires %s', (event) => {
    markTitleShown.mockClear();
    renderTitle();
    expect(markTitleShown).not.toHaveBeenCalled();
    fireEvent[event](screen.getByRole('img', { name: 'Open Game Maker' }));
    expect(markTitleShown).toHaveBeenCalledOnce();
  });

  // #4101: the title's one button shows the triangle alone, on the glossy green pill; the word is its accessible name.
  it('uses the approved glossy green Play control with a play triangle', () => {
    renderTitle();
    const play = screen.getByRole('button', { name: 'Play' });
    expect(play).toHaveClass('ogm-glass-button', 'ogm-tone-go', 'ogm-size-lg');
    expect(play.querySelector('svg[aria-hidden="true"] path')).not.toBeNull();
    expect(play).toHaveTextContent(/^$/);
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
  }, 30_000);

  it('stops title music when leaving and starts it again on return', () => {
    const view = renderTitle();
    expect(setSound).toHaveBeenLastCalledWith('title');
    view.unmount();
    expect(setSound).toHaveBeenLastCalledWith('off');
    renderTitle();
    expect(setSound).toHaveBeenLastCalledWith('title');
  });

  it('sends a signed-out creator to sign in and then straight to the games screen', async () => {
    renderTitle();
    screen.getByRole('button', { name: 'Play' }).click();
    // No GitHub connect step: the instance operator installed the App on the instance repository once.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/signin?next=%2Fall'));
  });

  it('sends a signed-in creator to the games screen', async () => {
    renderTitle();
    // Signed out, nothing of the list is asked for (#4105).
    expect(screen.queryByTestId('warm')).toBeNull();
    cleanup();
    session.data = { user: { id: 'u1' } };
    renderTitle();
    expect(screen.getByTestId('warm')).toBeInTheDocument();
    screen.getByRole('button', { name: 'Play' }).click();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/all'));
  });

  it('lets the games screen find out who is signed in when there was no answer, and asks again at once', async () => {
    session.error = new TypeError('Load failed');
    renderTitle();
    screen.getByRole('button', { name: 'Play' }).click();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/all$/));
    expect(session.refetch).toHaveBeenCalledOnce();
  });

  it('takes Play to the games screen while it is still open who is signed in', async () => {
    session.isPending = true;
    renderTitle();
    screen.getByRole('button', { name: 'Play' }).click();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/all$/));
  });

  // Browsers keep audio off until a tap: the title asks for one, and only while the audio is waiting for it. The ask
  // is a cue, not a control: any tap unlocks audio, and a tap on it must still reach the town behind it.
  it('asks for a tap while the audio is waiting and hides once sound starts', () => {
    renderTitle();
    expect(screen.getByText('Tap for sound').closest('button, a')).toBeNull();
    act(() => {
      sound.status = 'on';
      sound.listeners.forEach((f) => f());
    });
    expect(screen.queryByText('Tap for sound')).toBeNull();
  });

  it('does not ask when sound is already on or the creator muted it', () => {
    sound.status = 'on';
    renderTitle();
    expect(screen.queryByText('Tap for sound')).toBeNull();
    cleanup();
    sound.status = 'off';
    renderTitle();
    expect(screen.queryByText('Tap for sound')).toBeNull();
  });
});
