import { describe, expect, it, vi } from 'vitest';

import type { InstalledGame } from '../js/player/library.js';
import {
  createPlayerMatchFlow,
  matchHint,
  type MatchSnapshot,
  type PlayerMatchService,
  type PlayerMatchSession,
} from '../js/player/match.js';

const game: InstalledGame = {
  slug: 'blobs',
  gameId: 'blobs',
  buildId: 'build-1',
  title: 'Blobs VS Blocks',
  version: '1',
  kind: 'ogm',
  directory: '/card/games/blobs/build-1',
  installedAt: '2026-12-12',
};

function fixture() {
  let current: MatchSnapshot = {
    kind: 'rooms',
    canHost: true,
    rooms: [{ id: 'nearby', name: "Ada's Mini", detail: game.title, occupied: 1, capacity: 2 }],
    manual: 'address',
    wifiName: 'Local test Wi-Fi',
  };
  let listener: (() => void) | undefined;
  const session = {
    snapshot: () => current,
    subscribe: (changed: () => void) => {
      listener = changed;
      return vi.fn();
    },
    send: vi.fn<PlayerMatchSession['send']>(),
    leave: vi.fn(),
  };
  const service = {
    options: vi.fn<PlayerMatchService['options']>(() => ({ online: {}, nearby: {} })),
    open: vi.fn<PlayerMatchService['open']>(() => session),
  };
  const changed = vi.fn();
  const flow = createPlayerMatchFlow(service, changed);
  const solo = vi.fn();
  return {
    changed,
    flow,
    service,
    session,
    solo,
    update(snapshot: MatchSnapshot) {
      current = snapshot;
      listener?.();
    },
  };
}

