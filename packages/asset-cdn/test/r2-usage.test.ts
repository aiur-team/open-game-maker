import { describe, expect, it, vi } from 'vitest';

import { r2UsageFromEnv } from '../src/r2-usage.js';

const ENV = {
  OGM_ASSET_CDN_R2_ACCOUNT_ID: 'example-account',
  OGM_ASSET_CDN_R2_BUCKET: 'ogm-assets',
  OGM_ASSET_CDN_R2_ANALYTICS_TOKEN: 'example-analytics-token',
};
const NOW = new Date('2026-12-19T12:30:00Z');
const EMPTY_ACCOUNT = { operations24h: [], workers24h: [], bandwidth24h: [], bandwidthMonth: [] };

function payload(account: unknown = EMPTY_ACCOUNT) {
  return { data: { viewer: { accounts: [account] } }, errors: null };
}

describe('R2 usage analytics', () => {
  it('queries only the configured bucket and aggregates downloads and operations over the two time windows', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        payload({
          operations24h: [
            { sum: { requests: 12 }, dimensions: { actionType: 'GetObject' } },
            { sum: { requests: 5 }, dimensions: { actionType: 'PutObject' } },
          ],
          workers24h: [{ sum: { requests: 11000 } }],
          bandwidth24h: [{ sum: { bytesDownload: 131072 } }, { sum: { bytesDownload: 262144 } }],
          bandwidthMonth: [{ sum: { bytesDownload: 524288 } }, { sum: { bytesDownload: 393216 } }],
        }),
      ),
    );

    expect(await r2UsageFromEnv(NOW, ENV, request)).toEqual({
      requests24h: 17,
      workerRequests24h: 11000,
      egressBytes24h: 393216,
      egressBytesMonth: 917504,
    });
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0]!;
    expect(String(url)).toBe('https://api.cloudflare.com/client/v4/graphql');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal: expect.any(AbortSignal) });
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${ENV.OGM_ASSET_CDN_R2_ANALYTICS_TOKEN}`);
    expect(headers.get('content-type')).toBe('application/json');
    const { query, variables } = JSON.parse(init?.body as string);
    expect(variables).toEqual({
      accountTag: ENV.OGM_ASSET_CDN_R2_ACCOUNT_ID,
      bucketName: ENV.OGM_ASSET_CDN_R2_BUCKET,
      start24h: '2026-12-18T12:30:00.000Z',
      startMonth: '2026-12-01T00:00:00.000Z',
      endDate: '2026-12-19T12:30:00.000Z',
    });
    expect(query).toContain('accounts(filter: { accountTag: $accountTag })');
    expect(query).toContain('operations24h: r2OperationsAdaptiveGroups');
    expect(query).toContain('bandwidth24h: r2BandwidthUsageAdaptiveGroups');
    expect(query).toContain('bandwidthMonth: r2BandwidthUsageAdaptiveGroups');
    expect(query.match(/bucketName: \$bucketName/gu)).toHaveLength(3);
    expect(query.match(/datetime_geq: \$start24h, datetime_lt: \$endDate/gu)).toHaveLength(3);
    expect(query).toContain('workers24h: workersInvocationsAdaptive');
    expect(query).toContain('datetime_geq: $startMonth, datetime_lt: $endDate');
    expect(query).not.toContain(ENV.OGM_ASSET_CDN_R2_ANALYTICS_TOKEN);
  });

  it('uses the previous day at UTC month turnover and omits a zero-length month query', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(payload({ operations24h: [{ sum: { requests: 2 } }], workers24h: [], bandwidth24h: [] })),
      );
    expect(await r2UsageFromEnv(new Date('2027-01-01T00:00:00Z'), ENV, request)).toEqual({
      requests24h: 2,
      workerRequests24h: 0,
      egressBytes24h: 0,
      egressBytesMonth: 0,
    });
    const { query, variables } = JSON.parse(request.mock.calls[0]![1]?.body as string);
    expect(variables.start24h).toBe('2026-12-31T00:00:00.000Z');
    expect(variables.endDate).toBe('2027-01-01T00:00:00.000Z');
    expect(variables).not.toHaveProperty('startMonth');
    expect(query).not.toContain('bandwidthMonth');
    expect(query).not.toContain('$startMonth');
  });

  it('reports empty groups from a successful query as zero usage', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload()));
    expect(await r2UsageFromEnv(NOW, ENV, request)).toEqual({
      requests24h: 0,
      workerRequests24h: 0,
      egressBytes24h: 0,
      egressBytesMonth: 0,
    });
  });
});

describe('R2 analytics configuration and failures', () => {
  it('does not query analytics if the optional token is unset or blank', async () => {
    const request = vi.fn<typeof fetch>();
    expect(await r2UsageFromEnv(NOW, {}, request)).toBeUndefined();
    expect(await r2UsageFromEnv(NOW, { ...ENV, OGM_ASSET_CDN_R2_ANALYTICS_TOKEN: '' }, request)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['OGM_ASSET_CDN_R2_ACCOUNT_ID', 'OGM_ASSET_CDN_R2_BUCKET'])(
    'fails before requesting usage when %s is missing',
    async (name) => {
      const request = vi.fn<typeof fetch>();
      await expect(r2UsageFromEnv(NOW, { ...ENV, [name]: '' }, request)).rejects.toThrow(
        /R2 analytics needs OGM_ASSET_CDN_R2_ACCOUNT_ID and OGM_ASSET_CDN_R2_BUCKET/u,
      );
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('does not expose response bodies or a thrown transport error', async () => {
    const secret = ENV.OGM_ASSET_CDN_R2_ANALYTICS_TOKEN;
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(secret, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ ...payload(), errors: [{ message: secret }] }))
      .mockResolvedValueOnce(new Response(secret))
      .mockRejectedValueOnce(new Error(secret));
    await expect(r2UsageFromEnv(NOW, ENV, request)).rejects.toThrow(/^R2 analytics request failed \(HTTP 403\)$/u);
    await expect(r2UsageFromEnv(NOW, ENV, request)).rejects.toThrow(/^R2 analytics query failed$/u);
    await expect(r2UsageFromEnv(NOW, ENV, request)).rejects.toThrow(/^R2 analytics returned invalid JSON$/u);
    await expect(r2UsageFromEnv(NOW, ENV, request)).rejects.toThrow(/^R2 analytics request failed$/u);
  });

  it.each([
    ['no account', { data: { viewer: { accounts: [] } } }],
    ['no datasets', payload({})],
    ['null group data', payload({ ...EMPTY_ACCOUNT, bandwidthMonth: null })],
    ['negative counts', payload({ ...EMPTY_ACCOUNT, operations24h: [{ sum: { requests: -1 } }] })],
    ['string counts', payload({ ...EMPTY_ACCOUNT, bandwidth24h: [{ sum: { bytesDownload: '1024' } }] })],
    [
      'truncated groups',
      payload({ ...EMPTY_ACCOUNT, bandwidthMonth: Array(1000).fill({ sum: { bytesDownload: 1 } }) }),
    ],
  ])('rejects malformed or incomplete data (%s) instead of reporting zero', async (_label, responseBody) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(responseBody));
    await expect(r2UsageFromEnv(NOW, ENV, request)).rejects.toThrow(/R2 analytics returned invalid/u);
  });
});
