import { execFileSync } from 'node:child_process';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { createLocalInstance } from '../../../../apps/web/e2e/support/local-instance.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';
import { localProvisioner } from '../system/local-provisioner.js';

it('provisions the existing QA Review game in the instance repository on host sign-in', async () => {
  const instance = createLocalInstance();
  try {
    const deps = makeDeps();
    deps.registry.repoProvisioner = localProvisioner(instance.checkout, instance.bare);
    const { app } = await makeApp(deps);
    const session = (provisionReviewGame?: true) =>
      app.request('/internal/qa/session', {
        method: 'POST',
        headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'qa-health-maker@app.example.test', provisionReviewGame }),
      });
    const original = await session();
    expect(original.status).toBe(200);
    const { gameId } = (await original.json()) as { gameId: string };
    const game = () => deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
    expect(game()).toMatchObject({ test: true, repoUrl: null });
    // A legacy unprovisioned row may predate its folder binding.
    deps.db.update(schema.games).set({ githubPath: null }).where(eq(schema.games.id, gameId)).run();
    const provisioned = await session(true);
    expect(provisioned.status).toBe(200);
    expect(await provisioned.json()).toMatchObject({ gameId });
    expect(game()).toMatchObject({
      githubOwner: 'instance',
      githubRepo: 'games',
      githubPath: 'games/qa-review',
      repoUrl: 'https://github.com/instance/games',
    });
    expect(
      execFileSync('git', ['--git-dir', instance.bare, 'show', 'main:games/qa-review/AGENTS.md'], { encoding: 'utf8' }),
    ).toContain(`# ${gameId}: notes for coding agents`);
    expect((await session(true)).status).toBe(200);
    expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
  } finally {
    instance.cleanup();
  }
}, 120_000);
