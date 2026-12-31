import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ENERGY_BINDING_SOURCE_PREFIX, EnergyAdminView, EnergyView } from '@ogm/contracts';

import { envFileValue } from '../../src/energy/env-file.js';
import {
  aiurReadings,
  elevenLabsReading,
  falReading,
  aiurCapacityReadings,
  providerReadings,
  type ProviderReading,
} from '../../src/energy/providers.js';
import { energySource, readEnergySnapshot } from '../../src/energy/source.js';
import { energyLevel, jobEnergyView, playerView } from '../../src/energy/view.js';
import { asUser, makeApp } from '../helpers.js';
import { ids, NOW, worked, ZONE } from '../budget/fixture.js';

// Shapes as the NUC's aiur daemon returned them on 2026-11-22 (contract `aiur.usage` v1).
const claude = {
  contract: 'aiur.usage',
  contract_version: 1,
  provider: {
    provider: 'claude',
    freshness: 'fresh',
    observed_at: '2026-11-22T22:07:20Z',
    fields: {
      summary_label: 'worst of 2 accounts',
      windows: {
        seven_day: {
          kind: 'rate_limit',
          name: 'Weekly (all models)',
          observed_at: '2026-11-22T22:07:20Z',
          resets_at: '2026-11-27T09:00:00.159733Z',
          used_percent: 53.0,
        },
      },
    },
  },
};
const codex = (freshness: string) => ({
  contract: 'aiur.usage',
  contract_version: 1,
  provider: {
    provider: 'codex',
    freshness,
    observed_at: '2026-11-22T05:07:24.131431Z',
    fields: {
      windows: {
        'codex:credits': { kind: 'credit', freshness, credits: { status: 'available' } },
        'codex:primary': {
          kind: 'rate_limit',
          name: 'Primary',
          freshness,
          observed_at: '2026-11-22T05:07:24.131431Z',
          resets_at: '2026-11-25T16:28:48Z',
          used_percent: 97,
        },
      },
    },
  },
});
const openrouter = {
  contract: 'aiur.usage',
  contract_version: 1,
  provider: { provider: 'openrouter', freshness: 'unknown', observed_at: null, fields: { state: 'no_reading' } },
};
const subscription = {
  character_count: 25_000,
  character_limit: 100_000,
  next_character_count_reset_unix: 1_796_000_000,
};

const at = new Date('2026-11-22T22:10:00.000Z');
const capacity = JSON.parse(
  readFileSync(new URL('../../../../packages/aiur-client/test/fixtures/capacity.json', import.meta.url), 'utf8'),
);
const tmp = () => mkdtempSync(join(tmpdir(), 'ogm-energy-'));

describe('aiur usage readings', () => {
  it('reports a fresh window as the provider measured it', () => {
    expect(aiurReadings('claude', 'Claude', claude)).toEqual([
      {
        id: 'claude:seven_day',
        label: 'Claude',
        provider: 'claude',
        kind: 'subscription_window',
        usedPercent: 53,
        resetsAt: '2026-11-27T09:00:00.159Z',
        observedAt: '2026-11-22T22:07:20.000Z',
        stale: false,
        basis: 'reported',
        spentMicroUsd: null,
        capMicroUsd: null,
      },
    ]);
  });

  // A stale 97 % is not a current 97 %: it must not drive the ring, and a stale reading must never read as 0 either.
  it('turns a stale window into unknown and keeps its age, ignoring credit windows', () => {
    const [primary, ...rest] = aiurReadings('codex', 'Codex', codex('stale'));
    expect(rest).toEqual([]);
    expect(primary).toMatchObject({ id: 'codex:codex:primary', basis: 'unknown', stale: true });
    expect(primary!.usedPercent).toBeNull();
    expect(primary!.observedAt).toBe('2026-11-22T05:07:24.131Z');
  });

  it('names each window when a provider has several, and keeps a fresh window with no share unknown, not stale', () => {
    const windows = {
      five_hour: { kind: 'rate_limit', name: 'Five hours', used_percent: 140, observed_at: '2026-11-22T22:07:20Z' },
      seven_day: { kind: 'rate_limit', name: 'Weekly', observed_at: '2026-11-22T22:07:20Z' },
    };
    const body = { ...claude, provider: { ...claude.provider, fields: { windows } } };
    const [five, week] = aiurReadings('claude', 'Claude', body);
    expect(five).toMatchObject({ label: 'Claude Five hours', usedPercent: 100, basis: 'reported' });
    expect(week).toMatchObject({ label: 'Claude Weekly', usedPercent: null, basis: 'unknown', stale: false });
  });

  it('is unknown, not 0, when the provider has no reading or the body is not aiur.usage', () => {
    for (const body of [openrouter, { error: 'nope' }, null]) {
      const [reading] = aiurReadings('openrouter', 'OpenRouter', body);
      expect(reading).toMatchObject({ basis: 'unknown', stale: false });
      expect(reading!.usedPercent).toBeNull();
    }
  });
});

