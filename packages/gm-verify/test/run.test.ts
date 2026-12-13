import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Browser } from 'playwright';
import { describe, expect, it, vi } from 'vitest';

import { openGame, type OpenGameOptions } from '../src/browser.js';
import { measureLoad, type PerfOptions } from '../src/perf.js';
import { runVerify, type RunVerifyOptions } from '../src/run.js';

describe('web verification tiers', () => {
  it('reports an unsupported tier before acquiring a capture slot', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gm-run-tier-'));
    const result = await runVerify({
      url: 'http://127.0.0.1:1/',
      outDir: join(root, 'shots'),
      viewport: 'phone',
      tier: 'mini' as RunVerifyOptions['tier'],
      software: true,
      slots: { runtimeDir: root, slots: 0, waitMs: 1, pollMs: 1 },
    });

    expect(result.report.verdict).toBe('error');
    expect(result.report.error).toBe('web verification tier must be desktop, mobile, or low');
    expect(existsSync(result.reportPath)).toBe(true);
  });

  it('rejects Mini before opening a browser context for capture or load measurement', async () => {
    const newContext = vi.fn().mockRejectedValue(new Error('unexpected context'));
    const browser = { newContext } as unknown as Browser;
    const url = 'http://127.0.0.1:1/';

    await expect(
      openGame(browser, url, { viewport: 'phone', tier: 'mini' as OpenGameOptions['tier'] }),
    ).rejects.toThrow(/desktop.*mobile.*low/);
    await expect(measureLoad(browser, url, { tier: 'mini' as PerfOptions['tier'] })).rejects.toThrow(
      /desktop.*mobile.*low/,
    );
    expect(newContext).not.toHaveBeenCalled();
  });
});

describe('runVerify failure envelope', () => {
  it('writes an error report and an end event when the host semaphore cannot be acquired', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gm-run-failure-'));
    const outDir = join(root, 'shots');
    const eventsFile = join(root, 'events.jsonl');
    const result = await runVerify({
      url: 'http://127.0.0.1:1/',
      outDir,
      viewport: 'phone',
      tier: 'mobile',
      software: true,
      eventsFile,
      slots: { runtimeDir: root, slots: 0, waitMs: 1, pollMs: 1 },
    });

    expect(result.report.verdict).toBe('error');
    expect(result.report.error).toMatch(/no free capture slot/);
    expect(existsSync(result.reportPath)).toBe(true);
    expect(
      readFileSync(eventsFile, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).phase),
    ).toEqual(['start', 'end']);
  });
});
