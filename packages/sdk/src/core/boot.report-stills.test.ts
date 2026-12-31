import type { Envelope, HostToGame } from '@ogm/contracts';
import { REPORT_STILL_OFFSETS_MS } from '@ogm/contracts/bridge';
import { OWNED_DATA_PLAY, REPORT_PICTURE } from '@ogm/contracts/owned-data';
import { afterEach, expect, it, vi } from 'vitest';

import { boot } from './boot.js';
import { RuntimeImpl } from './runtime.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import * as reportEncoding from '../saves/report-frame-encoding.js';
import * as thumbnail from '../saves/thumbnail.js';

const bridge = vi.hoisted(() => ({
  close: vi.fn(),
  hostOrigin: undefined as string | undefined,
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));

vi.mock('@ogm/iframe-bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/iframe-bridge')>()),
  openGameBridge: vi.fn((options: { hostOrigin: string; onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.hostOrigin = options.hostOrigin;
    bridge.onMessage = options.onMessage;
    return {
      ready: Promise.resolve(),
      send: bridge.send,
      close: bridge.close,
      request: vi.fn(),
      stats: () => ({ dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 }),
    };
  }),
}));

let id = 0;
const message = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  ({ v: 1, id: `host-${++id}`, t, payload }) as Extract<HostToGame, { t: T }>;

afterEach(() => {
  vi.restoreAllMocks();
  bridge.onMessage = undefined;
  bridge.send.mockClear();
});

// The host asks for −15 s only when the build says it keeps one (#3646).
it('advertises the fourth still and answers four different moments', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const snapshot = vi
    .spyOn(thumbnail, 'snapshotReportFrame')
    .mockImplementation(async () => ({ close: vi.fn(), takenAt: now }) as unknown as ImageBitmap);
  vi.spyOn(reportEncoding, 'encodeReportFrame').mockImplementation(async (image) => ({
    image: `taken at ${(image as unknown as { takenAt: number }).takenAt}`,
    fallback: false,
  }));
  const pending = boot(createCounterGame().module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', { protocol: 1, capabilities: ['events'], mode: 'play', build: 'published', playerIndex: 0 }),
  );
  const runtime = await pending;
  const sent = (t: string) => bridge.send.mock.calls.map(([envelope]) => envelope).filter((sent) => sent.t === t);
  expect(sent('ready')[0].payload).toMatchObject({ reportCaptureAsync: true, reportStillMaxMs: 15_000 });

  for (now = 0; now <= 20_000; now += 5_000) {
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  now = 20_000;
  expect(snapshot).toHaveBeenCalledTimes(5);
  for (const offsetMs of REPORT_STILL_OFFSETS_MS) bridge.onMessage!(message('capture.still', { offsetMs }));
  await vi.waitFor(() => expect(sent('capture.frame')).toHaveLength(4));
  expect(sent('capture.frame').map(({ payload }) => payload.image)).toEqual([
    'taken at 20000',
    'taken at 15000',
    'taken at 10000',
    'taken at 5000',
  ]);
  runtime.dispose();
});

// The host keeps every game's ring of frames off (#4335); reports had no picture at all since (#3977).
it.each([
  { play: 'ordinary', capabilities: [OWNED_DATA_PLAY, REPORT_PICTURE], images: ['picture 2'] },
  { play: 'private', capabilities: [OWNED_DATA_PLAY], images: [undefined] },
])('without the ring, a paused game in $play play answers with $images', async ({ capabilities, images }) => {
  const image = { close: vi.fn() };
  let taken = 0;
  /* The first frame is blank, as one that a game skipped. */
  const snapshot = vi
    .spyOn(thumbnail, 'snapshotReportFrame')
    .mockImplementation(async () => (++taken === 1 ? undefined : (image as unknown as ImageBitmap)));
  vi.spyOn(reportEncoding, 'encodeReportFrame').mockImplementation(async () => {
    expect(image.close).not.toHaveBeenCalled();
    return { image: `picture ${taken}`, fallback: false };
  });
  const pending = boot(createCounterGame().module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities, mode: 'play', build: 'published', playerIndex: 0 }));
  const runtime = (await pending) as RuntimeImpl<unknown, unknown>;
  const sent = (t: string) => bridge.send.mock.calls.map(([envelope]) => envelope).filter((sent) => sent.t === t);
  const allowed = capabilities.includes(REPORT_PICTURE);
  expect(sent('ready')[0].payload).toMatchObject({
    reportCaptureAsync: allowed,
    reportStillMaxMs: allowed ? 0 : 15_000,
  });
  const draw = async () => {
    runtime.render();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  await draw();
  bridge.onMessage!(message('lifecycle.pause', {}));
  await draw();
  expect(snapshot).not.toHaveBeenCalled();

  bridge.onMessage!(message('capture.still', { offsetMs: 0 }));
  for (let frame = 0; frame < 4; frame++) await draw();
  await vi.waitFor(() => expect(sent('capture.frame')).toHaveLength(1));
  expect(sent('capture.frame').map(({ payload }) => payload.image)).toEqual(images);
  /* It takes no more once it has one, and lets go of it. */
  await draw();
  expect(snapshot).toHaveBeenCalledTimes(allowed ? 2 : 0);
  expect(image.close).toHaveBeenCalledTimes(allowed ? 1 : 0);
  runtime.dispose();
});
