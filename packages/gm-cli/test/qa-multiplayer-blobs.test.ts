import { runInNewContext } from 'node:vm';

import { expect, it } from 'vitest';

type Observed = {
  __gmQaAttacks?: { id: string; from: number; to: number; landed?: boolean }[];
  __gmQaFacts?: { landed: Record<string, number>; rewinds: number; sums: Record<string, number[]>; resyncs: number };
};

/** Run the journey's page script over a fake bridge port. */
async function observe() {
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
    postMessage(..._message: string[]) {}
  }
  const window = {} as Observed;
  const sandbox = {
    MessagePort: Port,
    window,
    requestAnimationFrame: () => 0,
    atob: (value: string) => Buffer.from(value, 'base64').toString('utf8'),
  };
  runInNewContext(`(${install.toString()})()`, sandbox);
  const port = new Port();
  const send = (seq: number, board: object, seat = 1) =>
    port.postMessage(
      JSON.stringify({
        t: 'net.state',
        payload: {
          epoch: 'round',
          seat,
          seq,
          data: Buffer.from(JSON.stringify({ state: { seat, board } })).toString('base64'),
        },
      }),
    );
  return { window, port, send };
}

it('records only actual cross-seat garbage snapshots and distinguishes separate wire messages', async () => {
  const { window, send } = await observe();
  const incoming = (from: number) => ({ engine: { incoming: [{ eventId: 'nuisance-1-1', from, strength: 3 }] } });
  send(7, incoming(0));
  send(7, incoming(0));
  send(8, incoming(0));
  send(9, incoming(1));
  send(10, { engine: { pending: [{ from: 0, rows: 2, landTick: 42 }] } });
  expect(window.__gmQaAttacks).toEqual([
    { id: 'round:1:7:nuisance-1-1', from: 0, to: 1 },
    { id: 'round:1:8:nuisance-1-1', from: 0, to: 1 },
    { id: 'round:1:10:0:2:42', from: 0, to: 1 },
  ]);
});

it('counts the garbage that lands on a Blobs or a Blocks board', async () => {
  const { window, send } = await observe();
  /* In Blocks an 8 is garbage and a 7 is a piece; in Blobs a 7 is garbage. */
  send(1, { style: 'colour-pair', cells: '120000', ticks: 6 });
  send(2, { style: 'colour-pair', cells: '127770', ticks: 12 });
  send(3, { style: 'colour-pair', cells: '120070', ticks: 18 });
  send(1, { style: 'tetromino', cells: '000770', ticks: 6 }, 0);
  send(2, { style: 'tetromino', cells: '777888', ticks: 12 }, 0);
  expect(window.__gmQaAttacks).toEqual([
    { id: 'round:1:2:landed', from: 0, to: 1, landed: true },
    { id: 'round:0:2:landed', from: 1, to: 0, landed: true },
  ]);
  expect(window.__gmQaFacts!.landed).toEqual({ round: 6 });
});

it('notices a board that goes back to an older copy, but not a new round', async () => {
  const { window, send, port } = await observe();
  const at = (seq: number, ticks: number) => send(seq, { style: 'colour-pair', cells: '100000', ticks });
  at(1, 600);
  at(2, 6);
  at(3, 700);
  expect(window.__gmQaFacts!.rewinds).toBe(0);
  at(4, 640);
  expect(window.__gmQaFacts!.rewinds).toBe(1);
  port.postMessage(
    JSON.stringify({ t: 'net.checksum', payload: { epoch: 'round', scope: 'shared', tick: 30, sum: 9 } }),
  );
  port.postMessage(JSON.stringify({ t: 'net.recovery', payload: { epoch: 'round', scope: 'seat', tick: 30 } }));
  expect(window.__gmQaFacts).toMatchObject({ sums: { 'round:30': [9] }, resyncs: 1 });
});
