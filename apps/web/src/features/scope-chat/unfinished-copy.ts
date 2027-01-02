import { api } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';

/** The server's copy of a maker's unfinished New Game, which their other devices go on from (#5135). */
export type UnfinishedCopy = { version: string; savedAt: string; picks: Record<string, unknown> };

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

/** `null` is the server's word that there is none; without an answer soon the device goes on with what it has. */
export function readUnfinished(userId: string): Promise<UnfinishedCopy | null | undefined> {
  const read = inTurn(() =>
    withDeadline(undefined, (signal) =>
      api<{ unfinished?: UnfinishedCopy | null }>(PATH, { signal, expectedUserId: userId }),
    ),
  );
  return withDeadline(undefined, () => read, 5_000).then(
    (answer) => answer?.unfinished,
    () => undefined,
  );
}

export function saveUnfinished(
  userId: string,
  save: { base?: string; version: string; picks: Record<string, unknown> },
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
