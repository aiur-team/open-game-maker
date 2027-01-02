import { afterEach, expect, it, vi } from 'vitest';

import {
  acquireLease,
  getDesignSnapshot,
  getOptionalReapply,
  submitReapply,
} from '../../../apps/web/src/features/editor/api.js';
import { needsReview } from '../../../apps/web/src/features/editor/builds.js';
import { switchBranchBuild } from '../src/design/reapply.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { resolveBranch } from '../src/design/store.js';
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
}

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
  const lease = await acquireLease(ids.game, 'main', 'browser-two');
  if (!lease.ok) throw new Error('no lease');
  const held = { sessionId: 'browser-two', token: lease.lease.token };
  await submitReapply(ids.game, 'main', ids.to, held, [{ key: 'world.gravity@global', choice }]);
  expect((await getDesignSnapshot(ids.game, 'main')).doc.globals['world.gravity']).toBe(then);
});