describe('aiur capacity readings', () => {
  it('keeps reserved capacity, holds, limits and unknown spend distinct from exhaustion', () => {
    const readings = aiurCapacityReadings(capacity);
    expect(readings.find(({ id }) => id === 'claude:default')).toMatchObject({
      account: 'default',
      capacityState: 'reserved',
      reason: 'reserve',
      openHolds: 2,
      reservePercent: 30,
      projectedPercent: 27,
      usedPercent: 73,
    });
    expect(readings.find(({ id }) => id === 'openrouter/limit/monthly')).toMatchObject({
      spentMicroUsd: null,
      capMicroUsd: 40_000_000,
      basis: 'reported',
    });
    expect(readings.find(({ id }) => id === 'openrouter/limit/daily')).toMatchObject({
      capacityState: 'last_resort',
      spentMicroUsd: 1_250_000,
      capMicroUsd: 5_000_000,
    });
    const monthly = energySource({ db: worked().db, zone: ZONE, capacity, readings })
      .snapshot(NOW)
      .resources.find(({ id }) => id === 'openrouter/limit/monthly');
    expect(monthly).toMatchObject({ used: null, limit: 40, basis: 'reported', state: 'last_resort' });
  });
});

describe('fal ledger reading', () => {
  it('books listed prices as an estimate of the cap the ledger carries', () => {
    const path = join(tmp(), 'fal-ledger.json');
    writeFileSync(path, JSON.stringify({ stop_usd: 8, calls: [{ usd: 1.5 }, { usd: 0.5 }] }));
    expect(falReading(path, 9, at)).toMatchObject({
      basis: 'estimate',
      usedPercent: 25,
      spentMicroUsd: 2_000_000,
      capMicroUsd: 8_000_000,
    });
  });

  it('shows no recorded spend, not unknown, when the ledger file does not exist yet', () => {
    expect(falReading(join(tmp(), 'missing.json'), 9, at)).toMatchObject({
      basis: 'estimate',
      usedPercent: 0,
      spentMicroUsd: 0,
      capMicroUsd: 9_000_000,
    });
  });

  it('is unknown when the ledger cannot be read as one, or holds no price fal could charge', () => {
    const path = join(tmp(), 'fal-ledger.json');
    for (const text of [
      '{not json',
      JSON.stringify({ calls: [{ usd: 'one' }] }),
      JSON.stringify({ calls: [{ usd: -1 }] }),
      JSON.stringify({ calls: [{ usd: 1e300 }] }),
      JSON.stringify({ stop_usd: 1e-9, calls: [] }),
    ]) {
      writeFileSync(path, text);
      const reading = falReading(path, 9, at);
      expect(reading.basis).toBe('unknown');
      expect(reading.usedPercent).toBeNull();
      expect(reading.spentMicroUsd).toBeNull();
    }
  });
});

