import { HttpError } from '../app/errors.js';
import type { LogLine } from '../app/types.js';

/** The tickets a read failed for, each with the kind of error. */
export type FailedReads = Record<string, string>;
export type IncompleteSources = {
  repo?: string;
  daemon?: string;
  lookup?: number;
  tracker?: string;
  /** A ticket's state. */
  work?: FailedReads;
  /** How far a ticket is, which the app then shows as N/A (#2598). */
  percent?: FailedReads;
};

// The last failing sources logged per game and list: the app polls every 5 seconds, so a lasting failure logs once,
// when it starts or changes, and a recovery clears it.
const lastLogged = new Map<string, string>();

export function logIncomplete(
  log: (line: LogLine) => void,
  gameId: string,
  sources: IncompleteSources,
  event: 'game_workers_incomplete' | 'game_plan_incomplete' | 'open_work_incomplete' = 'game_workers_incomplete',
): void {
  const list = `${event}:${gameId}`;
  const key = JSON.stringify(sources);
  if ((lastLogged.get(list) ?? '{}') === key) return;
  if (key === '{}') {
    lastLogged.delete(list);
    return;
  }
  lastLogged.set(list, key);
  log({ event, gameId, ...sources });
}

export function sourceError(error: unknown): string {
  if (error instanceof HttpError) return error.code;
  if (error instanceof Error && 'status' in error && typeof error.status === 'number')
    return `${error.name}:${error.status}`;
  return error instanceof Error ? error.name : 'unknown';
}
