import type { Envelope, HostToGame } from '@ogm/contracts';
import { REPORT_STILL_OFFSETS_MS } from '@ogm/contracts/bridge';
import { OWNED_DATA_PLAY } from '@ogm/contracts/owned-data';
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

afterEach(() => vi.restoreAllMocks());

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

/* The host tells every game to keep no pictures (issue 4335), and still compares looks in the editor. */
it.each([true, undefined])('takes a picture of now only for a host that may ask (%s)', async (freshStills) => {
  bridge.onMessage = undefined;
  bridge.send.mockClear();
  const snapshot = vi
    .spyOn(thumbnail, 'snapshotReportFrame')
    .mockImplementation(async () => ({ close: vi.fn() }) as unknown as ImageBitmap);
  vi.spyOn(reportEncoding, 'encodeReportFrame').mockResolvedValue({ image: 'now', fallback: false });
  const pending = boot(createCounterGame().module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  const capabilities = [OWNED_DATA_PLAY];
  bridge.onMessage!(
    message('hello', { protocol: 1, capabilities, mode: 'edit', build: 'published', playerIndex: 0, freshStills }),
  );
  const runtime = (await pending) as RuntimeImpl<unknown, unknown>;
  const sent = (t: string) => bridge.send.mock.calls.map(([envelope]) => envelope).filter((sent) => sent.t === t);
  expect(sent('ready')[0].payload).toMatchObject({ reportCaptureAsync: false, freshStills: freshStills === true });
  runtime.render();
  expect(snapshot).not.toHaveBeenCalled();
  bridge.onMessage!(message('capture.still', { offsetMs: 0, fresh: true }));
  runtime.render();
  runtime.render();
  await vi.waitFor(() => expect(sent('capture.frame')).toHaveLength(1));
  expect(sent('capture.frame')[0].payload).toEqual(freshStills ? { image: 'now', fallback: false } : {});
  runtime.dispose();
});
