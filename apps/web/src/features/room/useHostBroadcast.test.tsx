// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { RoomSessionSnapshot } from './session';
import { useHostBroadcast } from './useHostBroadcast';

const snapshot: RoomSessionSnapshot = {
  status: 'connected',
  role: 'host',
  phase: 'editing',
  lastRev: 0,
  members: {},
  you: { userId: 'owner', playerIndex: 0, sessionId: 's' },
  pin: { gameId: 'game', branchId: 'main', buildId: 'b' },
};

function host(initialPhase: 'editing' | 'playing' = 'editing') {
  const send = vi.fn();
  const onMode = vi.fn();
  const session = { roomId: 'r', send, snapshot: () => snapshot, subscribe: () => () => {}, leave: async () => {} };
  const first = { savedRev: 4 as number | undefined, playing: false, snapshot };
  const hook = renderHook(
    (props) =>
      useHostBroadcast({
        room: { session, snapshot: props.snapshot },
        initialPhase,
        mode: 'edit',
        playing: props.playing,
        savedRev: props.savedRev,
        onMode,
      }),
    { initialProps: first },
  );
  const sent = () => send.mock.calls.map(([message]) => message);
  const rerender = (next: Partial<typeof first>) => hook.rerender({ ...first, ...next });
  return { hook, rerender, sent, onMode };
}

describe('useHostBroadcast', () => {
  it('names each saved revision once, without patches', () => {
    const { rerender, sent } = host();
    rerender({});
    rerender({ savedRev: undefined });
    rerender({ savedRev: 5 });
    expect(sent()).toMatchObject([
      { t: 'design.tx', tx: { rev: 4, baseRev: 3, branchId: 'main', actor: 'owner', patches: [] } },
      { t: 'design.tx', tx: { rev: 5, patches: [] } },
    ]);
  });

  it('says it again after a reconnect when the room did not get it', () => {
    const { rerender, sent } = host();
    rerender({ snapshot: { ...snapshot, status: 'reconnecting' } });
    rerender({});
    expect(sent()).toMatchObject([{ tx: { rev: 4 } }, { tx: { rev: 4 } }]);
  });

  it('ends the pause that its own lost line started', () => {
    const { rerender, sent } = host();
    rerender({ snapshot: { ...snapshot, status: 'reconnecting', phase: 'pausedForHost' } });
    rerender({ snapshot: { ...snapshot, phase: 'pausedForHost' } });
    expect(sent().slice(1)).toContainEqual({ t: 'phase', to: 'editing' });
  });

  it('tells a room that was opened for playing nothing', () => {
    const { rerender, sent } = host('playing');
    rerender({ playing: true });
    expect(sent()).toEqual([]);
  });

  it('plays and stops with the host, also when he stops before the room has answered', () => {
    const { hook, rerender, sent, onMode } = host();
    rerender({ playing: true });
    rerender({ playing: false });
    rerender({ playing: false, snapshot: { ...snapshot, phase: 'playing' } });
    expect(sent().slice(1)).toEqual([
      { t: 'phase', to: 'playing' },
      { t: 'phase', to: 'editing' },
    ]);
    hook.result.current('play');
    expect(onMode).not.toHaveBeenCalled();
    hook.result.current('edit');
    expect(onMode).toHaveBeenCalledWith('edit');
  });
});
