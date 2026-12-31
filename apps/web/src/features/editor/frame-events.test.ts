import { expect, it, vi } from 'vitest';

import { gameEvents } from './frame-events';

it('tells whoever listens later what the save holds, the newest value once, and no other event again', () => {
  const listeners = new Set<(event: { kind: string; payload: unknown }) => void>();
  const on = (_type: string, listener: (event: { kind: string; payload: unknown }) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const send = (kind: string, payload: unknown) => listeners.forEach((listener) => listener({ kind, payload }));
  const onEvent = gameEvents({ on } as unknown as Parameters<typeof gameEvents>[0]);
  send('gameOptionSaved', { id: 'style', value: 'a' });
  send('gameOptionSaved', { id: 'style', value: 'b' });
  send('gameOptionSaved', null);
  send('gameOption', { id: 'style', value: 'c' });

  const late = vi.fn();
  const stop = onEvent(late);
  expect(late.mock.calls).toEqual([['gameOptionSaved', { id: 'style', value: 'b' }]]);
  send('gameOption', { id: 'style', value: 'd' });
  expect(late).toHaveBeenLastCalledWith('gameOption', { id: 'style', value: 'd' });
  stop();
  expect(listeners.size).toBe(1);
});
