import { beforeEach, expect, it, vi } from 'vitest';

const exec = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync: exec }));
import { checkedPlay } from './play-gate.ts';

const url = 'https://app.example.test/g/game/play?build=one&scenario=one';
const config = { command: '/usr/bin/gm', origins: ['https://app.example.test'], storageState: '/private/qa.json' };
const pass = {
  url,
  browser: 'webkit',
  verdict: 'pass',
  sessionVerified: true,
  sessionRole: 'qa',
  durationMs: 60_000,
  viewport: { width: 390, height: 844, deviceScaleFactor: 3, hasTouch: true },
};
beforeEach(() => exec.mockReset());

it('accepts only a passing iPhone WebKit check for the exact URL', () => {
  exec.mockReturnValue(JSON.stringify(pass));
  expect(checkedPlay(url, config)).toBe(true);
  expect(exec).toHaveBeenCalledWith(
    config.command,
    ['qa', 'review-play', url, '--json', '--require-qa', '--storage-state', config.storageState],
    expect.any(Object),
  );
  for (const bad of [
    { ...pass, browser: 'chromium' },
    { ...pass, url: url.replace('one', 'two') },
    { ...pass, durationMs: 59_999 },
    { ...pass, verdict: 'fail' },
    { ...pass, sessionVerified: false },
    { ...pass, sessionRole: undefined },
    { ...pass, viewport: { ...pass.viewport, deviceScaleFactor: 2 } },
  ]) {
    exec.mockReturnValue(JSON.stringify(bad));
    expect(checkedPlay(url, config)).toBe(false);
  }
});

it('fails closed and records the reason when the QA storage state is not configured', () => {
  const record = vi.fn();
  expect(checkedPlay(url, { command: config.command, origins: config.origins }, record)).toBe(false);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ verdict: 'fail', failure: 'session_missing' }));
  expect(exec).not.toHaveBeenCalled();
});

it('fails closed without a checker, for another origin, and on checker failure', () => {
  expect(checkedPlay(url)).toBe(false);
  expect(checkedPlay('https://elsewhere.example/live/1', config)).toBe(false);
  expect(checkedPlay('https://app.example.test/play/game?scenario=one', config)).toBe(false);
  expect(exec).not.toHaveBeenCalled();
  exec.mockReturnValue('invalid JSON');
  expect(checkedPlay(url, config)).toBe(false);
});

it('requires scenario evidence for a passing release link', () => {
  const released = 'https://app.example.test/g/game/play?scenario=one';
  exec.mockReturnValueOnce(JSON.stringify({ ...pass, url: released, scenarioUnchecked: 'no declared scenarios' }));
  exec.mockReturnValueOnce(JSON.stringify({ ...pass, url: released }));
  expect(checkedPlay(released, config)).toBe(false);
  expect(checkedPlay(released, config)).toBe(true);
});

it('retains a failed checker report without enabling Play', () => {
  const report = { ...pass, verdict: 'fail', reason: 'WebKit tab crash', peakJsHeapBytes: null };
  const record = vi.fn();
  exec.mockImplementationOnce(() => {
    throw Object.assign(new Error('failed'), { stdout: JSON.stringify(report) });
  });
  expect(checkedPlay(url, config, record)).toBe(false);
  expect(record).toHaveBeenCalledWith(report);
});

it('requires a live generation before enabling a live review', () => {
  const liveUrl = 'https://app.example.test/live/game/42?scenario=one';
  const liveConfig = { ...config, liveStorageState: '/private/live.json' };
  exec.mockReturnValue(JSON.stringify({ ...pass, url: liveUrl }));
  expect(checkedPlay(liveUrl, liveConfig)).toBe(false);
  exec.mockReturnValue(
    JSON.stringify({
      ...pass,
      url: liveUrl,
      generation: '00000000-0000-0000-0000-000000000000',
    }),
  );
  expect(checkedPlay(liveUrl, liveConfig)).toBe(true);
  expect(exec).toHaveBeenLastCalledWith(
    config.command,
    ['qa', 'review-play', liveUrl, '--json', '--require-session', '--storage-state', liveConfig.liveStorageState],
    expect.any(Object),
  );
});

it('does not enable a live link without verified session evidence', () => {
  const liveUrl = 'https://app.example.test/live/game/42?scenario=one';
  const liveConfig = { ...config, liveStorageState: '/private/live.json' };
  exec.mockReturnValue(
    JSON.stringify({
      ...pass,
      sessionVerified: false,
      url: liveUrl,
      generation: '00000000-0000-0000-0000-000000000000',
    }),
  );
  expect(checkedPlay(liveUrl, liveConfig)).toBe(false);
});

it('keeps using an existing authorized session for live links when no separate live state is configured', () => {
  const liveUrl = 'https://app.example.test/live/game/42?scenario=one';
  exec.mockReturnValue(
    JSON.stringify({
      ...pass,
      url: liveUrl,
      sessionRole: undefined,
      generation: '00000000-0000-0000-0000-000000000000',
    }),
  );
  expect(checkedPlay(liveUrl, config)).toBe(true);
  expect(exec).toHaveBeenCalledWith(
    config.command,
    ['qa', 'review-play', liveUrl, '--json', '--require-session', '--storage-state', config.storageState],
    expect.any(Object),
  );
});

it('fails closed when no session is configured for a live review', () => {
  const liveUrl = 'https://app.example.test/live/game/42?scenario=one';
  const record = vi.fn();
  expect(checkedPlay(liveUrl, { command: config.command, origins: config.origins }, record)).toBe(false);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ verdict: 'fail', failure: 'session_missing' }));
  expect(exec).not.toHaveBeenCalled();
});
