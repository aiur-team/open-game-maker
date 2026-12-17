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
    ['scenes', 'events.achievement', 'multiplayer'],
    ['scenes', 'events.achievement'],
  ]);
});
