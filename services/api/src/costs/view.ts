import { schema, type Db } from '@ogm/db';
import { inArray } from 'drizzle-orm';

import { readCaps } from '../energy/store.js';
import { controlRows, eventsOf } from './controls.js';
import { type CostBasis, type CostTarget, type ProviderId, PROVIDERS, TOTAL } from './providers.js';
import { monthOf } from './reading.js';
import { type CostRow, costRows } from './store.js';

type CostEvent = { at: string; by: string } & (
  { kind: 'limit'; fromUsd: number | null; toUsd: number | null } | { kind: 'stopped' | 'resumed' }
);
/** What `GET /admin/costs` answers; the page's own copy is apps/web/src/routes/admin/costs/costs.ts. */
type Cost = {
  spentUsd: number | null;
  forecastUsd: number | null;
  limitUsd: number | null;
  resetsAt: string;
  autoStop: boolean;
  stopped: { at: string; by: string } | null;
  history: CostEvent[];
};
type ProviderCost = Cost & {
  id: ProviderId;
  basis: CostBasis;
  readAt: string | null;
  failedAt: string | null;
  billUrl: string | null;
};
export type AdminCosts = { total: Cost & { estimatedUsd: number }; providers: ProviderCost[] };

const DAY_MS = 86_400_000;
const usd = (micro: number) => micro / 1_000_000;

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

/** Limit, stop and history of every line. `viewer` reads "you" where they did it themselves. */
function controlsOf(db: Db, viewer?: string) {
  const rows = controlRows(db);
  return (id: CostTarget, suggestedUsd: number | null) => {
    const row = rows.get(id);
    const events = eventsOf(db, id);
    const names = new Map(
      db
        .select({ id: schema.user.id, name: schema.user.name })
        .from(schema.user)
        .where(inArray(schema.user.id, [...events.map(({ by }) => by), row?.stoppedBy ?? '']))
        .all()
        .map((user) => [user.id, user.name]),
    );
    const by = (who: string) => (who === 'limit' ? who : who === viewer ? 'you' : names.get(who) || 'Another admin');
    return {
      limitUsd: usdOrNull(row?.limitMicroUsd ?? null) ?? suggestedUsd,
      autoStop: row?.autoStop ?? false,
      stopped: row?.stoppedAt ? { at: row.stoppedAt, by: by(row.stoppedBy!) } : null,
      history: events.flatMap((event): CostEvent[] => {
        const head = { at: event.at, by: by(event.by) };
        if (event.kind === 'limit')
          return [
            { ...head, kind: event.kind, fromUsd: usdOrNull(event.fromMicroUsd), toUsd: usdOrNull(event.toMicroUsd) },
          ];
        // The page has no words for the switch of the automatic stop; the table and the API log keep it.
        return event.kind === 'stopped' || event.kind === 'resumed' ? [{ ...head, kind: event.kind }] : [];
      }),
    };
  };
}

/** Built from the database alone: opening the page never asks a provider. */
export function costsView(db: Db, now: Date, viewer?: string): AdminCosts {
  const rows = new Map(costRows(db).map((row) => [row.provider, row]));
  const controls = controlsOf(db, viewer);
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
      ...controls('total', TOTAL.suggestedUsd),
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
      ...controls(provider.id, provider.suggestedUsd),
    })),
  };
}
