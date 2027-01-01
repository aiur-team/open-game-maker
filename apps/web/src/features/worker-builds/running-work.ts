import type { projectActivity } from '@aiur/build-activity-board/selection';
import { useEffect, useState } from 'react';

import { workerBucket } from '../../routes/activity/useActivityGames';
import type { WorkerBuild } from './worker-build';

/** Aiur's list of what is running, in place of today's (#4809). Off unless the build sets it to 1. */
export function aiurRunningWorkEnabled(): boolean {
  return import.meta.env.VITE_AIUR_RUNNING_WORK === '1';
}

/** `generation` is which opening of the ticket this is. The API leaves it out when the tracker does not say. */
type Row = WorkerBuild & { generation?: string };
type Page = {
  workers: Row[];
  daemonUnavailable?: boolean;
  trackerStale?: boolean;
  /** The access the page was read under. Absent without a session of its own, as for a request prod passes on. */
  access_generation?: string;
  /** Which state of the work it is. */
  revision?: string;
};
type Project = typeof projectActivity;
type Input = Parameters<Project>[0];
type Snapshot = Input['snapshots'][number];
type Ticket = Snapshot['tickets'][number];

/** Two polls. */
const MAX_AGE_MS = 60_000;

function ticketOf({ ticket, generation, title, state, held, blocked }: Row): Ticket | undefined {
  if (!generation || !state) return undefined;
  return {
    id: ticket,
    generation,
    title,
    // The read lists open work only. That one ended is said elsewhere, never here.
    lifecycle: workerBucket({ state }) === 'next' ? 'Open' : 'Active',
    pauses: held ? [{ reason: 'held' }] : [],
    blockers: blocked ? [{ reason: 'blocked' }] : [],
  };
}

/** One game's page for the package, or undefined while a part the package needs is not known. */
export function workSnapshot(gameId: string, page: Page, readAt: number): Snapshot | undefined {
  const tickets = page.workers.flatMap((row) => ticketOf(row) ?? []);
  if (!page.access_generation || !page.revision || tickets.length !== page.workers.length) return undefined;
  return {
    // The answer names no repository, and two games may share one: the game stands for it.
    repository: gameId,
    grant: page.access_generation,
    revision: page.revision,
    observedMs: readAt,
    coverage: page.daemonUnavailable || page.trackerStale ? 'partial' : 'complete',
    tickets,
    // This read says nothing of jobs without a ticket, of what a ticket waits for, or of the attempt behind it.
    unavailable: ['jobs', 'graph', 'attempts'],
  };
}

const rowKey = (ticket: string, generation: string | undefined) => JSON.stringify([ticket, generation]);

/** The running work as the package lists it, or undefined when it fails or leaves a ticket out. */
export function runningWork(
  gameId: string,
  page: Page,
  readAt: number,
  asOfMs: number,
  project: Project,
): { workers: Row[]; board: ReturnType<Project> } | undefined {
  const snapshot = workSnapshot(gameId, page, readAt);
  if (!snapshot) return undefined;
  try {
    // One call for each game.
    const board = project({ access: [snapshot], snapshots: [snapshot], asOfMs, maxAgeMs: MAX_AGE_MS });
    const found = new Map(page.workers.map((row) => [rowKey(row.ticket, row.generation), row]));
    const listed = board.rows.map(({ identity }) => rowKey(identity.id, identity.generation));
    const workers = listed.flatMap((key) => found.get(key) ?? []);
    return [...found.keys()].every((key) => listed.includes(key)) ? { workers, board } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The package, once it is here. It is a file of its own, asked for only while the switch is on: until it has loaded, and
 * when it can't, every list shows today's rows.
 */
export function useRunningWork(): Project | undefined {
  const [loaded, setLoaded] = useState<{ project: Project }>();
  useEffect(() => {
    if (!aiurRunningWorkEnabled()) return;
    let mounted = true;
    import('@aiur/build-activity-board/selection').then(
      ({ projectActivity: project }) => mounted && setLoaded({ project }),
      () => undefined, // The page keeps today's rows; Vite's own event already tells telemetry what failed to load.
    );
    return () => {
      mounted = false;
    };
  }, []);
  return loaded?.project;
}

/** The rows every list of running work starts from: today's without the package. */
export function shownWork(gameId: string, page: Page, readAt: number, project: Project | undefined): Row[] {
  return (project && runningWork(gameId, page, readAt, Date.now(), project)?.workers) || page.workers;
}
