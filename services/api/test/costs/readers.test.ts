import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { type CostsEnv, hostCostReaders } from '../../src/costs/readers.js';

// Recorded answer shapes with invented numbers and names. `fetch` is always a stub: no provider is called.
const NOW = new Date('2026-12-11T00:00:00Z');
const MONTH = { periodStart: new Date('2026-12-01T00:00:00Z'), periodEnd: new Date('2027-01-01T00:00:00Z') };

function setup(answer: unknown, set: Partial<CostsEnv> = {}, status = 200) {
  const dir = testTempDir('ogm-costs-');
  const file = (name: string, text: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), text);
  };
  const env: CostsEnv = {
    OGM_COSTS_CLOUDFLARE_TOKEN: undefined,
    OGM_ASSET_CDN_R2_ACCOUNT_ID: undefined,
    OGM_COSTS_RAILWAY_TOKEN: undefined,
    OGM_COSTS_RAILWAY_WORKSPACE_ID: undefined,
    OGM_COSTS_GITHUB_TOKEN: undefined,
    OGM_COSTS_GITHUB_ACCOUNT: undefined,
    OGM_ASSET_CDN_REPORT: join(dir, 'report.json'),
    OGM_FAL_LEDGER: join(dir, 'fal.json'),
    OGM_VOICE_ENV_FILE: join(dir, 'voice.env'),
    OGM_OPENROUTER_ENV_FILE: join(dir, 'openrouter.env'),
    ...set,
  };
  const request = vi.fn<typeof fetch>(async () => Response.json(answer, { status }));
  const called = () => {
    const [url, init] = request.mock.calls[0]!;
    return { url: String(url), headers: new Headers(init?.headers), init };
  };
  return { readers: hostCostReaders(env, request), request, called, file };
}

const cloudflare = { OGM_COSTS_CLOUDFLARE_TOKEN: 'fixture-token', OGM_ASSET_CDN_R2_ACCOUNT_ID: 'example-account' };
const usage = (family: string, cost: unknown, changes: object = {}) => ({
  ServiceName: `${family} Standard`,
  ServiceFamilyName: family,
  BillingCurrency: 'USD',
  BillingPeriodStart: '2026-12-05T00:00:00Z',
  ContractedCost: cost,
  ...changes,
});
const railway = { OGM_COSTS_RAILWAY_TOKEN: 'fixture-token', OGM_COSTS_RAILWAY_WORKSPACE_ID: 'example-workspace' };
const github = { OGM_COSTS_GITHUB_TOKEN: 'fixture-token', OGM_COSTS_GITHUB_ACCOUNT: 'orgs/example-org' };

