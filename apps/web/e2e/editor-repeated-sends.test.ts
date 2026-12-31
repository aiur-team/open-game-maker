// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { DesignDoc, Entity } from '@ogm/contracts/browser';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { setBrowserSystemEnv } from '../../../services/api/test/browser-system-env';
import { acquire, branchUrl, ids, jsonHeaders, setup } from '../../../services/api/test/design-route-fixtures';
import type { DesignSnapshot, TransactionBody } from '../src/features/editor/api';
import { designApi } from '../src/features/editor/design-api';
import type { LeaseController } from '../src/features/editor/lease';
import { createEditorSession } from '../src/features/editor/session';
import { createEntityIntent, createIntent } from '../src/features/editor/transactions';
import { dismissToast, notifyState } from '../src/lib/notify/slice';
import { LAST_LOST, MOVED_AWAY } from '../src/features/editor/unsent-edits';

/* The editor's own saving against the real design API, on a connection that takes longer than the editor waits. */

vi.mock('../src/lib/sound', () => ({ cue: () => undefined }));

const terrain = {
  id: 'scenery.terrain',
  label: 'Terrain',
  scope: 'global',
  path: '/globals/scenery.terrain',
  widget: { kind: 'custom', renderer: 'game-overlay', id: 'scenery-terrain' },
  default: [],
};
const path = { id: 'band_one', kind: 'path', points: [[0, 0, 0], [4, 0, 0]], width: 1 }; // prettier-ignore
const tree: Entity = { id: 'e_tree', prefab: 'tree', level: 'main', origin: 'creator', props: { x: 1, z: 2 } };
const set = (doc: DesignDoc, control: string, value: unknown) =>
  createIntent(doc, [{ op: 'set', control, targets: 'global', value }], `Changed ${control}`);

const changes = {
  'a setting': (doc: DesignDoc) => set(doc, 'world.gravity', 5),
  'a painted path': (doc: DesignDoc) => set(doc, 'scenery.terrain', [path]),
  'a placed object': (doc: DesignDoc) => createEntityIntent(doc, tree, 'Placed a tree'),
};

async function openEditor() {
  const { app, deps } = await setup();
  const manifest = join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json');
  const built = JSON.parse(readFileSync(manifest, 'utf8')) as { controls: unknown[] };
  writeFileSync(manifest, JSON.stringify({ ...built, controls: [...built.controls, terrain] }));

  const call = (url: string, init: RequestInit = {}) => app.request(url, { ...init, headers: jsonHeaders() });
  const read = async <T>(what: string) => (await (await call(`${branchUrl}/${what}`)).json()) as T;
  const connection = { isSlow: false, sends: [] as { body: TransactionBody; arrive(): void }[] };
  vi.stubGlobal('fetch', async (url: string, { signal, ...init }: RequestInit) => {
    if (!connection.isSlow || init.method !== 'POST') return call(url, init);
    const body = JSON.parse(init.body as string) as TransactionBody;
    const arrived = new Promise<void>((arrive) => connection.sends.push({ body, arrive }));
    const givenUp = new Promise<never>((_, reject) =>
      signal!.addEventListener('abort', () => reject(new Error('aborted'))),
    );
    return Promise.race([arrived.then(() => call(url, init)), givenUp]);
  });
  const { body: lease } = await acquire(app, 'this tab');
  const lost = { renew: async () => ({ ok: false, kind: 'lease-lost', holder: 'other-session' }) };
  const store = createEditorSession({
    sessionId: 'this tab',
    leaseToken: lease.token,
    snapshot: await read<DesignSnapshot>('design'),
    api: designApi(ids.game, 'main', lost as unknown as LeaseController),
  });
  const reload = async () => {
    const { rev, doc } = await read<DesignSnapshot>('design');
    return { rev, doc };
  };
  return { app, call, connection, store, reload, log: () => read<unknown[]>('transactions?after=0&format=json') };
}

const toasts = () => notifyState().toasts.map(({ text }) => text);
const scratch = mkdtempSync(join(tmpdir(), 'ogm-repeated-sends-'));
let restoreEnv: () => void;

beforeAll(async () => {
  restoreEnv = setBrowserSystemEnv(scratch, 'https://app.example.test');
  await setup(); // The first start of the API reads all its routes.
}, 120_000);

afterAll(() => {
  restoreEnv();
  rmSync(scratch, { recursive: true, force: true });
});

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  // The server's clock goes on as usual.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  for (const { id } of notifyState().toasts) dismissToast(id);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const kinds = Object.keys(changes) as (keyof typeof changes)[];
it.each(kinds.flatMap((kind) => [[kind, 'in their order'] as const, [kind, 'the last one first'] as const]))(
  'saves %s once when three sends of it arrive together, %s, and Undo takes it back',
  async (kind, order) => {
    const { connection, store, reload, log } = await openEditor();
    const { doc: before } = await reload();
    connection.isSlow = true;
    void store.getState().submit(changes[kind](before));
    while (connection.sends.length < 3) await vi.advanceTimersByTimeAsync(1_000);
    expect(toasts()).toEqual(['Not saved yet']);

    connection.isSlow = false;
    const sends = order === 'in their order' ? connection.sends : connection.sends.reverse();
    for (const { arrive } of sends) arrive();
    await vi.waitFor(() => expect(store.getState().saved).toBe('saved'), 10_000);
    expect(toasts()).toEqual([]);
    expect(await log()).toHaveLength(1);
    const { doc } = store.getState();
    expect(doc).not.toEqual(before);
    expect(await reload()).toEqual({ rev: 1, doc });

    await store.getState().undo();
    expect(store.getState().doc).toEqual(before);
    expect(await reload()).toEqual({ rev: 2, doc: before });
    expect(await log()).toHaveLength(2);
  },
  30_000,
);

it('does not take the same change of another tab for its own', async () => {
  const { app, call, connection, store, reload, log } = await openEditor();
  connection.isSlow = true;
  void store.getState().submit(changes['a setting'](store.getState().doc));
  await vi.advanceTimersByTimeAsync(3_000);
  const [mine] = connection.sends;
  const { body: lease } = await acquire(app, 'another tab');
  const theirs = { ...mine!.body, sessionId: 'another tab', leaseToken: lease.token };
  const answer = await call(`${branchUrl}/transactions`, { method: 'POST', body: JSON.stringify(theirs) });
  expect(answer.status).toBe(200);

  connection.isSlow = false;
  mine!.arrive();
  await vi.waitFor(() => expect(store.getState().readOnly).toBe(true), 10_000);
  // Taken by the other tab: said once, and kept until Reload (#4983).
  expect(toasts()).toEqual([`${MOVED_AWAY} ${LAST_LOST}`]);
  expect(await log()).toHaveLength(1);
  await vi.waitFor(async () => expect(await reload()).toEqual({ rev: 1, doc: store.getState().doc }), 10_000);
}, 30_000);
