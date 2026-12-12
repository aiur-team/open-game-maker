import { chromium, webkit, type Browser } from 'playwright';
import { afterEach, expect, it, vi } from 'vitest';

import { launch, launchWebkit, openGame, type OpenGameOptions } from '../src/browser.js';
import { measureLoad, type PerfOptions } from '../src/perf.js';

afterEach(() => vi.restoreAllMocks());

it('refuses Mini before opening a game context in the ordinary web runner', async () => {
  const newContext = vi.fn().mockRejectedValue(new Error('unexpected browser context'));
  const browser = { newContext } as unknown as Browser;
  await expect(
    openGame(browser, 'http://127.0.0.1:1/', { viewport: 'phone', tier: 'mini' as OpenGameOptions['tier'] }),
  ).rejects.toThrow('browser capture tier');
  expect(newContext).not.toHaveBeenCalled();
});

it('refuses Mini before opening a load-profiling context for an ordinary web game', async () => {
  const newContext = vi.fn().mockRejectedValue(new Error('unexpected browser context'));
  const browser = { newContext } as unknown as Browser;
  await expect(measureLoad(browser, 'http://127.0.0.1:1/', { tier: 'mini' as PerfOptions['tier'] })).rejects.toThrow(
    'browser capture tier',
  );
  expect(newContext).not.toHaveBeenCalled();
});

it('uses software compositing only for the L1 software browser', async () => {
  const start = vi.spyOn(chromium, 'launch').mockResolvedValue({} as never);
  await launch(true, true);
  await launch(true);
  await launch(false, true);
  expect(start.mock.calls[0]?.[0]?.args).toContain('--disable-gpu-compositing');
  expect(start.mock.calls[1]?.[0]?.args).not.toContain('--disable-gpu-compositing');
  expect(start.mock.calls[2]?.[0]?.args).not.toContain('--disable-gpu-compositing');
});

// Kevin (2026-12-07): the automatic check browsers on the NUC must not play game audio out loud (#2149).
it('mutes every check browser it launches', async () => {
  const start = vi.spyOn(chromium, 'launch').mockResolvedValue({} as never);
  const startWebkit = vi.spyOn(webkit, 'launch').mockResolvedValue({} as never);
  await launch(true);
  await launch(false, false, true, ['--host-resolver-rules=MAP x 127.0.0.1']);
  await launchWebkit();
  for (const call of start.mock.calls) expect(call[0]?.args).toContain('--mute-audio');
  const env = startWebkit.mock.calls[0]?.[0]?.env;
  expect(env).toMatchObject({ PULSE_SERVER: 'unix:/nonexistent', PIPEWIRE_REMOTE: 'none' });
  expect(env?.PATH).toBe(process.env.PATH);
});
