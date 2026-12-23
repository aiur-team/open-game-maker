import { describe, expect, it } from 'vitest';

import { acquire, branchUrl, ids, jsonHeaders, setup } from './design-route-fixtures.js';
import { asUser, INTERNAL_TOKEN } from './helpers.js';

const tree = {
  id: 'e_tree',
  prefab: 'tree',
  level: 'main',
  origin: 'creator',
  props: { pose: { position: [1, 0, 2] } },
};
const stroke = { id: 'band_one', kind: 'path', points: [], width: 1 };
const gravity = (value: number, before = 1) => ({
  commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value }],
  patches: [{ op: 'replace', path: ['globals', 'gravity'], value }],
  inverse: [{ op: 'replace', path: ['globals', 'gravity'], value: before }],
});

/** What the editor sends for a change of each kind, and how the server says to take it back. */
const changes = {
  setting: { ...gravity(5), takenBackBy: [{ op: 'reset', control: 'world.gravity', targets: 'global' }] },
  'placed object': {
    commands: [
      {
        op: 'invoke',
        command: 'entity.create',
        args: { entityId: tree.id, parent: tree.level, prefab: tree.prefab, props: tree.props },
      },
    ],
    patches: [{ op: 'add', path: ['entities', tree.id], value: tree }],
    inverse: [{ op: 'remove', path: ['entities', tree.id] }],
    takenBackBy: undefined,
  },
  'painted stroke': {
    commands: [],
    patches: [{ op: 'add', path: ['globals', 'terrain'], value: [stroke] }],
    inverse: [{ op: 'remove', path: ['globals', 'terrain'] }],
    takenBackBy: undefined,
  },
};

async function editor() {
  const { app } = await setup();
  const take = async (sessionId: string) => ({ sessionId, leaseToken: (await acquire(app, sessionId)).body.token });
  const send = async (change: object, baseRev = 0, headers = jsonHeaders()) => {
    const body = { kind: 'manual', label: 'A change', baseBuildId: ids.build, baseRev, ...change };
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  const read = async (path: string) => {
    const response = await app.request(`${branchUrl}/${path}`, { headers: asUser(ids.creator) });
    expect(response.status).toBe(200);
    return (await response.json()) as unknown;
  };
  return { take, send, read, log: () => read('transactions?after=0&format=json') };
}

/* Without an answer the editor sends a change again. The first send may still be on its way, so both can arrive. */
describe('a change that arrives again', () => {
  it.each(Object.entries(changes))('is saved once and gets the same answer: a %s', async (_, change) => {
    const { take, send, read, log } = await editor();
    const { takenBackBy: inverseCommands, ...content } = change;
    const again = { ...(await take('browser-one')), ...content };
    const answer = { status: 200, body: { rev: 1, ...(inverseCommands && { inverseCommands }) } };

    expect(await Promise.all([send(again), send(again), send(again)])).toEqual([answer, answer, answer]);
    const saved = await read('design');
    expect(saved).toMatchObject({ rev: 1 });
    expect(await send(again)).toEqual(answer);
    expect(await read('design')).toEqual(saved);
    expect(await log()).toHaveLength(1);
  });

  it('gets the same answer after a newer change, and does not take that one back', async () => {
    const { take, send, read, log } = await editor();
    const session = await take('browser-one');
    const again = { ...session, ...gravity(5) };
    const first = await send(again);
    await send({ ...session, ...gravity(7, 5) }, 1);
    expect(await send(again)).toEqual(first);
    expect(await read('design')).toMatchObject({ rev: 2, doc: { globals: { gravity: 7 } } });
    expect(await log()).toHaveLength(2);
  });
});

describe('a change on an old revision is refused', () => {
  const refused = { status: 409, body: { headRev: 1 } };

  it('when it is another one', async () => {
    const { take, send, log } = await editor();
    const session = await take('browser-one');
    await send({ ...session, ...gravity(5) });
    expect(await send({ ...session, ...gravity(6) })).toEqual(refused);
    expect(await log()).toHaveLength(1);
  });

  it('when another tab has made the same one after taking over', async () => {
    const { take, send, log } = await editor();
    const [mine, theirs] = [await take('browser-one'), await take('browser-two')];
    await send({ ...theirs, ...gravity(5) });
    expect(await send({ ...mine, ...gravity(5) })).toEqual(refused);
    expect(await log()).toHaveLength(1);
  });

  it('when a service has made the same one, which has no lease to know it by', async () => {
    const { send, log } = await editor();
    const headers = {
      authorization: `Bearer ${INTERNAL_TOKEN}`,
      'content-type': 'application/json',
      'x-ogm-service': 'builder',
    } as ReturnType<typeof jsonHeaders>;
    const change = { kind: 'system', actor: ids.creator, leaseToken: 0, ...gravity(5), commands: [] };
    expect(await send(change, 0, headers)).toMatchObject({ status: 200 });
    expect(await send(change, 0, headers)).toEqual(refused);
    expect(await log()).toHaveLength(1);
  });
});
