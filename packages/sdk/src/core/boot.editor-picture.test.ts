import type { Envelope, HostToGame } from '@ogm/contracts';
import { EDITOR_PICTURE_MAX_CHARS } from '@ogm/contracts/bridge-editor';
import { OWNED_DATA_PLAY, REPORT_PICTURE } from '@ogm/contracts/owned-data';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { boot } from './boot.js';
import type { RuntimeImpl } from './runtime.js';
import { createCounterGame, type CounterDesign, type CounterSave } from '../test/fixtures/counter-game.js';
import * as reportEncoding from '../saves/report-frame-encoding.js';
import * as thumbnail from '../saves/thumbnail.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));
vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return { ready: Promise.resolve(), send: bridge.send, close: vi.fn(), request: vi.fn() };
  }),
}));

let id = 0;
const send = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) => {
  id += 1;
  bridge.onMessage!({ v: 1, id: `host-${id}`, t, payload });
  return `host-${id}`;
};
const sent = (t: string) =>
  bridge.send.mock.calls.map(([message]) => message as Envelope<string, unknown>).filter((message) => message.t === t);
const answers = () => sent('editor.pictured').map(({ replyTo, payload }) => ({ replyTo, payload }));

const bitmap = (width: number, height: number) => ({ width, height, close: vi.fn() }) as unknown as ImageBitmap;
const resize = vi.fn(async (_from: ImageBitmap, { resizeWidth, resizeHeight }: ImageBitmapOptions) =>
  bitmap(resizeWidth!, resizeHeight!),
);
let frame: ImageBitmap;
const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame');
const encode = vi.spyOn(reportEncoding, 'encodeReportFrame');

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', resize);
  frame = bitmap(1600, 900);
  snapshot.mockReset().mockImplementation(async () => frame);
  encode
    .mockReset()
    .mockImplementation(async ({ width, height }) => ({ image: `${width}x${height}`, fallback: false }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  bridge.onMessage = undefined;
  bridge.send.mockReset();
});

/** The counter game standing still in its editor, with what the host tells every game about pictures. */
async function start(capabilities = [OWNED_DATA_PLAY, REPORT_PICTURE]) {
  const pending = boot(createCounterGame().module, { hostOrigin: 'https://app.test', headless: true, build: 'draft' });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  const all = [...capabilities, 'multiplayer'];
  send('hello', { protocol: 1, capabilities: all, mode: 'edit', build: 'draft', playerIndex: 0 });
  const runtime = (await pending) as RuntimeImpl<CounterDesign, CounterSave>;
  const draw = async () => {
    runtime.render();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const named = () => (sent('ready')[0]!.payload as { editor: string[] }).editor.includes('picture');
  return { runtime, draw, named };
}

it('a game that stands still in edit mode answers with a small picture of its whole frame', async () => {
  const { runtime, draw, named } = await start();
  expect(named()).toBe(true);
  const tick = runtime.clock.tick;
  await draw();
  expect(snapshot).not.toHaveBeenCalled();
  const replyTo = send('editor.picture', {});
  await draw();
  await vi.waitFor(() => expect(answers()).toEqual([{ replyTo, payload: { image: '768x432' } }]));
  expect(snapshot.mock.calls).toEqual([[true]]);
  expect(runtime.clock.tick).toBe(tick);
  await draw();
  expect(snapshot).toHaveBeenCalledTimes(1);
  expect(frame.close).toHaveBeenCalledTimes(1);
  runtime.dispose();
});

it('makes a picture smaller when it would not fit in a message, and a small one no larger', async () => {
  const { runtime, draw } = await start();
  encode.mockImplementationOnce(async () => ({ image: 'x'.repeat(EDITOR_PICTURE_MAX_CHARS + 1), fallback: false }));
  send('editor.picture', {});
  await draw();
  await vi.waitFor(() => expect(answers()).toMatchObject([{ payload: { image: '384x216' } }]));
  frame = bitmap(300, 600);
  send('editor.picture', {});
  await draw();
  await vi.waitFor(() => expect(answers()[1]).toMatchObject({ payload: { image: '300x600' } }));
  runtime.dispose();
});

it("does not hold the player's input, also where the encoder would for a bug report", async () => {
  const { runtime, draw } = await start();
  const hold = vi.spyOn(runtime, 'setLocalInputHeld');
  const shown = document.body.childElementCount;
  encode.mockImplementation(async (_image, holdView) => {
    const release = holdView();
    expect(document.body.childElementCount).toBe(shown);
    release();
    return { image: 'picture', fallback: true };
  });
  send('editor.picture', {});
  await draw();
  await vi.waitFor(() => expect(answers()).toMatchObject([{ payload: { image: 'picture' } }]));
  expect(hold).not.toHaveBeenCalled();
  runtime.dispose();
});

const join = () =>
  send('net.players', {
    local: 0,
    players: [0, 1].map((playerIndex) => ({ playerIndex, name: `P${playerIndex}`, connected: true })),
  });

it('takes none in a room, nor gives one that was on its way when others came in', async () => {
  const { runtime, draw } = await start();
  encode.mockImplementation(async () => {
    join();
    return { image: 'picture', fallback: false };
  });
  const first = send('editor.picture', {});
  await draw();
  await vi.waitFor(() => expect(answers()).toEqual([{ replyTo: first, payload: {} }]));
  const second = send('editor.picture', {});
  await vi.waitFor(() => expect(answers()[1]).toEqual({ replyTo: second, payload: {} }));
  await draw();
  expect(snapshot).toHaveBeenCalledTimes(1);
  runtime.dispose();
});

it("takes none of a player's own game files", async () => {
  const { runtime, draw, named } = await start([OWNED_DATA_PLAY]);
  expect(named()).toBe(false);
  const replyTo = send('editor.picture', {});
  await draw();
  await vi.waitFor(() => expect(answers()).toEqual([{ replyTo, payload: {} }]));
  expect(snapshot).not.toHaveBeenCalled();
  runtime.dispose();
});
