import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { openRouterReading, readOpenRouter } from '../../src/energy/openrouter.js';
import { readEnergySnapshot } from '../../src/energy/source.js';
import { hostProviderReadings } from '../../src/energy/usage-watch.js';
import { playerView } from '../../src/energy/view.js';
import { worked, ZONE } from '../budget/fixture.js';

const at = new Date('2026-12-18T19:30:00.000Z');

// #4035: with aiur off, OpenRouter's own figures come from its key; the key itself reaches no reading.
it('reads OpenRouter from its key and shows members a share without dollars', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openrouter-'));
  const env = join(dir, 'env');
  writeFileSync(env, 'OPENROUTER_API_KEY=test-key\n');
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ data: { label: 'test', limit: 20, limit_remaining: 5, usage: 90 } }),
  );
  const readings = hostProviderReadings({
    aiur: null,
    voiceEnvFile: join(dir, 'no-such-voice.env'),
    openRouterEnvFile: env,
    falLedger: join(dir, 'no-such-ledger.json'),
    usageWatch: join(dir, 'no-such-watch.json'),
    fetcher,
  });
  const snapshot = await readEnergySnapshot({ db: worked().db, zone: ZONE, readings, netlifyLog: null }, at);
  expect(fetcher.mock.calls).toEqual([
    ['https://openrouter.ai/api/v1/key', expect.objectContaining({ headers: { authorization: 'Bearer test-key' } })],
  ]);
  expect(snapshot.resources.filter(({ provider }) => provider === 'openrouter')).toMatchObject([
    { id: 'openrouter/balance', unit: 'usd', used: 15, limit: 20, left: 5, state: 'available', basis: 'reported' },
  ]);
  const member = playerView(snapshot, 'balanced');
  expect(member.sources.filter(({ id }) => id.startsWith('openrouter'))).toMatchObject([
    { id: 'openrouter', usedPercent: 75, stale: false },
  ]);
  expect(JSON.stringify(snapshot)).not.toContain('test-key');
  expect(JSON.stringify(member)).not.toMatch(/usd/i);
});

it('keeps OpenRouter unknown when its key is refused, and a spend without a limit has no share', async () => {
  expect(await readOpenRouter('k', () => Promise.reject(new Error('HTTP 401')))).toBeNull();
  expect(openRouterReading({ data: {} }, at.toISOString())).toBeNull();
  expect(openRouterReading({ data: { limit: null, usage: 3.25 } }, at.toISOString())).toMatchObject({
    usedPercent: null,
    spentMicroUsd: 3_250_000,
    capMicroUsd: null,
  });
});