describe('pad-driven Player match UI', () => {
  it('keeps the ordinary library action for a solo-only pack and delegates solo from a compatible pack', () => {
    const { flow, service, solo } = fixture();
    service.options.mockReturnValueOnce({});
    expect(flow.choose(game, solo)).toBe(false);
    expect(flow.press('confirm')).toBe(false);

    expect(flow.choose(game, solo)).toBe(true);
    expect(flow.view()).toMatchObject({ kind: 'choices', game: 'blobs', focus: 0 });
    flow.press('confirm');
    expect(solo).toHaveBeenCalledOnce();
    expect(service.open).not.toHaveBeenCalled();
    expect(flow.view()).toBeUndefined();
  });

  it('keeps an unavailable mode readable and asks the host for a nearby address or advertised room', () => {
    const { flow, service, session, solo, update } = fixture();
    service.options.mockReturnValue({ online: { unavailable: 'Pair this Player for online play.' }, nearby: {} });
    flow.choose(game, solo);
    flow.press('right');
    flow.press('confirm');
    expect(flow.view()).toMatchObject({ kind: 'choices', focus: 1, notice: 'Pair this Player for online play.' });
    expect(service.open).not.toHaveBeenCalled();

    flow.press('right');
    flow.press('confirm');
    expect(service.open).toHaveBeenCalledWith(game, 'nearby');
    expect(flow.view()).toMatchObject({ kind: 'rooms', title: 'Play nearby', label: 'Wi-Fi · Local test Wi-Fi' });
    flow.press('down');
    expect(matchHint(flow.view())).toBe('Enter');
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'manual', entry: 'address' });
    flow.press('down');
    expect(matchHint(flow.view())).toBe('Join');
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'join', roomId: 'nearby' });

    update({ kind: 'rooms', canHost: false, rooms: [], manual: 'address', notice: 'Wi-Fi discovery is unavailable.' });
    expect(flow.view()).toMatchObject({ kind: 'rooms', notice: 'Wi-Fi discovery is unavailable.', focus: 0 });
    flow.press('back');
    expect(session.leave).toHaveBeenCalledOnce();
    expect(flow.view()).toMatchObject({ kind: 'choices', focus: 2 });
  });

  it('routes an online host into waiting, readiness, start, recovery, and return', () => {
    const { flow, service, session, solo, update, changed } = fixture();
    flow.choose(game, solo);
    flow.press('right');
    flow.press('confirm');
    expect(service.open).toHaveBeenCalledWith(game, 'online');
    expect(matchHint(flow.view())).toBe('Host');
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'host' });

    update({
      kind: 'waiting',
      code: 'K7QX',
      seats: [{ name: 'A', ready: false, local: true }, null],
      canReady: true,
      canStart: false,
    });
    expect(matchHint(flow.view())).toBe('Ready');
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'ready', value: true });
    update({
      kind: 'waiting',
      code: 'K7QX',
      seats: [{ name: 'A', ready: true, local: true }, null],
      canReady: false,
      canStart: false,
    });
    expect(matchHint(flow.view())).toBe('Start');
    flow.press('start');
    expect(session.send).toHaveBeenCalledTimes(2);
    update({
      kind: 'waiting',
      code: 'K7QX',
      seats: [
        { name: 'A', ready: true, local: true },
        { name: 'B', ready: true },
      ],
      canReady: true,
      canStart: true,
    });
    expect(matchHint(flow.view())).toBe('Start');
    flow.press('start');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'start' });

    update({ kind: 'recovery', notice: 'Your seat was disconnected.', canReconnect: true, canForfeit: true });
    expect(matchHint(flow.view())).toBe('Reconnect');
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'reconnect' });
    flow.press('down');
    expect(matchHint(flow.view())).toBe('Forfeit');
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'forfeit' });
    update({ kind: 'result', notice: 'Match forfeited.' });
    expect(matchHint(flow.view())).toBe('Return');
    flow.press('confirm');
    expect(session.leave).toHaveBeenCalledOnce();
    expect(flow.view()).toBeUndefined();
    changed.mockClear();
    update({ kind: 'result', notice: 'A late event.' });
    expect(changed).not.toHaveBeenCalled();
  });

  it('waits for repaint when a refresh replaces a visible room or Ready becomes Start', () => {
    const { flow, session, solo, update } = fixture();
    const rooms = (id: string, name: string): MatchSnapshot => ({
      kind: 'rooms',
      canHost: false,
      rooms: [{ id, name, occupied: 1, capacity: 2 }],
    });
    update(rooms('first', 'First room'));
    flow.choose(game, solo);
    flow.press('right');
    flow.press('confirm');
    expect(flow.view()).toMatchObject({ kind: 'rooms', rows: [{ label: 'First room' }] });
    update(rooms('second', 'Second room'));
    flow.press('confirm');
    expect(session.send).not.toHaveBeenCalled();
    expect(flow.view()).toMatchObject({ kind: 'rooms', rows: [{ label: 'Second room' }] });
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'join', roomId: 'second' });

    update({ kind: 'waiting', seats: [null, null], canReady: true, canStart: false });
    expect(matchHint(flow.view())).toBe('Ready');
    update({ kind: 'waiting', seats: [null, null], canReady: false, canStart: true });
    flow.press('confirm');
    expect(session.send).toHaveBeenCalledTimes(1);
    expect(matchHint(flow.view())).toBe('Start');
    flow.press('confirm');
    expect(session.send).toHaveBeenLastCalledWith({ kind: 'start' });
  });

  it('returns to the initiating choice with an explanation if a session snapshot fails during paint', () => {
    const { flow, session, solo } = fixture();
    flow.choose(game, solo);
    flow.press('right');
    flow.press('confirm');
    expect(flow.view()?.kind).toBe('rooms');
    vi.spyOn(session, 'snapshot').mockImplementationOnce(() => {
      throw new Error('Fixture session is closed');
    });
    expect(flow.view()).toMatchObject({
      kind: 'choices',
      game: 'blobs',
      focus: 1,
      notice: 'Could not read that match. Try again.',
    });
    expect(session.leave).toHaveBeenCalledOnce();
  });
});
