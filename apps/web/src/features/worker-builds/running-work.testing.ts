import type { WorkerBuild } from './worker-build';

export const GARDEN = 'g_garden';
export const HARBOUR = 'g_harbour';

/**
 * A game's answer to `GET /games/:gameId/workers`. The cases leave out `generation`, `access_generation` and `revision`,
 * as an API does that can't say them; a test that needs them adds them.
 */
export type WorkAnswer = {
  workers: (WorkerBuild & { generation?: string })[];
  daemonUnavailable?: boolean;
  trackerStale?: boolean;
  access_generation?: string;
  revision?: string;
};

const row = (ticket: string, title: string, change: Partial<WorkerBuild> = {}): WorkerBuild => ({
  ticket,
  title,
  percent: 40,
  etaSeconds: null,
  state: 'in-progress',
  ...change,
});
const gate = row('7', 'Gate');
const sky = row('8', 'Sky', { state: 'queued' });
const pier = row('7', 'Pier');

/** The cases of #4809 that running work can be in, made up; a number is a refusal. */
export const WORK_CASES = {
  'two games with one ticket number': { [GARDEN]: { workers: [gate] }, [HARBOUR]: { workers: [pier] } },
  'a repeated row': { [GARDEN]: { workers: [gate, gate, sky] } },
  'one ticket told in two ways': { [GARDEN]: { workers: [gate, { ...gate, title: 'Gate, changed' }] } },
  'a partial page': { [GARDEN]: { workers: [gate], daemonUnavailable: true } },
  'an old copy of the tracker': { [GARDEN]: { workers: [gate], trackerStale: true } },
  'one game refused': { [GARDEN]: { workers: [gate, sky] }, [HARBOUR]: 403 },
  'all refused': { [GARDEN]: 403, [HARBOUR]: 403 },
  'a held and a blocked ticket': {
    [GARDEN]: { workers: [row('7', 'Gate', { held: true }), row('8', 'Sky', { blocked: true })] },
  },
  'a ticket whose state is not known': { [GARDEN]: { workers: [row('7', 'Gate', { state: undefined }), sky] } },
} satisfies Record<string, Record<string, WorkAnswer | number>>;
export type WorkCase = keyof typeof WORK_CASES;
