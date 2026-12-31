import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runAssetCdnCli } from '../src/cli.js';
import { scratch } from './helpers.js';

const now = new Date('2026-11-16T00:00:00Z');
const pricing = JSON.stringify({ storagePerGbMonth: 0.015, freeStorageGb: 10, egressPerGb: 0 });
const account = {
  operations24h: [{ sum: { requests: 12 } }],
  workers24h: [{ sum: { requests: 56 } }],
  bandwidth24h: [{ sum: { bytesDownload: 34 } }],
  bandwidthMonth: [{ sum: { bytesDownload: 56 } }],
};
const storeListing = `<ListBucketResult><Contents><Key>${'a'.repeat(64)}.png</Key><Size>30000000000</Size></Contents></ListBucketResult>`;

function mockProvider(analytics = Response.json({ data: { viewer: { accounts: [account] } }, errors: null })) {
  const request = vi.fn<typeof fetch>(async (url) =>
    new URL(String(url)).hostname === 'api.cloudflare.com' ? analytics : new Response(storeListing),
  );
  vi.stubGlobal('fetch', request);
  return request;
}

function output() {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
  vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
  return lines;
}

beforeEach(() => {
  vi.stubEnv('OGM_ASSET_CDN_DIR', '');
  vi.stubEnv('OGM_ASSET_CDN_R2_ACCOUNT_ID', 'test-account');
  vi.stubEnv('OGM_ASSET_CDN_R2_BUCKET', 'test-bucket');
  vi.stubEnv('OGM_ASSET_CDN_R2_ACCESS_KEY_ID', 'test-key');
  vi.stubEnv('OGM_ASSET_CDN_R2_SECRET_ACCESS_KEY', 'fixture-only-secret');
  vi.stubEnv('OGM_ASSET_CDN_R2_ANALYTICS_TOKEN', 'fixture-analytics-token');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('R2 hourly report', () => {
  it('fetches R2 analytics automatically and keeps the storage budget alert', async () => {
    const request = mockProvider();
    const lines = output();
    const attention = join(await scratch(), 'attention');

    expect(
      await runAssetCdnCli(['report', '--pricing', pricing, '--cap-usd', '0.1', '--attention', attention], now),
    ).toBe(0);
    expect(lines[0]).toContain(
      'stored=30.000 GB objects=1 egress_24h=34 bytes requests_24h=12 cost_mtd=$0.15 worker_requests_24h=56',
    );
    expect(await readFile(attention, 'utf8')).toContain('HS_ATTENTION cdn-budget:');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('prints unavailable usage and still checks budget if the configured analytics query fails', async () => {
    mockProvider(new Response('fixture-analytics-token', { status: 403 }));
    const lines = output();
    expect(await runAssetCdnCli(['report', '--pricing', pricing, '--cap-usd', '0.1'], now)).toBe(1);
    expect(lines.join('\n')).toContain('egress_24h=n/a requests_24h=n/a cost_mtd=$0.15');
    expect(lines.join('\n')).toContain('HS_ATTENTION cdn-budget:');
    expect(lines.join('\n')).not.toContain('fixture-analytics-token');
  });

  it('does not contact analytics with no token, a usage fixture, or a directory override', async () => {
    const request = mockProvider();
    const lines = output();
    expect(await runAssetCdnCli(['report', '--pricing', pricing], now)).toBe(0);
    expect(lines.at(-1)).toContain('egress_24h=34 bytes requests_24h=12');
    request.mockClear();
    vi.stubEnv('OGM_ASSET_CDN_R2_ANALYTICS_TOKEN', '');
    expect(await runAssetCdnCli(['report', '--pricing', pricing], now)).toBe(0);
    expect(lines.at(-1)).toContain('egress_24h=n/a requests_24h=n/a');

    vi.stubEnv('OGM_ASSET_CDN_R2_ANALYTICS_TOKEN', 'fixture-analytics-token');
    const dir = await scratch();
    const usage = join(dir, 'usage.json');
    await writeFile(usage, JSON.stringify({ egressBytes24h: 42, requests24h: 7 }));
    expect(await runAssetCdnCli(['report', '--pricing', pricing, '--usage', usage], now)).toBe(0);
    expect(lines.at(-1)).toContain('egress_24h=42 bytes requests_24h=7');
    expect(await runAssetCdnCli(['report', '--pricing', pricing, '--target-dir', join(dir, 'cdn')], now)).toBe(0);
    expect(lines.at(-1)).toContain('egress_24h=n/a requests_24h=n/a');
    expect(request.mock.calls.every(([url]) => new URL(String(url)).hostname !== 'api.cloudflare.com')).toBe(true);
  });

  it('writes the estimated cost for the admin page, and nothing without prices', async () => {
    mockProvider();
    output();
    const state = join(await scratch(), 'nested', 'report.json');
    expect(await runAssetCdnCli(['report', '--state', state], now)).toBe(0);
    await expect(readFile(state, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    mockProvider();
    expect(await runAssetCdnCli(['report', '--pricing', pricing, '--state', state], now)).toBe(0);
    expect(JSON.parse(await readFile(state, 'utf8'))).toEqual({
      at: '2026-11-16T00:00:00.000Z',
      r2MonthToDateUsd: 0.15,
    });
  });
});
