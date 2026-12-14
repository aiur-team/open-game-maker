import type { GameSummary, JobView } from './types';

type Snapshot = { id: string; userId: string; sessionId: string | null; games: GameSummary[]; jobs: JobView[] };
let current: Snapshot | undefined;

/** Keep private library data out of browser history, and scope it to the originating session. */
export function rememberEditTransition(snapshot: Omit<Snapshot, 'id'>): string {
  const id = crypto.randomUUID();
  current = { ...snapshot, id };
  return id;
}

export function readEditTransition(
  id: unknown,
  userId: string | undefined,
  sessionId: string | null,
): Snapshot | undefined {
  if (current && (current.userId !== userId || current.sessionId !== sessionId)) current = undefined;
  return current && current.id === id && current.userId === userId && current.sessionId === sessionId
    ? current
    : undefined;
}

export function clearEditTransition(id: unknown): void {
  if (current?.id === id) current = undefined;
}