describe('provider bill readers', () => {
  it('asks nobody and has no reading while no setting is there', async () => {
    const { readers, request } = setup({});
    for (const [provider, read] of Object.entries(readers))
      expect([provider, await read(NOW)]).toEqual([provider, 'unset']);
    expect(request).not.toHaveBeenCalled();
  });

  it('adds up R2 and Workers of the current Cloudflare period, and nothing else', async () => {
    const answer = {
      success: true,
      result: [
        usage('R2', 1.25),
        usage('Workers', 0.5),
        usage('Images', 9),
        usage('R2', 7, { BillingPeriodStart: '2026-11-05T00:00:00Z' }),
      ],
    };
    const { readers, called } = setup(answer, cloudflare);
    expect(await readers.cloudflare(NOW)).toEqual({
      basis: 'reported',
      spentUsd: 1.75,
      periodStart: new Date('2026-12-05T00:00:00Z'),
      periodEnd: new Date('2027-01-05T00:00:00Z'),
    });
    expect(called().url).toBe('https://api.cloudflare.com/client/v4/accounts/example-account/billable-usage');
    expect(called().headers.get('authorization')).toBe('Bearer fixture-token');
    expect(called().init).toMatchObject({ method: 'GET', redirect: 'error' });
  });

  it.each([
    ['no usage', []],
    ['another currency', [usage('R2', 1, { BillingCurrency: 'EUR' })]],
    ['other services only', [usage('Images', 1)]],
  ])('has no Cloudflare reading for %s, never zero', async (_name, result) => {
    expect(await setup({ success: true, result }, cloudflare).readers.cloudflare(NOW)).toBe('no-bill');
  });

  it.each([
    ['a refusal', { success: false, errors: [{ code: 1 }], result: null }],
    ['an unreadable amount', { success: true, result: [usage('R2', '1.25')] }],
  ])('fails on %s from Cloudflare', async (_name, answer) => {
    await expect(setup(answer, cloudflare).readers.cloudflare(NOW)).rejects.toThrow(/unreadable/u);
  });

  it('shows the hourly R2 report as an estimate while no Cloudflare token is set', async () => {
    const { readers, request, file } = setup({});
    file('report.json', JSON.stringify({ at: '2026-12-10T22:00:00.000Z', r2MonthToDateUsd: 0.4 }));
    expect(await readers.cloudflare(NOW)).toEqual({
      basis: 'estimated',
      spentUsd: 0.4,
      at: new Date('2026-12-10T22:00:00Z'),
      ...MONTH,
    });
    file('report.json', JSON.stringify({ at: '2026-11-30T22:00:00.000Z', r2MonthToDateUsd: 0.4 }));
    expect(await readers.cloudflare(NOW)).toBe('no-bill');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('Railway and GitHub bills', () => {
  it('reads the usage and billing period of the Railway workspace', async () => {
    const customer = {
      currentUsage: 6.2,
      billingPeriod: { start: '2026-12-03T00:00:00Z', end: '2027-01-03T00:00:00Z' },
    };
    const { readers, called } = setup({ data: { workspace: { customer } } }, railway);
    expect(await readers.railway(NOW)).toEqual({
      basis: 'reported',
      spentUsd: 6.2,
      periodStart: new Date('2026-12-03T00:00:00Z'),
      periodEnd: new Date('2027-01-03T00:00:00Z'),
    });
    expect(called().url).toBe('https://backboard.railway.com/graphql/v2');
    const body = JSON.parse(called().init!.body as string) as { query: string; variables: unknown };
    expect(body.variables).toEqual({ workspaceId: 'example-workspace' });
    // Only ever a question: nothing here can change the account.
    expect(body.query).toMatch(/^query /u);
  });

  it.each([
    ['a refusal with HTTP 200', { errors: [{ message: 'Not Authorized' }], data: null }],
    ['no customer', { data: { workspace: { customer: null } } }],
  ])('fails on %s from Railway', async (_name, answer) => {
    await expect(setup(answer, railway).readers.railway(NOW)).rejects.toThrow(/unreadable/u);
  });

  it('adds up what GitHub charges for Actions this month', async () => {
    const usageItems = [
      { product: 'Actions', netAmount: 1.5, grossAmount: 4 },
      { product: 'actions', netAmount: 0.25 },
      { product: 'Packages', netAmount: 8 },
    ];
    const { readers, called } = setup({ usageItems }, github);
    expect(await readers.actions(NOW)).toEqual({ basis: 'reported', spentUsd: 1.75, ...MONTH });
    expect(called().url).toBe(
      'https://api.github.com/organizations/example-org/settings/billing/usage?year=2026&month=12',
    );
    const user = setup({ usageItems: [] }, { ...github, OGM_COSTS_GITHUB_ACCOUNT: 'users/example' });
    expect(await user.readers.actions(NOW)).toBe('no-bill');
    expect(user.called().url).toContain('https://api.github.com/users/example/settings/');
  });

  it('refuses a GitHub account that could name another address', async () => {
    const { readers, request } = setup({}, { ...github, OGM_COSTS_GITHUB_ACCOUNT: 'orgs/../user' });
    await expect(readers.actions(NOW)).rejects.toThrow('OGM_COSTS_GITHUB_ACCOUNT');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('metered service readers', () => {
  it('reads this month of the OpenRouter key', async () => {
    const { readers, called, file } = setup({ data: { usage: 90, usage_monthly: 3.5 } });
    file('openrouter.env', 'OPENROUTER_API_KEY=fixture-key\n');
    expect(await readers.openrouter(NOW)).toEqual({ basis: 'reported', spentUsd: 3.5, ...MONTH });
    expect(called().headers.get('authorization')).toBe('Bearer fixture-key');
  });

  it("estimates ElevenLabs from the next invoice, and only from a month's bill in dollars", async () => {
    const answer = {
      currency: 'usd',
      billing_period: 'monthly_period',
      next_character_count_reset_unix: Date.parse('2026-12-31T12:00:00Z') / 1000,
      next_invoice: { amount_due_cents: 1234 },
    };
    const read = (body: unknown) => {
      const { readers, file } = setup(body);
      file('voice.env', 'ELEVENLABS_API_KEY=fixture-key\n');
      return readers.elevenlabs(NOW);
    };
    expect(await read(answer)).toEqual({
      basis: 'estimated',
      spentUsd: 12.34,
      fixedUsd: 12.34,
      periodStart: new Date('2026-11-30T12:00:00Z'),
      periodEnd: new Date('2026-12-31T12:00:00Z'),
    });
    for (const change of [{ currency: 'eur' }, { billing_period: 'annual_period' }, { next_invoice: null }])
      expect(await read({ ...answer, ...change })).toBe('no-bill');
  });

  it('adds up the image calls booked this month, and fails on a call without a day', async () => {
    const { readers, file } = setup({});
    const calls = [
      { usd: 0.3, when: '2026-12-02T10:00:00' },
      { usd: 0.2, when: '2026-12-09T10:00:00' },
      { usd: 5, when: '2026-11-30T10:00:00' },
    ];
    file('fal.json', JSON.stringify({ calls }));
    expect(await readers.images(NOW)).toEqual({ basis: 'estimated', spentUsd: 0.5, ...MONTH });
    file('fal.json', JSON.stringify({ calls: [...calls, { usd: 1 }] }));
    await expect(readers.images(NOW)).rejects.toThrow('unreadable ledger');
  });

  it('names only the status of an HTTP refusal', async () => {
    const { readers } = setup({ message: 'token fixture-token refused' }, railway, 403);
    await expect(readers.railway(NOW)).rejects.toThrow(/^HTTP 403$/u);
  });
});
