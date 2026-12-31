import {
  addMonths,
  CostReadError,
  date,
  dollars,
  type GetJson,
  isObject,
  monthOf,
  type ReadResult,
} from './reading.js';

/*
 * The bills of the hosts. Netlify is not here: its public API (https://open-api.netlify.com) has no address that answers
 * credits, invoices or spend, so its line stays without a reading and nothing is asked.
 */

const isUsd = (value: unknown) => typeof value === 'string' && value.toUpperCase() === 'USD';

/**
 * Cloudflare's billable usage of the current period, by service. Metered use only: a plan's base fee is not in it.
 * https://developers.cloudflare.com/api/resources/billing/subresources/usage/methods/get_account_usage_v1
 */
export async function readCloudflare(getJson: GetJson, token: string, accountId: string): Promise<ReadResult> {
  const answer = await getJson(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/billable-usage`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!isObject(answer) || answer.success !== true || !Array.isArray(answer.result))
    throw new CostReadError('unreadable answer');
  const items = answer.result.map((item) => {
    if (!isObject(item)) throw new CostReadError('unreadable answer');
    const family = String(item.ServiceFamilyName ?? item.ServiceName ?? '');
    return { item, counted: /^(?:R2|Workers)\b/iu.test(family) };
  });
  const counted = items.filter((entry) => entry.counted).map(({ item }) => item);
  if (counted.length === 0 || !counted.every((item) => isUsd(item.BillingCurrency))) return 'no-bill';
  const starts = counted.map((item) => date(item.BillingPeriodStart).getTime());
  const periodStart = new Date(Math.max(...starts));
  const spentUsd = counted
    .filter((_item, index) => starts[index] === periodStart.getTime())
    .reduce((sum, item) => sum + dollars(item.ContractedCost), 0);
  return { basis: 'reported', spentUsd, periodStart, periodEnd: addMonths(periodStart, 1) };
}

/** The same fields as Railway's own CLI reads for `railway usage`: https://docs.railway.com/cli/usage */
const RAILWAY_QUERY = `query Bill($workspaceId: String!) {
  workspace(workspaceId: $workspaceId) { customer { currentUsage billingPeriod { start end } } }
}`;

/** https://docs.railway.com/integrations/api */
export async function readRailway(getJson: GetJson, token: string, workspaceId: string): Promise<ReadResult> {
  const answer = await getJson('https://backboard.railway.com/graphql/v2', {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: RAILWAY_QUERY, variables: { workspaceId } }),
  });
  // GraphQL answers a refusal with HTTP 200 and `errors`.
  if (!isObject(answer) || (Array.isArray(answer.errors) && answer.errors.length > 0))
    throw new CostReadError('refused or unreadable answer');
  const workspace = isObject(answer.data) ? answer.data.workspace : undefined;
  const customer = isObject(workspace) ? workspace.customer : undefined;
  if (!isObject(customer) || !isObject(customer.billingPeriod)) throw new CostReadError('unreadable answer');
  return {
    basis: 'reported',
    spentUsd: dollars(customer.currentUsage),
    periodStart: date(customer.billingPeriod.start),
    periodEnd: date(customer.billingPeriod.end),
  };
}

const GITHUB_ACCOUNT = /^(orgs|users)\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))$/u;

/** What GitHub charges for Actions this month, after the included minutes: https://docs.github.com/en/rest/billing/usage */
export async function readActions(getJson: GetJson, token: string, account: string, now: Date): Promise<ReadResult> {
  const [, kind, name] = GITHUB_ACCOUNT.exec(account) ?? [];
  if (!kind) throw new CostReadError('OGM_COSTS_GITHUB_ACCOUNT is not orgs/<organization> or users/<user>');
  const month = monthOf(now);
  const answer = await getJson(
    `https://api.github.com/${kind === 'orgs' ? 'organizations' : 'users'}/${name}/settings/billing/usage` +
      `?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'open-game-maker',
        'x-github-api-version': '2022-11-28',
      },
    },
  );
  if (!isObject(answer) || !Array.isArray(answer.usageItems)) throw new CostReadError('unreadable answer');
  const items = answer.usageItems.filter(
    (item) => isObject(item) && typeof item.product === 'string' && item.product.toLowerCase() === 'actions',
  );
  if (items.length === 0) return 'no-bill';
  return { basis: 'reported', spentUsd: items.reduce((sum, item) => sum + dollars(item.netAmount), 0), ...month };
}
