import { z } from 'zod';

import { IsoTime } from './api.js';
import { EnergyBasis } from './energy.js';

const Percent = z.number().min(0).max(100).nullable();

// Gas rows show the share of the fal ledger allowance. Minerals rows estimate the split of recorded coding use, because
// the job ledger does not identify the provider account whose allowance the meter reports.
export const ResourceShare = z.strictObject({
  mineralsPercent: Percent,
  gasPercent: Percent,
});

export const ResourceTask = ResourceShare.extend({
  id: z.string(),
  title: z.string(),
  detail: z.string().optional(),
  imageUrl: z.string().nullable(),
  // A previous task that ended without shipping but still used Minerals or Gas.
  stopped: z.literal(true).optional(),
});

export const ResourceGame = ResourceShare.extend({
  id: z.string(),
  slug: z.string().nullable(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  active: z.array(ResourceTask),
  previous: z.array(ResourceTask),
});

export const ResourcePlayer = ResourceShare.extend({
  id: z.string(),
  name: z.string(),
  games: z.array(ResourceGame),
});

export const ResourceAsset = z.strictObject({
  kind: z.string(),
  label: z.string(),
  provider: z.string(), // who made them, e.g. 'fal'
  count: z.number().int().nonnegative(),
  gasPercent: Percent,
  items: z.array(
    z.strictObject({ id: z.string(), label: z.string(), detail: z.string().optional(), gasPercent: Percent }),
  ),
});

const ResourcePeriod = z.strictObject({
  startsAt: IsoTime,
  resetsAt: IsoTime,
  minerals: EnergyBasis,
  gas: EnergyBasis,
});

export const ResourceContexts = z.strictObject({ period: ResourcePeriod, games: z.array(ResourceGame) });
export const ResourceAdminContexts = z.strictObject({
  period: ResourcePeriod,
  players: z.array(ResourcePlayer),
  assets: z.array(ResourceAsset),
});

export type ResourceShare = z.infer<typeof ResourceShare>;
export type ResourceTask = z.infer<typeof ResourceTask>;
export type ResourceGame = z.infer<typeof ResourceGame>;
export type ResourcePlayer = z.infer<typeof ResourcePlayer>;
export type ResourceAsset = z.infer<typeof ResourceAsset>;
export type ResourceContexts = z.infer<typeof ResourceContexts>;
export type ResourceAdminContexts = z.infer<typeof ResourceAdminContexts>;
