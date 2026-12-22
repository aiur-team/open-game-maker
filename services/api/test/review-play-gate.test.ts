import { expect, it, vi } from 'vitest';
import { createReviewPlayGate, type ReviewPlayVerdict } from '../src/review-rounds/play-gate.js';

const evidence = {
  browser: 'webkit',
  durationMs: 60_000,
  viewport: { width: 390, height: 844, deviceScaleFactor: 3, hasTouch: true },
};

it('checks each URL once, never for a read-only caller or a different origin', async () => {
  let finish!: (value: ReviewPlayVerdict) => void;
  const check = vi.fn(
    () =>
      new Promise<ReviewPlayVerdict>((resolve) => {
        finish = resolve;
      }),
  );
  const gate = createReviewPlayGate('https://app.example.test', check);
  const url = 'https://app.example.test/g/game/play?build=b1&scenario=one';
  expect(gate('https://elsewhere.example/path', 'user-a').state).toBe('unchecked');
  expect(gate(url, 'user-qa', () => false).state).toBe('unchecked');
  expect(gate(url, 'user-a').state).toBe('checking');
  expect(gate(url, 'user-b').state).toBe('checking');
  await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  expect(check).toHaveBeenCalledWith(url);
  finish({ ...evidence, verdict: 'pass', url });
  await vi.waitFor(() => expect(gate(url, 'user-b').state).toBe('pass'));
  expect(gate(url, 'user-qa', () => false).state).toBe('pass');
  expect(check).toHaveBeenCalledTimes(1);
});

it('fails closed when a result names a different scenario', async () => {
  const gate = createReviewPlayGate('https://app.example.test', async () => ({
    ...evidence,
    verdict: 'pass',
    url: 'https://app.example.test/other',
  }));
  const url = 'https://app.example.test/live/game/42?scenario=one';
  expect(gate(url, 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(gate(url, 'user-a').state).toBe('fail'));
});

it('never accepts a Chromium result as a WebKit pass', async () => {
  const url = 'https://app.example.test/g/game/play?build=b1';
  const gate = createReviewPlayGate('https://app.example.test', async () => ({
    ...evidence,
    browser: 'chromium',
    verdict: 'pass',
    url,
  }));
  expect(gate(url, 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(gate(url, 'user-a').state).toBe('fail'));
});

it.each([
  ['fail', { reason: 'WebKit tab crash' }],
  ['fail', { reason: 'scenario one did not start (got none)' }],
  ['fail', { reason: 'game did not report its first frame', failure: 'first_frame_missing' }],
  ['unchecked', { reason: 'could not verify the review session', failure: 'session_unavailable' }],
  ['unchecked', { reason: 'game access denied', failure: 'access_denied' }],
  ['unchecked', { reason: 'navigation failed (503)' }],
  ['unchecked', { reason: 'page.goto: Could not connect to the server.' }],
  ['unchecked', { reason: "browserType.launch: Executable doesn't exist" }],
])('says %s after a check that ended with %o', async (state, ended) => {
  const url = 'https://app.example.test/g/game/play?build=b1&scenario=one';
  const gate = createReviewPlayGate('https://app.example.test', async () => ({
    ...evidence,
    ...ended,
    verdict: 'fail',
    url,
  }));
  expect(gate(url, 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(gate(url, 'user-a').state).toBe(state));
});

it('tries again a minute after a check that could not start', async () => {
  let time = 0;
  const check = vi.fn().mockRejectedValueOnce(new Error('auth is unavailable'));
  const url = 'https://app.example.test/g/game/play?build=b1';
  check.mockResolvedValueOnce({ ...evidence, verdict: 'pass', url });
  const gate = createReviewPlayGate('https://app.example.test', check, undefined, () => time);
  expect(gate(url, 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(gate(url, 'user-a').state).toBe('unchecked'));
  time = 60_000;
  expect(gate(url, 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(gate(url, 'user-a').state).toBe('pass'));
});

it('limits queued checks per user', () => {
  const gate = createReviewPlayGate('https://app.example.test', () => new Promise(() => {}));
  const url = (n: number) => `https://app.example.test/g/game/play?build=b${n}`;
  for (const n of [1, 2, 3]) expect(gate(url(n), 'user-a').state).toBe('checking');
  expect(gate(url(4), 'user-a').state).toBe('unchecked');
  expect(gate(url(4), 'user-b').state).toBe('checking');
});
