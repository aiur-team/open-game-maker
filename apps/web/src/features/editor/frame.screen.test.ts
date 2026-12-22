import { expect, it, vi } from 'vitest';

import type { DesignDoc } from '@ogm/contracts/browser';

import { mountGameFrame } from './frame';

it('hands on where each thing of one message is', () => {
  const listeners = new Map<string, (payload: never) => void>();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'edit',
    design: { rev: 1, doc: {} as DesignDoc },
    create: () => ({
      bridge: { dropped: 0 },
      on: (type, callback) => {
        listeners.set(type, callback);
        return () => listeners.delete(type);
      },
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    }),
  });
  const onScreen = vi.fn();
  controller.onScreen(onScreen);
  const things = [
    { id: 'goblin', x: 0.25, y: 0.5 },
    { id: 'chest', offscreen: true },
  ];
  listeners.get('editor.screen')!({ things } as never);
  expect(onScreen.mock.calls).toEqual(things.map((thing) => [thing]));
  controller.dispose();
});
