import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFleet, cleanupHomes, liveRow, memoryStore, systemctlCalls, tempHome } from './helpers.js';

afterEach(cleanupHomes);
const repo = 'everdred-games/instance';
const slug = 'castle-run';

describe('fork staging', () => {
  it('refuses a GitHub-backed fork staging daemon until a local runner exists', async () => {
    const home = await tempHome();
    const branchId = 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5XF';
    const stageSlug = `forkgate-${branchId.slice(2).toLowerCase()}`;
    const store = memoryStore([
      liveRow(1, 'stopped', {
        slug: 'registered',
        repo,
        checkoutPath: join(home, 'external'),
      }),
    ]);
    const { fleet, runner } = buildFleet(home, {
      store,
      forkTargetFor: async (row) => (row.slug === stageSlug ? { branchId, gameSlug: slug, repo } : undefined),
    });
    const result = await fleet.ensureDaemon({ slug: stageSlug, repo }, 'feature');
    expect(result).toMatchObject({ status: 'stopped', reasons: ['local fork staging runner is unavailable'] });
    expect(await fleet.ensureDaemon({ slug: stageSlug.toUpperCase(), repo }, 'feature')).toMatchObject({
      status: 'stopped',
      reasons: ['local fork staging runner is unavailable'],
    });
    expect(systemctlCalls(runner)).toEqual([]);
  });

  it('does not start a staging daemon without a durable branch binding', async () => {
    const home = await tempHome();
    const { fleet, runner } = buildFleet(home);
    const stageSlug = 'forkgate-01k8z6y7x8p9q0r1s2t3v4w5xf';
    expect(await fleet.ensureDaemon({ slug: stageSlug, repo }, 'feature')).toMatchObject({ status: 'stopped' });
    expect(systemctlCalls(runner)).toEqual([]);
  });
});
