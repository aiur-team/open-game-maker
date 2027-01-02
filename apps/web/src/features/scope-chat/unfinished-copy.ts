import { api } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';

/** The server's copy of a maker's unfinished New Game, which their other devices go on from (#5135). */
export type UnfinishedCopy = { version: string; savedAt: string; picks: Record<string, unknown> };

/** Without a copy, `ended` names the one that was there until the maker ended it. */
export type UnfinishedAnswer = { unfinished: UnfinishedCopy | null; ended?: string };

const PATH = '/new-game/unfinished';
/** A page closing now may still send this much; the browser refuses more than 64 KB. */
const SENT_WHILE_CLOSING = 16_000;

let last: Promise<unknown> = Promise.resolve();
/** In the order they were asked for: a save on its way must not bring back a game that was ended after it. */
export function inTurn<T>(request: () => Promise<T>): Promise<T> {
  const turn = last.then(request);
  last = turn.catch(() => undefined);
  return turn;
}

export function readUnfinished(userId: string): Promise<UnfinishedAnswer> {
  return inTurn(() =>
    withDeadline(undefined, (signal) => api<UnfinishedAnswer>(PATH, { signal, expectedUserId: userId })),
  );
}

export function saveUnfinished(
  userId: string,
  save: { base?: string; sent: string[]; version: string; picks: Record<string, unknown> },
): Promise<void> {
  const keepalive = JSON.stringify(save).length < SENT_WHILE_CLOSING;
  return withDeadline(undefined, (signal) =>
    api<void>(PATH, { method: 'PUT', json: save, keepalive, signal, expectedUserId: userId }),
  );
}

export function endUnfinished(userId: string): Promise<void> {
  return inTurn(() =>
    withDeadline(undefined, (signal) =>
      api<void>(PATH, { method: 'DELETE', keepalive: true, signal, expectedUserId: userId }),
    ),
  );
}
