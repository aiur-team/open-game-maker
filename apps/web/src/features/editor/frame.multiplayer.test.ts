import { expect, it, vi } from 'vitest';

import type { DesignDoc } from '@ogm/contracts/browser';

import { mountGameFrame, type MountGameFrameOptions } from './frame';

it('advertises multiplayer only when the Play frame supports room requests', () => {
  const create = vi.fn<NonNullable<MountGameFrameOptions['create']>>(() => ({
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  }));
  const options = {
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play' as const,
    build: 'published' as const,
    design: { rev: 1, doc: {} as DesignDoc },
    onRoomMessage: vi.fn(),
    create,
  };

  mountGameFrame({ ...options, roomRequests: true }).dispose();
  mountGameFrame({ ...options, roomRequests: false, snapshotId: 'snapshot' }).dispose();

  const capabilities = create.mock.calls.map(([frame]) => frame.capabilities);
  expect(capabilities).toEqual([
    [
      'scenes',
      'scenes.fields',
      'events.achievement',
      'events.analytics',
      'events.gameOption',
      'events.gameOptionSaved',
      'multiplayer',
    ],
    [
      'scenes',
      'scenes.fields',
      'events.achievement',
      'events.analytics',
      'events.gameOption',
      'events.gameOptionSaved',
    ],
  ]);
});

it('hands the room a game’s request to end its match', () => {
  const listeners = new Map<string, (payload: never) => void>();
  const onRoomMessage = vi.fn();
  mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    build: 'published',
    design: { rev: 1, doc: {} as DesignDoc },
    onRoomMessage,
    create: () => ({
      bridge: { dropped: 0 },
      on: (type: string, listener: (payload: never) => void) => {
        listeners.set(type, listener);
        return () => undefined;
      },
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    }),
  });

  listeners.get('net.end.request')?.({ epoch: 'epoch-1' } as never);

  expect(onRoomMessage).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'net.end.request', payload: { epoch: 'epoch-1' } }),
  );
});