describe('ElevenLabs reading', () => {
  it('reports characters used of the limit and the reset', () => {
    expect(elevenLabsReading(subscription, at.toISOString())).toMatchObject({
      usedPercent: 25,
      basis: 'reported',
      resetsAt: new Date(1_796_000_000_000).toISOString(),
    });
  });

  it('is unknown when the subscription carries no limit', () => {
    expect(elevenLabsReading({ character_count: 5, character_limit: 0 }, at.toISOString()).usedPercent).toBeNull();
  });

  it('reads only the named key from an env file', () => {
    const file = join(tmp(), 'voice-host.env');
    writeFileSync(file, 'OTHER=1\nELEVENLABS_API_KEY="abc123"\n');
    expect(envFileValue(file, 'ELEVENLABS_API_KEY')).toBe('abc123');
    expect(envFileValue(join(tmp(), 'none.env'), 'ELEVENLABS_API_KEY')).toBeNull();
  });
});

describe('provider readings', () => {
  const ledger = () => join(tmp(), 'missing.json');
  const respond = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  const live: typeof fetch = (input) => {
    const url = String(input);
    if (url.endsWith('/capacity')) return respond(capacity);
    if (url.endsWith('/usage/claude')) return respond(claude);
    if (url.endsWith('/usage/codex')) return respond(codex('fresh'));
    if (url.endsWith('/usage/openrouter')) return respond(openrouter);
    return respond(subscription);
  };

  it('reads every source once and serves the cache for 60 seconds', async () => {
    const fetcher = vi.fn(live);
    const readings = providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4999/', token: 't' },
      elevenLabsKey: () => 'k',
      falLedger: ledger(),
      falCapUsd: 9,
      fetcher,
    });
    const first = await readings.read(at);
    expect(first.map(({ id, usedPercent }) => [id, usedPercent])).toEqual([
      ['codex:default', 38],
      ['claude:default', 73],
      ['openrouter:balance', null],
      ['openrouter/limit/daily', 25],
      ['openrouter/limit/monthly', null],
      ['moonshot:balance', null],
      ['aiur/limit/monthly', 20.833333333333336],
      ['fal', 0],
      ['elevenlabs', 25],
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[0]![0])).toBe('http://127.0.0.1:4999/api/v1/capacity');
    await readings.read(new Date(at.getTime() + 59_000));
    expect(fetcher).toHaveBeenCalledTimes(2);
    await readings.read(new Date(at.getTime() + 60_000));
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('shares one capacity fetch between readings and the snapshot capacity read', async () => {
    const fetcher = vi.fn(live);
    const readings = providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4999', token: 't' },
      elevenLabsKey: () => null,
      falLedger: ledger(),
      falCapUsd: 9,
      fetcher,
    });
    const [values, view] = await Promise.all([readings.read(at), readings.capacity!(at)]);
    expect(values.find(({ id }) => id === 'claude:default')?.usedPercent).toBe(73);
    expect(view).not.toBeNull();
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/capacity'))).toHaveLength(1);
  });

  it('refreshes both capacity and provider readings when requested inside the cache window', async () => {
    let current = capacity;
    const fetcher = vi.fn((input: RequestInfo | URL) =>
      String(input).endsWith('/capacity') ? respond(current) : live(input),
    );
    const readings = providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4999', token: 't' },
      elevenLabsKey: () => 'k',
      falLedger: ledger(),
      falCapUsd: 9,
      fetcher,
    });
    await readings.read(at);
    current = { ...capacity, energy: { ...capacity.energy, level: 0.1 } };
    const later = new Date(at.getTime() + 10_000);
    await readings.read(later, { fresh: true });
    expect((await readings.capacity!(later))?.energy.level).toBe(0.1);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/capacity'))).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('keeps each overlapping refresh paired with its own capacity result', async () => {
    const exhausted = {
      ...capacity,
      energy: {
        ...capacity.energy,
        state: 'exhausted',
        level: 0,
        binding_source: null,
        observed_at: at.toISOString(),
        age_ms: 0,
      },
    };
    const capacityFetcher = vi.fn().mockResolvedValueOnce(exhausted).mockResolvedValueOnce(null);
    let releaseFirst!: (response: Response) => void;
    let firstStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    const firstVoice = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    let voiceCalls = 0;
    const fetcher: typeof fetch = (input) => {
      if (String(input).includes('elevenlabs')) {
        voiceCalls++;
        if (voiceCalls === 1) {
          firstStarted();
          return firstVoice;
        }
        return respond(subscription);
      }
      return respond({}, 503);
    };
    const readings = providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4999', token: 't' },
      capacityFetcher,
      elevenLabsKey: () => 'k',
      falLedger: ledger(),
      falCapUsd: 9,
      fetcher,
    });
    const db = worked().db;
    const deps = { db, zone: ZONE, readings, netlifyLog: null };
    const first = readEnergySnapshot(deps, at, { fresh: true });
    await started;
    await readEnergySnapshot(deps, new Date(at.getTime() + 1), { fresh: true });
    releaseFirst(new Response(JSON.stringify(subscription), { status: 200 }));
    const snapshot = await first;
    expect(snapshot.capacity?.energy.state).toBe('exhausted');
    expect(energyLevel(snapshot)).toBe('critical');
  });

  it('ages cached capacity against the snapshot time', async () => {
    const nearExpiry = structuredClone(capacity);
    nearExpiry.energy.observed_at = new Date(at.getTime() - 119_500).toISOString();
    nearExpiry.energy.age_ms = 119_500;
    nearExpiry.sources[0].accounts[0].observed_at = nearExpiry.energy.observed_at;
    nearExpiry.sources[0].accounts[0].age_ms = 119_500;
    const readings = providerReadings({
      aiur: null,
      capacityFetcher: async () => nearExpiry,
      elevenLabsKey: () => null,
      falLedger: ledger(),
      falCapUsd: 9,
    });
    const deps = { db: worked().db, zone: ZONE, readings, netlifyLog: null };
    expect(energyLevel(await readEnergySnapshot(deps, at))).toBe('healthy');
    expect(energyLevel(await readEnergySnapshot(deps, new Date(at.getTime() + 1_000)))).toBe('unknown');
  });

  it('falls back to valid usage readings when the capacity response has malformed nested data', async () => {
    const fetcher = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/capacity')) return respond({ ...capacity, sources: [{}] });
      return live(input);
    });
    const readings = await providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4999', token: 't' },
      elevenLabsKey: () => null,
      falLedger: ledger(),
      falCapUsd: 9,
      fetcher,
    }).read(at);
    expect(readings.find(({ id }) => id === 'claude:seven_day')).toMatchObject({ usedPercent: 53, basis: 'reported' });
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/usage/'))).toHaveLength(3);
  });

  it('turns a refusal, a timeout or a missing key into unknown instead of hanging or reading 0', async () => {
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    const refused = await providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4999', token: 't' },
      elevenLabsKey: () => 'k',
      falLedger: ledger(),
      falCapUsd: 9,
      fetcher: (input, init) =>
        String(input).includes('elevenlabs') ? respond({ detail: 'unauthorized' }, 401) : hang(input, init),
      timeoutMs: 20,
    }).read(at);
    const keyless = await providerReadings({
      aiur: null,
      elevenLabsKey: () => null,
      falLedger: ledger(),
      falCapUsd: 9,
      fetcher: () => {
        throw new Error('no network when nothing is configured');
      },
    }).read(at);
    for (const readings of [refused, keyless]) {
      const unknown = readings.filter(({ id }) => id !== 'fal');
      expect(unknown.map(({ id }) => id)).toContain('elevenlabs');
      for (const reading of unknown.filter(
        ({ provider }) => provider === 'elevenlabs' || ['claude', 'codex', 'openrouter'].includes(provider),
      )) {
        expect(reading.basis).toBe('unknown');
        if (reading.provider === 'elevenlabs' || reading.kind === 'subscription_window')
          expect(reading.usedPercent).toBeNull();
      }
    }
  });
});

