import { afterEach, expect, it, vi } from 'vitest';

const SENT = 'Tue, 29 Dec 2026 12:00:00 GMT';
const SENT_MS = Date.parse(SENT);
let monotonic = 1000.25;
const clock = async () => {
  vi.resetModules();
  vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
  return import('./server-clock');
};
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(['2020-01-01', '2031-01-01'])('follows the server on a device that thinks it is %s', async (device) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(device) });
  const { noteServerTime, serverNow } = await clock();
  noteServerTime(new Headers({ date: SENT }));
  monotonic += 59_999.4;
  expect(serverNow()).toBe(SENT_MS + 999 + 60_000);
});

it('does not know the time without a readable date, and counts how long an answer lay in a cache', async () => {
  const { noteServerTime, serverNow } = await clock();
  noteServerTime(new Headers());
  expect(serverNow()).toBeUndefined();
  noteServerTime(new Headers({ date: SENT, age: '30' }));
  expect(serverNow()).toBe(SENT_MS + 999 + 30_000);
  noteServerTime(new Headers({ date: SENT }));
  expect(serverNow()).toBe(SENT_MS + 999 + 30_000);
});
