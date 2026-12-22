import { loadEnv } from '@ogm/config';

import type { ProviderUsage } from './report.js';

const ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';
const DAY_MS = 86_400_000;
// One group per hour (at most 745 in a 31-day window) or per R2 operation type.
const GROUP_LIMIT = 1000;
const ANALYTICS_ENV = {
  OGM_ASSET_CDN_R2_ANALYTICS_TOKEN: { kind: 'secret', required: false },
  OGM_ASSET_CDN_R2_ACCOUNT_ID: { kind: 'string', required: false },
  OGM_ASSET_CDN_R2_BUCKET: { kind: 'string', required: false },
} as const;

// Cloudflare R2 metrics: https://developers.cloudflare.com/r2/platform/metrics-analytics/
function bandwidthField(alias: string, start: string): string {
  return `
    ${alias}: r2BandwidthUsageAdaptiveGroups(
      limit: ${GROUP_LIMIT}
      filter: { bucketName: $bucketName, datetime_geq: ${start}, datetime_lt: $endDate }
      orderBy: [datetimeHour_ASC]
    ) {
      sum { bytesDownload }
      dimensions { datetimeHour }
    }`;
}

function usageQuery(includeMonth: boolean): string {
  return `query R2Usage(
    $accountTag: string!,
    $bucketName: string!,
    $start24h: Time!,
    $endDate: Time!${includeMonth ? ', $startMonth: Time!' : ''}
  ) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        operations24h: r2OperationsAdaptiveGroups(
          limit: ${GROUP_LIMIT}
          filter: { bucketName: $bucketName, datetime_geq: $start24h, datetime_lt: $endDate }
        ) {
          sum { requests }
          dimensions { actionType }
        }
        workers24h: workersInvocationsAdaptive(
          limit: ${GROUP_LIMIT}
          filter: { datetime_geq: $start24h, datetime_lt: $endDate }
        ) {
          sum { requests }
        }
        ${bandwidthField('bandwidth24h', '$start24h')}
        ${includeMonth ? bandwidthField('bandwidthMonth', '$startMonth') : ''}
      }
    }
  }`;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function usageAccount(payload: unknown): Record<string, unknown> {
  const result = asRecord(payload);
  const errors = result?.errors;
  // GraphQL can respond with HTTP 200 even if access was denied or a dataset failed.
  if (errors != null && (!Array.isArray(errors) || errors.length > 0)) throw new Error('R2 analytics query failed');
  const accounts = asRecord(asRecord(result?.data)?.viewer)?.accounts;
  if (!Array.isArray(accounts) || accounts.length !== 1) throw new Error('R2 analytics returned invalid account data');
  const account = asRecord(accounts[0]);
  if (!account) throw new Error('R2 analytics returned invalid account data');
  return account;
}

function groupTotal(groups: unknown, metric: 'requests' | 'bytesDownload'): number {
  if (!Array.isArray(groups) || groups.length >= GROUP_LIMIT) {
    throw new Error(`R2 analytics returned invalid or incomplete ${metric} data`);
  }
  let total = 0;
  for (const group of groups) {
    const count = asRecord(asRecord(group)?.sum)?.[metric];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw new Error(`R2 analytics returned invalid ${metric} data`);
    }
    total += count;
  }
  if (!Number.isSafeInteger(total)) throw new Error(`R2 analytics returned invalid ${metric} total`);
  return total;
}

async function fetchAnalytics(
  request: typeof fetch,
  token: string,
  query: string,
  variables: Record<string, string>,
): Promise<unknown> {
  let response: Response;
  try {
    response = await request(ENDPOINT, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('R2 analytics request failed');
  }
  if (!response.ok) throw new Error(`R2 analytics request failed (HTTP ${response.status})`);
  try {
    return await response.json();
  } catch {
    throw new Error('R2 analytics returned invalid JSON');
  }
}

/** Read the bucket's R2 usage and the account's Worker requests with an optional Account Analytics Read token. */
export async function r2UsageFromEnv(
  now: Date,
  source?: Record<string, string | undefined>,
  request: typeof fetch = fetch,
): Promise<ProviderUsage | undefined> {
  const env = loadEnv('asset-cdn', ANALYTICS_ENV, source);
  const token = env.OGM_ASSET_CDN_R2_ANALYTICS_TOKEN;
  if (!token) return undefined;
  const accountTag = env.OGM_ASSET_CDN_R2_ACCOUNT_ID;
  const bucketName = env.OGM_ASSET_CDN_R2_BUCKET;
  if (!accountTag || !bucketName) {
    throw new Error('R2 analytics needs OGM_ASSET_CDN_R2_ACCOUNT_ID and OGM_ASSET_CDN_R2_BUCKET');
  }
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const includeMonth = now.getTime() > monthStart.getTime();
  const payload = await fetchAnalytics(request, token, usageQuery(includeMonth), {
    accountTag,
    bucketName,
    start24h: new Date(now.getTime() - DAY_MS).toISOString(),
    endDate: now.toISOString(),
    ...(includeMonth ? { startMonth: monthStart.toISOString() } : {}),
  });
  const account = usageAccount(payload);
  return {
    egressBytes24h: groupTotal(account.bandwidth24h, 'bytesDownload'),
    requests24h: groupTotal(account.operations24h, 'requests'),
    workerRequests24h: groupTotal(account.workers24h, 'requests'),
    egressBytesMonth: includeMonth ? groupTotal(account.bandwidthMonth, 'bytesDownload') : 0,
  };
}
