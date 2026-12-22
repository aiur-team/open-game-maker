import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type RepositoryRebindPlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { builtFiles } from '../builds/fixtures.js';
import { endpoint, fixture, internal, previewedDaemon, slug } from './rebind-game-fixture.js';

it('holds a standalone registration until its checked publish settles', async () => {
  const { app, deps, plan, send, root, target, id, facts, branchId } = await fixture();
  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  const expectedTarget = await previewedDaemon(await send(plan));
  expect((await send({ ...plan, expectedTarget, apply: true })).status).toBe(200);
  const { daemon } = expectedTarget;
  const directory = builtFiles(join(root, 'artifact'));
  writeFileSync(join(directory, 'manifest.json'), target.git('show', `${target.sha}:gm.manifest.json`));
  const artifact = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', directory, '.']);
  const receipt = await app.request(`${endpoint}/publish-checks`, {
    method: 'POST',
    headers: internal,
    body: JSON.stringify({
      gitSha: target.sha,
      artifactSha256: createHash('sha256').update(artifact).digest('hex'),
      surface: 'game',
      sizes: [],
      checks: [
        { name: 'pnpm run build', result: 'passed' },
        { name: 'pnpm run test', result: 'passed' },
      ],
    }),
  });
  expect(receipt.status).toBe(201);
  const checkId = ((await receipt.json()) as { id: string }).id;
  const response = await app.request(`${endpoint}/builds`, {
    method: 'POST',
    headers: {
      ...internal,
      'content-type': 'application/gzip',
      'x-gm-sha': target.sha,
      'x-gm-check-id': checkId,
      'x-gm-expected-binding': Buffer.from(
        JSON.stringify({
          gameId: id,
          slug,
          repo: `${plan.target.repo.owner}/${plan.target.repo.name}`,
          repoVisibility: plan.target.repoVisibility,
          repoPath: plan.target.repo.path,
          checkout: daemon.checkoutPath,
          daemonPort: daemon.port,
        }),
      ).toString('base64url'),
    },
    body: artifact,
  });
  expect(response.status).toBe(201);
  const result = (await response.json()) as { buildId: string; jobId: string };
  expect(result).toMatchObject({ state: 'done', publishResult: 'pending' });
  const job = await app.request(`${endpoint}/builds/${result.jobId}`, { headers: internal });
  expect(await job.json()).toMatchObject({ state: 'done', publishResult: 'pending' });
  expect(await facts()).toMatchObject({ game: { id, repo: plan.target.repo }, build: { gitSha: target.sha } });

  const reverse: RepositoryRebindPlan = {
    gameId: id,
    expected: { repo: plan.target.repo, repoVisibility: plan.target.repoVisibility, daemon },
    target: {
      repo: plan.expected.repo,
      repoVisibility: plan.expected.repoVisibility,
      daemon: { port: plan.expected.daemon.port, checkoutPath: plan.expected.daemon.checkoutPath },
    },
  };
  const changePort = () =>
    app.request('/internal/operator/games', {
      method: 'POST',
      headers: internal,
      body: JSON.stringify({
        slug,
        title: 'Moving Game',
        repo: plan.target.repo,
        repoVisibility: plan.target.repoVisibility,
        daemon: { ...daemon, port: daemon.port + 1 },
      }),
    });
  const rebind = await send(reverse);
  expect(rebind.status).toBe(409);
  expect(await rebind.json()).toEqual({ error: 'rebind_game_busy' });
  const register = await changePort();
  expect(register.status).toBe(409);
  expect(await register.json()).toEqual({ error: 'publish_binding_in_use' });

  const { headRev } = deps.db.select().from(schema.branches).where(eq(schema.branches.id, branchId)).get()!;
  const settled = await app.request(`${endpoint}/builds/${result.buildId}/release-check`, {
    method: 'POST',
    headers: internal,
    body: JSON.stringify({ result: 'failed', designRev: headRev }),
  });
  expect(await settled.json()).toMatchObject({ publishResult: 'failed' });
  expect((await send(reverse)).status).toBe(200);
  expect((await changePort()).status).toBe(200);
});
