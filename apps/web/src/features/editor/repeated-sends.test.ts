import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommand, Entity } from '@ogm/contracts/browser';
import { dismissToast, notifyState } from '../../lib/notify/slice';
import type { TransactionBody } from './api';
import { designApi } from './design-api';
import type { LeaseController } from './lease';
import { entityId } from './session-test-fixtures';
import { createEntityIntent } from './transactions';
import { open, OWN_LEASE, toasts } from './unsent-edits-test-fixture';

const tree: Entity = { id: 'e_tree', prefab: 'tree', level: 'crypt', origin: 'creator', props: {} };

afterEach(() => {
  for (const { id } of notifyState().toasts) dismissToast(id);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Every send takes longer than the editor waits for it. It is still on its way when the editor sends the next one. */
function slowConnection({ postTransaction }: ReturnType<typeof open>) {
  const reach = postTransaction.getMockImplementation()!;
  const underway: TransactionBody[] = [];
  postTransaction.mockImplementation((body) => {
    underway.push(body);
    return Promise.reject(new Error('Request timed out'));
  });
  return {
    underway,
    /** They all arrive, and from now on the connection is quick. */
    arrive(sends: readonly TransactionBody[]) {
      postTransaction.mockImplementation(reach);
      return Promise.all(sends.map(reach));
    },
  };
}

describe('a change that was sent three times, all still on their way', () => {
  it.each([
    ['in their order', 'this', 1],
    ['the last one first', 'this', 1],
    ['in their order', 'an older', 2],
    ['the last one first', 'an older', 2],
  ])(
    'places an object once when they arrive %s at %s server, and Undo takes it away',
    async (order, kind, answersThere) => {
      const editor = open({ old: kind === 'an older' });
      const { store, server, saved, allSaved } = editor;
      const { underway, arrive } = slowConnection(editor);
      void store.getState().submit(createEntityIntent(store.getState().doc, tree, 'Placed tree'));
      await vi.waitFor(() => expect(underway.length).toBeGreaterThanOrEqual(3));
      expect(new Set(underway.map(({ baseRev }) => baseRev))).toEqual(new Set([4]));

      const sends = [...underway];
      const answers = await arrive(order === 'in their order' ? sends : sends.reverse());
      expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(answersThere);
      await allSaved();
      expect(saved()).toEqual(['Placed tree']);
      expect(Object.keys(server.doc.entities)).toEqual([entityId, tree.id]);
      expect(store.getState().doc).toEqual(server.doc);
      expect(toasts()).toEqual([]);

      await store.getState().undo();
      expect(saved()).toEqual(['Placed tree', 'Undo Placed tree']);
      expect(Object.keys(server.doc.entities)).toEqual([entityId]);
    },
  );
});

it('saves nothing twice on an older server either, which cannot say again how to undo it', async () => {
  const { server, store, edit, saved, allSaved } = open({ old: true });
  server.is = 'unheard';
  await edit('light', 'night');
  server.is = 'away';
  await edit('fog', true);
  server.is = 'well';
  await allSaved();
  expect(saved()).toEqual(['light night', 'fog true']);
  await store.getState().undo();
  expect(store.getState()).toMatchObject({ doc: { globals: { light: 'night' } }, headRev: 7, canUndo: false });
});

describe('the same change', () => {
  it('made three times by the creator is saved three times, also when no answer arrives', async () => {
    const { server, edit, saved, later, allSaved } = open();
    server.is = 'away';
    for (let time = 0; time < 3; time += 1) void edit('gravity', 9);
    await later();
    server.is = 'unheard';
    await allSaved();
    expect(saved()).toEqual(['gravity 9', 'gravity 9', 'gravity 9']);
  });

  it.each(['while the answer is awaited', 'while the server is away'])(
    'made by somebody else %s does not count as the creator’s own',
    async (when) => {
      const { store, server, postTransaction, edit, another, saved, later, allSaved } = open();
      if (when === 'while the server is away') server.is = 'away';
      else postTransaction.mockImplementationOnce(() => later().then(() => Promise.reject(new Error('offline'))));
      void edit('gravity', 9);
      const theirs = another('gravity', 9);
      if (when !== 'while the server is away') store.getState().receive(theirs);
      await later();
      server.is = 'well';
      await allSaved();
      expect(saved()).toEqual(['other gravity', 'gravity 9']);
      expect(server.log.map(({ leaseToken }) => leaseToken)).toEqual([9, OWN_LEASE]);
      expect(store.getState().canUndo).toBe(true);
    },
  );
});

it('gives a large change on a slow connection more time with every try, until one arrives', async () => {
  vi.useFakeTimers();
  const sent: AbortSignal[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, { signal }: RequestInit) => {
      sent.push(signal!);
      return new Promise(() => undefined);
    }),
  );
  const { postTransaction } = designApi('g', 'main', {} as LeaseController);
  const commands: EditorCommand[] = [{ op: 'set', control: 'gravity', targets: 'global', value: 9 }];
  const change = { kind: 'manual' as const, label: 'Gravity', commands, patches: [], inverse: [] };
  const body = { ...change, baseRev: 4, leaseToken: 4, baseBuildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', sessionId: 'a' };
  for (const time of [15_000, 30_000, 60_000, 60_000]) {
    const answer = expect(postTransaction(body)).rejects.toThrow('Request timed out');
    await vi.advanceTimersByTimeAsync(time - 1);
    expect(sent.at(-1)!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.at(-1)!.aborted).toBe(true);
    await answer;
  }
  expect(sent).toHaveLength(4);

  vi.stubGlobal('fetch', async () => Response.json({ rev: 5 }));
  await expect(postTransaction(body)).resolves.toEqual({ ok: true, rev: 5 });
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  const next = expect(postTransaction(body)).rejects.toThrow('Request timed out');
  await vi.advanceTimersByTimeAsync(15_000);
  await next;
});
