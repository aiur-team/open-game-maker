import { afterEach, expect, it, vi } from 'vitest';

import { createJsLoopWorkerScope } from './workers.js';

class FixtureWorker extends EventTarget {
  terminate = vi.fn();
}

function fixture() {
  const native = new FixtureWorker();
  const originalStop = native.terminate;
  const ticks: Array<() => void> = [];
  const report = vi.fn();
  const revoke = vi.fn();
  const open = vi.fn(() => native as unknown as Worker);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:trusted-stage') });
  const scope = createJsLoopWorkerScope(
    { terrain: 'self.onmessage = () => self.postMessage(7);' },
    {
      open,
      revoke,
      report,
      defer: (callback) => {
        ticks.push(callback);
      },
    },
  );
  const worker = scope.create('terrain');
  const game = vi.fn();
  worker.addEventListener('message', (event) => game(event.data));
  const result = (value: number) => native.dispatchEvent(new MessageEvent('message', { data: value }));
  return { scope, open, worker, originalStop, ticks, result, game, revoke, report };
}

afterEach(() => vi.unstubAllGlobals());

it('uses only the declared worker and defers real result callbacks while paused', () => {
  const { scope, open, ticks, result, game, revoke, originalStop } = fixture();
  expect(open).toHaveBeenCalledExactlyOnceWith('blob:trusted-stage', { type: 'classic' });
  expect(() => scope.create('somewhere-else')).toThrow('undeclared');
  result(1);
  result(2);
  expect(game).not.toHaveBeenCalled();
  scope.setPaused(false);
  result(3);
  scope.setPaused(true);
  ticks.shift()!();
  expect(game).not.toHaveBeenCalled();
  scope.setPaused(false);
  ticks.shift()!();
  expect(game.mock.calls).toEqual([[1], [2], [3]]);
  result(4);
  expect(game).toHaveBeenLastCalledWith(4);
  scope.dispose();
  expect(originalStop).toHaveBeenCalledTimes(1);
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:trusted-stage');
});

it('drops held results only when the worker terminates, and faults a bounded queue overflow', () => {
  const { scope, worker, originalStop, result, ticks, game, report } = fixture();
  for (let i = 0; i < 65; i++) result(i);
  expect(report).toHaveBeenCalledExactlyOnceWith(new RangeError('JS-loop worker result budget exceeded'));
  expect(originalStop).toHaveBeenCalledTimes(1);
  scope.setPaused(false);
  expect(ticks).toEqual([]);
  expect(game).not.toHaveBeenCalled();
  worker.terminate();
  scope.dispose();
  expect(originalStop).toHaveBeenCalledTimes(1);
});

it('closes undelivered transferred ports during teardown', () => {
  const { scope, worker, game } = fixture();
  const { port1, port2 } = new MessageChannel();
  const close = vi.spyOn(port1, 'close');
  try {
    worker.dispatchEvent(new MessageEvent('message', { data: 'held', ports: [port1] }));
    expect(game).not.toHaveBeenCalled();
    scope.dispose();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    port1.close();
    port2.close();
  }
});
