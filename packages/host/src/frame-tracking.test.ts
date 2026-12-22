import { expect, it, vi } from 'vitest';

import { ready } from './bridge.fixture.js';
import { createGameFrame } from './frame.js';

function mount() {
  const container = document.createElement('div');
  document.body.append(container);
  const frame = createGameFrame({
    container,
    gamesOrigin: 'https://games.test',
    appOrigin: 'https://app.test',
    gameId: 'g1',
    buildId: 'b1',
    build: 'draft',
    mode: 'edit',
    playerIndex: 0,
    capabilities: [],
    role: () => 'editor',
  });
  const bridge = frame.bridge as unknown as {
    receive(message: unknown): void;
    transport: { send(message: unknown): void };
  };
  const send = vi.spyOn(bridge.transport, 'send').mockImplementation(() => undefined);
  return {
    frame,
    receive: (message: unknown) => bridge.receive(message),
    tracked: () =>
      send.mock.calls.filter(([sent]) => (sent as { t: string }).t === 'editor.track').map(([sent]) => sent),
    close() {
      frame.dispose();
      container.remove();
    },
  };
}

it('follows things in a build that can say where they are', () => {
  const { frame, receive, tracked, close } = mount();
  const onScreen = vi.fn();
  frame.on('editor.screen', onScreen);
  expect(frame.track(['goblin'])).toBe(false);
  const message = ready() as { payload: object };
  receive({ ...message, payload: { ...message.payload, screenTracking: true } });
  expect(tracked()).toEqual([]);

  expect(frame.track(['goblin', 'chest'])).toBe(true);
  expect(tracked()).toEqual([expect.objectContaining({ payload: { ids: ['goblin', 'chest'] } })]);
  const things = [{ id: 'goblin', x: 0.25, y: 0.5 }];
  receive({ v: 1, id: 'screen-1', t: 'editor.screen', payload: { things } });
  expect(onScreen).toHaveBeenCalledExactlyOnceWith({ things });
  close();
});

it('never asks an older build, which would drop the request', () => {
  const { frame, receive, tracked, close } = mount();
  receive(ready());
  expect(frame.track(['goblin'])).toBe(false);
  expect(tracked()).toEqual([]);
  close();
});
