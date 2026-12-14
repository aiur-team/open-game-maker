import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import type { DesignDoc, GameManifest, Transaction } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';
import { fold, reapply, reduce } from '@ogm/design-log';
import { ensureMainBranch, insertBranch, readChain } from '../src/design/store.js';
import { effectiveTransactions } from '../src/design/reapply.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const ids = {
  user: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7',
  game: 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9',
  build: 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XA',
  shipped: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  added: 'e_01BX5ZZKBKACTAV9WEVGEMMVS0',
  added2: 'e_01BX5ZZKBKACTAV9WEVGEMMVS1',
};
const now = '2026-11-01T21:00:00.000Z';
const user: TestUser = {
  kind: 'user',
  userId: ids.user,
  email: 'creator@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const entity = {
  id: ids.shipped,
  prefab: 'skeleton',
  level: 'crypt',
  origin: 'build' as const,
  props: { 'enemy.speed': 1 },
};
const added = { ...entity, id: ids.added, origin: 'creator' as const, props: { 'enemy.speed': 2 } };
const base: DesignDoc = { schemaVersion: 1, globals: { 'hero.speed': 1 }, entities: { [ids.shipped]: entity } };
const controls = [
  {
    id: 'bat.count',
    label: 'Bats',
    scope: 'prefab',
    path: '/props/bat.count',
    widget: { kind: 'count', min: 0, max: 9, semantics: 'instances', prefab: 'bat' },
    default: 0,
  },
  {
    id: 'enemy.count',
    label: 'Count',
    scope: 'prefab',
    path: '/props/enemy.count',
    widget: { kind: 'count', min: 0, max: 9, semantics: 'instances' },
    default: 1,
  },
  {
    id: 'enemy.speed',
    label: 'Speed',
    scope: 'instance',
    path: '/props/enemy.speed',
    widget: { kind: 'slider', min: 0, max: 10 },
    default: 1,
  },
  {
    id: 'hero.speed',
    label: 'Speed',
    scope: 'global',
    path: '/globals/hero.speed',
    widget: { kind: 'slider', min: 0, max: 10 },
    default: 1,
  },
];
async function setup(badInverse = false) {
  const deps = makeDeps();
  installUsers(deps, [user]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  const root = join(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(join(root, 'design'), { recursive: true });
  writeFileSync(join(root, 'design/design.json'), JSON.stringify(base));
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify({
      id: 'fixture',
      sdk: '^1',
      title: 'Fixture',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'topdown',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      controls,
    }),
  );
  const branch = ensureMainBranch(deps.sqlite, ids.game);
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, branch.id);
  const { app } = await makeApp(deps);
  const url = `/api/v1/games/${ids.game}/branches/main`;
  const headers = { ...asUser(ids.user), 'content-type': 'application/json' };
  const lease = (await (
    await app.request(`${url}/lease`, { method: 'POST', headers, body: JSON.stringify({ sessionId: 'browser' }) })
  ).json()) as { token: number };
  async function post(rev: number, commands: unknown[], patches: unknown[], inverse: unknown[]) {
    const response = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: rev,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Edit',
        baseBuildId: ids.build,
        commands,
        patches,
        inverse,
      }),
    });
    expect(response.status, JSON.stringify(deps.lines)).toBe(200);
  }
  const edited = { ...entity, props: { 'enemy.speed': 4 } };
  await post(
    0,
    [{ op: 'set', control: 'enemy.speed', targets: [ids.shipped], value: 4 }],
    [{ op: 'replace', path: ['entities', ids.shipped, 'props', 'enemy.speed'], value: 4 }],
    [{ op: 'replace', path: ['entities', ids.shipped, 'props', 'enemy.speed'], value: 1 }],
  );
  await post(
    1,
    [{ op: 'invoke', command: 'entity.delete', args: { entityId: ids.shipped } }],
    [{ op: 'remove', path: ['entities', ids.shipped] }],
    [{ op: 'add', path: ['entities', ids.shipped], value: badInverse ? entity : edited }],
  );
  await post(
    2,
    [
      {
        op: 'invoke',
        command: 'entity.create',
        args: { entityId: ids.added, prefab: added.prefab, parent: added.level, props: added.props },
      },
    ],
    [{ op: 'add', path: ['entities', ids.added], value: added }],
    [{ op: 'remove', path: ['entities', ids.added] }],
  );
  await post(
    3,
    [{ op: 'set', control: 'hero.speed', targets: 'global', value: 5 }],
    [{ op: 'replace', path: ['globals', 'hero.speed'], value: 5 }],
    [{ op: 'replace', path: ['globals', 'hero.speed'], value: 1 }],
  );
  return { app, deps, branch, url, headers, lease };
}

