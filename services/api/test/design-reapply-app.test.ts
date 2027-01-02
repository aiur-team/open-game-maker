import { afterEach, expect, it, vi } from 'vitest';

import { acquireLease, getDesignSnapshot } from '../../../apps/web/src/features/editor/api.js';
import { needsReview } from '../../../apps/web/src/features/editor/builds.js';
import { getOptionalReapply, submitReapply } from '../../../apps/web/src/features/editor/reapply-api.js';
import { switchBranchBuild } from '../src/design/reapply.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { ids, manifest, setGravity, setup, writeBuild } from './design-reapply.fixture.js';
import { asUser } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

/** The publisher has put the branch on the new build, as it does before the maker's page hears of it. */
async function arrived(mine: number, max: number) {
  const context = await setup();
  const { deps, app } = context;
  writeBuild(deps.config.gamesRoot, ids.to, 4, manifest({ max, default: 4, seq: 14 }));
  await setGravity(context, mine);
  const branch = resolveBranch(deps.sqlite, ids.game, 'main');
  await switchBranchBuild(deps.sqlite, getDesignRuntime(deps).source, branch, ids.to, { actor: 'system', token: 0 });
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: { ...Object.fromEntries(new Headers(init.headers)), ...asUser(ids.creator) },
    }),
  );
  return context;
}

async function hold(sessionId: string) {
  const lease = await acquireLease(ids.game, 'main', sessionId);
  if (!lease.ok) throw new Error('no lease');
  return { sessionId, token: lease.lease.token };
}

function edit(deps: Awaited<ReturnType<typeof setup>>['deps'], changed: string) {
  const branch = resolveBranch(deps.sqlite, ids.game, 'main');
  const on = { gameId: ids.game, branchId: branch.id, baseRev: branch.headRev, baseBuildId: ids.to };
  const patch = { op: 'add' as const, path: ['globals', changed], value: 5 };
  const entry = { actor: 'system', leaseToken: 0, kind: 'system' as const, label: 'Edit', commands: [], inverse: [] };
  appendTransaction(deps.sqlite, { ...on, ...entry, patches: [patch] });
}

const question = async () => {
  const report = await getOptionalReapply(ids.game, 'main', ids.to);
  return report.available && needsReview(report.value);
};

/* The app asked an address that no server had, and took the 404 for "nothing to review" (#5277). */
it.each([
  ['a value the new build does not allow', 15, 10, 'use_allowed', 10],
  ['a value the new build does not allow', 15, 10, 'discard', 4],
  ['a value the builder changed too', 7, 20, 'use_builder', 4],
  ['a value the builder changed too', 7, 20, 'keep_mine', 7],
] as const)('the editor asks about %s (%s, up to %s) and "%s" gets to the design', async (...row) => {
  const [, mine, max, choice, then] = row;
  await arrived(mine, max);
  const asked = await getOptionalReapply(ids.game, 'main', ids.to);
  expect(asked.available && needsReview(asked.value)).toBe(true);
  const held = await hold('browser-two');
  await submitReapply(ids.game, 'main', ids.to, held, [{ key: 'world.gravity@global', choice }]);
  expect((await getDesignSnapshot(ids.game, 'main')).doc.globals['world.gravity']).toBe(then);
});

it.each([
  ['stays when its maker changes something else', 'world.wind', true],
  ['goes when its maker sets that value', 'world.gravity', false],
])('a question nobody has answered yet %s', async (_what, changed, asksStill) => {
  const { deps } = await arrived(7, 20);
  edit(deps, changed);
  expect(await question()).toBe(asksStill);
});

it('an answer that did not get through can be sent again', async () => {
  await arrived(7, 20);
  const answers = [{ key: 'world.gravity@global' as const, choice: 'use_builder' as const }];
  await expect(submitReapply(ids.game, 'main', ids.to, { sessionId: 'gone', token: 99 }, answers)).rejects.toThrow();
  expect(await question()).toBe(true);
  await submitReapply(ids.game, 'main', ids.to, await hold('browser-two'), answers);
  expect(await question()).toBe(false);
});

it('a question nobody has answered yet follows its setting to a new name', async () => {
  const { deps } = await arrived(7, 20);
  const next = manifest({ max: 20, default: 4, seq: 15 });
  next.controls![0]!.id = 'world.pull';
  next.overrides.aliases = { 'world.gravity': 'world.pull' };
  writeBuild(deps.config.gamesRoot, ids.failed, 4, next);
  const branch = resolveBranch(deps.sqlite, ids.game, 'main');
  const lease = { actor: 'system', token: 0 };
  await switchBranchBuild(deps.sqlite, getDesignRuntime(deps).source, branch, ids.failed, lease);
  const asked = await getOptionalReapply(ids.game, 'main', ids.failed);
  expect(asked).toMatchObject({ value: { conflicts: [{ key: 'world.pull@global', mine: 7 }] } });
});

it('a question nobody has answered yet comes again with the next build', async () => {
  const { deps } = await arrived(7, 20);
  writeBuild(deps.config.gamesRoot, ids.failed, 4, manifest({ max: 20, default: 4, seq: 15 }));
  const branch = resolveBranch(deps.sqlite, ids.game, 'main');
  const lease = { actor: 'system', token: 0 };
  await switchBranchBuild(deps.sqlite, getDesignRuntime(deps).source, branch, ids.failed, lease);
  const asked = await getOptionalReapply(ids.game, 'main', ids.failed);
  const conflicts = [{ key: 'world.gravity@global', mine: 7, builder: 4 }];
  expect(asked).toMatchObject({ value: { conflicts, carried: [] } });
});

it('a stored report that nobody can read does not stop an edit', async () => {
  const { deps } = await arrived(7, 20);
  deps.sqlite.prepare("UPDATE reapply_reports SET report_json = '{}'").run();
  edit(deps, 'world.wind');
  expect(deps.sqlite.prepare('SELECT COUNT(*) FROM reapply_reports').pluck().get()).toBe(0);
});
