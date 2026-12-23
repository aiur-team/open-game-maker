import { expect, vi } from 'vitest';

import type { EditorCommand, Transaction } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

import { ApiError } from '../../lib/api/client';
import { notifyState } from '../../lib/notify/slice';
import type { LeaseResult, TransactionBody, TransactionPostResult } from './api';
import type { DesignRefused } from './frame-designs';
import { createEditorSession } from './session';
import { buildId, doc } from './session-test-fixtures';
import { createIntent } from './transactions';

export const OWN_LEASE = 8;
export const REFUSED = 'Could not apply this change. Please try again.';
export const toasts = () => notifyState().toasts.map(({ text }) => text);

/** Makes this change to the creator's overrides. The result takes it back. */
function override(overrides: Map<string, unknown>, command: EditorCommand): EditorCommand[] {
  if (command.op === 'invoke') return [];
  const { control, targets } = command;
  const before = overrides.has(control)
    ? { op: 'set' as const, control, targets, value: overrides.get(control) }
    : { op: 'reset' as const, control, targets };
  if (command.op === 'set') overrides.set(control, command.value);
  else overrides.delete(control);
  return [before];
}

/**
 * An editor on a server that saves each edit once at most and keeps a log, as the design API does. The server can be
 * `away`, save an edit without its answer arriving (`unheard`) or answer with a status of its own. An `old` one does
 * not know an edit again that it has saved, so that only its log can tell.
 */
export function open({
  renewLease,
  sleep,
  old = false,
}: {
  old?: boolean;
  renewLease?: () => Promise<LeaseResult | undefined>;
  /** What happens between two tries. */
  sleep?: () => Promise<void>;
} = {}) {
  const server = {
    is: 'well' as 'well' | 'away' | 'unheard' | number,
    doc: doc(),
    rev: 4,
    lease: OWN_LEASE,
    log: [] as Transaction[],
    tries: [] as string[],
    refuses: undefined as string | undefined,
    /** Happens after the saved design was read, before the answer arrives. */
    meanwhile: undefined as (() => unknown) | undefined,
  };
  const overrides = new Map<string, unknown>();
  const save = (body: Pick<TransactionBody, 'label' | 'commands' | 'patches' | 'inverse'>, leaseToken: number) => {
    const inverseCommands = body.commands.flatMap((command) => override(overrides, command));
    server.doc = apply(server.doc, body.patches);
    server.rev += 1;
    server.log.push({ ...body, rev: server.rev, leaseToken } as Transaction);
    return inverseCommands.length > 0 ? inverseCommands : undefined;
  };
  const reach = async <Answer>(answer: Answer): Promise<Answer> => {
    if (server.is === 'away') throw new Error('offline');
    if (typeof server.is === 'number') throw new ApiError(server.is, {});
    return answer;
  };
  const answers = new Map<string, TransactionPostResult>();
  const postTransaction = vi.fn(async (body: TransactionBody): Promise<TransactionPostResult> => {
    server.tries.push(body.label);
    if (typeof server.is === 'number') return { ok: false, kind: 'failure', status: server.is, message: 'api' };
    await reach(undefined);
    const again = old ? undefined : answers.get(JSON.stringify(body));
    if (again) return again;
    if (body.baseRev !== server.rev) return { ok: false, kind: 'conflict', headRev: server.rev };
    if (body.label === server.refuses) return { ok: false, kind: 'failure', status: 422, message: 'api 422' };
    if (body.leaseToken !== server.lease) return { ok: false, kind: 'lease-lost', holder: 'other-session' };
    const inverseCommands = save(body, body.leaseToken);
    const answer = { ok: true as const, rev: server.rev, inverseCommands };
    answers.set(JSON.stringify(body), answer);
    if (server.is === 'unheard') throw new Error('offline');
    return answer;
  });
  /** What the running game was sent last, and how it can refuse it. */
  const game = { shows: doc(), refused: undefined as DesignRefused | undefined };
  const active = { now: true };
  const store = createEditorSession({
    sessionId: 'session-a',
    leaseToken: OWN_LEASE,
    snapshot: { rev: 4, buildId, doc: doc() },
    retryDelayMs: 1,
    sleep,
    isActive: () => active.now,
    api: {
      postTransaction,
      getSnapshot: async () => {
        const answer = { rev: server.rev, buildId, doc: server.doc };
        const { meanwhile } = server;
        server.meanwhile = undefined;
        await meanwhile?.();
        return reach(answer);
      },
      getTransactions: (after) => reach(server.log.filter(({ rev }) => rev > after)),
      resetInstances: () => reach(undefined as never),
      renewLease,
    },
    applyDesign: (shows, _patches, _rev, refused) => Object.assign(game, { shows, refused }),
  });
  const set = (control: string, value: unknown) =>
    createIntent(store.getState().doc, [{ op: 'set', control, targets: 'global', value }], `${control} ${value}`);
  return {
    server,
    game,
    active,
    store,
    postTransaction,
    edit: (control: string, value: unknown) => store.getState().submit(set(control, value)),
    /** Somebody else saves this, in another tab or on another device. */
    another(control: string, value: unknown) {
      const other = createIntent(server.doc, [{ op: 'set', control, targets: 'global', value }], `other ${control}`);
      save(other, 9);
      return server.log.at(-1)!;
    },
    saved: () => server.log.map(({ label }) => label),
    allSaved: () => vi.waitFor(() => expect(store.getState().saved).toBe('saved')),
    /** Time for some more tries. */
    later: () => new Promise((resolve) => setTimeout(resolve, 20)),
  };
}
