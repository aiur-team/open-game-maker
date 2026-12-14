import { expect, it, vi } from 'vitest';
import { createReviewPlayGate, type ReviewPlayVerdict } from '../src/review-rounds/play-gate.js';

const evidence = {
  browser: 'webkit',
  durationMs: 60_000,
  viewport: { width: 390, height: 844, deviceScaleFactor: 3, hasTouch: true },
};

it('checks once per URL and session, and never opens a different origin', async () => {
  let finish!: (value: ReviewPlayVerdict) => void;
  const check = vi.fn(
    () =>
      new Promise<ReviewPlayVerdict>((resolve) => {
        finish = resolve;
      }),
  );
  const gate = createReviewPlayGate('https://app.example.test', check);
  const url = 'https://app.example.test/g/game/play?build=b1&scenario=one';
  expect(gate('https://elsewhere.example/path', 'session=a', 'user-a').state).toBe('unchecked');
  expect(gate(url, undefined, 'user-a').state).toBe('unchecked');
  expect(gate(url, 'session=a', 'user-a').state).toBe('checking');
  expect(gate(url, 'session=a', 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  finish({ ...evidence, verdict: 'pass', url });
  await vi.waitFor(() => expect(gate(url, 'session=a', 'user-a').state).toBe('pass'));
  expect(gate(url, 'session=b', 'user-b').state).toBe('checking');
});

it('fails closed when a result names a different scenario', async () => {
  const gate = createReviewPlayGate('https://app.example.test', async () => ({
    ...evidence,
    verdict: 'pass',
    url: 'https://app.example.test/other',
  }));
  const url = 'https://app.example.test/live/game/42?scenario=one';
  expect(gate(url, 'session=a', 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(gate(url, 'session=a', 'user-a').state).toBe('fail'));
});

it('never accepts a Chromium result as a WebKit pass', async () => {
  const url = 'https://app.example.test/g/game/play?build=b1';
  const gate = createReviewPlayGate('https://app.example.test', async () => ({
    ...evidence,
    browser: 'chromium',
    verdict: 'pass',
    url,
  }));
  expect(gate(url, 'session=a', 'user-a').state).toBe('checking');
  await vi.waitFor(() => expect(gate(url, 'session=a', 'user-a').state).toBe('fail'));
});

it('limits queued checks per user even when their cookie changes', () => {
  const gate = createReviewPlayGate('https://app.example.test', () => new Promise(() => {}));
  const url = (n: number) => `https://app.example.test/g/game/play?build=b${n}`;
  expect(gate(url(1), 'session=a', 'user-a').state).toBe('checking');
  expect(gate(url(2), 'session=a; extra=1', 'user-a').state).toBe('checking');
  expect(gate(url(3), 'session=a; extra=2', 'user-a').state).toBe('checking');
  expect(gate(url(4), 'session=a; extra=3', 'user-a').state).toBe('unchecked');
  expect(gate(url(4), 'session=b', 'user-b').state).toBe('checking');
});
