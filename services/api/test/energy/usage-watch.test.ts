import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { readEnergySnapshot } from '../../src/energy/source.js';
import { energyLevel, jobEnergyView, playerView } from '../../src/energy/view.js';
import { hostProviderReadings, usageWatchReadings } from '../../src/energy/usage-watch.js';
import { asUser, makeApp } from '../helpers.js';
import { ids, worked, ZONE } from '../budget/fixture.js';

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

// The readings name their account, not their window (`claude:login-a`), so Resources could not tell they are weekly: the
// cards lost their period and every game's Minerals share read as unknown (#2158).
it('says each reading is a weekly one, except to old workers, whose bundle takes no new field', async () => {
  const readings = { read: async () => usageWatchReadings(stateFile(state), at)! };
  const snapshot = await readEnergySnapshot({ db: worked().db, zone: ZONE, readings, netlifyLog: null }, at);
  expect(playerView(snapshot, 'balanced').sources.map(({ window }) => window)).toEqual(['week', 'week', 'week']);
  expect(snapshot.resources.find(({ id }) => id === 'claude/login-a')).toMatchObject({ window: 'week' });
  const job = jobEnergyView(snapshot, 'balanced').sources;
  expect(job.filter((source) => 'window' in source)).toEqual([]);
  // The bundle still names the login its binding names, so a worker can match the two.
  expect(job.map(({ id }) => id)).toContain('claude:login-b');
});

// The logins are the operator's own accounts; any signed-in player can read their Energy.
it('never names a host login to a player, on a read or a save, and still names it to an admin', async () => {
  const deps = worked();
  deps.registry.energyReadings = { read: async () => usageWatchReadings(stateFile(state), at)! };
  const { app } = await makeApp(deps);
  const saved = {
    method: 'PUT',
    headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
    body: JSON.stringify({ preference: 'best' }),
  };
  for (const response of [
    await app.request('/api/v1/energy', { headers: asUser(ids.creator) }),
    await app.request('/api/v1/energy/preference', saved),
  ]) {
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain('login-');
    expect(JSON.parse(text).sources.map((source: { id: string; label: string }) => [source.id, source.label])).toEqual([
      ['codex:1', 'Codex'],
      ['claude:1', 'Claude 1'],
      ['claude:2', 'Claude 2'],
    ]);
  }
  const admin = await app.request('/api/v1/energy/admin', { headers: asUser(ids.admin) });
  expect(await admin.text()).toContain('claude/login-a');
});

describe('provider readings with the usage watch', () => {
  const ledger = () => join(mkdtempSync(join(tmpdir(), 'fal-')), 'fal-ledger.json');
  const aiur = { baseUrl: 'http://127.0.0.1:4999', token: 't' };

  it('reads Codex and Claude from the watch and sends aiur nothing, even with aiur configured', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 }));
    const readings = hostProviderReadings({
      aiur,
      voiceEnvFile: join(tmpdir(), 'no-such-voice.env'),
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

  it('falls back to aiur while the watch has no state file', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 }));
    const readings = hostProviderReadings({
      aiur,
      voiceEnvFile: join(tmpdir(), 'no-such-voice.env'),
      falLedger: ledger(),
      usageWatch: join(tmpdir(), 'no-such-usage-watch.json'),
      fetcher,
    });
    await readings.read(at);
    expect(fetcher.mock.calls.map(([url]) => String(url))).toContain('http://127.0.0.1:4999/api/v1/capacity');
  });
});
