import type { Db } from '@ogm/db';

import { readCaps } from '../energy/store.js';
import { monthOf } from './reading.js';
import { type CostRow, costRows } from './store.js';

/** What `GET /admin/costs` answers; the page's own copy is apps/web/src/routes/admin/costs/costs.ts. */
export type ProviderId =
  'agents' | 'openrouter' | 'elevenlabs' | 'netlify' | 'railway' | 'images' | 'cloudflare' | 'actions';
type Cost = {
  spentUsd: number | null;
  forecastUsd: number | null;
  limitUsd: number | null;
  resetsAt: string;
  autoStop: boolean;
  stopped: { at: string; by: string } | null;
  history: never[];
};
type ProviderCost = Cost & {
  id: ProviderId;
  basis: 'fixed' | 'reported' | 'estimated';
  readAt: string | null;
  failedAt: string | null;
  billUrl: string | null;
};
export type AdminCosts = { total: Cost & { estimatedUsd: number }; providers: ProviderCost[] };

/** In the page's order. `basis` is what a figure would be, for a provider that has none yet. */
const PROVIDERS: readonly { id: ProviderId; basis: ProviderCost['basis']; billUrl: string | null }[] = [
  { id: 'agents', basis: 'fixed', billUrl: null },
  { id: 'openrouter', basis: 'reported', billUrl: 'https://openrouter.ai/activity' },
  { id: 'elevenlabs', basis: 'estimated', billUrl: 'https://elevenlabs.io/app/subscription' },
  { id: 'netlify', basis: 'reported', billUrl: 'https://app.netlify.com/' },
  { id: 'railway', basis: 'reported', billUrl: 'https://railway.com/workspace/usage' },
  { id: 'images', basis: 'estimated', billUrl: 'https://fal.ai/dashboard/billing' },
  { id: 'cloudflare', basis: 'reported', billUrl: 'https://dash.cloudflare.com/?to=/:account/billing' },
  { id: 'actions', basis: 'reported', billUrl: 'https://github.com/settings/billing' },
];

const DAY_MS = 86_400_000;
const usd = (micro: number) => micro / 1_000_000;
const NO_CONTROLS = { limitUsd: null, autoStop: false, stopped: null, history: [] };

/** The spend goes on as it did until the reading. In the first day of a period a single charge is not taken as a rate. */
function forecastMicro(row: CostRow, spent: number): number {
  const start = Date.parse(row.periodStart!);
  const length = Date.parse(row.periodEnd!) - start;
  const gone = Math.max(DAY_MS, Date.parse(row.readAt!) - start);
  const fixed = Math.min(row.fixedMicroUsd, spent);
  return Math.round(fixed + ((spent - fixed) * Math.max(length, gone)) / gone);
}

function readingFields(row: CostRow | undefined, now: Date, monthEnd: string) {
  const current = row?.periodEnd != null && Date.parse(row.periodEnd) > now.getTime();
  // A figure of a period that is over says nothing about this one.
  const spent = current ? row.spentMicroUsd : null;
  return {
    spent,
    forecast: spent === null ? null : forecastMicro(row!, spent),
    resetsAt: current ? row.periodEnd! : monthEnd,
    readAt: spent === null ? null : row!.readAt,
    failedAt: row?.failedAt ?? null,
    basis: spent === null ? null : row!.basis,
  };
}

/** The fixed monthly plans an admin entered on Resources. Neither entered: no reading. */
function planMicro(db: Db): number | null {
  const caps = readCaps(db);
  const plans = [caps['claude/plan'], caps['codex/plan']].filter((plan) => plan !== null);
  return plans.length ? Math.round(plans.reduce((sum, plan) => sum + plan, 0) * 1_000_000) : null;
}

const sum = (amounts: (number | null)[]): number | null => {
  const known = amounts.filter((amount) => amount !== null);
  return known.length ? known.reduce((total, amount) => total + amount, 0) : null;
};
const usdOrNull = (micro: number | null) => (micro === null ? null : usd(micro));

/** Built from the database alone: opening the page never asks a provider. */
export function costsView(db: Db, now: Date): AdminCosts {
  const rows = new Map(costRows(db).map((row) => [row.provider, row]));
  const monthEnd = monthOf(now).periodEnd.toISOString();
  const lines = PROVIDERS.map((provider) => {
    const reading = readingFields(rows.get(provider.id), now, monthEnd);
    if (provider.id !== 'agents') return { provider, ...reading, basis: reading.basis ?? provider.basis };
    const plans = planMicro(db);
    return { provider, ...reading, spent: plans, forecast: plans, basis: provider.basis };
  });
  const estimated = lines.filter(({ basis }) => basis === 'estimated');
  return {
    total: {
      spentUsd: usdOrNull(sum(lines.map(({ spent }) => spent))),
      forecastUsd: usdOrNull(sum(lines.map(({ forecast }) => forecast))),
      estimatedUsd: usd(sum(estimated.map(({ spent }) => spent)) ?? 0),
      resetsAt: monthEnd,
      ...NO_CONTROLS,
    },
    providers: lines.map(({ provider, spent, forecast, basis, resetsAt, readAt, failedAt }) => ({
      id: provider.id,
      spentUsd: usdOrNull(spent),
      forecastUsd: usdOrNull(forecast),
      resetsAt,
      basis,
      readAt,
      failedAt,
      billUrl: provider.billUrl,
      ...NO_CONTROLS,
    })),
  };
}