describe('instance count reset', () => {
  it('reports an override returned to its baseline and clears its reapply conflict on reset', async () => {
    const { app, deps, branch, url, headers, lease } = await setup();
    const write = async (baseRev: number, commands: unknown[], value: number, old: number) =>
      app.request(`${url}/transactions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRev,
          leaseToken: lease.token,
          sessionId: 'browser',
          kind: 'manual',
          label: 'Tune',
          baseBuildId: ids.build,
          commands,
          patches: [{ op: 'replace', path: ['globals', 'hero.speed'], value }],
          inverse: [{ op: 'replace', path: ['globals', 'hero.speed'], value: old }],
        }),
      });
    expect(
      (
        await write(
          4,
          [
            { op: 'set', control: 'hero.speed', targets: 'global', value: 2 },
            { op: 'set', control: 'hero.speed', targets: 'global', value: 1 },
          ],
          1,
          5,
        )
      ).status,
    ).toBe(200);
    const readBaseline = async () =>
      (await (await app.request(`${url}/editor/baseline`, { headers })).json()) as { overrides: string[] };
    expect((await readBaseline()).overrides).toContain('hero.speed@global');
    const manifest = JSON.parse(
      readFileSync(join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json'), 'utf8'),
    ) as GameManifest;
    const newer = { ...base, globals: { 'hero.speed': 3 } };
    const report = () =>
      reapply({
        from: { buildId: ids.build, baseDoc: base, manifest },
        to: { buildId: ids.build, baseDoc: newer, manifest },
        targetControls: [],
        workingSet: reduce({
          gameId: ids.game,
          branchId: branch.id,
          buildId: ids.build,
          baseDoc: base,
          txs: effectiveTransactions(readChain(deps.sqlite, branch.id)),
        }),
      }).report;
    expect(report().conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'hero.speed@global' })]));
    expect((await write(5, [{ op: 'reset', control: 'hero.speed', targets: 'global' }], 1, 1)).status).toBe(200);
    expect((await readBaseline()).overrides).not.toContain('hero.speed@global');
    expect(report().conflicts).toEqual([]);
  });
  it('returns the creator entity baseline so a property reset matches the folded working set', async () => {
    const { app, deps, branch, url, headers, lease } = await setup();
    const post = async (baseRev: number, command: unknown, value: number, inverse: number) =>
      app.request(`${url}/transactions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRev,
          leaseToken: lease.token,
          sessionId: 'browser',
          kind: 'manual',
          label: 'Tune',
          baseBuildId: ids.build,
          commands: [command],
          patches: [{ op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value }],
          inverse: [{ op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value: inverse }],
        }),
      });
    expect((await post(4, { op: 'set', control: 'enemy.speed', targets: [ids.added], value: 4 }, 4, 2)).status).toBe(
      200,
    );
    const baseline = await app.request(`${url}/editor/baseline`, { headers });
    expect(baseline.status).toBe(200);
    const data = (await baseline.json()) as { rev: number; doc: DesignDoc };
    expect(data.rev).toBe(5);
    expect(data.doc.entities[ids.added]?.props['enemy.speed']).toBe(2);
    expect((await post(5, { op: 'reset', control: 'enemy.speed', targets: [ids.added] }, 2, 4)).status).toBe(200);
    const working = reduce({
      gameId: ids.game,
      branchId: branch.id,
      buildId: ids.build,
      baseDoc: base,
      txs: effectiveTransactions(readChain(deps.sqlite, branch.id)),
    });
    expect(fold(base, working).doc.entities[ids.added]?.props['enemy.speed']).toBe(2);
    expect(working.entries[`enemy.speed@${ids.added}`]).toBeUndefined();
  });
  it('returns authoritative inverse commands for repeated sets and an absent override', async () => {
    const { app, deps, url, headers, lease } = await setup();
    const result = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 4,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Tune',
        baseBuildId: ids.build,
        commands: [
          { op: 'set', control: 'hero.speed', targets: 'global', value: 1 },
          { op: 'set', control: 'hero.speed', targets: 'global', value: 2 },
          { op: 'set', control: 'enemy.speed', targets: [ids.added], value: 2 },
        ],
        patches: [
          { op: 'replace', path: ['globals', 'hero.speed'], value: 2 },
          { op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value: 2 },
        ],
        inverse: [
          { op: 'replace', path: ['globals', 'hero.speed'], value: 5 },
          { op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value: 2 },
        ],
      }),
    });
    expect(result.status, JSON.stringify(deps.lines)).toBe(200);
    const payload = (await result.json()) as { inverseCommands: unknown[] };
    expect(payload.inverseCommands).toEqual([
      { op: 'reset', control: 'enemy.speed', targets: [ids.added] },
      { op: 'set', control: 'hero.speed', targets: 'global', value: 1 },
      { op: 'set', control: 'hero.speed', targets: 'global', value: 5 },
    ]);
  });
  it('checks a fork reset at its local revision before allowing undo after a transform', async () => {
    const { app, deps, branch, headers } = await setup();
    const child = insertBranch(deps.sqlite, {
      id: 'br_01K8Z6Y7X8P9Q0R1S2T3V4W5X8',
      gameId: ids.game,
      name: 'fork',
      gitRef: 'refs/heads/fork',
      forkPoint: { parentBranchId: branch.id, parentRev: 4, gitSha: null },
      headRev: 0,
      latestBuildId: ids.build,
      status: 'active',
      createdBy: ids.user,
      createdAt: now,
    });
    const url = `/api/v1/games/${ids.game}/branches/${child.id}`;
    const lease = (await (
      await app.request(`${url}/lease`, { method: 'POST', headers, body: JSON.stringify({ sessionId: 'browser' }) })
    ).json()) as { token: number };
    const reset = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 0,
        leaseToken: lease.token,
        sessionId: 'browser',
        groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [ids.shipped, ids.added] }],
      }),
    });
    expect(reset.status, JSON.stringify(deps.lines)).toBe(200);
    const payload = (await reset.json()) as { transaction: Transaction; inverseCommands: unknown[] };
    const transform = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 1,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Move',
        baseBuildId: ids.build,
        commands: [{ op: 'invoke', command: 'entity.transform', args: { entityId: ids.shipped, pose: { x: 1 } } }],
        patches: [{ op: 'add', path: ['entities', ids.shipped, 'props', 'pose'], value: { x: 1 } }],
        inverse: [{ op: 'remove', path: ['entities', ids.shipped, 'props', 'pose'] }],
      }),
    });
    expect(transform.status).toBe(200);
    const undo = async (baseRev: number) =>
      app.request(`${url}/transactions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRev,
          leaseToken: lease.token,
          sessionId: 'browser',
          kind: 'manual',
          label: 'Undo reset',
          baseBuildId: ids.build,
          commands: payload.inverseCommands,
          patches: payload.transaction.inverse,
          inverse: payload.transaction.patches,
        }),
      });
    expect((await undo(2)).status).toBe(422);
    const undoTransform = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 2,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Undo move',
        baseBuildId: ids.build,
        commands: [],
        patches: [{ op: 'remove', path: ['entities', ids.shipped, 'props', 'pose'] }],
        inverse: [{ op: 'add', path: ['entities', ids.shipped, 'props', 'pose'], value: { x: 1 } }],
      }),
    });
    expect(undoTransform.status).toBe(200);
    expect((await undo(3)).status, JSON.stringify(deps.lines)).toBe(200);
  });
  it('undo restores override history when a removed entity is also reset', async () => {
    const { app, deps, branch, url, headers, lease } = await setup();
    const change = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 4,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Change speed',
        baseBuildId: ids.build,
        commands: [{ op: 'set', control: 'enemy.speed', targets: [ids.added], value: 4 }],
        patches: [{ op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value: 4 }],
        inverse: [{ op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value: 2 }],
      }),
    });
    expect(change.status, JSON.stringify(deps.lines)).toBe(200);
    const working = () =>
      reduce({
        gameId: ids.game,
        branchId: branch.id,
        buildId: ids.build,
        baseDoc: base,
        txs: effectiveTransactions(readChain(deps.sqlite, branch.id)),
      });
    const original = working().entries[`enemy.speed@${ids.added}`];
    expect(original?.value).toBe(4);
    const reverted = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 5,
        leaseToken: lease.token,
        sessionId: 'browser',
        groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [ids.shipped, ids.added] }],
        resets: [{ op: 'reset', control: 'enemy.speed', targets: [ids.added] }],
      }),
    });
    expect(reverted.status, JSON.stringify(deps.lines)).toBe(200);
    const payload = (await reverted.json()) as { transaction: Transaction; inverseCommands: unknown[] };
    const forged = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 6,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Forged undo',
        baseBuildId: ids.build,
        commands: [{ op: 'invoke', command: 'entity.restore', args: { entityId: ids.added, resetToken: 'unrelated' } }],
        patches: payload.transaction.inverse,
        inverse: payload.transaction.patches,
      }),
    });
    expect(forged.status).toBe(422);
    const extra = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 6,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Forged undo',
        baseBuildId: ids.build,
        commands: [...payload.inverseCommands, { op: 'set', control: 'hero.speed', targets: 'global', value: 9 }],
        patches: payload.transaction.inverse,
        inverse: payload.transaction.patches,
      }),
    });
    expect(extra.status).toBe(422);
    const edit = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 6,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Edit',
        baseBuildId: ids.build,
        commands: [{ op: 'set', control: 'hero.speed', targets: 'global', value: 7 }],
        patches: [{ op: 'replace', path: ['globals', 'hero.speed'], value: 7 }],
        inverse: [{ op: 'replace', path: ['globals', 'hero.speed'], value: 5 }],
      }),
    });
    expect(edit.status).toBe(200);
    const unsafe = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 7,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Undo',
        baseBuildId: ids.build,
        commands: payload.inverseCommands,
        patches: payload.transaction.inverse,
        inverse: payload.transaction.patches,
      }),
    });
    expect(unsafe.status).toBe(422);
    const undoEdit = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 7,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Undo edit',
        baseBuildId: ids.build,
        commands: [{ op: 'set', control: 'hero.speed', targets: 'global', value: 5 }],
        patches: [{ op: 'replace', path: ['globals', 'hero.speed'], value: 5 }],
        inverse: [{ op: 'replace', path: ['globals', 'hero.speed'], value: 7 }],
      }),
    });
    expect(undoEdit.status).toBe(200);
    const undo = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 8,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Undo',
        baseBuildId: ids.build,
        commands: payload.inverseCommands,
        patches: payload.transaction.inverse,
        inverse: payload.transaction.patches,
      }),
    });
    expect(undo.status, JSON.stringify(deps.lines)).toBe(200);
    expect(working().entries[`enemy.speed@${ids.added}`]).toEqual(original);
    expect(fold(base, working()).doc.entities[ids.added]?.props['enemy.speed']).toBe(4);
    const laterReset = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 9,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Reset speed',
        baseBuildId: ids.build,
        commands: [{ op: 'reset', control: 'enemy.speed', targets: [ids.added] }],
        patches: [{ op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value: 2 }],
        inverse: [{ op: 'replace', path: ['entities', ids.added, 'props', 'enemy.speed'], value: 4 }],
      }),
    });
    expect(laterReset.status, JSON.stringify(deps.lines)).toBe(200);
    expect(working().entries[`enemy.speed@${ids.added}`]).toBeUndefined();
    expect(fold(base, working()).doc.entities[ids.added]?.props['enemy.speed']).toBe(2);
  });
  it('resets multiple prefab groups in one transaction', async () => {
    const { app, deps, branch, url, headers, lease } = await setup();
    const bat = { ...added, id: ids.added2, prefab: 'bat' };
    const create = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 4,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Add bat',
        baseBuildId: ids.build,
        commands: [
          {
            op: 'invoke',
            command: 'entity.create',
            args: { entityId: bat.id, prefab: bat.prefab, parent: bat.level, props: bat.props },
          },
        ],
        patches: [{ op: 'add', path: ['entities', bat.id], value: bat }],
        inverse: [{ op: 'remove', path: ['entities', bat.id] }],
      }),
    });
    expect(create.status, JSON.stringify(deps.lines)).toBe(200);
    const result = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 5,
        leaseToken: lease.token,
        sessionId: 'browser',
        groups: [
          { controlId: 'enemy.count', prefab: 'skeleton', entityIds: [ids.shipped, ids.added] },
          { controlId: 'bat.count', prefab: 'bat', entityIds: [ids.added2] },
        ],
      }),
    });
    expect(result.status, JSON.stringify(deps.lines)).toBe(200);
    const payload = (await result.json()) as { doc: DesignDoc };
    expect(Object.keys(payload.doc.entities)).toEqual([ids.shipped]);
    expect(readChain(deps.sqlite, branch.id).at(-1)?.branch.headRev).toBe(6);
  });
  it('restores shipped membership while preserving other overrides and atomically resets values', async () => {
    const { app, deps, branch, url, headers, lease } = await setup();
    const request = {
      baseRev: 4,
      leaseToken: lease.token,
      sessionId: 'browser',
      groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [ids.shipped, ids.added] }],
      resets: [{ op: 'reset', control: 'hero.speed', targets: 'global' }],
    };
    const result = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });
    expect(result.status).toBe(200);
    const payload = (await result.json()) as { doc: DesignDoc; inverseCommands: unknown[]; transaction: Transaction };
    expect(payload.doc.entities[ids.shipped]?.props['enemy.speed']).toBe(4);
    expect(payload.doc.entities[ids.added]).toBeUndefined();
    expect(payload.doc.globals['hero.speed']).toBe(1);
    expect(payload.inverseCommands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ op: 'set', control: 'hero.speed', value: 5 }),
        expect.objectContaining({ op: 'invoke', command: 'entity.restore' }),
        expect.objectContaining({ op: 'invoke', command: 'entity.delete' }),
      ]),
    );
    const txs = effectiveTransactions(readChain(deps.sqlite, branch.id));
    const working = reduce({ gameId: ids.game, branchId: branch.id, buildId: ids.build, baseDoc: base, txs });
    expect(fold(base, working).doc).toEqual(payload.doc);
    const tx = payload.transaction;
    const undo = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 5,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Undo',
        baseBuildId: ids.build,
        commands: payload.inverseCommands,
        patches: tx.inverse,
        inverse: tx.patches,
      }),
    });
    expect(undo.status).toBe(200);
    let folded = fold(
      base,
      reduce({
        gameId: ids.game,
        branchId: branch.id,
        buildId: ids.build,
        baseDoc: base,
        txs: effectiveTransactions(readChain(deps.sqlite, branch.id)),
      }),
    ).doc;
    expect(folded.entities[ids.shipped]).toBeUndefined();
    expect(folded.entities[ids.added]?.props['enemy.speed']).toBe(2);
    expect(folded.globals['hero.speed']).toBe(5);
    const redo = await app.request(`${url}/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 6,
        leaseToken: lease.token,
        sessionId: 'browser',
        kind: 'manual',
        label: 'Redo',
        baseBuildId: ids.build,
        commands: tx.commands,
        patches: tx.patches,
        inverse: tx.inverse,
      }),
    });
    expect(redo.status).toBe(200);
    folded = fold(
      base,
      reduce({
        gameId: ids.game,
        branchId: branch.id,
        buildId: ids.build,
        baseDoc: base,
        txs: effectiveTransactions(readChain(deps.sqlite, branch.id)),
      }),
    ).doc;
    expect(folded).toEqual(payload.doc);
    expect(
      (
        await app.request(`${url}/editor/instance-count/reset`, {
          method: 'POST',
          headers,
          body: JSON.stringify(request),
        })
      ).status,
    ).toBe(409);
  });
  it('rejects an invalid lease without a write', async () => {
    const { app, deps, branch, url, headers, lease } = await setup();
    const result = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseRev: 4,
        leaseToken: lease.token + 1,
        sessionId: 'browser',
        groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [ids.shipped, ids.added] }],
      }),
    });
    expect(result.status).toBe(423);
    expect(readChain(deps.sqlite, branch.id).at(-1)?.branch.headRev).toBe(4);
  });
  it('refuses ambiguous history or a control without prefab count semantics', async () => {
    const { app, deps, branch, url, headers, lease } = await setup(true);
    const request = {
      baseRev: 4,
      leaseToken: lease.token,
      sessionId: 'browser',
      groups: [{ controlId: 'enemy.count', prefab: 'skeleton', entityIds: [ids.shipped, ids.added] }],
    };
    const unsupported = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...request, groups: [{ ...request.groups[0], controlId: 'hero.speed' }] }),
    });
    expect(unsupported.status).toBe(422);
    const mismatch = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...request, groups: [{ ...request.groups[0], controlId: 'bat.count' }] }),
    });
    expect(mismatch.status).toBe(422);
    const ambiguous = await app.request(`${url}/editor/instance-count/reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });
    expect(ambiguous.status).toBe(409);
    expect(readChain(deps.sqlite, branch.id).at(-1)?.branch.headRev).toBe(4);
  });
});