describe('Energy with provider readings', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
  afterEach(() => vi.useRealTimers());

  const reading = (id: string, usedPercent: number | null, extra: Partial<ProviderReading> = {}): ProviderReading => ({
    id,
    label: id,
    provider: id,
    kind: 'subscription_window',
    usedPercent,
    resetsAt: null,
    observedAt: null,
    stale: false,
    basis: usedPercent === null ? 'unknown' : 'reported',
    spentMicroUsd: null,
    capMicroUsd: null,
    ...extra,
  });
  const level = (readings: ProviderReading[]) =>
    energyLevel(energySource({ db: worked().db, zone: ZONE, readings }).snapshot(NOW));
  const jobBinding = (snapshot: Parameters<typeof jobEnergyView>[0]) => {
    const source = jobEnergyView(snapshot, 'save').sources.find(({ id }) =>
      id.startsWith(ENERGY_BINDING_SOURCE_PREFIX),
    );
    return source ? { id: source.id.slice(ENERGY_BINDING_SOURCE_PREFIX.length), resetsAt: source.resetsAt } : null;
  };

  it('lets the tightest known reading decide the ring', () => {
    expect(level([reading('claude:week', 53)])).toBe('healthy');
    expect(level([reading('claude:week', 53), reading('codex:primary', 80)])).toBe('limited');
    expect(level([reading('claude:week', 53), reading('codex:primary', 100)])).toBe('critical');
  });

  it('lets no unknown or stale reading decide it', () => {
    expect(level([reading('codex:primary', null, { stale: true, observedAt: NOW.toISOString() })])).toBe('unknown');
    expect(level([reading('claude:week', 10), reading('codex:primary', null)])).toBe('healthy');
  });

  it('does not report Healthy from fal alone when coding capacity is unknown', () => {
    expect(level([reading('codex:primary', null), reading('fal', 0)])).toBe('unknown');
    expect(level([reading('codex:primary', null), reading('fal', 90)])).toBe('limited');
  });

  it('uses aiur capacity level and reports null as unknown', () => {
    const readings = aiurCapacityReadings(capacity);
    expect(energyLevel(energySource({ db: worked().db, zone: ZONE, capacity, readings }).snapshot(NOW))).toBe(
      'healthy',
    );
    const unknown = JSON.parse(
      readFileSync(
        new URL('../../../../packages/aiur-client/test/fixtures/capacity-unknown.json', import.meta.url),
        'utf8',
      ),
    );
    expect(
      energyLevel(
        energySource({
          db: worked().db,
          zone: ZONE,
          capacity: unknown,
          readings: aiurCapacityReadings(unknown),
        }).snapshot(NOW),
      ),
    ).toBe('unknown');
  });

  it('reports the resource behind aiur capacity, not a tighter reserved or image resource', () => {
    const snapshot = energySource({
      db: worked().db,
      zone: ZONE,
      capacity,
      readings: [
        reading('fal', 99, {
          kind: 'metered_spend',
          basis: 'estimate',
          spentMicroUsd: 8_910_000,
          capMicroUsd: 9_000_000,
        }),
      ],
    }).snapshot(NOW);
    const view = playerView(snapshot, 'save');
    expect(view.level).toBe('healthy');
    expect(jobBinding(snapshot)).toEqual({ id: 'codex/default', resetsAt: '2026-11-09T17:00:00.000Z' });
    expect(view.services.find(({ service }) => service === 'images')).toEqual({
      service: 'images',
      usedPercent: 99,
    });
  });

  it('reports an instance cap when it is tighter than aiur and does not invent an unknown reason', () => {
    const snapshot = energySource({ db: worked().db, zone: ZONE, capacity }).snapshot(NOW);
    const day = snapshot.resources.find(({ id }) => id === 'instance/day')!;
    day.limit = 100;
    day.left = 10;
    expect(playerView(snapshot, 'balanced').level).toBe('limited');
    expect(jobBinding(snapshot)).toEqual({ id: 'instance/day', resetsAt: day.resetsAt });

    const noSource = {
      ...capacity,
      energy: { ...capacity.energy, level: null, state: 'exhausted', binding_source: null },
    };
    const unknown = energySource({ db: worked().db, zone: ZONE, capacity: noSource }).snapshot(NOW);
    expect(playerView(unknown, 'balanced').level).toBe('critical');
    expect(jobBinding(unknown)).toBeNull();
  });

  it('uses the actual fresh legacy reading for the binding and never attributes it to a stale one', () => {
    const snapshot = energySource({
      db: worked().db,
      zone: ZONE,
      readings: [
        reading('claude:week', 90, { provider: 'claude', stale: true, basis: 'unknown' }),
        reading('codex:primary', 80, { provider: 'codex', resetsAt: '2026-11-25T16:28:48.000Z' }),
      ],
    }).snapshot(NOW);
    expect(playerView(snapshot, 'save').level).toBe('limited');
    expect(jobBinding(snapshot)).toEqual({ id: 'codex/primary', resetsAt: '2026-11-25T16:28:48.000Z' });
  });

  it('identifies aiur accounts after subtracting their reserve', () => {
    const reserved = structuredClone(capacity);
    reserved.energy = { ...reserved.energy, binding_source: 'claude', level: 0.4 };
    const source = reserved.sources.find((item: { backend: string }) => item.backend === 'claude');
    source.state = 'available';
    source.accounts[0] = { ...source.accounts[0], reserved: true, projected_percent: 70, reserve_percent: 30 };
    const snapshot = energySource({ db: worked().db, zone: ZONE, capacity: reserved }).snapshot(NOW);
    expect(jobBinding(snapshot)).toEqual({ id: 'claude/default', resetsAt: '2026-11-09T15:00:00.000Z' });
  });

  it('identifies the reset of a sole exhausted account without inventing a prepaid binding', () => {
    const single = structuredClone(capacity);
    single.sources = [single.sources[0]];
    single.sources[0].state = 'reserved';
    single.sources[0].reason = 'reserve';
    single.sources[0].accounts[0] = {
      ...single.sources[0].accounts[0],
      reserved: true,
      projected_percent: 20,
      reserve_percent: 30,
    };
    single.energy = { ...single.energy, state: 'exhausted', binding_source: null, level: 0 };
    const exhausted = energySource({ db: worked().db, zone: ZONE, capacity: single }).snapshot(NOW);
    expect(jobBinding(exhausted)).toEqual({ id: 'codex/default', resetsAt: '2026-11-09T17:00:00.000Z' });

    const prepaid = structuredClone(capacity);
    prepaid.sources = [prepaid.sources.find((source: { backend: string }) => source.backend === 'openrouter')];
    prepaid.energy = { ...prepaid.energy, binding_source: 'openrouter', level: 0.5 };
    const ambiguous = energySource({ db: worked().db, zone: ZONE, capacity: prepaid }).snapshot(NOW);
    expect(jobBinding(ambiguous)).toBeNull();
  });

  it('does not misidentify a global limit or an aged partial reading as the account binding', () => {
    const globalLimit = structuredClone(capacity);
    globalLimit.sources = [globalLimit.sources[0]];
    globalLimit.sources[0].state = 'held';
    globalLimit.sources[0].reason = 'limit_global';
    globalLimit.energy = { ...globalLimit.energy, state: 'exhausted', binding_source: null, level: 0 };
    expect(jobBinding(energySource({ db: worked().db, zone: ZONE, capacity: globalLimit }).snapshot(NOW))).toBeNull();

    const stale = structuredClone(capacity);
    stale.sources[0].accounts[0].freshness = 'partial';
    stale.sources[0].accounts[0].age_ms = 120_001;
    expect(jobBinding(energySource({ db: worked().db, zone: ZONE, capacity: stale }).snapshot(NOW))).toBeNull();
    stale.energy.freshness = 'stale';
    stale.energy.age_ms = 120_001;
    const unknown = energySource({ db: worked().db, zone: ZONE, capacity: stale }).snapshot(NOW);
    const day = unknown.resources.find(({ id }) => id === 'instance/day')!;
    day.limit = 100;
    day.left = 90;
    expect(playerView(unknown, 'balanced').level).toBe('unknown');
    day.left = 10;
    expect(playerView(unknown, 'balanced').level).toBe('limited');
    expect(jobBinding(unknown)).toEqual({ id: 'instance/day', resetsAt: day.resetsAt });
  });

  it('preserves exact provider shares through the service badge boundaries', () => {
    const ledger = join(tmp(), 'fal-ledger.json');
    writeFileSync(ledger, JSON.stringify({ stop_usd: 100, calls: [{ usd: 75.4 }] }));
    const snapshot = energySource({
      db: worked().db,
      zone: ZONE,
      readings: [
        falReading(ledger, 100, NOW),
        { ...elevenLabsReading({ character_count: 996, character_limit: 1000 }, NOW.toISOString()), service: 'voice' },
      ],
    }).snapshot(NOW);
    expect(playerView(snapshot, 'balanced').services).toEqual([
      { service: 'voice', usedPercent: 99.6 },
      { service: 'images', usedPercent: 75.4 },
    ]);
  });

  it('fills the voice service from ElevenLabs and lists every source without money', () => {
    const snapshot = energySource({
      db: worked().db,
      zone: ZONE,
      readings: [
        reading('elevenlabs', 40, { service: 'voice' }),
        reading('fal', 20, {
          kind: 'metered_spend',
          basis: 'estimate',
          spentMicroUsd: 1_800_000,
          capMicroUsd: 9_000_000,
        }),
      ],
    }).snapshot(NOW);
    const view = playerView(snapshot, 'balanced');
    expect(view.services).toEqual([
      { service: 'voice', usedPercent: 40 },
      { service: 'images', usedPercent: 20 },
    ]);
    expect(view.sources.map(({ id, basis }) => [id, basis])).toEqual([
      ['elevenlabs', 'reported'],
      ['fal', 'estimate'],
    ]);
    expect(JSON.stringify(view)).not.toMatch(/MicroUsd/);
  });

  it('uses the tightest known service cap and ignores stale service readings', () => {
    const snapshot = energySource({
      db: worked().db,
      zone: ZONE,
      readings: [
        reading('elevenlabs', 90, { service: 'voice' }),
        reading('fal', 100, { stale: true, basis: 'unknown' }),
      ],
    }).snapshot(NOW);
    snapshot.usage.voice = 75;
    snapshot.limits.voice = 100;
    expect(playerView(snapshot, 'balanced').services).toEqual([
      { service: 'voice', usedPercent: 90 },
      { service: 'images', usedPercent: null },
    ]);
  });

  it('serves the readings on /energy and the dollars only on /energy/admin', async () => {
    const deps = worked();
    deps.registry.energyReadings = {
      read: async () => [
        reading('claude:seven_day', 53),
        reading('fal', 20, {
          kind: 'metered_spend',
          basis: 'estimate',
          spentMicroUsd: 1_800_000,
          capMicroUsd: 9_000_000,
        }),
      ],
    };
    const { app } = await makeApp(deps);
    const player = EnergyView.parse(
      await (await app.request('/api/v1/energy', { headers: asUser(ids.creator) })).json(),
    );
    expect(player.level).toBe('healthy');
    expect(player.sources.map(({ id, usedPercent }) => [id, usedPercent])).toEqual([
      ['claude:seven_day', 53],
      ['fal', 20],
    ]);
    const admin = EnergyAdminView.parse(
      await (await app.request('/api/v1/energy/admin', { headers: asUser(ids.admin) })).json(),
    );
    expect(admin.resources.find(({ id }) => id === 'fal/ledger')).toMatchObject({
      unit: 'usd',
      used: 1.8,
      limit: 9,
      left: 7.2,
      basis: 'estimate',
    });
  });
});
