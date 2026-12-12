import type { EnergyCap, EnergyLimits, EnergyResource, EnergyWindowName } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, gte, isNull, lte, or } from 'drizzle-orm';

import { netCharges } from '../budget/allowance.js';
import { dayKey, nextReset } from '../budget/reset.js';
import { BUDGET_SETTINGS_ID } from '../budget/settings.js';
import { netlifyDeploysSince } from './netlify.js';
import { aiurCapacityReadings, type ProviderReading, type ProviderReadings } from './providers.js';
import type { CapacityView } from '@ogm/aiur-client';
import { energyCaps, energyResources, type EnergyCaps } from './resources.js';
import { recordSamples } from './samples.js';
import { readCaps, readLimits } from './store.js';

// What a resource-policy source knows at one instant. Usage is in micro-dollars; null means unknown, never zero.
export type EnergySnapshot = {
  asOf: Date;
  limits: EnergyLimits;
  usage: Record<EnergyWindowName, number> & { voice: number | null; images: number | null };
  resetsAt: Record<EnergyWindowName, string>;
  // The admin's per-resource view (#1219), never summed across kinds.
  resources: EnergyResource[];
  caps: EnergyCap[];
  capValues: EnergyCaps;
  // Provider readings (#1217): subscription windows, the fal ledger and ElevenLabs.
  readings: ProviderReading[];
  capacity: CapacityView | null;
};

// Where Energy comes from. The local source below is the first implementation; Aiur's resource-policy view
// (requested through Khala, 2026-11-08) replaces it without changing the routes, the admission check or the UI.
export interface ResourcePolicySource {
  snapshot(now: Date): EnergySnapshot;
}

function capacityReadings(capacity: CapacityView): ProviderReading[] {
  return aiurCapacityReadings(capacity);
}

// What Game Maker already knows: its own build ledger and the limits an admin entered, plus the provider readings
// fetched ahead of the snapshot. It does not meter voice or images in dollars, so those stay unknown.
export function localSource(deps: EnergySourceDeps & { capacity?: CapacityView | null }): ResourcePolicySource {
  return {
    snapshot(now) {
      const today = dayKey(now, deps.zone);
      const usage = ledgerUsage(deps.db, now, deps.zone);
      const limits = readLimits(deps.db);
      const readings = deps.readings ?? [];
      const capValues = readCaps(deps.db);
      const resetsAt = {
        day: nextReset(now, deps.zone).toISOString(),
        week: startOfDay(addDays(weekStart(today), 7), now, deps.zone),
        month: startOfDay(nextMonthStart(today), now, deps.zone),
      };
      const falCapMicroUsd = readings.find((reading) => reading.provider === 'fal')?.capMicroUsd ?? null;
      const effectiveReadings = deps.capacity
        ? [
            ...readings.filter((reading) => !['claude', 'codex', 'openrouter'].includes(reading.provider)),
            ...capacityReadings(deps.capacity),
          ]
        : readings;
      return {
        asOf: now,
        limits,
        usage: { ...usage, voice: null, images: null },
        resetsAt,
        resources: energyResources({
          limits,
          usage,
          resetsAt,
          readings: effectiveReadings,
          caps: capValues,
          netlifyDeploys: deps.netlifyLog
            ? netlifyDeploysSince(deps.netlifyLog, new Date(monthStart(today, deps.zone)))
            : null,
          now,
        }),
        caps: energyCaps(capValues, falCapMicroUsd),
        capValues,
        readings: effectiveReadings,
        capacity: deps.capacity ?? null,
      };
    },
  };
}

type Windows = { day: string; week: string; weekEnd: string; month: string };

function windowsAt(now: Date, zone: string): Windows {
  const today = dayKey(now, zone);
  return { day: today, week: weekStart(today), weekEnd: addDays(weekStart(today), 7), month: today.slice(0, 7) };
}

