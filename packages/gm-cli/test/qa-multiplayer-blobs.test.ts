import { runInNewContext } from 'node:vm';

import { expect, it } from 'vitest';

it('records only actual cross-seat garbage snapshots and distinguishes separate wire messages', async () => {
  const path = new URL('../../../skills/gm-qa-multiplayer/journeys/blobs.mjs', import.meta.url).href;
  const journey = (await import(path)) as {
    install(context: { addInitScript(fn: () => void): Promise<void> }): Promise<void>;
  };
  let install = () => {};
  await journey.install({
    addInitScript: async (fn) => {
      install = fn;
    },
  });
  class Port {
    postMessage(_message: string) {}
  }
  const window = {} as { __gmQaAttacks?: { id: string; from: number; to: number }[] };
  const sandbox = { MessagePort: Port, window, atob: (value: string) => Buffer.from(value, 'base64').toString('utf8') };
  runInNewContext(`(${install.toString()})()`, sandbox);
  const port = new Port();
  const message = (seq: number, from: number) =>
    JSON.stringify({
      t: 'net.state',
      payload: {
        epoch: 'round',
        seat: 1,
        seq,
        data: Buffer.from(
          JSON.stringify({
            state: { seat: 1, board: { engine: { incoming: [{ eventId: 'nuisance-1-1', from, strength: 3 }] } } },
          }),
        ).toString('base64'),
      },
    });
  port.postMessage(message(7, 0));
  port.postMessage(message(7, 0));
  port.postMessage(message(8, 0));
  port.postMessage(message(9, 1));
  const blocks = JSON.stringify({
    t: 'net.state',
    payload: {
      epoch: 'round',
      seat: 1,
      seq: 10,
      data: Buffer.from(
        JSON.stringify({ state: { seat: 1, board: { engine: { pending: [{ from: 0, rows: 2, landTick: 42 }] } } } }),
      ).toString('base64'),
    },
  });
  port.postMessage(blocks);
  expect(window.__gmQaAttacks).toEqual([
    { id: 'round:1:7:nuisance-1-1', from: 0, to: 1 },
    { id: 'round:1:8:nuisance-1-1', from: 0, to: 1 },
    { id: 'round:1:10:0:2:42', from: 0, to: 1 },
  ]);
});
