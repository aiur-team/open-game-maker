import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { RoomSessionSnapshot } from './session';
import { useAwayReturn } from './useAwayReturn';

const you = { userId: 'ben', playerIndex: 1, sessionId: 's' };
const matchAway = { epoch: 'e1', away: [{ userId: 'ben', name: 'Ben' }], voters: [], opensAt: 1 };
const snapshot = (over: Partial<RoomSessionSnapshot> = {}): RoomSessionSnapshot => ({
  status: 'connected',
  members: {},
  you,
  ...over,
});
let visibility: DocumentVisibilityState = 'visible';
vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
const see = (state: DocumentVisibilityState) => {
  visibility = state;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};
afterEach(() => void (visibility = 'visible'));

function setup(menuOpen = false) {
  const onBack = vi.fn();
  const view = renderHook(
    (room: RoomSessionSnapshot) =>
      useAwayReturn({ room: { snapshot: room }, isMenuOpen: () => menuOpen, isGone: () => false, onBack }),
    { initialProps: snapshot() },
  );
  return { onBack, ...view };
}

it('says that he is back once he looks at the page, and not before', () => {
  const { onBack, rerender, result } = setup();
  result.current.leaving();
  see('hidden');
  rerender(snapshot({ matchAway }));
  expect(onBack).not.toHaveBeenCalled();
  see('visible');
  expect(onBack).toHaveBeenCalledExactlyOnceWith(false);
});

it('keeps the pause of a menu that was open before he left', () => {
  const { onBack, rerender, result } = setup(true);
  result.current.leaving();
  see('hidden');
  rerender(snapshot({ matchAway }));
  see('visible');
  expect(onBack).toHaveBeenCalledExactlyOnceWith(true);
});

it('waits for the connection, and says nothing while somebody else is missing', () => {
  const { onBack, rerender } = setup();
  rerender(snapshot({ matchAway, status: 'reconnecting' }));
  rerender(snapshot({ matchAway: { ...matchAway, away: [{ userId: 'cleo', name: 'Cleo' }] } }));
  expect(onBack).not.toHaveBeenCalled();
  rerender(snapshot({ matchAway }));
  expect(onBack).toHaveBeenCalledOnce();
});

// Such a match never waited for him, so the room has nobody missing to name.
it('brings a player back into a match that went on without him', () => {
  const onBack = vi.fn();
  let gone = false;
  const options = { room: { snapshot: snapshot() }, isMenuOpen: () => false, isGone: () => gone, onBack };
  const { result } = renderHook(() => useAwayReturn({ ...options, playsOn: true }));
  see('visible');
  expect(onBack).not.toHaveBeenCalled();
  result.current.leaving();
  gone = true;
  see('hidden');
  see('visible');
  expect(onBack).toHaveBeenCalledExactlyOnceWith(false);
});