// Ledger day keys are written in the budget settings' reset zone, so rows are placed by that calendar. Whole
// windows count, including reservations already made for a later day of the same week or month (a queued build).
function ledgerUsage(db: Db, now: Date, zone: string): Record<EnergyWindowName, number> {
  const ledgerZone =
    db
      .select({ zone: schema.budgetSettings.resetZone })
      .from(schema.budgetSettings)
      .where(eq(schema.budgetSettings.id, BUDGET_SETTINGS_ID))
      .get()?.zone ?? zone;
  const instance = windowsAt(now, zone);
  const from = addDays([instance.week, `${instance.month}-01`].sort()[0]!, -2);
  const to = addDays([instance.weekEnd, nextMonthStart(instance.day)].sort()[1]!, 2);
  const rows = db
    .select()
    .from(schema.budgetLedger)
    .where(and(gte(schema.budgetLedger.dayKey, from), lte(schema.budgetLedger.dayKey, to)))
    .all();
  const ledgerWindows = windowsAt(now, ledgerZone);
  const placed = rows.map((row) => ({ row, windows: ledgerWindows }));
  const sum = (inWindow: (key: string, windows: Windows) => boolean) =>
    netCharges(placed.filter(({ row, windows }) => inWindow(row.dayKey, windows)).map(({ row }) => row));
  const drafts = db
    .select()
    .from(schema.draftBudget)
    .where(
      and(
        lte(schema.draftBudget.startedAt, `${to}T23:59:59.999Z`),
        or(isNull(schema.draftBudget.settledAt), gte(schema.draftBudget.settledAt, `${from}T00:00:00.000Z`)),
      ),
    )
    .all()
    .map((row) => ({
      cap: row.capMicroUsd,
      start: dayKey(new Date(row.startedAt), ledgerZone),
      end: row.settledAt === null ? null : dayKey(new Date(row.settledAt), ledgerZone),
      windows: ledgerWindows,
    }));
  const draftSum = (intersects: (start: string, end: string | null, windows: Windows) => boolean) =>
    drafts.reduce((total, draft) => total + (intersects(draft.start, draft.end, draft.windows) ? draft.cap : 0), 0);
  return {
    day: sum((key, w) => key === w.day) + draftSum((start, end, w) => start <= w.day && (end === null || end >= w.day)),
    week:
      sum((key, w) => key >= w.week && key < w.weekEnd) +
      draftSum((start, end, w) => start < w.weekEnd && (end === null || end >= w.week)),
    month:
      sum((key, w) => key.startsWith(`${w.month}-`)) +
      draftSum((start, end, w) => start < nextMonthStart(w.day) && (end === null || end >= `${w.month}-01`)),
  };
}

export type EnergySourceDeps = {
  db: Db;
  zone: string;
  readings?: ProviderReading[];
  netlifyLog?: string | null;
  capacity?: CapacityView | null;
};

// The snapshot the routes and job bundles show: provider readings (cached, time-boxed) fetched first.
export async function readEnergySnapshot(
  // Every caller passes the same sources, so each recorded sample is the whole picture (a missing log would record
  // Netlify as unknown).
  deps: { db: Db; zone: string; readings: ProviderReadings | null; netlifyLog: string | null },
  now: Date,
  options?: { fresh?: boolean },
): Promise<EnergySnapshot> {
  const pair = deps.readings?.snapshot
    ? await deps.readings.snapshot(now, options)
    : {
        readings: (await deps.readings?.read(now, options)) ?? [],
        capacity: (await deps.readings?.capacity?.(now)) ?? null,
      };
  const snapshot = energySource({
    db: deps.db,
    zone: deps.zone,
    readings: pair.readings,
    capacity: pair.capacity,
    netlifyLog: deps.netlifyLog,
  }).snapshot(now);
  recordSamples(deps.db, snapshot.resources, now);
  return snapshot;
}

// The single place the routes and admission get their source; swap it for Aiur's view here.
export function energySource(deps: EnergySourceDeps): ResourcePolicySource {
  return localSource(deps);
}

// Day keys are YYYY-MM-DD in the instance's reset zone; weeks start on Monday.
function addDays(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The instant this month began in `zone`, stepping from a day and a half before the 1st in UTC (one or two steps).
function monthStart(today: string, zone: string): string {
  const first = `${today.slice(0, 7)}-01`;
  return startOfDay(first, new Date(Date.parse(`${first}T00:00:00Z`) - 36 * 3_600_000), zone);
}

function weekStart(key: string): string {
  const weekday = new Date(`${key}T00:00:00Z`).getUTCDay();
  return addDays(key, -((weekday + 6) % 7));
}

function nextMonthStart(key: string): string {
  const date = new Date(`${key.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

// The instant `key` begins in `zone`, stepping day boundary to day boundary from `now` (at most ~31 steps).
function startOfDay(key: string, now: Date, zone: string): string {
  let boundary = nextReset(now, zone);
  while (dayKey(boundary, zone) < key) boundary = nextReset(new Date(boundary.getTime() + 22 * 3_600_000), zone);
  return boundary.toISOString();
}
