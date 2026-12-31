import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

import { expect, it } from 'vitest';

type Observed = {
  __gmQaAttacks?: { id: string; from: number; to: number; landed?: boolean }[];
  __gmQaFacts?: { landed: Record<string, number>; rewinds: number; sums: Record<string, number[]>; resyncs: number };
};

/** Run the journey's page script over a fake bridge port. */
async function observe() {
  const path = new URL('../../../skills/gm-qa/journeys/two-accounts/blobs.mjs', import.meta.url).href;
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

/** The journey's match loop over players whose pages are only what it reads from them. */
async function playWith(...frames: object[]) {
  const path = new URL('../../../skills/gm-qa/journeys/two-accounts/blobs.mjs', import.meta.url).href;
  const { play } = (await import(path)) as { play(pages: unknown[]): Promise<{ problems: string[] }> };
  const turns = { count: 0 };
  const pages = frames.map((frame) => ({
    getByRole: () => ({ isVisible: async () => false }),
    locator: () => ({ elementHandle: async () => ({ contentFrame: async () => frame }) }),
    mainFrame: () => frame,
    waitForTimeout: async () => {
      turns.count += 1;
      await delay(1);
    },
  }));
  return { turns, match: play(pages) };
}

it('stops every player once one of them fails, so none of them holds the run open', async () => {
  const focus = async () => {
    throw new Error('the game is gone');
  };
  const gone = {
    evaluate: async () => ({ screen: null, board: { cells: '0', cols: 1, engine: {} } }),
    locator: () => ({ first: () => ({ focus }) }),
  };
  const { match, turns } = await playWith(gone, { evaluate: async () => ({ screen: 'loading' }) });
  await expect(match).rejects.toThrow('the game is gone');
  await delay(20);
  const stopped = turns.count;
  await delay(50);
  expect(turns.count).toBe(stopped);
});

it('compares only the results that more than one player saw', async () => {
  const sees = (...screens: object[]) => ({
    evaluate: async (read: () => unknown) => {
      if (String(read).includes('__gmQaAttacks')) return { attacks: [] };
      return screens.length > 1 ? screens.shift() : screens[0];
    },
  });
  const round = { screen: 'results', heading: 'Round 1', result: 'To Side 1' };
  const over = (side: number) => ({ screen: 'results', heading: 'Match over', result: `Side ${side} wins` });
  const disagree = 'the screens disagree about a round or the winner';
  const missed = await playWith(sees(round, over(1)), sees(over(1)));
  expect((await missed.match).problems).not.toContain(disagree);
  const split = await playWith(sees(round, over(1)), sees(over(2)));
  expect((await split.match).problems).toContain(disagree);
});

it("does not take the first match's garbage for the rematch's", async () => {
  const stayed = () => {
    const window = { __gmQaAttacks: [{ id: '1:0:5:landed', from: 1, to: 0, landed: true }] };
    return {
      evaluate: async (read: () => unknown) =>
        String(read).includes('__gmQaAttacks')
          ? runInNewContext(`(${String(read)})()`, { window })
          : { screen: 'results', heading: 'Match over', result: 'Side 1 wins' },
    };
  };
  const { match } = await playWith(stayed(), stayed());
  expect((await match).problems).toContain('no garbage landed on player 1');
});
