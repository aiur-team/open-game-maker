import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { readEnergySnapshot } from '../../src/energy/source.js';
import { energyLevel, playerView } from '../../src/energy/view.js';
import { openRouterReading, readOpenRouter } from '../../src/energy/openrouter.js';
import { hostProviderReadings, usageWatchReadings } from '../../src/energy/usage-watch.js';
import { worked, ZONE } from '../budget/fixture.js';

// With aiur's daemons stopped, Resources showed every Codex and Claude source as unknown (2026-12-18). The host's
// hourly usage watch already reads both Claude logins and Codex; Resources reads its state file instead of aiur.
const at = new Date('2026-12-18T19:30:00.000Z');
const state = {
  codex: { provider: 'codex', used: 53, reset: '2026-12-25T19:14:47Z', at: '2026-12-18T19:00:02Z' },
  'login-a': { provider: 'claude', used: 0.0, reset: '2026-12-25T09:00:00+00:00', at: '2026-12-18T19:00:02Z' },
  'login-b': { provider: 'claude', used: 23.0, reset: '2026-12-25T01:00:00+00:00', at: '2026-12-18T19:00:02Z' },
};

function stateFile(body: unknown): string {
  const path = join(mkdtempSync(join(tmpdir(), 'usage-watch-')), 'usage-watch.state.json');
  writeFileSync(path, JSON.stringify(body));
  return path;
}

describe('usage watch readings', () => {
  it('shows each Claude login and Codex with its share and reset time', () => {
    const readings = usageWatchReadings(stateFile(state), at)!;
    expect(
      readings.map(({ id, label, usedPercent, resetsAt, stale, basis }) => ({
        id,
        label,
        usedPercent,
        resetsAt,
        stale,
        basis,
      })),
    ).toEqual([
      {
        id: 'codex:codex',
        label: 'Codex',
        usedPercent: 53,
        resetsAt: '2026-12-25T19:14:47.000Z',
        stale: false,
        basis: 'reported',
      },
      {
        id: 'claude:login-a',
        label: 'Claude login-a',
        usedPercent: 0,
        resetsAt: '2026-12-25T09:00:00.000Z',
        stale: false,
        basis: 'reported',
      },
      {
        id: 'claude:login-b',
        label: 'Claude login-b',
        usedPercent: 23,
        resetsAt: '2026-12-25T01:00:00.000Z',
        stale: false,
        basis: 'reported',
      },
    ]);
  });

  it('marks a reading older than two hours stale and its share unknown, keeping its age', () => {
    // The watch keeps the last good reading when a read fails (Codex failed every hour from 12-15 on).
    const old = { codex: { ...state.codex, at: '2026-12-18T17:29:59Z' } };
    const [codex] = usageWatchReadings(stateFile(old), at)!;
    expect(codex).toMatchObject({
      usedPercent: null,
      stale: true,
      basis: 'unknown',
      observedAt: '2026-12-18T17:29:59.000Z',
    });
    const fresh = { codex: { ...state.codex, at: '2026-12-18T17:30:00Z' } };
    expect(usageWatchReadings(stateFile(fresh), at)![0]).toMatchObject({ usedPercent: 53, stale: false });
  });

  it('is absent when the file is missing, unreadable or names no provider', () => {
    expect(usageWatchReadings(join(tmpdir(), 'no-such-usage-watch.json'), at)).toBeNull();
    const broken = stateFile({});
    writeFileSync(broken, '{');
    expect(usageWatchReadings(broken, at)).toBeNull();
    // A state file from before the watch recorded providers cannot say which account is which.
    expect(
      usageWatchReadings(stateFile({ codex: { used: 1, reset: null, at: '2026-12-18T19:00:02Z' } }), at),
    ).toBeNull();
  });
});

describe('provider readings with the usage watch', () => {
  const ledger = () => join(mkdtempSync(join(tmpdir(), 'fal-')), 'fal-ledger.json');
  const aiur = { baseUrl: 'http://127.0.0.1:4999', token: 't' };

  it('reads Codex and Claude from the watch and sends aiur nothing, even with aiur configured', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 }));
    const readings = hostProviderReadings({
      aiur,
      voiceEnvFile: join(tmpdir(), 'no-such-voice.env'),
      openRouterEnvFile: join(tmpdir(), 'no-such-openrouter.env'),
      falLedger: ledger(),
      usageWatch: stateFile(state),
      fetcher,
    });
    const snapshot = await readEnergySnapshot({ db: worked().db, zone: ZONE, readings, netlifyLog: null }, at, {
      fresh: true,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await readings.capacity!(at)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    const sources = playerView(snapshot, 'balanced').sources;
    expect(
      sources.filter(({ id }) => /^(codex|claude)/.test(id)).map(({ id, usedPercent }) => [id, usedPercent]),
    ).toEqual([
      ['codex:codex', 53],
      ['claude:login-a', 0],
      ['claude:login-b', 23],
    ]);
    expect(energyLevel(snapshot)).not.toBe('unknown');
  });

  it('keeps an uncovered provider unknown rather than dropping its row', async () => {
    // A host whose Codex read has never succeeded records only Claude logins.
    const readings = hostProviderReadings({
      aiur,
      voiceEnvFile: join(tmpdir(), 'no-such-voice.env'),
      openRouterEnvFile: join(tmpdir(), 'no-such-openrouter.env'),
      falLedger: ledger(),
      usageWatch: stateFile({ 'login-a': state['login-a'] }),
      fetcher: vi.fn<typeof fetch>(),
    });
    const rows = (await readings.read(at)).map(({ id, usedPercent }) => [id, usedPercent]);
    expect(rows).toContainEqual(['claude:login-a', 0]);
    expect(rows).toContainEqual(['codex', null]);
    expect(rows).toContainEqual(['openrouter', null]);
    expect(rows).not.toContainEqual(['claude', null]);
  });

  // #4035: with aiur off, OpenRouter's own figures come from its key; the key itself reaches no reading.
  it('reads OpenRouter from its key and shows members a share without dollars', async () => {
    const env = join(mkdtempSync(join(tmpdir(), 'openrouter-')), 'env');
    writeFileSync(env, 'OPENROUTER_API_KEY=test-key\n');
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ data: { label: 'test', limit: 20, limit_remaining: 5, usage: 90 } }),
    );
    const readings = hostProviderReadings({
      aiur: null,
      voiceEnvFile: join(tmpdir(), 'no-such-voice.env'),
      openRouterEnvFile: env,
      falLedger: ledger(),
      usageWatch: stateFile(state),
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

  it('falls back to aiur while the watch has no state file', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 }));
    const readings = hostProviderReadings({
      aiur,
      voiceEnvFile: join(tmpdir(), 'no-such-voice.env'),
      openRouterEnvFile: join(tmpdir(), 'no-such-openrouter.env'),
      falLedger: ledger(),
      usageWatch: join(tmpdir(), 'no-such-usage-watch.json'),
      fetcher,
    });
    await readings.read(at);
    expect(fetcher.mock.calls.map(([url]) => String(url))).toContain('http://127.0.0.1:4999/api/v1/capacity');
  });
});
