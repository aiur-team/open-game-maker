import { falPrice } from '../energy/fal-calls.js';

/** The answer's own bill for one period. A provider with no readable bill has no reading, never zero. */
export type CostReading = {
  basis: 'reported' | 'estimated';
  spentUsd: number;
  /** The part of `spentUsd` that does not grow during the period, such as a plan's fee. */
  fixedUsd?: number;
  periodStart: Date;
  periodEnd: Date;
  /** When the figure was made, where that is earlier than the read. */
  at?: Date;
};
/** `unset`: its setting is missing, so nothing was asked. `no-bill`: it answered, but not with a bill in dollars. */
export type ReadResult = CostReading | 'unset' | 'no-bill';
export type CostReader = (now: Date) => Promise<ReadResult>;

/** A failed read. Its message goes to the log, so it never holds a key, an address or any of the answer. */
export class CostReadError extends Error {}

export type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A dollar amount from an answer; anything else is a failed read rather than a guess. */
export function dollars(value: unknown): number {
  if (!falPrice(value)) throw new CostReadError('unreadable amount');
  return value;
}

export function date(value: unknown): Date {
  const at = typeof value === 'string' ? Date.parse(value) : typeof value === 'number' ? value * 1000 : NaN;
  if (Number.isNaN(at)) throw new CostReadError('unreadable date');
  return new Date(at);
}

export function monthOf(now: Date): { periodStart: Date; periodEnd: Date } {
  return {
    periodStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    periodEnd: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}

/** The same day and time `months` later; a day the month lacks becomes its last day. */
export function addMonths(at: Date, months: number): Date {
  const moved = new Date(at);
  moved.setUTCMonth(moved.getUTCMonth() + months);
  if (moved.getUTCDate() !== at.getUTCDate()) moved.setUTCDate(0);
  return moved;
}

export type GetJson = (url: string, init: { headers: Record<string, string>; body?: string }) => Promise<unknown>;

export function jsonRequest(fetcher: typeof fetch): GetJson {
  return async (url, { headers, body }) => {
    const response = await fetcher(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { accept: 'application/json', ...headers },
      ...(body === undefined ? {} : { body }),
      // A redirect would carry the key to another address.
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new CostReadError(`HTTP ${response.status}`);
    return response.json();
  };
}
