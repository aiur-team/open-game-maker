import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FsCdnTarget } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { builtFiles, completeRun, jobState, ids, SECRET, SHA, TICKET, world } from './fixtures.js';

const archiveOf = (dir: string) => execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);

async function upload(app: ReturnType<typeof world>['app'], body: Buffer) {
  const check = await app.request(`http://127.0.0.1:4000/internal/jobs/by-ticket/${TICKET}/publish-checks`, {
    method: 'POST',
    headers: { authorization: `Bearer ${SECRET}`, 'x-gm-sha': SHA, 'content-type': 'application/json' },
    body: JSON.stringify({
      gitSha: SHA,
      artifactSha256: createHash('sha256').update(body).digest('hex'),
      surface: 'game',
      sizes: [],
      checks: [
        { name: 'pnpm run build', result: 'passed' },
        { name: 'pnpm run test', result: 'passed' },
      ],
    }),
  });
  const { id } = (await check.json()) as { id: string };
  return app.request(`http://127.0.0.1:4000/internal/jobs/by-ticket/${TICKET}/build`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${SECRET}`,
      'x-gm-sha': SHA,
      'x-gm-check-id': id,
      'content-type': 'application/gzip',
    },
    body,
  });
}

const latestBuildId = (deps: ReturnType<typeof world>['deps']) =>
  deps.sqlite
    .prepare<[string], { latest_build_id: string | null }>('SELECT latest_build_id FROM branches WHERE id = ?')
    .get(ids.main)?.latest_build_id;

describe('publishing to the asset CDN', () => {
  it('uploads every object the cache plan references and verifies it before the branch points at the build', async () => {
    const { deps, app } = world();
    const store = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
    deps.assetCdn = store;
    completeRun(deps);

    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(201);
    const { buildId } = (await response.json()) as { buildId: string };
    expect(latestBuildId(deps)).toBe(buildId);

    const plan = JSON.parse(
      readFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'assets', 'cache-plan.json'), 'utf8'),
    ) as { entries: { sha256: string; bytes: number }[] };
    expect(plan.entries.length).toBeGreaterThan(0);
    for (const entry of plan.entries) {
      const stored = [];
      for await (const object of store.list()) if (object.key.startsWith(entry.sha256)) stored.push(object);
      expect(stored).toEqual([{ key: expect.stringMatching(/^[0-9a-f]{64}\.[a-z0-9]+$/u), bytes: entry.bytes }]);
    }
  });

  it('keeps the old version live and fails the job when an upload fails', async () => {
    const { deps, app } = world();
    const store = new FsCdnTarget(mkdtempSync(join(tmpdir(), 'api-cdn-')));
    store.put = () => Promise.reject(new Error('provider down'));
    deps.assetCdn = store;
    completeRun(deps);
    const before = latestBuildId(deps);

    const response = await upload(app, archiveOf(builtFiles()));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ state: 'failed', reason: 'cdn_upload_failed' });
    expect(latestBuildId(deps)).toBe(before);
    expect(jobState(deps)).toBe('failed');
    expect(deps.db.select().from(schema.builds).all()).toEqual([expect.objectContaining({ status: 'failed' })]);
    expect(readdirSync(join(deps.config.gamesRoot, ids.game))).toEqual([]);
  });
});
