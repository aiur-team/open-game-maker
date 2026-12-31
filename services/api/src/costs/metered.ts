import { readFileSync } from 'node:fs';

import { falLedger } from '../energy/fal-calls.js';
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

/** The key's own spend in this UTC month: https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key */
export async function readOpenRouterMonth(getJson: GetJson, key: string, now: Date): Promise<ReadResult> {
  const answer = await getJson('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${key}` } });
  if (!isObject(answer) || !isObject(answer.data)) throw new CostReadError('unreadable answer');
  return { basis: 'reported', spentUsd: dollars(answer.data.usage_monthly), ...monthOf(now) };
}

/**
 * ElevenLabs answers its next invoice, not a running spend, so the figure is an estimate and forecasts no growth.
 * A plan paid by the year or in another currency has no monthly dollar bill.
 * https://elevenlabs.io/docs/api-reference/user/subscription/get
 */
export async function readElevenLabsInvoice(getJson: GetJson, key: string): Promise<ReadResult> {
  const answer = await getJson('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': key } });
  if (!isObject(answer)) throw new CostReadError('unreadable answer');
  const invoice = answer.next_invoice;
  if (!isObject(invoice) || answer.currency !== 'usd' || answer.billing_period !== 'monthly_period') return 'no-bill';
  const periodEnd = date(answer.next_character_count_reset_unix);
  const spentUsd = dollars(invoice.amount_due_cents) / 100;
  return { basis: 'estimated', spentUsd, fixedUsd: spentUsd, periodStart: addMonths(periodEnd, -1), periodEnd };
}

function jsonFile(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new CostReadError('unreadable file');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new CostReadError('unreadable file');
  }
}

/** The calls fal3d.py booked this month at their list price. A call without a day could belong to any month. */
export function readFalLedger(path: string, now: Date): ReadResult {
  const file = jsonFile(path);
  if (file === undefined) return 'unset';
  const calls = falLedger(file)?.calls;
  if (!calls || calls.some(({ bookedDate }) => bookedDate === null)) throw new CostReadError('unreadable ledger');
  const month = now.toISOString().slice(0, 7);
  const booked = calls.filter(({ bookedDate }) => bookedDate!.startsWith(month));
  return { basis: 'estimated', spentUsd: booked.reduce((sum, { usd }) => sum + usd, 0), ...monthOf(now) };
}

/** The hourly CDN report's estimate for R2, used while no Cloudflare billing token is set. Workers are not in it. */
export function readCdnReport(path: string, now: Date): ReadResult {
  const file = jsonFile(path);
  if (file === undefined) return 'unset';
  if (!isObject(file)) throw new CostReadError('unreadable file');
  const at = date(file.at);
  const month = monthOf(now);
  if (at < month.periodStart || at > now) return 'no-bill';
  return { basis: 'estimated', spentUsd: dollars(file.r2MonthToDateUsd), at, ...month };
}
